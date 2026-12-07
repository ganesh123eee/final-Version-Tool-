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
  runTransaction
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import { environmentService } from './environmentService';

const inFlightAuditKeys = new Map<string, Promise<void>>();
const completedAuditKeys = new Set<string>();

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
    return 'Mandatory pre-signature inspection: register opened on screen so the signer reviews training details and reference SOP before signing.';
  }
  if (act.includes('document reviewed')) {
    return 'Mandatory compliance step before digital sign-off to verify the training document was read and understood.';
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
  async getDocument<T>(path: string, id: string): Promise<T | null> {
    if (!id) {
      console.error(`getDocument called with missing ID for path: ${path}`);
      return null;
    }
    try {
      const docRef = this.resolveDocRef(path, id);
      const docSnap = await getDoc(docRef);
      return docSnap.exists() ? ({ ...(docSnap.data() as Record<string, any>), id: docSnap.id } as T) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `${path}/${id}`);
      return null;
    }
  },

  async getCollection<T>(path: string, constraints: any[] = []): Promise<T[]> {
    try {
      const colRef = this.resolveColRef(path);
      const q = query(colRef, ...constraints);
      const querySnapshot = await getDocs(q);
      return querySnapshot.docs.map(doc => ({ ...(doc.data() as Record<string, any>), id: doc.id } as T));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
      return [];
    }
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
        return id;
      } else {
        const colRef = this.resolveColRef(path);
        const docRef = await addDoc(colRef, cleanData);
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
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
    }
  },

  async deleteDocument(path: string, id: string): Promise<void> {
    if (!id) {
      console.error(`deleteDocument called with missing ID for path: ${path}`);
      return;
    }
    try {
      const docRef = this.resolveDocRef(path, id);
      await deleteDoc(docRef);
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

    if (toDelete.length > 0) {
      await Promise.all(toDelete.map((ref) => deleteDoc(ref)));
    }
    return { scanned: docs.length, removed: toDelete.length };
  },

  async clearTransactionalData() {
    const collectionsToClear = ['submissions', 'reviews', 'assignments', 'auditLogs', 'notifications', 'mail'];
    
    for (const colName of collectionsToClear) {
      try {
        const colRef = this.resolveColRef(colName);
        const snapshot = await getDocs(colRef);
        console.log(`Clearing ${snapshot.size} documents from ${colRef.path}...`);
        
        const deletePromises = snapshot.docs.map(doc => deleteDoc(doc.ref));
        await Promise.all(deletePromises);
        console.log(`Successfully cleared ${colRef.path}.`);
      } catch (error) {
        console.error(`Failed to clear collection ${colName}:`, error);
        // Don't throw here, try to clear other collections
      }
    }
  },

  async bootstrapRoles() {
    try {
      const rolesCol = this.resolveColRef('roles');
      const rolesSnap = await getDocs(rolesCol);
      if (rolesSnap.empty) {
        console.log(`Bootstrapping default roles for environment ${rolesCol.path}...`);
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

        for (const role of defaultRoles) {
          await setDoc(doc(rolesCol, role.id), {
            ...role,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
        }
        console.log('Roles bootstrap complete.');
      }
    } catch (error) {
      console.error('Roles bootstrap failed:', error);
      handleFirestoreError(error, OperationType.LIST, 'roles');
    }
  },

  async bootstrap() {
    try {
      const envId = environmentService.getEnvironmentId();
      console.log(`Bootstrapping for environment: ${envId}`);

      // Bootstrap roles first
      await this.bootstrapRoles();

      const usersCol = this.resolveColRef('users');
      const usersSnap = await getDocs(query(usersCol, limit(1)));
      if (usersSnap.empty) {
        console.log(`Bootstrapping initial users for environment ${envId}...`);
        
        let copied = false;
        if (envId !== 'production') {
          try {
            const primaryUsers = await getDocs(collection(db, 'users'));
            if (!primaryUsers.empty) {
              for (const uDoc of primaryUsers.docs) {
                await setDoc(doc(usersCol, uDoc.id), uDoc.data());
              }
              copied = true;
              console.log(`Cloned ${primaryUsers.size} users to isolated environment ${envId}`);
            }
          } catch (e) {
            console.warn('Could not copy users from primary collection:', e);
          }
        }

        if (!copied) {
          const adminEmails = ['ganesh@symetricsystems.com', 'ganesh123eee@gmail.com'];
          for (const email of adminEmails) {
            await setDoc(doc(usersCol, email), {
              uid: email,
              email: email,
              displayName: 'Super Admin',
              role: 'super_admin',
              roles: ['super_admin'],
              status: 'active',
              password: 'admin', // Default password
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            });
          }
        }
      }

      // If templates in this environment are empty and we are on an isolated environment, copy default templates
      if (envId !== 'production') {
        const templatesCol = this.resolveColRef('templates');
        const templatesSnap = await getDocs(query(templatesCol, limit(1)));
        if (templatesSnap.empty) {
          try {
            const primaryTemplates = await getDocs(collection(db, 'templates'));
            for (const tDoc of primaryTemplates.docs) {
              await setDoc(doc(templatesCol, tDoc.id), tDoc.data());
            }
            console.log(`Cloned ${primaryTemplates.size} initial templates to isolated environment ${envId}`);
          } catch (e) {
            console.warn('Could not copy templates from primary collection:', e);
          }
        }
      }
      
      // Also bootstrap branding if not already configured for this environment
      const brandingDocRef = this.resolveDocRef('settings', 'branding');
      const brandingSnap = await getDoc(brandingDocRef);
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
      }
      console.log('Bootstrap complete.');
    } catch (error) {
      console.error('Bootstrap failed:', error);
      handleFirestoreError(error, OperationType.WRITE, 'users');
    }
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
        for (const docSnap of snap.docs) {
          await deleteDoc(doc(colRef, docSnap.id));
          deletedCount++;
        }
      }

      return { success: true, deletedCount };
    } catch (error) {
      console.error('Reset transaction data failed:', error);
      handleFirestoreError(error, OperationType.DELETE, 'transactions');
      throw error;
    }
  }
};
