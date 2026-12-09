import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  updateDoc, 
  deleteDoc, 
  query, 
  where, 
  addDoc,
  onSnapshot,
  Timestamp,
  getDocFromServer,
  limit,
  runTransaction,
  writeBatch
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import { environmentService } from './environmentService';

const inFlightAuditKeys = new Map<string, Promise<void>>();
const completedAuditKeys = new Set<string>();

const REFERENCE_COLLECTIONS = new Set([
  'users',
  'departments',
  'roles',
  'templates',
  'training_register_templates',
  'settings'
]);
const REFERENCE_TTL_MS = 60_000;
const TRANSACTION_TTL_MS = 8_000;

const docCache = new Map<string, { data: any; expiresAt: number }>();
const inFlightDocs = new Map<string, Promise<any>>();
const colCache = new Map<string, { data: any[]; expiresAt: number }>();
const inFlightCols = new Map<string, Promise<any[]>>();
const bootstrappedEnvs = new Set<string>();
const bootstrappedRolesEnvs = new Set<string>();
const inFlightBootstraps = new Map<string, Promise<void>>();

function getTtlForPath(basePath: string): number {
  return REFERENCE_COLLECTIONS.has(basePath) ? REFERENCE_TTL_MS : TRANSACTION_TTL_MS;
}

function canDeleteTrainingRegisterLocally(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const raw = window.localStorage.getItem('assesspro_user_session');
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    const email = String(parsed?.email || '').toLowerCase().trim();
    if (email === 'ganesh@symetricsystems.com' || email === 'ganesh123eee@gmail.com') {
      return true;
    }
    const roles: string[] = Array.isArray(parsed?.roles) && parsed.roles.length > 0
      ? parsed.roles
      : parsed?.role
      ? [parsed.role]
      : [];
    return roles.includes('super_admin') || roles.includes('hr_admin');
  } catch {
    return true;
  }
}

function buildAuditKey(params: {
  recordId?: string;
  action: string;
  userId: string;
  timestampSecond: number;
  idempotencyKey?: string;
}): string {
  if (params.idempotencyKey && params.idempotencyKey.trim()) {
    return `idemp:${params.idempotencyKey.trim().toLowerCase()}`;
  }
  const cleanRecord = (params.recordId || 'global').trim().toLowerCase();
  const cleanAction = (params.action || 'unknown').trim().toLowerCase();
  const cleanUser = (params.userId || 'system').trim().toLowerCase();
  return `${cleanRecord}|${cleanAction}|${cleanUser}|${params.timestampSecond}`;
}

function hashAuditKeyToDocId(auditKey: string): string {
  // Deterministic 128-bit hex hash so the Firestore doc ID acts as a strict unique constraint
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < auditKey.length; i++) {
    const ch = auditKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch + 0x9e37), 0x27d4eb2f) >>> 0;
  }
  const hex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0');
  return `audit_${hex}`;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: any[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export { where, query, limit, orderBy } from 'firebase/firestore';

export type AuditEntityCategory =
  | 'assessment_report'
  | 'training_register'
  | 'template'
  | 'assignment'
  | 'system';

export function inferAuditEntityType(logOrParams: {
  entityType?: string;
  module?: string;
  action?: string;
  details?: any;
}): AuditEntityCategory {
  const explicit = logOrParams.entityType;
  if (
    explicit === 'assessment_report' ||
    explicit === 'training_register' ||
    explicit === 'template' ||
    explicit === 'assignment' ||
    explicit === 'system'
  ) {
    return explicit;
  }

  const mod = String(logOrParams.module || '').toLowerCase();
  const act = String(logOrParams.action || '').toLowerCase();
  const det = logOrParams.details || {};

  if (det.registerId || mod.includes('training register') || act.includes('training register')) {
    return 'training_register';
  }

  if (
    !mod.includes('dashboard') &&
    (det.submissionId ||
      det.evaluationId ||
      mod.includes('report') ||
      mod.includes('review') ||
      mod.includes('evaluation') ||
      mod.includes('assessment') ||
      act.includes('evaluation') ||
      act.includes('assessment') ||
      act.includes('submission') ||
      (act.includes('report') && !mod.includes('audit')))
  ) {
    return 'assessment_report';
  }

  if (det.templateId || mod.includes('template') || act.includes('template')) {
    return 'template';
  }

  if (det.assignmentId || mod.includes('assignment') || act.includes('assignment') || act.includes('assigned')) {
    return 'assignment';
  }

  return 'system';
}

const AUDIT_STRIPPED_KEYS = new Set([
  'score',
  'finalscore',
  'result',
  'passmark',
  'totalmarks',
  'questionscores',
  'tabswitchcount',
  'tabswitchviolations'
]);

export function stripUndefinedDeep<T>(value: T): T {
  if (value === undefined) return undefined as T;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => stripUndefinedDeep(item))
      .filter((item) => item !== undefined) as unknown as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (v === undefined) continue;
    const nested = stripUndefinedDeep(v);
    if (nested !== undefined) {
      cleaned[k] = nested;
    }
  }
  return cleaned as T;
}

function sanitizeAuditDetails(details: any): any {
  if (!details || typeof details !== 'object') return details;
  if (Array.isArray(details)) {
    return details.map((item) => sanitizeAuditDetails(item)).filter((item) => item !== undefined);
  }
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(details)) {
    if (v === undefined) continue;
    if (AUDIT_STRIPPED_KEYS.has(k.toLowerCase())) continue;
    cleaned[k] = typeof v === 'object' && v !== null ? sanitizeAuditDetails(v) : v;
  }
  return stripUndefinedDeep(cleaned);
}

export function inferAuditReason(action: string, module: string, details: any = {}): string {
  if (details?.why && typeof details.why === 'string' && details.why.trim()) {
    return details.why.trim();
  }
  if (details?.reason && typeof details.reason === 'string' && details.reason.trim()) {
    return details.reason.trim();
  }
  const act = String(action || '').toLowerCase();
  const mod = String(module || '').toLowerCase();

  if (act.includes('login')) return 'To authenticate into the portal and start an authorized user session.';
  if (act.includes('logout')) return 'To securely end the active user session.';
  if (act.includes('opened training register')) {
    return 'Mandatory pre-signature inspection: register opened on screen so the signer reviews training details before signing.';
  }
  if (act.includes('document reviewed')) {
    return 'Mandatory compliance step before digital sign-off to verify the training details were reviewed.';
  }
  if (act.includes('attendee signed')) {
    return 'Sequential trainee sign-off confirming attendance and understanding of the training session.';
  }
  if (act.includes('trainer signed')) {
    return 'Final trainer verification confirming all trainees attended and completed the training register.';
  }
  if (act.includes('created training register') || act.includes('updated training register')) {
    return details?.workflowStatus === 'in_progress' || act.includes('workflow')
      ? 'To establish the training record and initiate the sequential digital signature workflow.'
      : 'To create or update the training register details prior to initiating sign-off.';
  }
  if (act.includes('deleted training register')) {
    return 'To remove an obsolete or erroneous training register record.';
  }
  if (act.includes('re-assessment') || act.includes('reassessment')) {
    return 'To automatically trigger a one-time follow-up re-assessment assignment and notify the trainee.';
  }
  if (act.includes('evaluation') || mod.includes('evaluation') || mod.includes('review')) {
    return 'To complete the Assessor evaluation and record completion notifications for stakeholders.';
  }
  if (act.includes('submitted assessment') || act.includes('submit')) {
    return 'To submit completed assessment responses to the assigned Assessor for review.';
  }
  if (act.includes('started assessment') || act.includes('start')) {
    return 'To begin the assigned competency assessment attempt.';
  }
  if (act.includes('auto-save') || act.includes('saved progress')) {
    return 'To preserve in-progress assessment responses against accidental interruption.';
  }
  if (act.includes('assignment') || act.includes('assigned')) {
    return 'To assign a competency assessment to target personnel with a designated assessor and schedule.';
  }
  if (act.includes('template')) {
    return 'To maintain standardized questionnaire or training register specifications and version control.';
  }
  if (act.includes('branding')) {
    return 'To configure environment-specific organization branding and report headers.';
  }
  if (act.includes('user') || mod.includes('user')) {
    return 'To administer user accounts, roles, and access permissions.';
  }
  if (act.includes('role') || mod.includes('role')) {
    return 'To configure role-based access control permissions.';
  }
  if (act.includes('department')) {
    return 'To maintain organizational department structures.';
  }
  if (act.includes('export') || act.includes('download') || mod.includes('report')) {
    return 'To generate and inspect compliance reports or audit documentation.';
  }
  return `To record ${action || 'this activity'} within the ${module || 'system'} module for compliance traceability.`;
}

export function inferAuditStage(action: string, module: string, details: any = {}): string {
  if (details?.when && typeof details.when === 'string' && details.when.trim()) {
    return details.when.trim();
  }
  const act = String(action || '').toLowerCase();
  const mod = String(module || '').toLowerCase();

  if (act.includes('login') || act.includes('logout')) return 'Session Authentication';
  if (act.includes('re-assessment') || act.includes('reassessment')) return 'Again Trigger 2nd Party (Auto Re-Assessment)';
  if (act.includes('created') || act.includes('assigned')) return 'Initiation / Setup';
  if (act.includes('opened')) return 'Pre-Signature Access Verification';
  if (act.includes('document reviewed')) return 'Mandatory Document Review';
  if (act.includes('attendee signed')) return 'Sequential Trainee Sign-off';
  if (act.includes('trainer signed')) return 'Final Trainer Sign-off & Closure';
  if (act.includes('started')) return 'Assessment Attempt Started';
  if (act.includes('submitted')) return 'Candidate Submission';
  if (act.includes('evaluation') || act.includes('completed')) return 'Assessor Evaluation & Closure';
  if (act.includes('updated') || act.includes('edited')) return 'Record Modification';
  if (act.includes('deleted')) return 'Record Removal';
  if (mod.includes('report')) return 'Reporting & Audit Export';
  return `${module || 'System'} Execution`;
}

export const firestoreService = {
  resolveDocRef(path: string, id: string) {
    if (path === 'settings') {
      const scoped = environmentService.getScopedDocPath(path, id);
      return doc(db, scoped.collection, scoped.docId);
    }
    const scopedPath = environmentService.getScopedCollectionName(path);
    return doc(db, scopedPath, id);
  },

  resolveColRef(path: string) {
    const scopedPath = environmentService.getScopedCollectionName(path);
    return collection(db, scopedPath);
  },
  invalidateCache(path?: string, id?: string) {
    if (!path) {
      docCache.clear();
      colCache.clear();
      return;
    }
    if (path === 'settings') {
      if (id) {
        const scoped = environmentService.getScopedDocPath(path, id);
        docCache.delete(`${scoped.collection}/${scoped.docId}`);
      } else {
        for (const k of Array.from(docCache.keys())) {
          if (k.startsWith('settings/')) docCache.delete(k);
        }
      }
      return;
    }
    const scopedColPath = environmentService.getScopedCollectionName(path);
    colCache.delete(scopedColPath);
    if (id) {
      docCache.delete(`${scopedColPath}/${id}`);
    } else {
      const prefix = `${scopedColPath}/`;
      for (const k of Array.from(docCache.keys())) {
        if (k.startsWith(prefix)) docCache.delete(k);
      }
    }
  },

  async getDocument<T>(path: string, id: string, options?: { forceRefresh?: boolean }): Promise<T | null> {
    if (!id) {
      console.error(`getDocument called with missing ID for path: ${path}`);
      return null;
    }
    const docRef = this.resolveDocRef(path, id);
    const cacheKey = docRef.path;
    const now = Date.now();

    if (!options?.forceRefresh) {
      const cached = docCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return cached.data as T | null;
      }
      const pending = inFlightDocs.get(cacheKey);
      if (pending) {
        return (await pending) as T | null;
      }
    }

    const task = (async () => {
      try {
        const docSnap = await getDoc(docRef);
        const result = docSnap.exists()
          ? ({ ...(docSnap.data() as Record<string, any>), id: docSnap.id } as T)
          : null;
        docCache.set(cacheKey, { data: result, expiresAt: Date.now() + getTtlForPath(path) });
        return result;
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `${path}/${id}`);
        return null;
      } finally {
        inFlightDocs.delete(cacheKey);
      }
    })();

    inFlightDocs.set(cacheKey, task);
    return task;
  },

  async getCollection<T>(
    path: string,
    constraints: any[] = [],
    options?: { forceRefresh?: boolean }
  ): Promise<T[]> {
    const colRef = this.resolveColRef(path);
    const isUnfiltered = constraints.length === 0;
    const cacheKey = colRef.path;
    const now = Date.now();

    if (isUnfiltered && !options?.forceRefresh) {
      const cached = colCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return cached.data as T[];
      }
      const pending = inFlightCols.get(cacheKey);
      if (pending) {
        return (await pending) as T[];
      }
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const task = (async () => {
      try {
        const q = isUnfiltered ? colRef : query(colRef, ...constraints);
        const querySnapshot = await getDocs(q);
        const rows = querySnapshot.docs.map(
          (docSnap) => ({ ...(docSnap.data() as Record<string, any>), id: docSnap.id } as T)
        );
        if (isUnfiltered) {
          colCache.set(cacheKey, { data: rows, expiresAt: Date.now() + getTtlForPath(path) });
        }
        const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
        if (elapsed > 400) {
          console.info(`[Perf] firestore.getCollection(${path}${isUnfiltered ? '' : ', filtered'}) -> ${rows.length} docs in ${elapsed}ms`);
        }
        return rows;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      } finally {
        if (isUnfiltered) {
          inFlightCols.delete(cacheKey);
        }
      }
    })();

    if (isUnfiltered) {
      inFlightCols.set(cacheKey, task);
    }
    return task;
  },

  async createDocument<T>(path: string, data: any, id?: string): Promise<string> {
    try {
      const cleanData = stripUndefinedDeep({
        ...data,
        createdAt: data?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      if (id) {
        const docRef = this.resolveDocRef(path, id);
        await setDoc(docRef, cleanData);
        this.invalidateCache(path, id);
        return id;
      } else {
        const colRef = this.resolveColRef(path);
        const docRef = await addDoc(colRef, cleanData);
        this.invalidateCache(path, docRef.id);
        return docRef.id;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
      return '';
    }
  },

  async updateDocument(path: string, id: string, data: any): Promise<void> {
    if (!id) {
      console.error(`updateDocument called with missing ID for path: ${path}`);
      return;
    }
    try {
      const docRef = this.resolveDocRef(path, id);
      const cleanData = stripUndefinedDeep({
        ...data,
        updatedAt: new Date().toISOString()
      });
      await updateDoc(docRef, cleanData);
      this.invalidateCache(path, id);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
    }
  },

  async deleteDocument(path: string, id: string): Promise<void> {
    if (!id) {
      console.error(`deleteDocument called with missing ID for path: ${path}`);
      return;
    }
    if (path === 'training_registers' && !canDeleteTrainingRegisterLocally()) {
      throw new Error('Forbidden: Only Super Admin and HR Admin can delete training registers.');
    }
    try {
      const docRef = this.resolveDocRef(path, id);
      await deleteDoc(docRef);
      this.invalidateCache(path, id);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
    }
  },

  subscribeToCollection<T>(path: string, constraints: any[], callback: (data: T[]) => void) {
    const colRef = this.resolveColRef(path);
    const q = query(colRef, ...constraints);
    return onSnapshot(q, (snapshot) => {
      callback(snapshot.docs.map(doc => ({ ...(doc.data() as Record<string, any>), id: doc.id } as T)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    });
  },

  async testConnection() {
    try {
      console.log('Testing Firestore connection...');
      await getDocFromServer(doc(db, 'test', 'connection'));
      console.log('Firestore connection successful.');
    } catch (error: any) {
      if (error.message?.includes('the client is offline')) {
        console.error("CRITICAL: Firestore is reporting offline. This usually means the Firebase configuration is incorrect or the database is not provisioned correctly.");
        console.error("Current Config:", {
          projectId: db.app.options.projectId,
          databaseId: (db as any)._databaseId?.database || 'default'
        });
      } else {
        // Ignore other errors like "not found" as the document might not exist
        console.log('Firestore connection test completed (ignoring non-offline errors).');
      }
    }
  },

  async logActivity(
    action: string,
    module: string,
    details: any = {},
    userId?: string,
    userEmail?: string,
    meta?: {
      entityType?: string;
      entityId?: string;
      entityTitle?: string;
      changes?: Array<{ field: string; from?: any; to?: any }>;
      why?: string;
      when?: string;
      idempotencyKey?: string;
    }
  ) {
    try {
      const finalUserId = userId || auth.currentUser?.uid || 'system';
      const finalUserEmail = userEmail || auth.currentUser?.email || 'system@symetricsystems.com';
      const nowMs = Date.now();
      const timestampSecond = Math.floor(nowMs / 1000);
      const nowIso = new Date(nowMs).toISOString();

      const inferredEntityId =
        meta?.entityId ||
        details?.entityId ||
        details?.submissionId ||
        details?.registerId ||
        details?.templateId ||
        details?.assignmentId ||
        details?.id;

      const auditKey = buildAuditKey({
        recordId: inferredEntityId ? String(inferredEntityId) : 'global',
        action,
        userId: finalUserId,
        timestampSecond,
        idempotencyKey: meta?.idempotencyKey
      });
      const eventId = hashAuditKeyToDocId(auditKey);

      if (completedAuditKeys.has(auditKey)) {
        return;
      }

      const existingFlight = inFlightAuditKeys.get(auditKey);
      if (existingFlight) {
        await existingFlight;
        return;
      }

      const writeTask = (async () => {
        const inferredEntityType = inferAuditEntityType({
          entityType: meta?.entityType || details?.entityType,
          module,
          action,
          details
        });

        const inferredEntityTitle =
          meta?.entityTitle ||
          details?.entityTitle ||
          details?.trainingTitle ||
          details?.templateName ||
          details?.name ||
          details?.reportType;

        const sanitizedDetails = sanitizeAuditDetails(details || {});
        const filteredChanges = Array.isArray(meta?.changes)
          ? meta!.changes
              .filter((c) => !AUDIT_STRIPPED_KEYS.has(String(c.field || '').toLowerCase()))
              .map((c) => stripUndefinedDeep(c))
          : undefined;

        const finalWhy = (meta?.why && meta.why.trim()) || inferAuditReason(action, module, sanitizedDetails);
        const finalWhen = (meta?.when && meta.when.trim()) || inferAuditStage(action, module, sanitizedDetails);

        const payload: Record<string, any> = stripUndefinedDeep({
          userId: finalUserId,
          userEmail: finalUserEmail,
          action,
          module,
          timestamp: nowIso,
          when: finalWhen,
          why: finalWhy,
          details: sanitizedDetails,
          auditKey,
          eventId
        });

        if (inferredEntityType) payload.entityType = inferredEntityType;
        if (inferredEntityId) payload.entityId = String(inferredEntityId);
        if (inferredEntityTitle) payload.entityTitle = String(inferredEntityTitle);
        if (filteredChanges && filteredChanges.length > 0) payload.changes = filteredChanges;

        const colRef = this.resolveColRef('auditLogs');

        // 1. Check whether an identical auditKey already exists in the collection
        const existingByKey = await getDocs(query(colRef, where('auditKey', '==', auditKey), limit(1)));
        if (!existingByKey.empty) {
          completedAuditKeys.add(auditKey);
          return;
        }

        // 2. Atomic Firestore transaction on deterministic eventId doc reference
        const auditDocRef = doc(colRef, eventId);
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(auditDocRef);
          if (snap.exists()) {
            return;
          }
          tx.set(auditDocRef, payload);
        });

        if (completedAuditKeys.size >= 500) {
          const oldest = completedAuditKeys.values().next().value;
          if (oldest) completedAuditKeys.delete(oldest);
        }
        completedAuditKeys.add(auditKey);
        this.invalidateCache('auditLogs');
      })();

      inFlightAuditKeys.set(auditKey, writeTask);
      try {
        await writeTask;
      } finally {
        inFlightAuditKeys.delete(auditKey);
      }
    } catch (error) {
      console.error('Failed to log activity:', error);
    }
  },

  /**
   * Optional one-time cleanup utility that removes exact duplicate audit rows
   * (same recordId + action + userId + timestamp rounded to the second) while keeping the earliest one.
   */
  async cleanupDuplicateAuditLogs(): Promise<{ scanned: number; removed: number }> {
    const colRef = this.resolveColRef('auditLogs');
    const snapshot = await getDocs(colRef);
    const docs: Array<Record<string, any> & { ref: any; id: string }> = snapshot.docs
      .map((d): Record<string, any> & { ref: any; id: string } => ({
        ...(d.data() as Record<string, any>),
        ref: d.ref,
        id: d.id
      }))
      .sort((a, b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());

    const seenKeys = new Set<string>();
    const toDelete: Array<typeof docs[number]['ref']> = [];

    for (const entry of docs) {
      const recId = String(
        entry.entityId ||
          entry.details?.entityId ||
          entry.details?.submissionId ||
          entry.details?.registerId ||
          entry.details?.templateId ||
          entry.details?.assignmentId ||
          entry.details?.id ||
          'global'
      )
        .trim()
        .toLowerCase();
      const act = String(entry.action || '').trim().toLowerCase();
      const uid = String(entry.userId || entry.userEmail || 'system').trim().toLowerCase();
      const tsSec = Math.floor(new Date(entry.timestamp || 0).getTime() / 1000);
      const dedupKey = entry.auditKey || `${recId}|${act}|${uid}|${tsSec}`;

      if (seenKeys.has(dedupKey)) {
        toDelete.push(entry.ref);
      } else {
        seenKeys.add(dedupKey);
      }
    }

    for (let i = 0; i < toDelete.length; i += 450) {
      const batch = writeBatch(db);
      for (const ref of toDelete.slice(i, i + 450)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
    this.invalidateCache('auditLogs');
    return { scanned: docs.length, removed: toDelete.length };
  },

  async clearTransactionalData() {
    const collectionsToClear = ['submissions', 'reviews', 'assignments', 'auditLogs', 'notifications', 'mail'];
    
    for (const colName of collectionsToClear) {
      try {
        const colRef = this.resolveColRef(colName);
        const snapshot = await getDocs(colRef);
        for (let i = 0; i < snapshot.docs.length; i += 450) {
          const batch = writeBatch(db);
          for (const d of snapshot.docs.slice(i, i + 450)) {
            batch.delete(d.ref);
          }
          await batch.commit();
        }
        this.invalidateCache(colName);
      } catch (error) {
        console.error(`Failed to clear collection ${colName}:`, error);
      }
    }
  },

  async bootstrapRoles() {
    const envId = environmentService.getEnvironmentId();
    if (bootstrappedRolesEnvs.has(envId)) return;
    try {
      const rolesCol = this.resolveColRef('roles');
      const rolesSnap = await getDocs(query(rolesCol, limit(1)));
      if (rolesSnap.empty) {
        const defaultRoles = [
          {
            id: 'super_admin',
            name: 'Super Admin',
            description: 'Full system access',
            permissions: ['view_dashboard', 'manage_templates', 'manage_assignments', 'evaluate_submissions', 'manage_users', 'manage_departments', 'view_reports', 'view_audit_logs', 'manage_branding', 'view_my_assessments', 'manage_training_registers'],
            isSystem: true
          },
          {
            id: 'hr_admin',
            name: 'HR Admin',
            description: 'Manage assessments and users',
            permissions: ['view_dashboard', 'manage_templates', 'manage_assignments', 'evaluate_submissions', 'manage_users', 'manage_departments', 'view_reports', 'view_my_assessments', 'manage_training_registers'],
            isSystem: true
          },
          {
            id: 'quality_management',
            name: 'Quality Management',
            description: 'Manage assessment templates and assignments',
            permissions: ['view_dashboard', 'manage_templates', 'manage_assignments', 'evaluate_submissions', 'view_reports', 'view_audit_logs', 'view_my_assessments', 'manage_training_registers'],
            isSystem: true
          },
          {
            id: 'reviewer',
            name: 'Reviewer',
            description: 'Evaluate submissions',
            permissions: ['view_dashboard', 'evaluate_submissions', 'view_my_assessments'],
            isSystem: true
          },
          {
            id: 'employee',
            name: 'Employee',
            description: 'Take assessments',
            permissions: ['view_my_assessments'],
            isSystem: true
          }
        ];

        const batch = writeBatch(db);
        const nowIso = new Date().toISOString();
        for (const role of defaultRoles) {
          batch.set(doc(rolesCol, role.id), {
            ...role,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }
        await batch.commit();
        this.invalidateCache('roles');
      }
      bootstrappedRolesEnvs.add(envId);
    } catch (error) {
      console.error('Roles bootstrap failed:', error);
      handleFirestoreError(error, OperationType.LIST, 'roles');
    }
  },

  async bootstrap() {
    const envId = environmentService.getEnvironmentId();
    if (bootstrappedEnvs.has(envId)) return;
    const pending = inFlightBootstraps.get(envId);
    if (pending) return pending;

    const task = (async () => {
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        await this.bootstrapRoles();

        const usersCol = this.resolveColRef('users');
        const templatesCol = this.resolveColRef('templates');
        const brandingDocRef = this.resolveDocRef('settings', 'branding');

        const [usersSnap, templatesSnap, brandingSnap] = await Promise.all([
          getDocs(query(usersCol, limit(1))),
          envId !== 'production' ? getDocs(query(templatesCol, limit(1))) : Promise.resolve(null),
          getDoc(brandingDocRef)
        ]);

        if (usersSnap.empty) {
          let copied = false;
          if (envId !== 'production') {
            try {
              const primaryUsers = await getDocs(collection(db, 'users'));
              if (!primaryUsers.empty) {
                for (let i = 0; i < primaryUsers.docs.length; i += 450) {
                  const batch = writeBatch(db);
                  for (const uDoc of primaryUsers.docs.slice(i, i + 450)) {
                    batch.set(doc(usersCol, uDoc.id), uDoc.data());
                  }
                  await batch.commit();
                }
                copied = true;
              }
            } catch (e) {
              console.warn('Could not copy users from primary collection:', e);
            }
          }

          if (!copied) {
            const adminEmails = ['ganesh@symetricsystems.com', 'ganesh123eee@gmail.com'];
            const batch = writeBatch(db);
            const nowIso = new Date().toISOString();
            for (const email of adminEmails) {
              batch.set(doc(usersCol, email), {
                uid: email,
                email: email,
                displayName: 'Super Admin',
                role: 'super_admin',
                roles: ['super_admin'],
                status: 'active',
                password: 'admin',
                createdAt: nowIso,
                updatedAt: nowIso
              });
            }
            await batch.commit();
          }
          this.invalidateCache('users');
        }

        if (envId !== 'production' && templatesSnap && templatesSnap.empty) {
          try {
            const primaryTemplates = await getDocs(collection(db, 'templates'));
            for (let i = 0; i < primaryTemplates.docs.length; i += 450) {
              const batch = writeBatch(db);
              for (const tDoc of primaryTemplates.docs.slice(i, i + 450)) {
                batch.set(doc(templatesCol, tDoc.id), tDoc.data());
              }
              await batch.commit();
            }
            this.invalidateCache('templates');
          } catch (e) {
            console.warn('Could not copy templates from primary collection:', e);
          }
        }

        if (!brandingSnap.exists()) {
          let initialBranding = {
            appName: 'AssessPro',
            companyName: 'SyMetric Systems',
            logoUrl: '/logo.svg',
            primaryColor: '#0f172a',
            updatedAt: new Date().toISOString()
          };
          try {
            const primaryBranding = await getDoc(doc(db, 'settings', 'branding'));
            if (primaryBranding.exists()) {
              initialBranding = { ...initialBranding, ...primaryBranding.data(), updatedAt: new Date().toISOString() };
            }
          } catch (e) {
            console.warn('Could not copy branding from primary collection:', e);
          }

          await setDoc(brandingDocRef, initialBranding);
          this.invalidateCache('settings', 'branding');
        }

        bootstrappedEnvs.add(envId);
        const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
        console.info(`[Perf] bootstrap(${envId}) completed in ${elapsed}ms`);
      } catch (error) {
        console.error('Bootstrap failed:', error);
        handleFirestoreError(error, OperationType.WRITE, 'users');
      } finally {
        inFlightBootstraps.delete(envId);
      }
    })();

    inFlightBootstraps.set(envId, task);
    return task;
  },

  async resetTransactionData() {
    try {
      const collectionsToClear = [
        'assignments',
        'submissions',
        'reviews',
        'training_registers',
        'notifications',
        'auditLogs'
      ];

      let deletedCount = 0;
      for (const colName of collectionsToClear) {
        const colRef = this.resolveColRef(colName);
        const snap = await getDocs(colRef);
        for (let i = 0; i < snap.docs.length; i += 450) {
          const batch = writeBatch(db);
          const slice = snap.docs.slice(i, i + 450);
          for (const docSnap of slice) {
            batch.delete(doc(colRef, docSnap.id));
            deletedCount++;
          }
          await batch.commit();
        }
        this.invalidateCache(colName);
      }

      return { success: true, deletedCount };
    } catch (error) {
      console.error('Reset transaction data failed:', error);
      handleFirestoreError(error, OperationType.DELETE, 'transactions');
      throw error;
    }
  }
};
