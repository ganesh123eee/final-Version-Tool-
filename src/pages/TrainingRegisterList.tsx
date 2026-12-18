import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { Link } from 'react-router-dom';
import { 
  Plus, 
  Search, 
  Filter, 
  Download, 
  Eye, 
  Trash2, 
  CheckCircle2, 
  BookOpen,
  History,
  X,
  Loader2,
  FileText,
  FileCheck2
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { firestoreService } from '../services/firestoreService';
import { AuditLog, TrainingRegister, TrainingRegisterTemplateConfig, User as UserType } from '../types';
import { formatDate, normalizeTimeTo24h, cn } from '../lib/utils';
import { trainingRegisterService } from '../services/trainingRegisterService';
import { buildTrainingRegisterLifecycle, LifecycleReportSummary } from '../utils/auditLifecycle';
import { getCachedAuditLifecycleSummary, setCachedAuditLifecycleSummary } from '../utils/auditReportCache';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';

const LazyAuditLifecyclePanel = lazy(() =>
  import('../components/AuditLifecyclePanel').then((m) => ({ default: m.AuditLifecyclePanel }))
);

export default function TrainingRegisterList() {
  const { user: currentUser, branding, isAdmin, isHR, isQM, hasPermission } = useAuth();
  const [registers, setRegisters] = useState<TrainingRegister[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebouncedValue(searchTerm, 300);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [registerToDelete, setRegisterToDelete] = useState<TrainingRegister | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingAuditId, setDownloadingAuditId] = useState<string | null>(null);
  const [downloadingCombinedId, setDownloadingCombinedId] = useState<string | null>(null);
  const [auditModalSummary, setAuditModalSummary] = useState<LifecycleReportSummary | null>(null);
  const [auditModalRegister, setAuditModalRegister] = useState<TrainingRegister | null>(null);
  const [auditModalLoadingId, setAuditModalLoadingId] = useState<string | null>(null);

  const canManageRegisters = Boolean(
    isAdmin ||
    isHR ||
    isQM ||
    hasPermission('manage_training_registers') ||
    currentUser?.roles?.some((r) => ['super_admin', 'hr_admin', 'quality_management'].includes(r as any)) ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'hr_admin' ||
    currentUser?.role === 'quality_management'
  );

  const canDownloadRegister = canManageRegisters;
  const canDeleteRegister = Boolean(
    isAdmin ||
    isHR ||
    currentUser?.roles?.some((r) => r === 'super_admin' || r === 'hr_admin') ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'hr_admin'
  );

  const loadRegisters = async (forceRefresh = false) => {
    const endTimer = startPerfTimer('page', 'TrainingRegisterList');
    try {
      const data = await firestoreService.getCollection<TrainingRegister>(
        'training_registers',
        forceRefresh ? [] : [],
        forceRefresh ? { forceRefresh: true } : undefined
      );
      const mapped = data.map((item) => ({
        ...item,
        id: item.id || (item as any)._id || ''
      }));
      setRegisters(
        mapped.sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        )
      );
      endTimer({ count: mapped.length });
    } catch (err) {
      console.error('Failed to load training registers:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRegisters();
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.path === 'training_registers') {
        void loadRegisters();
      }
    };
    window.addEventListener('assesspro:cache-updated', onUpdated);
    return () => window.removeEventListener('assesspro:cache-updated', onUpdated);
  }, []);

  const handleDelete = async (reg: TrainingRegister) => {
    if (!canDeleteRegister) {
      toast.error('Access Denied: Only Super Admin and HR Admin can delete training registers.');
      return;
    }

    if (!reg || !reg.id) {
      toast.error('Unable to delete: Register ID is missing');
      return;
    }

    setIsDeleting(true);
    const toastId = toast.loading(`Deleting register "${reg.trainingTitle || 'Training Register'}"...`);

    try {
      await trainingRegisterService.deleteTrainingRegister(reg.id, {
        uid: currentUser?.uid,
        email: currentUser?.email
      });
      await firestoreService.logActivity(
        'Delete Training Register',
        'Training Registers',
        { id: reg.id, title: reg.trainingTitle },
        currentUser?.uid,
        currentUser?.email,
        {
          entityType: 'training_register',
          entityId: reg.id,
          entityTitle: reg.trainingTitle,
          why: 'Delete obsolete or duplicate Training Register record'
        }
      );
      toast.success('Training Register deleted successfully', { id: toastId });
      setRegisterToDelete(null);
      setRegisters((prev) => prev.filter((item) => item.id !== reg.id));
    } catch (err: any) {
      console.error('Failed to delete register:', err);
      toast.error(err?.message || 'Failed to delete training register', { id: toastId });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDownload = async (register: TrainingRegister) => {
    if (!canDownloadRegister) {
      toast.error('Access Denied: Training register download is restricted to Admin and Quality Team members.');
      return;
    }
    setDownloadingId(register.id);
    try {
      await trainingRegisterService.generateTrainingRegisterPDF(register, branding);
      toast.success('Downloaded Training Register PDF');
    } catch (err) {
      console.error('Failed to download PDF:', err);
      toast.error('Failed to generate PDF');
    } finally {
      setDownloadingId(null);
    }
  };

  const fetchRegisterLifecycleSummary = async (register: TrainingRegister): Promise<LifecycleReportSummary> => {
    const versionKey = `${register.updatedAt || ''}|${register.workflowStatus}|${(register.attendees || []).filter(a => a.status === 'signed').length}`;
    const cached = getCachedAuditLifecycleSummary(`reg:${register.id}`, versionKey);
    if (cached) return cached;

    const [allUsers, logs, tmplCfg] = await Promise.all([
      firestoreService.getCollection<UserType>('users'),
      firestoreService.getAuditLogsForEntity<AuditLog>(register.id),
      trainingRegisterService.getTemplateConfig().catch(() => null)
    ]);
    const summary = buildTrainingRegisterLifecycle({
      register,
      users: allUsers,
      logs,
      templateConfig: tmplCfg as TrainingRegisterTemplateConfig | null
    });
    setCachedAuditLifecycleSummary(`reg:${register.id}`, versionKey, summary, register.workflowStatus === 'completed');
    return summary;
  };

  const handleOpenAuditTrail = async (register: TrainingRegister) => {
    if (!register?.id) return;
    setAuditModalLoadingId(register.id);
    try {
      const summary = await fetchRegisterLifecycleSummary(register);
      setAuditModalRegister(register);
      setAuditModalSummary(summary);
    } catch (err) {
      console.error('Failed to load register audit trail:', err);
      toast.error('Failed to load register audit trail');
    } finally {
      setAuditModalLoadingId(null);
    }
  };

  const handleDownloadAuditPdf = async (register: TrainingRegister) => {
    if (!register?.id) return;
    setDownloadingAuditId(register.id);
    try {
      const [summary, { generateFinalAuditReportPdf }] = await Promise.all([
        fetchRegisterLifecycleSummary(register),
        import('../utils/finalAuditReportPdf')
      ]);
      await generateFinalAuditReportPdf(summary, branding);
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to download Final Audit Report PDF:', err);
      toast.error('Failed to generate Final Audit Report PDF');
    } finally {
      setDownloadingAuditId(null);
    }
  };

  const handleDownloadWithAudit = async (register: TrainingRegister) => {
    if (!canDownloadRegister) {
      toast.error('Access Denied: Training register download is restricted to Admin and Quality Team members.');
      return;
    }
    setDownloadingCombinedId(register.id);
    try {
      const lifecycleSummary = await fetchRegisterLifecycleSummary(register);
      await trainingRegisterService.generateTrainingRegisterPDF(register, branding, {
        lifecycleSummary
      });
      await firestoreService.logActivity(
        'Downloaded Training Register with Final Audit Report PDF',
        'Training Registers',
        { id: register.id, title: register.trainingTitle },
        currentUser?.uid,
        currentUser?.email,
        {
          entityType: 'training_register',
          entityId: register.id,
          entityTitle: register.trainingTitle || 'Training Register',
          why: 'Export Training Register PDF combined with Final Audit Report'
        }
      ).catch(() => {});
      toast.success('Document with Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to download combined PDF:', err);
      toast.error('Failed to generate Document with Final Audit Report PDF');
    } finally {
      setDownloadingCombinedId(null);
    }
  };

  const visibleRegisters = useMemo(() => registers.filter((r) => {
    if (canManageRegisters) return true;
    if (!currentUser) return false;
    const uEmail = currentUser.email?.toLowerCase().trim();
    const uName = currentUser.displayName?.toLowerCase().trim();
    const uEmpId = currentUser.employeeId?.toLowerCase().trim();
    const isTrainer =
      (r.trainerId && (r.trainerId === currentUser.uid || (currentUser.id && r.trainerId === currentUser.id))) ||
      (r.trainerEmail && uEmail && r.trainerEmail.toLowerCase().trim() === uEmail) ||
      (r.trainerName && uName && r.trainerName.toLowerCase().trim() === uName);
    const isAttendee = (r.attendees || []).some(
      (a) =>
        (a.userId && (a.userId === currentUser.uid || (currentUser.id && a.userId === currentUser.id))) ||
        (a.employeeId && (
          a.employeeId === currentUser.uid ||
          (currentUser.id && a.employeeId === currentUser.id) ||
          (uEmpId && a.employeeId.toLowerCase().trim() === uEmpId)
        )) ||
        (a.email && uEmail && a.email.toLowerCase().trim() === uEmail)
    );
    return isTrainer || isAttendee;
  }), [registers, canManageRegisters, currentUser]);

  const filteredRegisters = useMemo(() => {
    const term = debouncedSearchTerm.toLowerCase();
    return visibleRegisters.filter((r) => {
      const matchesSearch =
        !term ||
        r.trainingTitle?.toLowerCase().includes(term) ||
        r.trainerName?.toLowerCase().includes(term) ||
        formatDate(r.date).toLowerCase().includes(term) ||
        r.date?.toLowerCase().includes(term);

      const matchesStatus = statusFilter === 'all' || r.workflowStatus === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [visibleRegisters, debouncedSearchTerm, statusFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchTerm, statusFilter]);

  const paginatedRegisters = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRegisters.slice(start, start + pageSize);
  }, [filteredRegisters, currentPage, pageSize]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Training Registers</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage SOP attendance registers, monitor sequential signatures, and download verified compliance records.
          </p>
        </div>
        {canManageRegisters && (
          <div className="flex items-center gap-3 w-full sm:w-auto">
            <Link
              to="/training-registers/new"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-[44px] sm:min-h-0 sm:h-10 bg-primary text-primary-foreground rounded-lg font-medium hover:bg-primary/90 transition-colors shadow-2xs text-sm"
            >
              <Plus className="w-4 h-4" />
              <span>New Training Register</span>
            </Link>
          </div>
        )}
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search training registers"
            placeholder="Search by training title, trainer, date..."
            className="w-full h-11 sm:h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 transition-all"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          <select
            aria-label="Filter by workflow status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 cursor-pointer"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="in_progress">In Progress (Signing)</option>
            <option value="awaiting_trainer">Awaiting Trainer</option>
            <option value="completed">Completed</option>
          </select>
        </div>
      </div>

      {/* Registers List Table */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 space-y-3 animate-pulse">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-12 bg-slate-100 rounded-lg" />
          ))}
        </div>
      ) : filteredRegisters.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-12 text-center space-y-4 shadow-xs">
          <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-200 text-slate-400 flex items-center justify-center mx-auto">
            <BookOpen className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-semibold text-base text-slate-900">No Training Registers Found</h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto mt-1">
              {searchTerm || statusFilter !== 'all'
                ? 'No registers match your search criteria.'
                : 'Create your first digital training register session with attendance tracking and digital signatures.'}
            </p>
          </div>
          {canManageRegisters && (
            <Link
              to="/training-registers/new"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-[44px] sm:min-h-0 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
            >
              <Plus className="w-4 h-4" /> Create Training Register
            </Link>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          {/* Mobile Stacked Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-100">
            {paginatedRegisters.map((reg) => {
              const signedCount = (reg.attendees || []).filter((a) => a.status === 'signed' || a.signatureData).length;
              const totalAttendees = (reg.attendees || []).length;
              const isCompleted = reg.workflowStatus === 'completed';

              const uEmail = currentUser?.email?.toLowerCase().trim() || '';
              const uName = currentUser?.displayName?.toLowerCase().trim() || '';
              const uEmpId = currentUser?.employeeId?.toLowerCase().trim() || '';
              const curAtt = (reg.attendees || [])[reg.currentSignerIndex];
              const isMyAttendeeTurn =
                reg.workflowStatus === 'in_progress' &&
                curAtt?.status === 'pending' &&
                Boolean(
                  currentUser && (
                    (curAtt.userId && (curAtt.userId === currentUser.uid || (currentUser.id && curAtt.userId === currentUser.id))) ||
                    (curAtt.employeeId && (
                      curAtt.employeeId === currentUser.uid ||
                      (currentUser.id && curAtt.employeeId === currentUser.id) ||
                      (uEmpId && curAtt.employeeId.toLowerCase().trim() === uEmpId)
                    )) ||
                    (curAtt.email && uEmail && curAtt.email.toLowerCase().trim() === uEmail)
                  )
                );
              const isMyTrainerTurn =
                reg.workflowStatus === 'awaiting_trainer' &&
                Boolean(
                  currentUser && (
                    (reg.trainerId && (reg.trainerId === currentUser.uid || (currentUser.id && reg.trainerId === currentUser.id))) ||
                    (reg.trainerEmail && uEmail && reg.trainerEmail.toLowerCase().trim() === uEmail) ||
                    (reg.trainerName && uName && reg.trainerName.toLowerCase().trim() === uName)
                  )
                );
              const needsMySignature = isMyAttendeeTurn || isMyTrainerTurn;

              return (
                <div key={reg.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/training-registers/${reg.id}`}
                        className="text-sm font-semibold text-slate-900 hover:text-primary break-words"
                      >
                        {reg.trainingTitle || 'Untitled Register'}
                      </Link>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">
                        {reg.templateDocCode} {reg.templateVersion}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border shrink-0',
                        isCompleted
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : reg.workflowStatus === 'in_progress'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : reg.workflowStatus === 'awaiting_trainer'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      )}
                    >
                      {reg.workflowStatus.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="bg-slate-50/80 border border-slate-200/70 rounded-lg p-3 grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Date &amp; Time</p>
                      <p className="font-mono font-semibold text-slate-800 tabular-nums mt-0.5">{formatDate(reg.date)}</p>
                      <p className="text-slate-500 tabular-nums">
                        {normalizeTimeTo24h(reg.startTime) || reg.startTime} - {normalizeTimeTo24h(reg.endTime) || reg.endTime}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Trainer</p>
                      <p className="font-medium text-slate-800 truncate mt-0.5">{reg.trainerName}</p>
                      {reg.trainerSignatureData ? (
                        <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1 mt-0.5">
                          <CheckCircle2 className="w-3 h-3" /> Signed
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500 mt-0.5 inline-block">{reg.modeOfTraining}</span>
                      )}
                    </div>
                    <div className="col-span-2 pt-2 border-t border-slate-200/70 flex items-center justify-between gap-3">
                      <span className="text-slate-500 font-medium">Attendees Signed</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-800 tabular-nums">
                          {signedCount} / {totalAttendees}
                        </span>
                        <div className="w-24 bg-slate-200 rounded-full h-1.5 overflow-hidden">
                          <div
                            className="bg-primary h-full rounded-full transition-all"
                            style={{ width: totalAttendees ? `${(signedCount / totalAttendees) * 100}%` : '0%' }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/training-registers/${reg.id}`}
                      className={cn(
                        'flex-1 min-w-[130px] min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 border rounded-lg transition-colors text-xs font-semibold',
                        needsMySignature
                          ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                          : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                      )}
                    >
                      <Eye className={cn('w-4 h-4', needsMySignature ? 'text-primary-foreground' : 'text-primary')} />
                      <span>{needsMySignature ? 'Open & Sign' : 'View'}</span>
                    </Link>
                    <button
                      type="button"
                      disabled={auditModalLoadingId === reg.id}
                      onClick={() => handleOpenAuditTrail(reg)}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center border border-sky-200 bg-sky-50/50 rounded-lg hover:bg-sky-50 text-sky-700 transition-colors disabled:opacity-50"
                      aria-label={`View audit trail for ${reg.trainingTitle || 'training register'}`}
                    >
                      {auditModalLoadingId === reg.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <History className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      disabled={downloadingAuditId === reg.id}
                      onClick={() => handleDownloadAuditPdf(reg)}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center border border-sky-200 bg-sky-50/50 rounded-lg hover:bg-sky-50 text-sky-700 transition-colors disabled:opacity-50"
                      aria-label={`Download Final Audit Report PDF for ${reg.trainingTitle || 'training register'}`}
                    >
                      {downloadingAuditId === reg.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                    </button>
                    {canDownloadRegister && (
                      <>
                        <button
                          type="button"
                          disabled={downloadingId === reg.id}
                          onClick={() => handleDownload(reg)}
                          className={cn(
                            'min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg transition-colors border',
                            isCompleted
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-600'
                          )}
                          aria-label={`Download PDF for ${reg.trainingTitle || 'training register'}`}
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={downloadingCombinedId === reg.id}
                          onClick={() => handleDownloadWithAudit(reg)}
                          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg transition-colors border bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100 disabled:opacity-50"
                          aria-label={`Download document with Final Audit Report PDF for ${reg.trainingTitle || 'training register'}`}
                        >
                          {downloadingCombinedId === reg.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
                        </button>
                      </>
                    )}
                    {canDeleteRegister && (
                      <button
                        type="button"
                        onClick={() => setRegisterToDelete(reg)}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center border border-slate-200 bg-white rounded-lg hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 transition-colors"
                        aria-label={`Delete ${reg.trainingTitle || 'training register'}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="hidden md:block overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                <tr>
                  <th className="py-3.5 px-4">Training Title</th>
                  <th className="py-3.5 px-4">Date &amp; Time</th>
                  <th className="py-3.5 px-4">Mode</th>
                  <th className="py-3.5 px-4">Trainer</th>
                  <th className="py-3.5 px-4">Attendees Signed</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedRegisters.map((reg) => {
                  const signedCount = (reg.attendees || []).filter((a) => a.status === 'signed' || a.signatureData).length;
                  const totalAttendees = (reg.attendees || []).length;
                  const isCompleted = reg.workflowStatus === 'completed';

                  return (
                    <tr key={reg.id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Title */}
                      <td className="py-3.5 px-4 font-semibold text-slate-900">
                        <Link
                          to={`/training-registers/${reg.id}`}
                          className="hover:text-primary hover:underline"
                        >
                          {reg.trainingTitle || 'Untitled Register'}
                        </Link>
                        <span className="block text-xs font-normal text-slate-500 mt-0.5 font-mono">
                          {reg.templateDocCode} {reg.templateVersion}
                        </span>
                      </td>

                      {/* Date & Time */}
                      <td className="py-3.5 px-4">
                        <span className="font-mono text-xs font-semibold text-slate-800 block tabular-nums">{formatDate(reg.date)}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {normalizeTimeTo24h(reg.startTime) || reg.startTime} - {normalizeTimeTo24h(reg.endTime) || reg.endTime}
                        </span>
                      </td>

                      {/* Mode */}
                      <td className="py-3.5 px-4">
                        <span className="px-2.5 py-1 bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-xs font-medium">
                          {reg.modeOfTraining}
                        </span>
                      </td>

                      {/* Trainer */}
                      <td className="py-3.5 px-4 font-medium text-slate-800">
                        {reg.trainerName}
                        {reg.trainerSignatureData && (
                          <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1 mt-0.5">
                            <CheckCircle2 className="w-3 h-3" /> Signed
                          </span>
                        )}
                      </td>

                      {/* Attendees Signatures */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                            {signedCount} / {totalAttendees}
                          </span>
                          <div className="w-20 bg-slate-100 rounded-full h-1.5 overflow-hidden">
                            <div
                              className="bg-primary h-full rounded-full transition-all"
                              style={{
                                width: totalAttendees ? `${(signedCount / totalAttendees) * 100}%` : '0%'
                              }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <span
                          className={cn(
                            'px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider border inline-block',
                            isCompleted
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : reg.workflowStatus === 'in_progress'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : reg.workflowStatus === 'awaiting_trainer'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          )}
                        >
                          {reg.workflowStatus.replace('_', ' ')}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* View / Open & Sign button */}
                          {(() => {
                            const uEmail = currentUser?.email?.toLowerCase().trim() || '';
                            const uName = currentUser?.displayName?.toLowerCase().trim() || '';
                            const uEmpId = currentUser?.employeeId?.toLowerCase().trim() || '';
                            const curAtt = (reg.attendees || [])[reg.currentSignerIndex];
                            const isMyAttendeeTurn =
                              reg.workflowStatus === 'in_progress' &&
                              curAtt?.status === 'pending' &&
                              Boolean(
                                currentUser && (
                                  (curAtt.userId && (curAtt.userId === currentUser.uid || (currentUser.id && curAtt.userId === currentUser.id))) ||
                                  (curAtt.employeeId && (
                                    curAtt.employeeId === currentUser.uid ||
                                    (currentUser.id && curAtt.employeeId === currentUser.id) ||
                                    (uEmpId && curAtt.employeeId.toLowerCase().trim() === uEmpId)
                                  )) ||
                                  (curAtt.email && uEmail && curAtt.email.toLowerCase().trim() === uEmail)
                                )
                              );
                            const isMyTrainerTurn =
                              reg.workflowStatus === 'awaiting_trainer' &&
                              Boolean(
                                currentUser && (
                                  (reg.trainerId && (reg.trainerId === currentUser.uid || (currentUser.id && reg.trainerId === currentUser.id))) ||
                                  (reg.trainerEmail && uEmail && reg.trainerEmail.toLowerCase().trim() === uEmail) ||
                                  (reg.trainerName && uName && reg.trainerName.toLowerCase().trim() === uName)
                                )
                              );
                            const needsMySignature = isMyAttendeeTurn || isMyTrainerTurn;
                            return (
                              <Link
                                to={`/training-registers/${reg.id}`}
                                className={cn(
                                  'inline-flex items-center gap-1.5 px-2.5 h-8 border rounded-lg transition-colors text-xs font-semibold',
                                  needsMySignature
                                    ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                                )}
                                title={needsMySignature ? 'Open Register to Review & Sign' : 'View Register'}
                              >
                                <Eye className={cn('w-3.5 h-3.5', needsMySignature ? 'text-primary-foreground' : 'text-primary')} />
                                <span>{needsMySignature ? 'Open & Sign' : 'View'}</span>
                              </Link>
                            );
                          })()}

                          {/* Report-wise Audit Trail Modal button */}
                          <button
                            type="button"
                            disabled={auditModalLoadingId === reg.id}
                            onClick={() => handleOpenAuditTrail(reg)}
                            className="p-2 border border-sky-200 bg-sky-50/50 rounded-lg hover:bg-sky-50 text-sky-700 transition-colors disabled:opacity-50"
                            title="View Final Audit Trail Report"
                            aria-label={`View audit trail for ${reg.trainingTitle || 'training register'}`}
                          >
                            {auditModalLoadingId === reg.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <History className="w-4 h-4" />
                            )}
                          </button>

                          {/* Download Final Audit Report PDF button */}
                          <button
                            type="button"
                            disabled={downloadingAuditId === reg.id}
                            onClick={() => handleDownloadAuditPdf(reg)}
                            className="p-2 border border-sky-200 bg-sky-50/50 rounded-lg hover:bg-sky-50 text-sky-700 transition-colors disabled:opacity-50"
                            title="Download Final Audit Report PDF"
                            aria-label={`Download Final Audit Report PDF for ${reg.trainingTitle || 'training register'}`}
                          >
                            {downloadingAuditId === reg.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <FileText className="w-4 h-4" />
                            )}
                          </button>

                          {/* Download PDF & Combined Document + Audit buttons - restricted to Admin and Quality team */}
                          {canDownloadRegister && (
                            <>
                              <button
                                type="button"
                                disabled={downloadingId === reg.id}
                                onClick={() => handleDownload(reg)}
                                className={cn(
                                  'p-2 rounded-lg transition-colors border',
                                  isCompleted
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-slate-900'
                                )}
                                title={isCompleted ? 'Download Verified Register PDF' : 'Download Draft PDF'}
                                aria-label={`Download PDF for ${reg.trainingTitle || 'training register'}`}
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={downloadingCombinedId === reg.id}
                                onClick={() => handleDownloadWithAudit(reg)}
                                className="p-2 rounded-lg transition-colors border bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100 disabled:opacity-50"
                                title="Download Document with Final Audit Report PDF"
                                aria-label={`Download document with Final Audit Report PDF for ${reg.trainingTitle || 'training register'}`}
                              >
                                {downloadingCombinedId === reg.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <FileCheck2 className="w-4 h-4" />
                                )}
                              </button>
                            </>
                          )}

                          {/* Delete button - restricted strictly to Admin and Quality */}
                          {canDeleteRegister && (
                            <button
                              type="button"
                              onClick={() => setRegisterToDelete(reg)}
                              className="p-2 border border-slate-200 bg-white rounded-lg hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 transition-colors"
                              title="Delete Register"
                              aria-label={`Delete ${reg.trainingTitle || 'training register'}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            currentPage={currentPage}
            totalItems={filteredRegisters.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            itemLabel="registers"
          />
        </div>
      )}

      {/* Delete confirmation modal */}
      {registerToDelete && canDeleteRegister && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="del-reg-list-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white p-5 sm:p-6 pb-safe rounded-t-2xl sm:rounded-xl shadow-xl border border-slate-200 max-w-sm w-full space-y-4">
            <h3 id="del-reg-list-title" className="text-base font-semibold text-slate-900">Confirm Deletion</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Are you sure you want to delete <strong className="text-slate-900 font-semibold">&ldquo;{registerToDelete.trainingTitle || 'Untitled Register'}&rdquo;</strong>? This action cannot be undone.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setRegisterToDelete(null)}
                className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-9 text-sm font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => handleDelete(registerToDelete)}
                className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-9 text-sm bg-rose-600 text-white font-medium rounded-lg hover:bg-rose-700 disabled:opacity-50 transition-colors"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Report-Wise Final Audit Report Modal */}
      {auditModalSummary && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reg-audit-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-5xl max-h-[92dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/80">
              <div className="min-w-0">
                <h3 id="reg-audit-modal-title" className="text-base sm:text-lg font-semibold text-slate-900">Training Register Audit Trail Report</h3>
                <p className="text-xs text-slate-600 mt-0.5 truncate">{auditModalSummary.entityTitle}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAuditModalSummary(null);
                  setAuditModalRegister(null);
                }}
                aria-label="Close audit trail modal"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-1.5 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-6 overflow-y-auto flex-1">
              <Suspense fallback={<div className="py-8 text-center text-xs text-slate-500">Loading audit report...</div>}>
                <LazyAuditLifecyclePanel
                  summary={auditModalSummary}
                  compact
                  title="Register Final Audit Report (Changes & Activities)"
                />
              </Suspense>
            </div>
            <div className="px-4 sm:px-6 py-4 pb-safe border-t border-slate-200 bg-slate-50/80 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setAuditModalSummary(null);
                  setAuditModalRegister(null);
                }}
                className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-9 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Close
              </button>
              <button
                type="button"
                disabled={Boolean(auditModalRegister && downloadingAuditId === auditModalRegister.id)}
                onClick={async () => {
                  const { generateFinalAuditReportPdf } = await import('../utils/finalAuditReportPdf');
                  await generateFinalAuditReportPdf(auditModalSummary, branding);
                  toast.success('Final Audit Report PDF downloaded');
                }}
                className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-9 bg-sky-600 text-white rounded-lg text-xs font-semibold hover:bg-sky-700 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <History className="w-3.5 h-3.5" />
                <span>Final Audit Report PDF</span>
              </button>
              {canDownloadRegister && auditModalRegister && (
                <>
                  <button
                    type="button"
                    disabled={downloadingId === auditModalRegister.id}
                    onClick={() => handleDownload(auditModalRegister)}
                    className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-9 bg-primary text-primary-foreground rounded-lg text-xs font-semibold hover:bg-primary/90 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingCombinedId === auditModalRegister.id}
                    onClick={() => handleDownloadWithAudit(auditModalRegister)}
                    className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-9 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {downloadingCombinedId === auditModalRegister.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileCheck2 className="w-3.5 h-3.5" />
                    )}
                    <span>Download Document with Final Audit Report</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
