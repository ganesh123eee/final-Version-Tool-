import React, { useState, useEffect, useRef, useMemo, Suspense, lazy } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { 
  ArrowLeft, 
  Save, 
  Send, 
  Download, 
  Plus, 
  Trash2, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  UserCheck, 
  PenTool, 
  FileText, 
  Search, 
  ChevronDown, 
  X, 
  History, 
  FileCheck2, 
  ExternalLink, 
  ShieldAlert, 
  Loader2 
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { firestoreService } from '../services/firestoreService';
import { notificationService } from '../services/notificationService';
import { 
  TrainingRegister, 
  TrainingAttendee, 
  TrainingRegisterOpenRecord,
  TrainingRegisterTemplateConfig, 
  User as UserType,
  Template,
  AuditLog,
  AuditChange
} from '../types';
import {
  MONTH_NAMES_SHORT,
  buildDDMMMYYYY,
  formatDate,
  formatQuestionnaireVersion,
  getDateDropdownParts,
  getDaysInMonth,
  isEndTimeAfterStart,
  normalizeTimeTo24h,
  splitTime24h,
  cn
} from '../lib/utils';
import { trainingRegisterService, DEFAULT_TEMPLATE_CONFIG } from '../services/trainingRegisterService';
import { sanitizeReportBrandName } from '../utils/pdfBranding';
import { buildTrainingRegisterLifecycle } from '../utils/auditLifecycle';
import { startPerfTimer } from '../utils/perfMonitor';
import {
  getCachedAuditLifecycleSummary,
  invalidateAuditLifecycleCache,
  setCachedAuditLifecycleSummary
} from '../utils/auditReportCache';

const LazySignaturePadModal = lazy(() =>
  import('../components/SignaturePadModal').then((m) => ({ default: m.SignaturePadModal }))
);
const LazyAuditLifecyclePanel = lazy(() =>
  import('../components/AuditLifecyclePanel').then((m) => ({ default: m.AuditLifecyclePanel }))
);

const isSafeHttpUrl = (url?: string): boolean => {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const matchesAttendeeUser = (attendee: TrainingAttendee, user?: UserType | null): boolean => {
  if (!user || !attendee) return false;
  const uEmail = user.email?.toLowerCase().trim() || '';
  const aEmail = attendee.email?.toLowerCase().trim() || '';
  const uEmpId = user.employeeId?.toLowerCase().trim() || '';
  const aEmpId = attendee.employeeId?.toLowerCase().trim() || '';
  const uName = user.displayName?.toLowerCase().trim() || '';
  const aName = attendee.traineeName?.toLowerCase().trim() || '';

  if (attendee.userId && (attendee.userId === user.uid || (user.id && attendee.userId === user.id))) return true;
  if (aEmpId) {
    if (aEmpId === user.uid?.toLowerCase().trim() || (user.id && aEmpId === user.id.toLowerCase().trim())) return true;
    if (uEmpId && aEmpId === uEmpId) return true;
  }
  if (uEmail && aEmail && uEmail === aEmail) return true;
  if (!attendee.userId && !aEmpId && !aEmail && uName && aName && uName === aName) return true;
  return false;
};

const matchesTrainerUser = (register: TrainingRegister, user?: UserType | null): boolean => {
  if (!user || !register) return false;
  const uEmail = user.email?.toLowerCase().trim() || '';
  const uName = user.displayName?.toLowerCase().trim() || '';
  if (register.trainerId && (register.trainerId === user.uid || (user.id && register.trainerId === user.id))) return true;
  if (register.trainerEmail && uEmail && register.trainerEmail.toLowerCase().trim() === uEmail) return true;
  if (register.trainerName && uName && register.trainerName.toLowerCase().trim() === uName) return true;
  return false;
};

export default function TrainingRegisterDetail() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user: currentUser, branding, isAdmin, isHR, isQM, hasPermission } = useAuth();

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [users, setUsers] = useState<UserType[]>([]);
  const [allUsersForAudit, setAllUsersForAudit] = useState<UserType[]>([]);
  const [templateConfig, setTemplateConfig] = useState<TrainingRegisterTemplateConfig>(DEFAULT_TEMPLATE_CONFIG);
  const [isCustomTrainer, setIsCustomTrainer] = useState(false);
  const [autoPrompted, setAutoPrompted] = useState(false);

  // Template dropdown and search state
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateSearchTerm, setTemplateSearchTerm] = useState('');
  const [isTemplateDropdownOpen, setIsTemplateDropdownOpen] = useState(false);

  // Role permissions
  const canManageRegister = Boolean(
    isAdmin ||
    isHR ||
    isQM ||
    hasPermission('manage_training_registers')
  );

  // Role restriction for download
  const canDownloadRegister = Boolean(
    isAdmin ||
    isHR ||
    isQM ||
    hasPermission('view_reports') ||
    currentUser?.roles?.some((r) => ['super_admin', 'hr_admin', 'quality_management'].includes(r as any)) ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'hr_admin' ||
    currentUser?.role === 'quality_management'
  );

  // Role restriction for delete - strictly restricted to Super Admin and HR Admin (QA Team excluded)
  const canDeleteRegister = Boolean(
    isAdmin ||
    isHR ||
    currentUser?.roles?.some((r) => r === 'super_admin' || r === 'hr_admin') ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'hr_admin'
  );

  const [accessDenied, setAccessDenied] = useState(false);
  const [initialRegister, setInitialRegister] = useState<TrainingRegister | null>(null);
  const [registerAuditLogs, setRegisterAuditLogs] = useState<AuditLog[]>([]);
  const [docReviewModalOpen, setDocReviewModalOpen] = useState(false);
  const [docConfirming, setDocConfirming] = useState(false);
  const [downloadingCombined, setDownloadingCombined] = useState(false);
  const [exportingAuditPdf, setExportingAuditPdf] = useState(false);
  const [registerOpenedBanner, setRegisterOpenedBanner] = useState<string | null>(null);
  const recordedOpenKeysRef = useRef<Set<string>>(new Set());
  const savingRef = useRef(false);
  const docConfirmingRef = useRef(false);
  const deletingRef = useRef(false);

  // Sync templates list via SWR cache events without opening an onSnapshot listener
  useEffect(() => {
    const refreshTemplates = (e: Event) => {
      const path = (e as CustomEvent)?.detail?.path;
      if (path === 'templates') {
        firestoreService.getCollection<Template>('templates').then((data) => {
          setTemplates(data || []);
        }).catch(() => {});
      }
    };
    window.addEventListener('assesspro:cache-updated', refreshTemplates);
    window.addEventListener('assesspro:cache-invalidated', refreshTemplates);
    return () => {
      window.removeEventListener('assesspro:cache-updated', refreshTemplates);
      window.removeEventListener('assesspro:cache-invalidated', refreshTemplates);
    };
  }, []);

  // Signature modal state
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [activeSignerTarget, setActiveSignerTarget] = useState<{
    type: 'trainer' | 'trainee';
    attendeeIndex?: number;
    signerName: string;
    roleDescription: string;
  } | null>(null);

  // Main Form state
  const [formData, setFormData] = useState<TrainingRegister>({
    id: '',
    trainingTitle: '',
    date: formatDate(new Date()), // strict DD-MMM-YYYY
    modeOfTraining: 'Classroom Training',
    startTime: '16:30',
    endTime: '17:00',
    trainerName: currentUser?.displayName || '',
    trainerId: currentUser?.uid || '',
    trainerEmail: currentUser?.email || '',
    trainerSignatureData: '',
    trainerSignedDate: '',
    trainerDocumentReviewed: false,
    assessmentConducted: 'Yes',
    assessmentComment: '',
    documentTitle: '',
    documentCode: '',
    documentVersion: '',
    documentUrl: '',
    documentFileName: '',
    documentFileData: '',
    documentContent: '',
    requireDocumentReview: false,
    attendees: [],
    workflowStatus: 'draft',
    currentSignerIndex: 0,
    templateDocCode: DEFAULT_TEMPLATE_CONFIG.documentCode,
    templateVersion: DEFAULT_TEMPLATE_CONFIG.version,
    templateEffectiveDate: DEFAULT_TEMPLATE_CONFIG.effectiveDate,
    confidentialText: DEFAULT_TEMPLATE_CONFIG.confidentialText,
    createdAt: new Date().toISOString(),
    createdBy: currentUser?.uid || '',
    createdByName: currentUser?.displayName || '',
    updatedAt: new Date().toISOString()
  });

  // Custom mode state
  const [showCustomModeInput, setShowCustomModeInput] = useState(false);
  const [customModeValue, setCustomModeValue] = useState('');

  // Load register-specific audit trail via indexed entity query
  const loadRegisterAuditLogs = async (registerId: string, options?: { forceRefresh?: boolean }) => {
    if (!registerId) return;
    try {
      const logs = await firestoreService.getAuditLogsForEntity<AuditLog>(registerId, {
        forceRefresh: options?.forceRefresh
      });
      const matched = logs
        .filter((l) => l.entityId === registerId || l.details?.id === registerId || l.details?.registerId === registerId)
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      setRegisterAuditLogs(matched);
    } catch (err) {
      console.error('Failed to load register audit logs:', err);
    }
  };

  // Initial load
  useEffect(() => {
    let active = true;
    const init = async () => {
      const endPerf = startPerfTimer('page', 'TrainingRegisterDetail', { id: id || 'new' });
      try {
        if (isNew && !canManageRegister) {
          setAccessDenied(true);
          setLoading(false);
          endPerf({ accessDenied: true });
          return;
        }

        const [loadedConfig, allUsers, loadedTemplates, doc] = await Promise.all([
          trainingRegisterService.getTemplateConfig(),
          firestoreService.getCollection<UserType>('users'),
          firestoreService.getCollection<Template>('templates'),
          !isNew && id
            ? firestoreService.getDocument<TrainingRegister>('training_registers', id)
            : Promise.resolve(null)
        ]);
        if (!active) return;

        setTemplateConfig(loadedConfig);
        setAllUsersForAudit(allUsers);
        setUsers(allUsers.filter((u) => u.status === 'active'));
        setTemplates(loadedTemplates || []);

        if (!isNew && id) {
          if (doc) {
            const normalizedDate = formatDate(doc.date);
            const normalizedDoc: TrainingRegister = {
              ...doc,
              id: doc.id || id,
              date: normalizedDate !== 'N/A' ? normalizedDate : doc.date,
              startTime: normalizeTimeTo24h(doc.startTime) || '16:30',
              endTime: normalizeTimeTo24h(doc.endTime) || '17:00',
              requireDocumentReview: false
            };
            const isDocTrainer = matchesTrainerUser(normalizedDoc, currentUser);
            const isDocAttendee = (normalizedDoc.attendees || []).some((a) =>
              matchesAttendeeUser(a, currentUser)
            );
            if (!canManageRegister && !isDocTrainer && !isDocAttendee) {
              setAccessDenied(true);
              setLoading(false);
              endPerf({ accessDenied: true });
              return;
            }

            setFormData(normalizedDoc);
            setInitialRegister(normalizedDoc);
            if (doc.trainerName && !allUsers.some((u) => u.uid === doc.trainerId)) {
              setIsCustomTrainer(true);
            }
            // Render register UI immediately; run open-tracking & audit trail fetch in background
            setLoading(false);
            endPerf({ registerId: normalizedDoc.id, attendees: normalizedDoc.attendees?.length || 0 });

            void (async () => {
              let recordedNewOpen = false;
              if (currentUser && normalizedDoc.workflowStatus !== 'draft' && (isDocTrainer || isDocAttendee)) {
                const openKey = `${normalizedDoc.id}:${currentUser.uid}`;
                const existingOpened = Array.isArray(normalizedDoc.openedBy) ? normalizedDoc.openedBy : [];
                const alreadyRecorded = existingOpened.some(
                  (o) =>
                    (o.uid && o.uid === currentUser.uid) ||
                    (o.email && currentUser.email && o.email.toLowerCase().trim() === currentUser.email.toLowerCase().trim())
                );

                if (!alreadyRecorded && !recordedOpenKeysRef.current.has(openKey)) {
                  recordedOpenKeysRef.current.add(openKey);
                  const openRecord: TrainingRegisterOpenRecord = {
                    uid: currentUser.uid,
                    ...(currentUser.employeeId ? { employeeId: currentUser.employeeId } : {}),
                    name: currentUser.displayName || currentUser.email || 'Participant',
                    ...(currentUser.email ? { email: currentUser.email } : {}),
                    role: isDocTrainer ? 'trainer' : 'trainee',
                    openedAt: new Date().toISOString()
                  };
                  const nextOpenedBy = [...existingOpened, openRecord];
                  try {
                    await Promise.all([
                      firestoreService.updateDocument('training_registers', normalizedDoc.id, {
                        openedBy: nextOpenedBy
                      }),
                      firestoreService.logActivity(
                        'Opened Training Register',
                        'Training Registers',
                        {
                          id: normalizedDoc.id,
                          registerId: normalizedDoc.id,
                          title: normalizedDoc.trainingTitle,
                          role: isDocTrainer ? 'Trainer' : 'Attendee',
                          openedAt: openRecord.openedAt
                        },
                        currentUser.uid,
                        currentUser.email,
                        {
                          entityType: 'training_register',
                          entityId: normalizedDoc.id,
                          entityTitle: normalizedDoc.trainingTitle || 'Training Register',
                          when: 'When the Trainer or Attendee opened the Training Register on screen prior to signing',
                          why: 'Mandatory access control check verifying the signer opened and reviewed the Training Register before signing',
                          idempotencyKey: `opened_training_register:${normalizedDoc.id}:${currentUser.uid}`
                        }
                      )
                    ]);
                    recordedNewOpen = true;
                    invalidateAuditLifecycleCache(normalizedDoc.id);
                    if (active) {
                      setFormData((prev) => ({ ...prev, openedBy: nextOpenedBy }));
                      setInitialRegister((prev) => (prev ? { ...prev, openedBy: nextOpenedBy } : prev));
                    }
                  } catch (openErr) {
                    recordedOpenKeysRef.current.delete(openKey);
                    console.error('Failed to record register open event:', openErr);
                  }
                }
              }
              if (active) {
                await loadRegisterAuditLogs(doc.id || id, { forceRefresh: recordedNewOpen });
              }
            })();
          } else {
            toast.error('Training Register not found');
            navigate('/training-registers');
            endPerf({ notFound: true });
          }
        } else {
          // Initialize 10 rows initially as requested!
          const initialAttendees: TrainingAttendee[] = Array.from({ length: 10 }, (_, index) => ({
            id: `row-${Date.now()}-${index + 1}`,
            slNo: index + 1,
            traineeName: '',
            email: '',
            status: 'waiting'
          }));

          setFormData((prev) => ({
            ...prev,
            date: formatDate(new Date()),
            templateDocCode: loadedConfig.documentCode,
            templateVersion: loadedConfig.version,
            templateEffectiveDate: loadedConfig.effectiveDate,
            confidentialText: loadedConfig.confidentialText,
            modeOfTraining: loadedConfig.availableModes[0] || 'Classroom Training',
            requireDocumentReview: false,
            attendees: initialAttendees
          }));
          endPerf({ isNew: true });
        }
      } catch (err) {
        console.error('Failed to initialize training register:', err);
        toast.error('Failed to load training register');
        endPerf({ error: true });
      } finally {
        if (active) setLoading(false);
      }
    };

    init();
    return () => {
      active = false;
    };
  }, [id, isNew, navigate, canManageRegister, currentUser?.uid]);

  // Add attendee row (no limit, one by one)
  const handleAddRow = () => {
    const nextSlNo = formData.attendees.length + 1;
    const newAttendee: TrainingAttendee = {
      id: `row-${Date.now()}-${nextSlNo}`,
      slNo: nextSlNo,
      traineeName: '',
      email: '',
      status: formData.workflowStatus === 'in_progress' ? 'waiting' : 'waiting'
    };
    setFormData((prev) => ({
      ...prev,
      attendees: [...prev.attendees, newAttendee]
    }));
  };

  // Remove attendee row
  const handleRemoveRow = (index: number) => {
    if (formData.workflowStatus !== 'draft') {
      toast.error('Cannot remove attendees once signing workflow has begun');
      return;
    }
    const updated = formData.attendees.filter((_, i) => i !== index);
    // Recalculate slNo
    const renumbered = updated.map((a, i) => ({ ...a, slNo: i + 1 }));
    setFormData((prev) => ({ ...prev, attendees: renumbered }));
  };

  // Trainee field change (supports selecting from registered user dropdown or custom input)
  const handleTraineeSelect = (index: number, selectedUserId: string) => {
    const selectedUser = users.find((u) => u.uid === selectedUserId);
    const updated = [...formData.attendees];
    if (selectedUser) {
      updated[index] = {
        ...updated[index],
        userId: selectedUser.uid,
        employeeId: selectedUser.employeeId || selectedUser.uid,
        traineeName: selectedUser.displayName,
        email: selectedUser.email,
        designation: selectedUser.designation,
        department: selectedUser.departmentId
      };
    } else {
      updated[index] = {
        ...updated[index],
        userId: '',
        employeeId: '',
        traineeName: '',
        email: ''
      };
    }
    setFormData((prev) => ({ ...prev, attendees: updated }));
  };

  const handleTraineeCustomChange = (index: number, field: 'traineeName' | 'email' | 'employeeId', value: string) => {
    const updated = [...formData.attendees];
    updated[index] = {
      ...updated[index],
      [field]: value
    };
    setFormData((prev) => ({ ...prev, attendees: updated }));
  };

  // Helper to accurately resolve Employee ID for display and verification
  const getAttendeeEmployeeId = (attendee: TrainingAttendee) => {
    if (attendee.employeeId && !attendee.employeeId.includes('@') && attendee.employeeId.length < 25) {
      return attendee.employeeId;
    }
    const matchedUser = users.find(
      (u) =>
        u.uid === attendee.employeeId ||
        (attendee.email && u.email?.toLowerCase().trim() === attendee.email.toLowerCase().trim()) ||
        (attendee.traineeName && u.displayName?.toLowerCase().trim() === attendee.traineeName.toLowerCase().trim()) ||
        u.employeeId === attendee.employeeId
    );
    return matchedUser?.employeeId || attendee.employeeId || '—';
  };

  // Trainer dropdown change (select from registered users or custom)
  const handleTrainerSelect = (val: string) => {
    if (val === '__custom__') {
      setIsCustomTrainer(true);
      return;
    }
    setIsCustomTrainer(false);
    const selected = users.find((u) => u.uid === val);
    if (selected) {
      setFormData((prev) => ({
        ...prev,
        trainerId: selected.uid,
        trainerName: selected.displayName,
        trainerEmail: selected.email
      }));
    } else {
      setFormData((prev) => ({
        ...prev,
        trainerId: '',
        trainerName: '',
        trainerEmail: ''
      }));
    }
  };

  // Save register (Draft or In-Progress update)
  const handleSave = async (shouldLaunchWorkflow: boolean = false) => {
    if (saving || savingRef.current) return;
    if (!canManageRegister && !isTrainerSelf) {
      toast.error('Access Denied: Only Training Register Managers or the designated Trainer can edit this register.');
      return;
    }
    if (!formData.trainingTitle.trim()) {
      toast.error('Training Title is required');
      return;
    }
    if (!formData.trainerName.trim()) {
      toast.error('Trainer Name is required');
      return;
    }

    const normalizedStart = normalizeTimeTo24h(formData.startTime);
    const normalizedEnd = normalizeTimeTo24h(formData.endTime);
    if (!normalizedStart || !normalizedEnd || !isEndTimeAfterStart(normalizedStart, normalizedEnd)) {
      toast.error('End Time must be later than Start Time.');
      return;
    }
    const formattedRegisterDate = formatDate(formData.date) !== 'N/A' ? formatDate(formData.date) : formData.date;

    // Auto-link trainer email and ID from registered users if available
    let trainerIdToSave = formData.trainerId;
    let trainerEmailToSave = formData.trainerEmail;
    if (!trainerEmailToSave && formData.trainerName) {
      const match = users.find(
        (u) => u.displayName.toLowerCase().trim() === formData.trainerName.toLowerCase().trim()
      );
      if (match) {
        trainerIdToSave = match.uid;
        trainerEmailToSave = match.email;
      }
    }

    // Filter out completely blank trailing rows if user left them empty
    const validAttendees = formData.attendees.filter((a) => a.traineeName.trim() !== '');
    if (validAttendees.length === 0) {
      toast.error('Please enter at least one trainee in the Attendees List');
      return;
    }

    if (formData.documentUrl && !isSafeHttpUrl(formData.documentUrl)) {
      toast.error('Document URL must be a valid http:// or https:// link.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      let nextStatus = formData.workflowStatus;
      let nextCurrentSignerIndex = formData.currentSignerIndex;
      let preparedAttendees = [...validAttendees];

      // Re-number rows and enrich attendee userId/email from registered users if matched
      preparedAttendees = preparedAttendees.map((a, i) => {
        const matched = users.find(
          (u) =>
            (a.userId && (u.uid === a.userId || u.id === a.userId)) ||
            (a.employeeId && (u.uid === a.employeeId || u.employeeId === a.employeeId)) ||
            (a.email && u.email?.toLowerCase().trim() === a.email.toLowerCase().trim()) ||
            (a.traineeName && u.displayName?.toLowerCase().trim() === a.traineeName.toLowerCase().trim())
        );
        const resolvedUserId = a.userId || matched?.uid || matched?.id || '';
        const resolvedEmployeeId = a.employeeId || matched?.employeeId || matched?.uid || '';
        return {
          ...a,
          slNo: i + 1,
          ...(resolvedUserId ? { userId: resolvedUserId } : {}),
          ...(resolvedEmployeeId ? { employeeId: resolvedEmployeeId } : {}),
          email: (a.email || matched?.email || '').trim()
        };
      });

      if (shouldLaunchWorkflow && formData.workflowStatus === 'draft') {
        nextStatus = 'in_progress';
        nextCurrentSignerIndex = 0;
        // First attendee becomes pending; rest waiting
        preparedAttendees = preparedAttendees.map((a, i) => ({
          ...a,
          status: i === 0 ? 'pending' : 'waiting'
        }));
      }

      const payload: Partial<TrainingRegister> = {
        ...formData,
        date: formattedRegisterDate,
        startTime: normalizedStart,
        endTime: normalizedEnd,
        trainerId: trainerIdToSave,
        trainerEmail: trainerEmailToSave,
        attendees: preparedAttendees,
        workflowStatus: nextStatus,
        currentSignerIndex: nextCurrentSignerIndex,
        updatedAt: new Date().toISOString()
      };

      let docId = formData.id;
      const changes: AuditChange[] = [];
      const firstAtt = preparedAttendees[0];
      const launchNotified =
        shouldLaunchWorkflow && firstAtt
          ? [`${firstAtt.traineeName}${firstAtt.email ? ` (${firstAtt.email})` : ''} — Email & In-App Invitation`]
          : [];
      const registerInvolvedUsers = [
        {
          name: formData.createdByName || currentUser?.displayName || 'Initiator',
          email: currentUser?.email,
          employeeId: currentUser?.employeeId,
          roleInActivity: 'Initiator'
        },
        {
          name: formData.trainerName,
          email: trainerEmailToSave,
          roleInActivity: 'Designated Trainer'
        },
        ...preparedAttendees.map(a => ({
          name: a.traineeName,
          email: a.email,
          employeeId: a.employeeId,
          roleInActivity: 'Trainee'
        }))
      ];

      if (isNew || !docId) {
        // Exclude empty id from initial create payload
        const { id: _unused, ...dataToCreate } = payload;
        docId = await firestoreService.createDocument('training_registers', dataToCreate);
        payload.id = docId;
        await firestoreService.updateDocument('training_registers', docId, { id: docId });

        await firestoreService.logActivity(
          shouldLaunchWorkflow ? 'Created & Started Training Register' : 'Created Training Register Draft',
          'Training Registers',
          {
            id: docId,
            registerId: docId,
            title: formData.trainingTitle,
            attendeesCount: preparedAttendees.length,
            initiatedByUid: currentUser?.uid,
            initiatedByName: currentUser?.displayName,
            initiatedByEmail: currentUser?.email,
            initiatedByEmployeeId: currentUser?.employeeId,
            involvedUsers: registerInvolvedUsers,
            notifiedRecipients: launchNotified,
            nextStepOwner: shouldLaunchWorkflow && firstAtt
              ? `${firstAtt.traineeName}${firstAtt.email ? ` (${firstAtt.email})` : ''}`
              : `${currentUser?.displayName || 'Initiator'}`,
            nextStepAction: shouldLaunchWorkflow && firstAtt
              ? `Review training register and provide digital signature (${firstAtt.traineeName})`
              : 'Review trainees and launch signing workflow'
          },
          currentUser?.uid,
          currentUser?.email,
          {
            entityType: 'training_register',
            entityId: docId,
            entityTitle: formData.trainingTitle || 'Training Register',
            why: shouldLaunchWorkflow
              ? 'Create a new Training Register and launch the sequential trainee-to-trainer signature workflow'
              : 'Save a draft Training Register for configuration before starting the signing workflow'
          }
        );
      } else {
        await firestoreService.updateDocument('training_registers', docId, { ...payload, id: docId });

        if (initialRegister) {
          const trackedFields: { key: keyof TrainingRegister; label: string }[] = [
            { key: 'trainingTitle', label: 'Training Title' },
            { key: 'date', label: 'Date' },
            { key: 'modeOfTraining', label: 'Mode of Training' },
            { key: 'startTime', label: 'Start Time' },
            { key: 'endTime', label: 'End Time' },
            { key: 'trainerName', label: 'Trainer Name' },
            { key: 'assessmentConducted', label: 'Assessment Conducted' },
            { key: 'documentTitle', label: 'Reference Document Title' },
            { key: 'documentCode', label: 'Reference Document Code' },
            { key: 'documentVersion', label: 'Reference Document Version' },
            { key: 'requireDocumentReview', label: 'Mandatory Document Review' },
            { key: 'workflowStatus', label: 'Workflow Status' }
          ];
          trackedFields.forEach(({ key, label }) => {
            const oldVal = initialRegister[key];
            const newVal = payload[key];
            if (oldVal !== newVal) {
              changes.push({ field: label, from: oldVal ?? '—', to: newVal ?? '—' });
            }
          });
          if ((initialRegister.attendees?.length || 0) !== preparedAttendees.length) {
            changes.push({
              field: 'Attendee Count',
              from: initialRegister.attendees?.length || 0,
              to: preparedAttendees.length
            });
          }
        }

        const pendingSigner = preparedAttendees.find(a => a.status === 'pending') || firstAtt;
        await firestoreService.logActivity(
          shouldLaunchWorkflow ? 'Started Signing Workflow' : 'Updated Training Register',
          'Training Registers',
          {
            id: docId,
            registerId: docId,
            title: formData.trainingTitle,
            workflowStatus: nextStatus,
            initiatedByUid: formData.createdBy,
            initiatedByName: formData.createdByName,
            involvedUsers: registerInvolvedUsers,
            notifiedRecipients: launchNotified,
            nextStepOwner:
              nextStatus === 'in_progress' && pendingSigner
                ? `${pendingSigner.traineeName}${pendingSigner.email ? ` (${pendingSigner.email})` : ''}`
                : nextStatus === 'awaiting_trainer'
                ? `Trainer: ${formData.trainerName}${trainerEmailToSave ? ` (${trainerEmailToSave})` : ''}`
                : nextStatus === 'completed'
                ? 'Completed (QA & IT Notified)'
                : `${formData.createdByName || currentUser?.displayName || 'Initiator'}`,
            nextStepAction: shouldLaunchWorkflow
              ? 'Sequential digital signature workflow started'
              : 'Training register record updated'
          },
          currentUser?.uid,
          currentUser?.email,
          {
            entityType: 'training_register',
            entityId: docId,
            entityTitle: formData.trainingTitle || 'Training Register',
            changes: changes.length > 0 ? changes : undefined,
            why: shouldLaunchWorkflow
              ? 'Launch sequential attendance signature workflow and notify the first attendee'
              : 'Update Training Register details or attendee records'
          }
        );
      }

      const updatedRegister = { ...formData, ...payload, id: docId } as TrainingRegister;
      setFormData(updatedRegister);
      setInitialRegister(updatedRegister);
      invalidateAuditLifecycleCache(docId);
      await loadRegisterAuditLogs(docId, { forceRefresh: true });

      // If workflow was initiated, notify Attendee #1 (service resolves UID + email from users collection)
      if (shouldLaunchWorkflow && preparedAttendees[0]) {
        const notifyRes = await trainingRegisterService.notifyAttendeeToSign(updatedRegister, preparedAttendees[0]);
        if (notifyRes.emailSent) {
          toast.success(`Workflow started! Email & notification dispatched to ${preparedAttendees[0].traineeName} (${notifyRes.targetEmail}).`);
        } else {
          toast.warning(`Workflow started & in-app alert created for ${preparedAttendees[0].traineeName}, but email was not delivered${notifyRes.error ? ` (${notifyRes.error})` : ''}.`);
        }
      } else {
        toast.success('Training Register saved successfully');
      }

      if (isNew) {
        navigate(`/training-registers/${docId}`, { replace: true });
      }
    } catch (err) {
      console.error('Error saving training register:', err);
      toast.error('Failed to save training register');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDeleteRegister = async () => {
    if (!formData.id || isDeleting || deletingRef.current) return;
    if (!canDeleteRegister) {
      toast.error('Access Denied: Only Super Admin and HR Admin can delete training registers.');
      return;
    }
    deletingRef.current = true;
    setIsDeleting(true);
    const toastId = toast.loading(`Deleting register "${formData.trainingTitle || 'Training Register'}"...`);
    try {
      await trainingRegisterService.deleteTrainingRegister(formData.id, {
        uid: currentUser?.uid,
        email: currentUser?.email
      });
      await firestoreService.logActivity(
        'Delete Training Register',
        'Training Registers',
        { id: formData.id, title: formData.trainingTitle },
        currentUser?.uid,
        currentUser?.email,
        {
          entityType: 'training_register',
          entityId: formData.id,
          entityTitle: formData.trainingTitle || formData.id,
          why: 'Permanently delete a Training Register record'
        }
      );
      toast.success('Training Register deleted successfully', { id: toastId });
      setShowDeleteModal(false);
      navigate('/training-registers');
    } catch (err: any) {
      console.error('Failed to delete training register:', err);
      toast.error(err?.message || 'Failed to delete training register', { id: toastId });
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  // Helper verifying the Training Register has been opened on screen and recorded
  const ensureRegisterOpenedBeforeSign = async (): Promise<boolean> => {
    if (!formData.id || isNew || formData.workflowStatus === 'draft') {
      toast.error('Please start the signing workflow and open the saved Training Register before signing.');
      return false;
    }
    if (!currentUser) return false;
    const openedList = formData.openedBy || [];
    const userOpened =
      openedList.some(
        (o) =>
          (o.uid && o.uid === currentUser.uid) ||
          (o.email && currentUser.email && o.email.toLowerCase().trim() === currentUser.email.toLowerCase().trim())
      ) || recordedOpenKeysRef.current.has(`${formData.id}:${currentUser.uid}`);

    if (!userOpened) {
      const openRecord: TrainingRegisterOpenRecord = {
        uid: currentUser.uid,
        ...(currentUser.employeeId ? { employeeId: currentUser.employeeId } : {}),
        name: currentUser.displayName || currentUser.email || 'Participant',
        ...(currentUser.email ? { email: currentUser.email } : {}),
        role: matchesTrainerUser(formData, currentUser) ? 'trainer' : 'trainee',
        openedAt: new Date().toISOString()
      };
      const nextOpenedBy = [...openedList, openRecord];
      try {
        await firestoreService.updateDocument('training_registers', formData.id, {
          openedBy: nextOpenedBy
        });
        recordedOpenKeysRef.current.add(`${formData.id}:${currentUser.uid}`);
        setFormData((prev) => ({ ...prev, openedBy: nextOpenedBy }));
      } catch (err) {
        console.error('Failed to record pre-signature register open check:', err);
        toast.error('Could not record pre-signature open verification. Please refresh and try again.');
        return false;
      }
    }
    return true;
  };

  // Open Signature Modal with strict authorization check and register-open check
  const openSignatureModal = async (
    type: 'trainer' | 'trainee',
    attendeeIndex?: number,
    signerName: string = ''
  ) => {
    const isOpened = await ensureRegisterOpenedBeforeSign();
    if (!isOpened) return;

    if (type === 'trainee') {
      const idx = attendeeIndex ?? formData.currentSignerIndex;
      const attendee = formData.attendees[idx];
      if (!attendee) {
        toast.error('Attendee record not found');
        return;
      }

      if (!matchesAttendeeUser(attendee, currentUser)) {
        toast.error(`Permission Denied: Only ${attendee.traineeName || 'the assigned attendee'} can provide their own signature.`);
        return;
      }
    }

    if (type === 'trainer') {
      if (!matchesTrainerUser(formData, currentUser)) {
        toast.error(`Permission Denied: Only the designated trainer (${formData.trainerName}) can sign as Trainer.`);
        return;
      }
    }

    setActiveSignerTarget({
      type,
      attendeeIndex,
      signerName,
      roleDescription:
        type === 'trainer'
          ? 'Trainer Official Verification & Course Completion Sign-off'
          : `Trainee Attendance Sign-off for ${signerName}`
    });
    setSignatureModalOpen(true);
  };

  // Document review upload & confirmation handlers
  const handleDocumentFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 700 * 1024) {
      toast.error('File exceeds 700KB limit for direct register storage. Use an HTTPS document link for larger files.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      setFormData((prev) => ({
        ...prev,
        documentFileName: file.name,
        documentFileData: result
      }));
      toast.success(`Attached "${file.name}" for mandatory document review`);
    };
    reader.onerror = () => {
      toast.error('Failed to read uploaded file');
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmDocumentReview = async () => {
    if (!currentUser || docConfirming || docConfirmingRef.current) return;
    const nowIso = new Date().toISOString();
    const isTrainerAccount = matchesTrainerUser(formData, currentUser);

    let matchedAttendeeUpdated = false;
    const updatedAttendees = formData.attendees.map((a) => {
      if (matchesAttendeeUser(a, currentUser)) {
        matchedAttendeeUpdated = true;
        return {
          ...a,
          documentReviewed: true,
          documentReviewedAt: nowIso
        };
      }
      return a;
    });

    if (!isTrainerAccount && !matchedAttendeeUpdated) {
      toast.error('Only assigned attendees or the designated trainer can confirm document review on this register.');
      return;
    }

    docConfirmingRef.current = true;
    setDocConfirming(true);
    try {
      const nextRegister: TrainingRegister = {
        ...formData,
        attendees: updatedAttendees,
        trainerDocumentReviewed: isTrainerAccount ? true : formData.trainerDocumentReviewed,
        trainerDocumentReviewedAt: isTrainerAccount ? nowIso : formData.trainerDocumentReviewedAt,
        updatedAt: nowIso
      };

      setFormData(nextRegister);
      if (nextRegister.id) {
        await firestoreService.updateDocument('training_registers', nextRegister.id, {
          attendees: updatedAttendees,
          trainerDocumentReviewed: nextRegister.trainerDocumentReviewed,
          trainerDocumentReviewedAt: nextRegister.trainerDocumentReviewedAt,
          updatedAt: nowIso
        });
        await firestoreService.logActivity(
          'Confirmed Document Review',
          'Training Registers',
          {
            id: nextRegister.id,
            registerId: nextRegister.id,
            documentTitle: nextRegister.documentTitle || nextRegister.trainingTitle,
            role: isTrainerAccount ? 'Trainer' : 'Attendee',
            initiatedByUid: nextRegister.createdBy,
            initiatedByName: nextRegister.createdByName,
            involvedUsers: [
              {
                name: currentUser.displayName,
                email: currentUser.email,
                employeeId: currentUser.employeeId,
                roleInActivity: isTrainerAccount ? 'Trainer (Document Reviewer)' : 'Attendee (Document Reviewer)'
              },
              ...(isTrainerAccount
                ? []
                : [{
                    name: nextRegister.trainerName,
                    email: nextRegister.trainerEmail,
                    roleInActivity: 'Designated Trainer'
                  }])
            ],
            nextStepOwner: `${currentUser.displayName} (${currentUser.email})`,
            nextStepAction: 'Digital signature unlocked — provide signature on the register'
          },
          currentUser.uid,
          currentUser.email,
          {
            entityType: 'training_register',
            entityId: nextRegister.id,
            entityTitle: nextRegister.trainingTitle || 'Training Register',
            why: 'Mandatory SOP/Training Material review confirmation completed before capturing digital signature',
            idempotencyKey: `tr_doc_review:${nextRegister.id}:${currentUser.uid}`
          }
        );
        invalidateAuditLifecycleCache(nextRegister.id);
        await loadRegisterAuditLogs(nextRegister.id, { forceRefresh: true });
      }
      setDocReviewModalOpen(false);
      toast.success('Document review confirmed. Digital signature is now unlocked.');
    } catch (err) {
      console.error('Failed to confirm document review:', err);
      toast.error('Failed to record document review confirmation');
    } finally {
      docConfirmingRef.current = false;
      setDocConfirming(false);
    }
  };

  // Handle Signature Save (Sequential logic with strict authorization & mandatory document review)
  const handleSignatureCaptured = async (signatureDataUrl: string, formattedDate: string) => {
    if (!activeSignerTarget) return;
    const isOpened = await ensureRegisterOpenedBeforeSign();
    if (!isOpened) {
      throw new Error('Register open check failed');
    }
    const nowIso = new Date().toISOString();

    if (activeSignerTarget.type === 'trainer') {
      if (!matchesTrainerUser(formData, currentUser)) {
        toast.error('Unauthorized: Only the designated trainer can sign this sign-off.');
        throw new Error('Unauthorized trainer sign-off');
      }

      const updatedRegister: TrainingRegister = {
        ...formData,
        trainerSignatureData: signatureDataUrl,
        trainerSignedDate: formattedDate,
        trainerSignedAt: nowIso,
        workflowStatus: 'completed',
        updatedAt: nowIso
      };

      try {
        await firestoreService.updateDocument('training_registers', updatedRegister.id, {
          trainerSignatureData: signatureDataUrl,
          trainerSignedDate: formattedDate,
          trainerSignedAt: nowIso,
          workflowStatus: 'completed',
          updatedAt: nowIso
        });
      } catch (saveErr) {
        console.error('Failed to save trainer signature to Firestore:', saveErr);
        toast.error('Failed to save trainer signature. Please try again.');
        throw saveErr;
      }

      setFormData(updatedRegister);
      setInitialRegister(updatedRegister);

      const qaAndItNotified = [
        ...(templateConfig.qualityTeamEmails || []).filter(Boolean).map(e => `QA Team (${e}) — Completed Register Email`),
        ...(templateConfig.itTeamEmails || []).filter(Boolean).map(e => `IT Team (${e}) — Completed Register Email`)
      ];

      await firestoreService.logActivity(
        'Completed Training Register (Trainer Sign-off)',
        'Training Registers',
        {
          id: updatedRegister.id,
          registerId: updatedRegister.id,
          trainerName: updatedRegister.trainerName,
          signedDate: formattedDate,
          initiatedByUid: updatedRegister.createdBy,
          initiatedByName: updatedRegister.createdByName,
          involvedUsers: [
            ...(updatedRegister.createdByName ? [{
              name: updatedRegister.createdByName,
              roleInActivity: 'Initiator'
            }] : []),
            {
              name: updatedRegister.trainerName,
              email: updatedRegister.trainerEmail,
              roleInActivity: 'Designated Trainer (Closed Register)'
            },
            ...(updatedRegister.attendees || []).map(a => ({
              name: a.traineeName,
              email: a.email,
              employeeId: a.employeeId,
              roleInActivity: `Trainee (${a.status})`
            })),
            ...(templateConfig.qualityTeamEmails || []).filter(Boolean).map(e => ({
              name: 'Quality Team',
              email: e,
              roleInActivity: 'QA Notified'
            })),
            ...(templateConfig.itTeamEmails || []).filter(Boolean).map(e => ({
              name: 'IT Team',
              email: e,
              roleInActivity: 'IT Notified'
            }))
          ],
          notifiedRecipients: qaAndItNotified,
          nextStepOwner: 'Quality Assurance (QA) & IT Administration',
          nextStepAction: 'Training Register completed, verified & archived for compliance'
        },
        currentUser?.uid,
        currentUser?.email,
        {
          entityType: 'training_register',
          entityId: updatedRegister.id,
          entityTitle: updatedRegister.trainingTitle || 'Training Register',
          changes: [{ field: 'Workflow Status', from: 'awaiting_trainer', to: 'completed' }],
          why: 'Trainer provided final closing sign-off after verifying all attendee signatures and reviewing the training document',
          idempotencyKey: `tr_trainer_sign:${updatedRegister.id}:${currentUser?.uid || updatedRegister.trainerId || 'trainer'}`
        }
      );
      await notificationService.resolveForUserAndRecord({
        userIds: [currentUser?.uid, updatedRegister.trainerId, currentUser?.email],
        relatedRecordId: updatedRegister.id,
        linkPrefix: `/training-registers/${updatedRegister.id}`,
        notificationTypes: ['training_register_trainer_sign'],
        resolvedBy: currentUser?.uid
      });
      invalidateAuditLifecycleCache(updatedRegister.id);
      await loadRegisterAuditLogs(updatedRegister.id, { forceRefresh: true });

      toast.success('Trainer signature saved! Training Register is now COMPLETED.');

      // Notify Quality & IT teams!
      try {
        const qaItRes = await trainingRegisterService.notifyQualityAndIT(updatedRegister, templateConfig);
        if (qaItRes.sentCount > 0 && qaItRes.failedEmails.length === 0) {
          toast.success('Automated emails dispatched to Quality and IT teams.');
        } else if (qaItRes.failedEmails.length > 0) {
          toast.warning(`Register completed, but email failed for: ${qaItRes.failedEmails.join(', ')}`);
        }
      } catch (err) {
        console.error('Error sending QA/IT notifications:', err);
        toast.warning('Register completed, but Quality/IT email dispatch encountered an error.');
      }
      return;
    }

    // Trainee signs
    const idx = activeSignerTarget.attendeeIndex;
    if (idx === undefined || idx === null) return;

    const attendee = formData.attendees[idx];
    if (!matchesAttendeeUser(attendee, currentUser)) {
      toast.error('Unauthorized: Attendees are only allowed to provide their own signature.');
      throw new Error('Unauthorized attendee sign-off');
    }

    const updatedAttendees = [...formData.attendees];
    updatedAttendees[idx] = {
      ...updatedAttendees[idx],
      signatureData: signatureDataUrl,
      signedDate: formattedDate,
      signedAt: nowIso,
      status: 'signed'
    };

    // Sequential check: Find next attendee who needs to sign (skipping any already-signed attendee if reordered)
    const nextIndex = updatedAttendees.findIndex((a, aIdx) => aIdx > idx && a.status !== 'signed');
    let nextStatus = formData.workflowStatus;
    let nextSignerIdx = nextIndex !== -1 ? nextIndex : updatedAttendees.length;

    if (nextIndex !== -1 && nextIndex < updatedAttendees.length) {
      const nextRaw = updatedAttendees[nextIndex];
      const userPool = allUsersForAudit.length > 0 ? allUsersForAudit : users;
      const matchedNext = userPool.find(
        (u) =>
          (nextRaw.userId && (u.uid === nextRaw.userId || u.id === nextRaw.userId)) ||
          (nextRaw.employeeId && (u.uid === nextRaw.employeeId || u.employeeId === nextRaw.employeeId)) ||
          (nextRaw.email && u.email?.toLowerCase().trim() === nextRaw.email.toLowerCase().trim()) ||
          (nextRaw.traineeName && u.displayName?.toLowerCase().trim() === nextRaw.traineeName.toLowerCase().trim())
      );
      updatedAttendees[nextIndex] = {
        ...nextRaw,
        ...(nextRaw.userId || matchedNext?.uid || matchedNext?.id
          ? { userId: nextRaw.userId || matchedNext?.uid || matchedNext?.id }
          : {}),
        ...(nextRaw.employeeId || matchedNext?.employeeId || matchedNext?.uid
          ? { employeeId: nextRaw.employeeId || matchedNext?.employeeId || matchedNext?.uid }
          : {}),
        email: (nextRaw.email || matchedNext?.email || '').trim(),
        status: 'pending'
      };
      nextStatus = 'in_progress';
    } else {
      // All attendees have signed! Transition to 'awaiting_trainer'
      nextStatus = 'awaiting_trainer';
    }

    const updatedRegister: TrainingRegister = {
      ...formData,
      attendees: updatedAttendees,
      workflowStatus: nextStatus,
      currentSignerIndex: nextSignerIdx,
      updatedAt: nowIso
    };

    try {
      await firestoreService.updateDocument('training_registers', updatedRegister.id, {
        attendees: updatedAttendees,
        workflowStatus: nextStatus,
        currentSignerIndex: nextSignerIdx,
        updatedAt: nowIso
      });
    } catch (saveErr) {
      console.error('Failed to save trainee signature to Firestore:', saveErr);
      toast.error('Failed to save signature to server. Please try again.');
      throw saveErr;
    }

    setFormData(updatedRegister);
    setInitialRegister(updatedRegister);

    if (nextIndex !== -1 && nextIndex < updatedAttendees.length) {
      toast.success(`Signature saved & verified for ${updatedAttendees[idx].traineeName}!`);
    } else {
      toast.success('All attendee signatures captured! Awaiting Trainer signature.');
    }

    const nextAttendeeForAudit = nextIndex !== -1 && nextIndex < updatedAttendees.length ? updatedAttendees[nextIndex] : null;
    const signNotifiedRecipients = nextAttendeeForAudit
      ? [`${nextAttendeeForAudit.traineeName}${nextAttendeeForAudit.email ? ` (${nextAttendeeForAudit.email})` : ''} — Email & In-App Notification`]
      : [`Designated Trainer: ${updatedRegister.trainerName}${updatedRegister.trainerEmail ? ` (${updatedRegister.trainerEmail})` : ''} — Email & In-App Notification`];

    await firestoreService.logActivity(
      'Signed Training Register (Trainee)',
      'Training Registers',
      {
        id: updatedRegister.id,
        registerId: updatedRegister.id,
        attendee: attendee.traineeName,
        slNo: attendee.slNo,
        signedDate: formattedDate,
        initiatedByUid: updatedRegister.createdBy,
        initiatedByName: updatedRegister.createdByName,
        involvedUsers: [
          {
            name: attendee.traineeName,
            email: attendee.email,
            employeeId: attendee.employeeId,
            roleInActivity: 'Trainee (Signed)'
          },
          nextAttendeeForAudit
            ? {
                name: nextAttendeeForAudit.traineeName,
                email: nextAttendeeForAudit.email,
                employeeId: nextAttendeeForAudit.employeeId,
                roleInActivity: 'Next Signer (Trainee)'
              }
            : {
                name: updatedRegister.trainerName,
                email: updatedRegister.trainerEmail,
                roleInActivity: 'Next Signer (Designated Trainer)'
              }
        ],
        notifiedRecipients: signNotifiedRecipients,
        nextStepOwner: nextAttendeeForAudit
          ? `${nextAttendeeForAudit.traineeName}${nextAttendeeForAudit.email ? ` (${nextAttendeeForAudit.email})` : ''}`
          : `Designated Trainer: ${updatedRegister.trainerName}${updatedRegister.trainerEmail ? ` (${updatedRegister.trainerEmail})` : ''}`,
        nextStepAction: nextAttendeeForAudit
          ? `Review training register and sign (${nextAttendeeForAudit.traineeName})`
          : 'All trainees signed — Trainer to review training register and provide final closing sign-off'
      },
      currentUser?.uid,
      currentUser?.email,
      {
        entityType: 'training_register',
        entityId: updatedRegister.id,
        entityTitle: updatedRegister.trainingTitle || 'Training Register',
        changes: [
          { field: `${attendee.traineeName} Signature`, from: 'pending', to: 'signed' },
          ...(nextStatus !== formData.workflowStatus ? [{ field: 'Workflow Status', from: formData.workflowStatus, to: nextStatus }] : [])
        ],
        why: 'Attendee opened and reviewed the Training Register, then captured their sequential attendance signature',
        idempotencyKey: `tr_trainee_sign:${updatedRegister.id}:${attendee.id || attendee.slNo}:${attendee.userId || attendee.email || currentUser?.uid || ''}`
      }
    );
    await notificationService.resolveForUserAndRecord({
      userIds: [currentUser?.uid, attendee.userId, attendee.email],
      relatedRecordId: updatedRegister.id,
      linkPrefix: `/training-registers/${updatedRegister.id}`,
      notificationTypes: ['training_register_attendee_sign'],
      resolvedBy: currentUser?.uid
    });
    invalidateAuditLifecycleCache(updatedRegister.id);
    await loadRegisterAuditLogs(updatedRegister.id, { forceRefresh: true });

    // Send notification & email to next attendee or to trainer (non-blocking if SMTP has issues)
    try {
      if (nextIndex !== -1 && nextIndex < updatedAttendees.length) {
        const nextAttendee = updatedAttendees[nextIndex];
        const res = await trainingRegisterService.notifyAttendeeToSign(updatedRegister, nextAttendee);
        if (res.emailSent) {
          toast.info(`Email & notification sent to next attendee: ${nextAttendee.traineeName} (${res.targetEmail})`);
        } else {
          toast.warning(`Next attendee (${nextAttendee.traineeName}) alerted in-app, but email failed${res.error ? `: ${res.error}` : '.'}`);
        }
      } else {
        const res = await trainingRegisterService.notifyTrainerToSign(updatedRegister);
        if (res.emailSent) {
          toast.info(`Email & notification sent to Trainer: ${updatedRegister.trainerName} (${res.targetEmail})`);
        } else {
          toast.warning(`Trainer (${updatedRegister.trainerName}) alerted in-app, but email failed${res.error ? `: ${res.error}` : '.'}`);
        }
      }
    } catch (notifyErr) {
      console.error('Failed dispatching next-signer notification:', notifyErr);
      toast.warning('Signature saved, but next signer email notification could not be sent.');
    }
  };

  // Download PDF - restricted to Admin and Quality Team
  const handleDownloadPDF = async () => {
    if (!canDownloadRegister) {
      toast.error('Access Denied: Training register download is restricted to Admin and Quality Team members.');
      return;
    }
    setDownloading(true);
    try {
      await trainingRegisterService.generateTrainingRegisterPDF(formData, branding);
      if (formData.id && currentUser) {
        await firestoreService.logActivity(
          'Downloaded Training Register PDF',
          'Training Registers',
          { id: formData.id, title: formData.trainingTitle },
          currentUser.uid,
          currentUser.email,
          {
            entityType: 'training_register',
            entityId: formData.id,
            entityTitle: formData.trainingTitle || 'Training Register',
            why: 'Export official Training Register compliance PDF for audit or archival'
          }
        );
        invalidateAuditLifecycleCache(formData.id);
        await loadRegisterAuditLogs(formData.id, { forceRefresh: true });
      }
      toast.success('Training Register PDF downloaded');
    } catch (err) {
      console.error('Error generating PDF:', err);
      toast.error('Failed to generate PDF');
    } finally {
      setDownloading(false);
    }
  };

  const registerLifecycleSummary = useMemo(() => {
    if (isNew || !formData.id) return null;
    const cacheKey = `training_register:${formData.id}`;
    const versionKey = `${formData.updatedAt || ''}:${formData.workflowStatus}:${registerAuditLogs.length}`;
    const cached = getCachedAuditLifecycleSummary(cacheKey, versionKey);
    if (cached) return cached;
    const built = buildTrainingRegisterLifecycle({
      register: formData,
      users: allUsersForAudit.length > 0 ? allUsersForAudit : users,
      logs: registerAuditLogs,
      templateConfig
    });
    setCachedAuditLifecycleSummary(cacheKey, versionKey, built, formData.workflowStatus === 'completed');
    return built;
  }, [isNew, formData, allUsersForAudit, users, registerAuditLogs, templateConfig]);

  const handleDownloadAuditPdf = async () => {
    if (!formData.id) return;
    setExportingAuditPdf(true);
    try {
      const summary =
        registerLifecycleSummary ||
        buildTrainingRegisterLifecycle({
          register: formData,
          users: allUsersForAudit.length > 0 ? allUsersForAudit : users,
          logs: registerAuditLogs,
          templateConfig
        });
      const { generateFinalAuditReportPdf } = await import('../utils/finalAuditReportPdf');
      await generateFinalAuditReportPdf(summary, branding);
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Error generating Final Audit Report PDF:', err);
      toast.error('Failed to generate Final Audit Report PDF');
    } finally {
      setExportingAuditPdf(false);
    }
  };

  const handleDownloadDocumentWithAuditPDF = async () => {
    if (!canDownloadRegister) {
      toast.error('Access Denied: Training register download is restricted to Admin and Quality Team members.');
      return;
    }
    setDownloadingCombined(true);
    try {
      const lifecycleSummary =
        registerLifecycleSummary ||
        buildTrainingRegisterLifecycle({
          register: formData,
          users: allUsersForAudit.length > 0 ? allUsersForAudit : users,
          logs: registerAuditLogs,
          templateConfig
        });
      await trainingRegisterService.generateTrainingRegisterPDF(formData, branding, {
        lifecycleSummary
      });
      if (formData.id && currentUser) {
        await firestoreService.logActivity(
          'Downloaded Training Register with Final Audit Report PDF',
          'Training Registers',
          { id: formData.id, title: formData.trainingTitle },
          currentUser.uid,
          currentUser.email,
          {
            entityType: 'training_register',
            entityId: formData.id,
            entityTitle: formData.trainingTitle || 'Training Register',
            why: 'Export official Training Register PDF combined with Final Audit Report for compliance archival'
          }
        );
        invalidateAuditLifecycleCache(formData.id);
        await loadRegisterAuditLogs(formData.id, { forceRefresh: true });
      }
      toast.success('Document with Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Error generating combined PDF:', err);
      toast.error('Failed to generate Document with Final Audit Report PDF');
    } finally {
      setDownloadingCombined(false);
    }
  };

  // Check if current user is the current eligible signer
  const currentAttendee = formData.attendees[formData.currentSignerIndex];
  const isAttendeeSelf = Boolean(currentAttendee && matchesAttendeeUser(currentAttendee, currentUser));

  // STRICT: Only attendee's OWN account can sign attendee row! Admin/HR cannot sign for attendees.
  const isCurrentSigner =
    formData.workflowStatus === 'in_progress' &&
    currentAttendee?.status === 'pending' &&
    isAttendeeSelf;

  const isTrainerSelf = matchesTrainerUser(formData, currentUser);

  const isTrainerSigner =
    formData.workflowStatus === 'awaiting_trainer' &&
    isTrainerSelf;

  const canEditRegister = Boolean(canManageRegister || isTrainerSelf);
  const currentUserAttendeeRow = formData.attendees.find((a) => matchesAttendeeUser(a, currentUser));
  const currentUserHasReviewedDoc = isTrainerSelf
    ? Boolean(formData.trainerDocumentReviewed)
    : Boolean(currentUserAttendeeRow?.documentReviewed);

  // When landing via notification or email link, require opening & reviewing the register first (do NOT auto-pop signature pad)
  useEffect(() => {
    if (loading || !formData.id || autoPrompted) return;

    const signParam = searchParams.get('sign');
    if (!signParam && !(isCurrentSigner || isTrainerSigner)) return;

    setAutoPrompted(true);
    if (signParam === 'trainee' || signParam === '1' || signParam === 'true') {
      if (isCurrentSigner && currentAttendee) {
        setRegisterOpenedBanner('Please open and review the training register before signing.');
      } else if (formData.workflowStatus === 'in_progress' && !isCurrentSigner) {
        toast.info(
          `Currently awaiting Attendee #${formData.currentSignerIndex + 1}: ${
            currentAttendee?.traineeName || 'Pending'
          }. You will be invited when it is your turn.`
        );
      }
    } else if (signParam === 'trainer') {
      if (isTrainerSigner) {
        setRegisterOpenedBanner('Please open and review the training register before signing.');
      } else if (formData.workflowStatus !== 'awaiting_trainer') {
        toast.info('Training register is not yet ready for trainer sign-off (attendees are still signing).');
      }
    }
  }, [loading, formData.id, formData.workflowStatus, formData.currentSignerIndex, isCurrentSigner, isTrainerSigner, searchParams, autoPrompted, currentAttendee]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-500">Loading Training Register...</p>
        </div>
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-4 bg-white border border-slate-200 rounded-xl p-8 shadow-xs mt-8">
        <div className="w-12 h-12 bg-rose-50 text-rose-600 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
        <p className="text-sm text-slate-500 leading-relaxed">
          You are not authorized to view or manage this Training Register. Only listed trainees, the designated trainer, and authorized training administrators may access it.
        </p>
        <Link
          to="/training-registers"
          className="inline-flex items-center gap-2 h-10 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Training Registers
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-16">
      {/* Top action navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <Link
            to="/training-registers"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-9 sm:w-9 flex items-center justify-center border border-slate-200 bg-white rounded-lg hover:bg-slate-50 transition-colors text-slate-500 hover:text-slate-900 shadow-2xs shrink-0"
            title="Back to Registers List"
            aria-label="Back to Registers List"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 break-words">
                {isNew ? 'New Training Register' : formData.trainingTitle || 'Training Register'}
              </h1>
              <span
                className={cn(
                  'px-2.5 py-0.5 rounded-full text-xs font-medium capitalize border shrink-0',
                  formData.workflowStatus === 'completed'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : formData.workflowStatus === 'in_progress'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : formData.workflowStatus === 'awaiting_trainer'
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                )}
              >
                {formData.workflowStatus.replace('_', ' ')}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums break-words">
              Ref: {formData.templateDocCode} {formData.templateVersion} | Effective: {formData.templateEffectiveDate}
            </p>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          {formData.workflowStatus === 'draft' && canEditRegister && (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 border border-slate-200 bg-white rounded-lg hover:bg-slate-50 text-slate-700 text-sm font-medium transition-colors shadow-2xs disabled:opacity-60"
              >
                <Save className="w-4 h-4" /> Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 text-sm font-medium transition-colors shadow-xs disabled:opacity-60"
              >
                <Send className="w-4 h-4" /> Start Signing Workflow
              </button>
            </>
          )}

          {formData.workflowStatus !== 'draft' && canEditRegister && (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(false)}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 border border-slate-200 bg-white rounded-lg hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors shadow-2xs disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" /> Save Changes
            </button>
          )}

          {/* Delete Register button - strictly restricted to Super Admin and HR Admin */}
          {!isNew && canDeleteRegister && (
            <button
              type="button"
              disabled={saving || downloading || isDeleting}
              onClick={() => setShowDeleteModal(true)}
              className="flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 sm:h-9 px-3 border border-rose-200 bg-white rounded-lg hover:bg-rose-50 text-rose-600 text-xs font-semibold transition-colors disabled:opacity-60"
              title="Delete Register"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </div>
      </div>

      {/* Register Opened Review Banner */}
      {registerOpenedBanner && (
        <div className="bg-indigo-50 border border-indigo-200 text-indigo-900 px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-medium">{registerOpenedBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setRegisterOpenedBanner(null)}
            className="text-indigo-700 hover:text-indigo-950 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:p-1 flex items-center justify-center rounded-md hover:bg-indigo-100/60 shrink-0"
            title="Dismiss"
            aria-label="Dismiss banner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Workflow Status Banner */}
      {formData.workflowStatus === 'in_progress' && (
        <div className="bg-blue-50 border border-blue-200 text-blue-900 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <Clock className="w-5 h-5 text-blue-600 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-xs">
              <p className="font-semibold text-sm text-blue-950">
                Sequential Signing In Progress: Currently Awaiting Attendee #{formData.currentSignerIndex + 1}
              </p>
              <p className="text-blue-800 mt-0.5">
                Only{' '}
                <strong>
                  {formData.attendees[formData.currentSignerIndex]?.traineeName || `Attendee #${formData.currentSignerIndex + 1}`}
                </strong>{' '}
                can sign right now. Once completed, the notification will automatically trigger for the next attendee.
              </p>
            </div>
          </div>
          {isCurrentSigner && (
            <button
              type="button"
              disabled={saving || signatureModalOpen}
              onClick={() =>
                openSignatureModal(
                  'trainee',
                  formData.currentSignerIndex,
                  formData.attendees[formData.currentSignerIndex]?.traineeName || currentUser?.displayName || ''
                )
              }
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg whitespace-nowrap shadow-2xs transition-colors"
            >
              Sign Now (Your Turn)
            </button>
          )}
        </div>
      )}

      {formData.workflowStatus === 'awaiting_trainer' && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <UserCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-xs">
              <p className="font-semibold text-sm text-amber-950">
                All Attendees Signed! Awaiting Trainer Signature.
              </p>
              <p className="text-amber-800 mt-0.5">
                Trainer <strong>{formData.trainerName}</strong> must provide the final sign-off in the header table to verify and complete the register.
              </p>
            </div>
          </div>
          {isTrainerSigner && (
            <button
              type="button"
              disabled={saving || signatureModalOpen}
              onClick={() => openSignatureModal('trainer', undefined, formData.trainerName)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg whitespace-nowrap shadow-2xs transition-colors"
            >
              Sign as Trainer
            </button>
          )}
        </div>
      )}

      {formData.workflowStatus === 'completed' && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-4 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-xs">
              <p className="font-semibold text-sm text-emerald-950">
                Training Register Fully Completed &amp; Verified
              </p>
              <p className="text-emerald-800 mt-0.5">
                All {formData.attendees.length} attendee signatures and the trainer signature have been verified.
                Notifications dispatched to Quality and IT departments.
              </p>
            </div>
          </div>
          {canDownloadRegister && (
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0 w-full lg:w-auto">
              {!isNew && formData.id && (
                <button
                  type="button"
                  disabled={exportingAuditPdf}
                  onClick={handleDownloadAuditPdf}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shadow-2xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-60 shrink-0"
                >
                  {exportingAuditPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />}
                  <span>Final Audit Report PDF</span>
                </button>
              )}
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownloadPDF}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shadow-2xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-60 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Verified PDF</span>
              </button>
              {!isNew && formData.id && (
                <button
                  type="button"
                  disabled={downloadingCombined}
                  onClick={handleDownloadDocumentWithAuditPDF}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shadow-2xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-60 shrink-0"
                >
                  {downloadingCombined ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileCheck2 className="w-3.5 h-3.5" />}
                  <span>Download Document with Final Audit Report</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* THE PAPER SHEET CONTAINER (EXACT MATCH OF IMAGE REFERENCE) */}
      <div className="bg-white border border-slate-300 rounded-xl shadow-md p-4 sm:p-8 md:p-10 space-y-6 sm:space-y-8 print:p-0 print:border-none">
        {/* DOCUMENT HEADER */}
        <div className="flex items-start justify-between border-b border-slate-200 pb-4">
          {/* Company Logo and Company Name top left corner */}
          <div className="flex items-center gap-3.5">
            {branding.logoUrl && (
              <img
                src={branding.logoUrl}
                alt="Company Logo"
                className="h-12 w-auto max-w-[160px] object-contain"
                referrerPolicy="no-referrer"
              />
            )}
            <div className="flex flex-col">
              <span className="font-semibold text-lg text-slate-900 tracking-tight leading-tight">
                {sanitizeReportBrandName(branding.companyName) || 'SyMetric Systems'}
              </span>
            </div>
          </div>
        </div>

        {/* MAIN DOCUMENT TITLE (CENTERED, BOLD, UNDERLINED) */}
        <div className="text-center">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 underline decoration-2 underline-offset-8">
            Training Register
          </h2>
        </div>

        {/* TOP METADATA TABLE (Bordered Box Grid matching paper document) */}
        <div className="border-2 border-slate-800 rounded-lg overflow-hidden text-sm bg-white">
          {/* Row 1: Training Title with Template dropdown selector & search */}
          <div className="grid grid-cols-1 md:grid-cols-4 border-b-2 border-slate-800">
            <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center justify-between">
              <span>Training Title</span>
            </div>
            <div className="p-2 md:col-span-3">
              {formData.workflowStatus === 'draft' ? (
                <div className="space-y-2 relative">
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={formData.trainingTitle}
                      onChange={(e) => setFormData({ ...formData, trainingTitle: e.target.value })}
                      placeholder="Enter training title or select from available templates..."
                      className="flex-1 h-9 px-3 bg-white border border-slate-200 rounded-lg outline-none font-semibold text-slate-900 focus:border-primary focus:ring-2 focus:ring-primary/20 text-sm transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setIsTemplateDropdownOpen(!isTemplateDropdownOpen)}
                      className="h-9 px-3 bg-primary/10 hover:bg-primary/15 text-primary border border-primary/25 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors"
                      title="Browse available assessment templates"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Select Template ({templates.length} available)</span>
                      <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", isTemplateDropdownOpen && "rotate-180")} />
                    </button>
                  </div>

                  {/* Template search dropdown */}
                  {isTemplateDropdownOpen && (
                    <div className="absolute z-20 top-full left-0 right-0 mt-1 border border-slate-200 rounded-xl p-3 bg-white shadow-xl space-y-2.5">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                        <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>Templates Library</span>
                          <span className="px-2 py-0.5 bg-primary/10 text-primary rounded-full text-[11px] font-semibold tabular-nums">
                            {templates.length} templates available
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsTemplateDropdownOpen(false)}
                          className="text-slate-400 hover:text-slate-700 text-xs p-1 rounded-md hover:bg-slate-100"
                          aria-label="Close templates library"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                          <input
                            type="text"
                            value={templateSearchTerm}
                            onChange={(e) => setTemplateSearchTerm(e.target.value)}
                            placeholder="Search template title, skill, or department..."
                            className="w-full h-9 pl-8 pr-3 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                            autoFocus
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {}}
                          className="h-9 px-3 bg-primary text-primary-foreground text-xs font-semibold rounded-lg flex items-center gap-1 shadow-2xs hover:bg-primary/90"
                        >
                          <Search className="w-3 h-3" />
                          Search
                        </button>
                      </div>

                      <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
                        {templates
                          .filter((t) =>
                            !templateSearchTerm ||
                            t.name.toLowerCase().includes(templateSearchTerm.toLowerCase()) ||
                            t.description?.toLowerCase().includes(templateSearchTerm.toLowerCase()) ||
                            t.skillCategory?.toLowerCase().includes(templateSearchTerm.toLowerCase())
                          )
                          .map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                setFormData((prev) => ({
                                  ...prev,
                                  trainingTitle: t.name,
                                  documentTitle: prev.documentTitle || t.name,
                                  documentCode: t.documentCode || prev.documentCode,
                                  documentVersion: t.version || prev.documentVersion
                                }));
                                setIsTemplateDropdownOpen(false);
                                const ver = formatQuestionnaireVersion(t.version);
                                toast.success(`Template selected: "${t.name}"${ver ? ` (${ver})` : ''}`);
                              }}
                              className="w-full text-left p-2.5 hover:bg-slate-50 transition-colors flex items-center justify-between group"
                            >
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <p className="text-xs font-semibold text-slate-900 group-hover:text-primary transition-colors">
                                    {t.name}
                                  </p>
                                  {formatQuestionnaireVersion(t.version) && (
                                    <span className="px-1.5 py-0.5 bg-primary/10 text-primary rounded text-[10px] font-mono font-semibold">
                                      {formatQuestionnaireVersion(t.version)}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 tabular-nums">
                                  {t.skillCategory || 'General'} • {t.questions?.length || 0} Questions • Pass {t.passMark || 80}%
                                </p>
                              </div>
                              <span className="text-[11px] text-primary font-semibold opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pl-2">
                                Apply &rarr;
                              </span>
                            </button>
                          ))}
                        {templates.filter((t) =>
                          !templateSearchTerm ||
                          t.name.toLowerCase().includes(templateSearchTerm.toLowerCase()) ||
                          t.description?.toLowerCase().includes(templateSearchTerm.toLowerCase()) ||
                          t.skillCategory?.toLowerCase().includes(templateSearchTerm.toLowerCase())
                        ).length === 0 && (
                          <div className="p-4 text-center text-xs text-slate-500">
                            No templates found matching "{templateSearchTerm}"
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="font-semibold text-slate-900 px-3 py-1.5 text-sm">{formData.trainingTitle}</p>
              )}
            </div>
          </div>

          {/* Row 2: Date & Mode of Training */}
          <div className="grid grid-cols-1 md:grid-cols-4 border-b-2 border-slate-800">
            {/* Date */}
            <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
              Date
            </div>
            <div className="p-2 md:border-r-2 border-slate-800 flex items-center">
              {formData.workflowStatus === 'draft' ? (() => {
                const { day, monthIndex, year } = getDateDropdownParts(formData.date);
                const maxDays = getDaysInMonth(monthIndex, year);
                const dayOptions = Array.from({ length: maxDays }, (_, idx) => String(idx + 1).padStart(2, '0'));
                const currentYear = new Date().getFullYear();
                const minYear = Math.min(2024, year - 1, currentYear - 1);
                const maxYear = Math.max(2032, year + 2, currentYear + 5);
                const yearOptions = Array.from({ length: maxYear - minYear + 1 }, (_, idx) => minYear + idx);

                return (
                  <div className="w-full space-y-1">
                    <div className="grid grid-cols-3 gap-1.5">
                      <select
                        aria-label="Training Day"
                        value={day}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            date: buildDDMMMYYYY(e.target.value, monthIndex, year)
                          })
                        }
                        className="h-9 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums cursor-pointer"
                      >
                        {dayOptions.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Training Month"
                        value={monthIndex}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            date: buildDDMMMYYYY(day, Number(e.target.value), year)
                          })
                        }
                        className="h-9 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 cursor-pointer"
                      >
                        {MONTH_NAMES_SHORT.map((m, idx) => (
                          <option key={m} value={idx}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Training Year"
                        value={year}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            date: buildDDMMMYYYY(day, monthIndex, Number(e.target.value))
                          })
                        }
                        className="h-9 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums cursor-pointer"
                      >
                        {yearOptions.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="text-[11px] font-mono text-slate-500 px-0.5 tabular-nums">
                      {formatDate(formData.date)}
                    </p>
                  </div>
                );
              })() : (
                <span className="px-3 py-1.5 font-mono font-medium text-slate-900 tabular-nums">
                  {formatDate(formData.date)}
                </span>
              )}
            </div>

            {/* Mode of Training */}
            <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
              Mode of Training
            </div>
            <div className="p-2 flex items-center gap-2">
              {!showCustomModeInput ? (
                <div className="flex-1 flex items-center gap-2">
                  <select
                    disabled={formData.workflowStatus !== 'draft'}
                    value={formData.modeOfTraining}
                    onChange={(e) => {
                      if (e.target.value === '__add_custom__') {
                        setShowCustomModeInput(true);
                      } else {
                        setFormData({ ...formData, modeOfTraining: e.target.value });
                      }
                    }}
                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg outline-none text-xs font-medium text-slate-900 cursor-pointer focus:border-primary focus:ring-2 focus:ring-primary/20"
                  >
                    {templateConfig.availableModes.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                    <option value="__add_custom__">+ Add Custom Training Mode...</option>
                  </select>
                </div>
              ) : (
                <div className="flex-1 flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customModeValue}
                    onChange={(e) => setCustomModeValue(e.target.value)}
                    placeholder="Enter custom training mode..."
                    className="flex-1 h-9 px-2.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (customModeValue.trim()) {
                        setFormData({ ...formData, modeOfTraining: customModeValue.trim() });
                        setShowCustomModeInput(false);
                      }
                    }}
                    className="h-9 px-3 bg-primary text-primary-foreground text-xs font-semibold rounded-lg hover:bg-primary/90"
                  >
                    Use
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCustomModeInput(false)}
                    className="h-9 px-2.5 text-xs text-slate-500 hover:text-slate-900"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Row 3: Start Time & End Time (24-Hour Selectable Dropdowns, no AM/PM) */}
          {(() => {
            const hourOptions = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
            const baseMinuteOptions = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];
            const startParts = splitTime24h(formData.startTime, '16:30');
            const endParts = splitTime24h(formData.endTime, '17:00');
            const startMinuteOptions = baseMinuteOptions.includes(startParts.minute)
              ? baseMinuteOptions
              : [...baseMinuteOptions, startParts.minute].sort();
            const endMinuteOptions = baseMinuteOptions.includes(endParts.minute)
              ? baseMinuteOptions
              : [...baseMinuteOptions, endParts.minute].sort();
            const hasInvalidTimeRange = !isEndTimeAfterStart(
              `${startParts.hour}:${startParts.minute}`,
              `${endParts.hour}:${endParts.minute}`
            );

            return (
              <div className="border-b-2 border-slate-800">
                <div className="grid grid-cols-1 md:grid-cols-4">
                  <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
                    Start Time
                  </div>
                  <div className="p-2 md:border-r-2 border-slate-800 flex items-center">
                    {formData.workflowStatus === 'draft' ? (
                      <div className="flex items-center gap-1.5 w-full">
                        <select
                          aria-label="Start Time Hour"
                          value={startParts.hour}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              startTime: `${e.target.value}:${startParts.minute}`
                            })
                          }
                          className="flex-1 h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums cursor-pointer"
                        >
                          {hourOptions.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <span className="font-mono font-bold text-slate-500">:</span>
                        <select
                          aria-label="Start Time Minute"
                          value={startParts.minute}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              startTime: `${startParts.hour}:${e.target.value}`
                            })
                          }
                          className="flex-1 h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums cursor-pointer"
                        >
                          {startMinuteOptions.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <span className="px-3 py-1.5 font-mono font-medium text-slate-900 tabular-nums">
                        {normalizeTimeTo24h(formData.startTime) || formData.startTime}
                      </span>
                    )}
                  </div>

                  <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
                    End Time
                  </div>
                  <div className="p-2 flex items-center">
                    {formData.workflowStatus === 'draft' ? (
                      <div className="flex items-center gap-1.5 w-full">
                        <select
                          aria-label="End Time Hour"
                          value={endParts.hour}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              endTime: `${e.target.value}:${endParts.minute}`
                            })
                          }
                          className={cn(
                            'flex-1 h-9 px-2.5 bg-white border rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:ring-2 tabular-nums cursor-pointer',
                            hasInvalidTimeRange
                              ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                              : 'border-slate-200 focus:border-primary focus:ring-primary/20'
                          )}
                        >
                          {hourOptions.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <span className="font-mono font-bold text-slate-500">:</span>
                        <select
                          aria-label="End Time Minute"
                          value={endParts.minute}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              endTime: `${endParts.hour}:${e.target.value}`
                            })
                          }
                          className={cn(
                            'flex-1 h-9 px-2.5 bg-white border rounded-lg text-xs font-mono font-medium text-slate-900 outline-none focus:ring-2 tabular-nums cursor-pointer',
                            hasInvalidTimeRange
                              ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                              : 'border-slate-200 focus:border-primary focus:ring-primary/20'
                          )}
                        >
                          {endMinuteOptions.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <span className="px-3 py-1.5 font-mono font-medium text-slate-900 tabular-nums">
                        {normalizeTimeTo24h(formData.endTime) || formData.endTime}
                      </span>
                    )}
                  </div>
                </div>
                {formData.workflowStatus === 'draft' && hasInvalidTimeRange && (
                  <div className="px-3 py-1.5 bg-rose-50 border-t border-rose-200 text-xs font-medium text-rose-700 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>End Time must be later than Start Time.</span>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Row 4: Trainer Name & Signature and Date */}
          <div className="grid grid-cols-1 md:grid-cols-4 border-b-2 border-slate-800">
            {/* Trainer Name */}
            <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
              Trainer Name
            </div>
            <div className="p-2 md:border-r-2 border-slate-800 flex flex-col justify-center gap-1.5">
              {formData.workflowStatus === 'draft' ? (
                <div className="space-y-1.5 w-full">
                  <select
                    value={formData.trainerId || (isCustomTrainer ? '__custom__' : '')}
                    onChange={(e) => handleTrainerSelect(e.target.value)}
                    className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="">Select Trainer from registered users...</option>
                    {users.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.displayName} ({u.email}) {u.designation ? `— ${u.designation}` : ''}
                      </option>
                    ))}
                    <option value="__custom__">+ Enter Custom / External Trainer</option>
                  </select>

                  {(isCustomTrainer || (!formData.trainerId && formData.trainerName)) && (
                    <div className="flex flex-col gap-1.5 pt-1">
                      <input
                        type="text"
                        value={formData.trainerName}
                        onChange={(e) => setFormData({ ...formData, trainerName: e.target.value })}
                        placeholder="Trainer Full Name"
                        className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                      />
                      <input
                        type="email"
                        value={formData.trainerEmail || ''}
                        onChange={(e) => setFormData({ ...formData, trainerEmail: e.target.value })}
                        placeholder="Trainer Email (for sign notification)"
                        className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                  )}

                  {formData.trainerEmail && !isCustomTrainer && (
                    <p className="text-[11px] text-slate-500 px-1 truncate">
                      Email: <span className="font-mono text-slate-800 font-medium">{formData.trainerEmail}</span>
                    </p>
                  )}
                </div>
              ) : (
                <div className="px-1">
                  <p className="font-semibold text-slate-900 text-sm">{formData.trainerName}</p>
                  {formData.trainerEmail && (
                    <p className="text-xs text-slate-500 font-mono">{formData.trainerEmail}</p>
                  )}
                </div>
              )}
            </div>

            {/* Signature and Date */}
            <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
              Signature and Date
            </div>
            <div className="p-2 flex items-center justify-between min-h-[48px]">
              {formData.trainerSignatureData ? (
                <div className="flex items-center gap-3 px-1">
                  <img
                    src={formData.trainerSignatureData}
                    alt="Trainer Signature"
                    className="h-8 max-w-[120px] object-contain border-b border-slate-400"
                  />
                  <span className="font-mono text-xs text-slate-600 font-semibold tabular-nums">
                    {formData.trainerSignedDate || formData.date}
                  </span>
                </div>
              ) : (
                <div className="flex items-center justify-between w-full px-1">
                  <span className="text-xs text-slate-500">
                    {formData.workflowStatus === 'awaiting_trainer'
                      ? 'Ready for Trainer Signature'
                      : 'Pending all attendee signatures'}
                  </span>
                  {formData.workflowStatus === 'awaiting_trainer' && isTrainerSigner && (
                    <button
                      type="button"
                      onClick={() => openSignatureModal('trainer', undefined, formData.trainerName)}
                      className="h-8 px-3 bg-primary text-primary-foreground text-xs font-semibold rounded-lg flex items-center gap-1 hover:bg-primary/90 transition-colors"
                    >
                      <PenTool className="w-3 h-3" /> Sign
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Row 5: Assessment conducted (Yes / No + reason if No) */}
          <div className="grid grid-cols-1 md:grid-cols-4">
            <div className="p-3 font-semibold text-slate-900 bg-slate-50 md:border-r-2 border-slate-800 flex items-center">
              Assessment conducted
            </div>
            <div className="p-2 md:col-span-3 flex flex-wrap items-center gap-4 px-3">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer font-medium text-xs text-slate-800">
                  <input
                    type="radio"
                    name="assessmentConducted"
                    value="Yes"
                    disabled={formData.workflowStatus !== 'draft'}
                    checked={formData.assessmentConducted === 'Yes'}
                    onChange={() => setFormData({ ...formData, assessmentConducted: 'Yes' })}
                    className="accent-primary"
                  />
                  <span>Yes</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-medium text-xs text-slate-800">
                  <input
                    type="radio"
                    name="assessmentConducted"
                    value="No"
                    disabled={formData.workflowStatus !== 'draft'}
                    checked={formData.assessmentConducted === 'No'}
                    onChange={() => setFormData({ ...formData, assessmentConducted: 'No' })}
                    className="accent-primary"
                  />
                  <span>No (If no then comment)</span>
                </label>
              </div>

              {formData.assessmentConducted === 'No' && (
                <div className="flex-1 min-w-[240px]">
                  <input
                    type="text"
                    disabled={formData.workflowStatus !== 'draft'}
                    value={formData.assessmentComment || ''}
                    onChange={(e) => setFormData({ ...formData, assessmentComment: e.target.value })}
                    placeholder="Provide justification or reason why assessment was not conducted..."
                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ATTENDEES LIST SECTION */}
        <div className="space-y-4">
          <div className="text-center pt-2">
            <h3 className="text-xl font-bold tracking-tight text-slate-900 underline decoration-2 underline-offset-6">
              Attendees List
            </h3>
          </div>

          {/* Mobile Stacked Attendee Cards (< md) */}
          <div className="md:hidden space-y-3">
            {formData.attendees.map((attendee, index) => {
              const isOwnSignature = matchesAttendeeUser(attendee, currentUser);
              const matchedSelectUser = users.find((u) => matchesAttendeeUser(attendee, u));
              const isEligibleToSign =
                formData.workflowStatus === 'in_progress' &&
                attendee.status === 'pending' &&
                isOwnSignature;

              return (
                <div
                  key={attendee.id || index}
                  className={cn(
                    'border-2 border-slate-800 rounded-xl p-4 space-y-3 transition-colors',
                    attendee.status === 'pending' ? 'bg-blue-50/40' : attendee.status === 'signed' ? 'bg-emerald-50/20' : 'bg-white'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 bg-slate-900 text-white rounded text-xs font-mono font-semibold tabular-nums">
                        #{String(attendee.slNo).padStart(2, '0')}
                      </span>
                      {formData.workflowStatus !== 'draft' && (
                        <span className="font-mono text-xs font-semibold px-2 py-0.5 bg-slate-100 text-primary border border-slate-200 rounded tabular-nums">
                          {getAttendeeEmployeeId(attendee)}
                        </span>
                      )}
                    </div>
                    {formData.workflowStatus === 'draft' && (
                      <button
                        type="button"
                        onClick={() => handleRemoveRow(index)}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                        title="Remove row"
                        aria-label={`Remove attendee row ${index + 1}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {formData.workflowStatus === 'draft' ? (
                    <div className="space-y-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Employee ID
                        </label>
                        <input
                          type="text"
                          value={attendee.employeeId || ''}
                          onChange={(e) => handleTraineeCustomChange(index, 'employeeId', e.target.value)}
                          placeholder="EMP ID..."
                          className="w-full h-11 px-3 bg-white border border-slate-200 rounded-lg text-base font-mono font-semibold text-primary outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Select Employee
                        </label>
                        <select
                          value={attendee.userId || matchedSelectUser?.uid || ''}
                          onChange={(e) => handleTraineeSelect(index, e.target.value)}
                          className="w-full h-11 px-3 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                        >
                          <option value="">Select registered employee...</option>
                          {users.map((u) => (
                            <option key={u.uid} value={u.uid}>
                              {u.displayName} {u.employeeId ? `[ID: ${u.employeeId}]` : ''} ({u.email})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Or Custom Name
                        </label>
                        <input
                          type="text"
                          value={attendee.traineeName}
                          onChange={(e) => handleTraineeCustomChange(index, 'traineeName', e.target.value)}
                          placeholder="Or enter employee name..."
                          className="w-full h-11 px-3 bg-white border border-slate-200 rounded-lg text-base text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                      {attendee.email && (
                        <p className="text-xs text-slate-500 break-all">
                          Notification Email: <span className="font-mono text-slate-800 font-medium">{attendee.email}</span>
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900 text-sm break-words">{attendee.traineeName}</p>
                      {attendee.email && (
                        <p className="text-xs text-slate-500 font-mono break-all">{attendee.email}</p>
                      )}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">Date and Signature</p>
                    {attendee.status === 'signed' || attendee.signatureData ? (
                      <div className="flex items-center justify-between gap-3 bg-white/80 p-2.5 rounded-lg border border-slate-200">
                        <img
                          src={attendee.signatureData}
                          alt="Signature"
                          className="h-8 max-w-[130px] object-contain border-b border-slate-400"
                        />
                        <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                          {attendee.signedDate || formatDate(attendee.signedAt || formData.date)}
                        </span>
                      </div>
                    ) : attendee.status === 'pending' ? (
                      isEligibleToSign ? (
                        <button
                          type="button"
                          disabled={saving || signatureModalOpen}
                          onClick={() => openSignatureModal('trainee', index, attendee.traineeName)}
                          className="w-full min-h-[44px] px-4 bg-primary hover:bg-primary/90 disabled:opacity-60 text-primary-foreground text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-2xs"
                        >
                          <PenTool className="w-4 h-4" /> Sign (Your Turn)
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-full inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>Awaiting {attendee.traineeName || `Attendee #${attendee.slNo}`}&apos;s Signature</span>
                        </span>
                      )
                    ) : (
                      <span className="text-xs text-slate-400">
                        {formData.workflowStatus === 'draft' ? 'Draft' : 'Waiting Turn'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Attendees Table (>= md) */}
          <div className="hidden md:block border-2 border-slate-800 rounded-lg overflow-x-auto bg-white">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b-2 border-slate-800 text-slate-900">
                  <th className="py-2.5 px-3 font-semibold w-16 text-center border-r-2 border-slate-800">S.No</th>
                  <th className="py-2.5 px-3 font-semibold w-36 text-center border-r-2 border-slate-800">Employee ID</th>
                  <th className="py-2.5 px-4 font-semibold border-r-2 border-slate-800">Trainee Name</th>
                  <th className="py-2.5 px-4 font-semibold text-center w-72">Date and signature</th>
                  {formData.workflowStatus === 'draft' && (
                    <th className="py-2.5 px-3 w-12 text-center font-semibold">Action</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-slate-800">
                {formData.attendees.map((attendee, index) => {
                  const isOwnSignature = matchesAttendeeUser(attendee, currentUser);
                  const matchedSelectUser = users.find((u) => matchesAttendeeUser(attendee, u));

                  // STRICT: Attendees only allow own signature only! No one else can sign on their behalf.
                  const isEligibleToSign =
                    formData.workflowStatus === 'in_progress' &&
                    attendee.status === 'pending' &&
                    isOwnSignature;

                  return (
                    <tr
                      key={attendee.id || index}
                      className={cn(
                        'transition-colors',
                        attendee.status === 'pending' && 'bg-blue-50/40',
                        attendee.status === 'signed' && 'bg-emerald-50/20'
                      )}
                    >
                      {/* S.No */}
                      <td className="py-2.5 px-3 text-center font-semibold text-slate-900 font-mono tabular-nums border-r-2 border-slate-800">
                        {String(attendee.slNo).padStart(2, '0')}
                      </td>

                      {/* Employee ID column */}
                      <td className="py-2 px-3 border-r-2 border-slate-800 text-center">
                        {formData.workflowStatus === 'draft' ? (
                          <input
                            type="text"
                            value={attendee.employeeId || ''}
                            onChange={(e) => handleTraineeCustomChange(index, 'employeeId', e.target.value)}
                            placeholder="EMP ID..."
                            className="w-full h-9 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-semibold text-primary outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-center"
                          />
                        ) : (
                          <span className="font-mono text-xs font-semibold px-2.5 py-1 bg-slate-100 text-primary border border-slate-200 rounded-md inline-block tabular-nums">
                            {getAttendeeEmployeeId(attendee)}
                          </span>
                        )}
                      </td>

                      {/* Trainee Name */}
                      <td className="py-2 px-4 border-r-2 border-slate-800">
                        {formData.workflowStatus === 'draft' ? (
                          <div className="space-y-1.5">
                            <div className="flex flex-col sm:flex-row items-center gap-2">
                              {/* Option 1: Pick from registered users */}
                              <select
                                value={attendee.userId || matchedSelectUser?.uid || ''}
                                onChange={(e) => handleTraineeSelect(index, e.target.value)}
                                className="w-full sm:w-1/2 h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                              >
                                <option value="">Select registered employee...</option>
                                {users.map((u) => (
                                  <option key={u.uid} value={u.uid}>
                                    {u.displayName} {u.employeeId ? `[ID: ${u.employeeId}]` : ''} ({u.email})
                                  </option>
                                ))}
                              </select>

                              {/* Option 2: Or type custom name */}
                              <input
                                type="text"
                                value={attendee.traineeName}
                                onChange={(e) => handleTraineeCustomChange(index, 'traineeName', e.target.value)}
                                placeholder="Or enter employee name..."
                                className="w-full sm:w-1/2 h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                              />
                            </div>
                            {attendee.email && (
                              <p className="text-[11px] text-slate-500 px-0.5">
                                Notification Email: <span className="font-mono text-slate-800 font-medium">{attendee.email}</span>
                              </p>
                            )}
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-slate-900 text-sm">{attendee.traineeName}</p>
                            {attendee.email && (
                              <p className="text-xs text-slate-500 font-mono">{attendee.email}</p>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Date and Signature */}
                      <td className="py-2 px-4 text-center">
                        {attendee.status === 'signed' || attendee.signatureData ? (
                          <div className="flex items-center justify-center gap-3">
                            <img
                              src={attendee.signatureData}
                              alt="Signature"
                              className="h-7 max-w-[110px] object-contain border-b border-slate-400"
                            />
                            <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                              {attendee.signedDate || formatDate(attendee.signedAt || formData.date)}
                            </span>
                          </div>
                        ) : attendee.status === 'pending' ? (
                          <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
                            {isEligibleToSign ? (
                              <button
                                type="button"
                                disabled={saving || signatureModalOpen}
                                onClick={() => openSignatureModal('trainee', index, attendee.traineeName)}
                                className="h-9 px-3.5 bg-primary hover:bg-primary/90 disabled:opacity-60 text-primary-foreground text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 shadow-2xs"
                              >
                                <PenTool className="w-3.5 h-3.5" /> Sign (Your Turn)
                              </button>
                            ) : (
                              <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full inline-flex items-center gap-1.5">
                                <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                Awaiting {attendee.traineeName || `Attendee #${attendee.slNo}`}'s Signature
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {formData.workflowStatus === 'draft' ? 'Draft' : 'Waiting Turn'}
                          </span>
                        )}
                      </td>

                      {/* Remove row in draft mode */}
                      {formData.workflowStatus === 'draft' && (
                        <td className="py-2 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(index)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                            title="Remove row"
                            aria-label={`Remove attendee row ${index + 1}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Plus button to add row (No limit) */}
          {formData.workflowStatus === 'draft' && (
            <div className="flex justify-start">
              <button
                type="button"
                onClick={handleAddRow}
                className="w-full sm:w-auto flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 sm:h-9 px-4 border border-dashed border-primary/50 text-primary hover:bg-primary/5 rounded-lg text-xs font-semibold transition-colors"
              >
                <Plus className="w-4 h-4" /> Add Trainee (Row #{formData.attendees.length + 1})
              </button>
            </div>
          )}
        </div>

        {/* DOCUMENT FOOTER (MATCHING REFERENCE IMAGE: OPS-TRG-REG V1.1.3 | Date: 27-Jul-2026 | Confidential | Page 1 of 1) */}
        <div className="pt-6 border-t-2 border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left text-xs text-slate-500 font-mono tabular-nums">
          <div>
            {formData.templateDocCode || 'OPS-TRG-REG'} {formData.templateVersion || 'V1.1.3'} | Date: {formData.templateEffectiveDate || '27-Jul-2026'}
          </div>
          <div className="font-bold text-slate-900">
            {formData.confidentialText || 'Confidential'}
          </div>
          <div>Page 1 of 1</div>
        </div>
      </div>

      {/* REPORT-WISE FULL LIFECYCLE AUDIT TRAIL */}
      {!isNew && formData.id && registerLifecycleSummary && (
        <Suspense
          fallback={
            <div className="bg-white rounded-xl border border-slate-200 p-5 animate-pulse">
              <div className="h-5 w-64 bg-slate-200 rounded mb-3" />
              <div className="h-24 bg-slate-100 rounded" />
            </div>
          }
        >
          <LazyAuditLifecyclePanel
            summary={registerLifecycleSummary}
            title="Register Audit Trail (Initiation to Closure)"
          />
        </Suspense>
      )}

      {/* Delete confirmation modal */}
      {showDeleteModal && canDeleteRegister && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-register-modal-title"
        >
          <div className="bg-white p-5 sm:p-6 pb-safe rounded-t-2xl sm:rounded-xl shadow-xl border border-slate-200 max-w-sm w-full space-y-4">
            <h3 id="delete-register-modal-title" className="text-base font-semibold text-slate-900">
              Confirm Deletion
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Are you sure you want to delete <strong className="text-slate-900 font-semibold">"{formData.trainingTitle || 'this training register'}"</strong>? This action cannot be undone.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setShowDeleteModal(false)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteRegister}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 text-sm bg-rose-600 text-white font-semibold rounded-lg hover:bg-rose-700 disabled:opacity-50 transition-colors"
              >
                {isDeleting ? 'Deleting...' : 'Delete Register'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Signature Capture Modal */}
      {signatureModalOpen && activeSignerTarget && (
        <Suspense fallback={null}>
          <LazySignaturePadModal
            isOpen={signatureModalOpen}
            onClose={() => {
              setSignatureModalOpen(false);
              setActiveSignerTarget(null);
            }}
            onSave={handleSignatureCaptured}
            title={
              activeSignerTarget.type === 'trainer'
                ? 'Trainer Sign-off & Verification'
                : 'Digital Attendance Signature'
            }
            signerName={activeSignerTarget.signerName}
            roleDescription={activeSignerTarget.roleDescription}
            defaultDate={formData.date}
            requireDocumentReview={false}
            documentTitle={formData.documentTitle || formData.trainingTitle || 'Training Register'}
            documentReviewedConfirmed={true}
            onOpenDocumentReview={() => setDocReviewModalOpen(true)}
          />
        </Suspense>
      )}

      {/* Mandatory Document Review Viewer Modal (z-[60] to layer cleanly above SignaturePadModal) */}
      {docReviewModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-review-modal-title"
        >
          <div className="bg-white w-full max-w-3xl max-h-[92dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded-lg shrink-0">
                  <FileCheck2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="doc-review-modal-title" className="text-base font-semibold text-slate-900 break-words">
                    {formData.documentTitle || formData.trainingTitle || 'Training Document Review'}
                  </h3>
                  <p className="text-xs text-slate-500 font-mono truncate">
                    {formData.documentCode || formData.templateDocCode || 'SOP'}
                    {formatQuestionnaireVersion(formData.documentVersion || formData.templateVersion)
                      ? ` • Version ${formatQuestionnaireVersion(formData.documentVersion || formData.templateVersion)}`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDocReviewModalOpen(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-2 flex items-center justify-center hover:bg-slate-200/60 rounded-lg text-slate-500 hover:text-slate-900 transition-colors shrink-0"
                aria-label="Close document review"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
              {formData.documentFileData && (
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                  {formData.documentFileData.startsWith('data:application/pdf') ? (
                    <iframe
                      src={formData.documentFileData}
                      title={formData.documentFileName || 'Training Document PDF'}
                      className="w-full h-[320px] sm:h-[380px] border-0"
                    />
                  ) : formData.documentFileData.startsWith('data:image/') ? (
                    <img
                      src={formData.documentFileData}
                      alt={formData.documentFileName || 'Training Document Image'}
                      className="max-h-[320px] sm:max-h-[380px] mx-auto object-contain p-2"
                    />
                  ) : null}
                </div>
              )}

              {isSafeHttpUrl(formData.documentUrl) && (
                <div className="p-4 rounded-xl border border-primary/20 bg-primary/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wider text-primary">External SOP / Document Link</p>
                    <p className="text-xs text-slate-600 truncate font-mono mt-0.5">{formData.documentUrl}</p>
                  </div>
                  <a
                    href={formData.documentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-primary text-primary-foreground rounded-lg text-xs font-semibold shrink-0 inline-flex items-center justify-center gap-1.5 hover:bg-primary/90 transition-colors"
                  >
                    <span>Open Reference Document</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Training Content &amp; Compliance Summary
                </p>
                <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {formData.documentContent?.trim() ||
                    `Please verify you have read and understood the SOP/Training material for "${formData.trainingTitle || 'this training session'}" (${formData.documentCode || formData.templateDocCode || 'Ref'} ${formData.documentVersion || formData.templateVersion || ''}) conducted by ${formData.trainerName || 'the designated trainer'}.`}
                </p>
              </div>
            </div>

            <div className="px-4 sm:px-6 py-4 pb-safe border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Confirming records your document review timestamp in the register audit trail.
              </p>
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDocReviewModalOpen(false)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 border border-slate-200 bg-white rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Close
                </button>
                {(isTrainerSelf || currentUserAttendeeRow) && (
                  <button
                    type="button"
                    disabled={docConfirming || currentUserHasReviewedDoc}
                    onClick={handleConfirmDocumentReview}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {currentUserHasReviewedDoc
                        ? 'Document Review Already Confirmed'
                        : docConfirming
                        ? 'Recording...'
                        : 'Confirm I Have Reviewed This Document'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
