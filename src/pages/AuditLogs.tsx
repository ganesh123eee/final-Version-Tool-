import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { Search, History, User, Shield, Clock, Download, Calendar, X, FileText, Loader2, FileCheck2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { firestoreService, orderBy, limit } from '../services/firestoreService';
import { trainingRegisterService } from '../services/trainingRegisterService';
import {
  Assignment,
  AuditLog,
  Department,
  Evaluation,
  Submission,
  Template,
  TrainingRegister,
  TrainingRegisterTemplateConfig,
  User as UserType
} from '../types';
import { formatAuditTimestamp, normalizeSyMetricText, cn } from '../lib/utils';
import { toast } from 'sonner';
import { HistoryActionIcon } from '../components/AuditLifecyclePanel';
import {
  buildEvaluationReportLifecycle,
  buildGenericEntityLifecycle,
  buildTemplateLifecycle,
  buildTrainingRegisterLifecycle,
  EnrichedAuditLog,
  enrichAuditLogEntry,
  formatCompactAuditChanges,
  LifecycleReportSummary,
  sanitizeAuditChanges,
  sanitizeAuditDetails,
  sanitizeAuditDisplayText
} from '../utils/auditLifecycle';
import { inferAuditEntityType } from '../services/firestoreService';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';
import { saveBlobDownload } from '../utils/mobileDownload';

const LazyAuditLifecyclePanel = lazy(() =>
  import('../components/AuditLifecyclePanel').then((m) => ({ default: m.AuditLifecyclePanel }))
);
const LazySingleActivityDetailCard = lazy(() =>
  import('../components/AuditLifecyclePanel').then((m) => ({ default: m.SingleActivityDetailCard }))
);

export default function AuditLogs() {
  const { user: currentUser, branding } = useAuth();
  const [rawLogs, setRawLogs] = useState<AuditLog[]>([]);
  const [loadedAll, setLoadedAll] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [allUsers, setAllUsers] = useState<UserType[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [registers, setRegisters] = useState<TrainingRegister[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [templateConfig, setTemplateConfig] = useState<TrainingRegisterTemplateConfig | null>(null);
  const [selectedActivityLog, setSelectedActivityLog] = useState<EnrichedAuditLog | null>(null);
  const [selectedLifecycle, setSelectedLifecycle] = useState<LifecycleReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery, 300);
  const [entityFilter, setEntityFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState({
    start: '',
    end: ''
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const loadData = async (fetchAll = false) => {
    const endPagePerf = startPerfTimer('page', 'AuditLogs');
    if (fetchAll) setLoadingMore(true);
    try {
      const [l, u, subs, assigns, evals, regs, temps, depts, tmplCfg] = await Promise.all([
        fetchAll
          ? firestoreService.getCollection<AuditLog>('auditLogs')
          : firestoreService.getCollection<AuditLog>('auditLogs', [orderBy('timestamp', 'desc'), limit(200)]).catch(() =>
              firestoreService.getCollection<AuditLog>('auditLogs')
            ),
        firestoreService.getCollection<UserType>('users'),
        firestoreService.getCollection<Submission>('submissions'),
        firestoreService.getCollection<Assignment>('assignments'),
        firestoreService.getCollection<Evaluation>('reviews'),
        firestoreService.getCollection<TrainingRegister>('training_registers'),
        firestoreService.getCollection<Template>('templates'),
        firestoreService.getCollection<Department>('departments'),
        trainingRegisterService.getTemplateConfig().catch(() => null)
      ]);

      const sorted = [...l].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      setRawLogs(sorted);
      setLoadedAll(fetchAll || l.length < 200);
      setAllUsers(u);
      setSubmissions(subs);
      setAssignments(assigns);
      setEvaluations(evals);
      setRegisters(regs);
      setTemplates(temps);
      setDepartments(depts);
      setTemplateConfig(tmplCfg);
      endPagePerf({ count: sorted.length, fetchAll });
    } catch (error) {
      console.error('Error loading audit logs:', error);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, []);

  const enrichmentContext = useMemo(
    () => ({
      submissions,
      assignments,
      evaluations,
      registers,
      templates,
      departments,
      templateConfig
    }),
    [submissions, assignments, evaluations, registers, templates, departments, templateConfig]
  );

  const usersByKey = useMemo(() => {
    const map = new Map<string, UserType>();
    for (const u of allUsers) {
      if (u.uid) map.set(u.uid, u);
      if (u.id) map.set(u.id, u);
      if (u.email) map.set(u.email.toLowerCase(), u);
    }
    return map;
  }, [allUsers]);

  const enrichSingle = (log: AuditLog): EnrichedAuditLog =>
    enrichAuditLogEntry(log, allUsers, enrichmentContext);

  const resolveLifecycleForLog = async (log: EnrichedAuditLog): Promise<LifecycleReportSummary | null> => {
    const subId = log.details?.submissionId || (log.resolvedEntityType === 'assessment_report' ? log.entityId : undefined);
    const assignId = log.details?.assignmentId || (log.resolvedEntityType === 'assignment' ? log.entityId : undefined);
    const regId = log.details?.registerId || (log.resolvedEntityType === 'training_register' ? log.entityId : undefined);
    const tmplId = log.details?.templateId || (log.resolvedEntityType === 'template' ? log.entityId : undefined);

    const entityIdsToLoad = [subId, assignId, regId, tmplId, log.entityId].filter(Boolean) as string[];
    const entityLogs =
      loadedAll || entityIdsToLoad.length === 0
        ? rawLogs
        : await firestoreService.getAuditLogsForEntity<AuditLog>(entityIdsToLoad).then((rows) =>
            rows.length > 0 ? rows : rawLogs
          );

    if (regId) {
      const reg = registers.find(r => r.id === regId);
      if (reg) {
        return buildTrainingRegisterLifecycle({
          register: reg,
          users: allUsers,
          logs: entityLogs,
          templateConfig
        });
      }
    }

    if (subId || assignId) {
      const sub = subId ? submissions.find(s => s.id === subId) : submissions.find(s => s.assignmentId === assignId);
      const assign = assignId
        ? assignments.find(a => a.id === assignId)
        : sub
        ? assignments.find(a => a.id === sub.assignmentId)
        : undefined;
      if (sub || assign) {
        const ev = sub ? evaluations.find(e => e.submissionId === sub.id) : undefined;
        const tmpl = templates.find(t => t.id === (sub?.templateId || assign?.templateId));
        return buildEvaluationReportLifecycle({
          submission: sub || null,
          assignment: assign || null,
          evaluation: ev || null,
          template: tmpl || null,
          users: allUsers,
          departments,
          logs: entityLogs,
          templateConfig
        });
      }
    }

    if (tmplId) {
      const tmpl = templates.find(t => t.id === tmplId);
      if (tmpl) {
        return buildTemplateLifecycle({
          template: tmpl,
          users: allUsers,
          logs: entityLogs
        });
      }
    }

    if (log.entityId) {
      return buildGenericEntityLifecycle({
        entityType: log.resolvedEntityType,
        entityId: log.entityId,
        entityTitle: log.entityTitle || log.entityId,
        logs: entityLogs,
        users: allUsers,
        context: enrichmentContext
      });
    }

    return null;
  };

  const openActivityInspector = async (log: EnrichedAuditLog) => {
    setSelectedActivityLog(log);
    setSelectedLifecycle(null);
    const lifecycle = await resolveLifecycleForLog(log);
    setSelectedLifecycle(lifecycle);
  };

  const handleDownloadRowAuditPdf = async (log: EnrichedAuditLog, lifecycleOverride?: LifecycleReportSummary | null) => {
    setExportingPdf(true);
    try {
      const [{ generateFinalAuditReportPdf, generateSingleActivityAuditReportPdf }, resolvedLifecycle] = await Promise.all([
        import('../utils/finalAuditReportPdf'),
        lifecycleOverride !== undefined ? Promise.resolve(lifecycleOverride) : resolveLifecycleForLog(log)
      ]);
      if (resolvedLifecycle) {
        await generateFinalAuditReportPdf(resolvedLifecycle, branding);
      } else {
        await generateSingleActivityAuditReportPdf(log, branding);
      }
      toast.success('Final Audit Report PDF downloaded');
    } catch (error) {
      console.error('Error generating Final Audit Report PDF:', error);
      toast.error('Failed to generate Final Audit Report PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  const filteredRawLogs = useMemo(() => {
    const queryLower = debouncedSearch.trim().toLowerCase();
    const startMs = dateFilter.start ? new Date(dateFilter.start).getTime() : null;
    let endMs: number | null = null;
    if (dateFilter.end) {
      const endDate = new Date(dateFilter.end);
      endDate.setHours(23, 59, 59, 999);
      endMs = endDate.getTime();
    }

    return rawLogs.filter((log) => {
      const resolvedType = inferAuditEntityType(log);
      if (entityFilter !== 'all' && resolvedType !== entityFilter) return false;

      if (startMs !== null || endMs !== null) {
        const tsMs = new Date(log.timestamp).getTime();
        if (startMs !== null && tsMs < startMs) return false;
        if (endMs !== null && tsMs > endMs) return false;
      }

      if (queryLower) {
        const actor = usersByKey.get(log.userId) || usersByKey.get((log.userEmail || '').toLowerCase());
        const quickText = `${log.action || ''} ${log.module || ''} ${resolvedType} ${log.entityId || ''} ${log.entityTitle || ''} ${actor?.displayName || ''} ${actor?.employeeId || ''} ${log.userEmail || ''}`.toLowerCase();
        if (quickText.includes(queryLower)) return true;

        const enriched = enrichSingle(log);
        const involvedText = enriched.involvedParties
          .map(p => `${p.roleInActivity} ${p.name} ${p.email || ''} ${p.employeeId || ''}`)
          .join(' ');
        const safeDetails = sanitizeAuditDetails(enriched.details);
        const safeChanges = sanitizeAuditChanges(enriched.changes) || [];
        const fullStr = `${enriched.stage} ${enriched.when} ${sanitizeAuditDisplayText(enriched.why)} ${sanitizeAuditDisplayText(enriched.action)} ${involvedText} ${enriched.notifiedOnFinish.join(' ')} ${sanitizeAuditDisplayText(enriched.nextAfterFinish)} ${JSON.stringify(safeDetails)} ${JSON.stringify(safeChanges)}`.toLowerCase();
        if (!fullStr.includes(queryLower)) return false;
      }

      return true;
    });
  }, [rawLogs, entityFilter, debouncedSearch, dateFilter.start, dateFilter.end, usersByKey, enrichmentContext]);

  useEffect(() => {
    setCurrentPage(1);
  }, [entityFilter, debouncedSearch, dateFilter.start, dateFilter.end]);

  const paginatedLogs = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRawLogs.slice(start, start + pageSize).map(enrichSingle);
  }, [filteredRawLogs, currentPage, pageSize, enrichmentContext, allUsers]);

  const handleSearch = () => {
    toast.success(`Showing ${filteredRawLogs.length} matching audit log${filteredRawLogs.length === 1 ? '' : 's'}`);
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setEntityFilter('all');
    setDateFilter({ start: '', end: '' });
  };

  const handleDownloadPdf = async () => {
    if (filteredRawLogs.length === 0) {
      toast.error('No audit logs to export');
      return;
    }
    setExportingPdf(true);
    try {
      const [{ generateAuditLogsListPdf }] = await Promise.all([
        import('../utils/finalAuditReportPdf')
      ]);
      const enrichedAll = filteredRawLogs.map(enrichSingle);
      await generateAuditLogsListPdf(
        enrichedAll,
        'System Audit Logs — Final Audit Report',
        branding,
        {
          filenamePrefix: 'system_audit_final_report',
          status: `${enrichedAll.length} Audited Event${enrichedAll.length === 1 ? '' : 's'}`
        }
      );
      toast.success('Final Audit Report PDF downloaded');
    } catch (error) {
      console.error('Error generating Audit Report PDF:', error);
      toast.error('Failed to generate Final Audit Report PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadCSV = () => {
    if (filteredRawLogs.length === 0) {
      toast.error('No logs to download');
      return;
    }

    const enrichedAll = filteredRawLogs.map(enrichSingle);
    const headers = [
      'Step',
      'Stage',
      'Module',
      'Entity Type',
      'Entity Title',
      'Event',
      'Performed By',
      'Employee ID',
      'Email ID',
      'Timestamp',
      'Status / Field Changes'
    ];
    const csvContent = [
      headers.join(','),
      ...enrichedAll.map((log, index) => {
        const safeChanges = formatCompactAuditChanges(log.changes);
        const changes = safeChanges.map(c => `${c.field}: ${c.from ?? '-'} -> ${c.to ?? '-'}`).join('; ').replace(/"/g, '""');
        return [
          `"${String(index + 1).padStart(2, '0')}"`,
          `"${log.stage}"`,
          `"${log.module}"`,
          `"${log.resolvedEntityType}"`,
          `"${normalizeSyMetricText(log.entityTitle || '').replace(/"/g, '""')}"`,
          `"${normalizeSyMetricText(sanitizeAuditDisplayText(log.action)).replace(/"/g, '""')}"`,
          `"${normalizeSyMetricText(log.actor.name || 'System').replace(/"/g, '""')}"`,
          `"${(log.actor.employeeId || '—').replace(/"/g, '""')}"`,
          `"${(log.actor.email || '—').replace(/"/g, '""')}"`,
          `"${formatAuditTimestamp(log.timestamp)}"`,
          `"${changes}"`
        ].join(',');
      })
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    saveBlobDownload(blob, `audit_logs_${new Date().toISOString().split('T')[0]}.csv`, 'text/csv;charset=utf-8;');
    toast.success('Audit logs downloaded successfully');
  };

  const { entityCounts, stats } = useMemo(() => {
    const counts = {
      all: rawLogs.length,
      assessment_report: 0,
      training_register: 0,
      template: 0,
      assignment: 0,
      system: 0
    };
    const todayStr = new Date().toDateString();
    let todayCount = 0;
    const uniqueUsers = new Set<string>();
    const uniqueModules = new Set<string>();

    for (const l of rawLogs) {
      const t = inferAuditEntityType(l);
      counts[t] = (counts[t] || 0) + 1;
      if (l.timestamp && new Date(l.timestamp).toDateString() === todayStr) todayCount++;
      if (l.userId) uniqueUsers.add(l.userId);
      if (l.module) uniqueModules.add(l.module);
    }

    return {
      entityCounts: counts,
      stats: {
        total: rawLogs.length,
        today: todayCount,
        users: uniqueUsers.size,
        modules: uniqueModules.size
      }
    };
  }, [rawLogs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">System Audit Logs</h1>
          <p className="text-sm text-slate-500 mt-1">
            Chronological traceability showing steps, stages, events, performer details, and timestamps.
          </p>
        </div>
        {!loadedAll && !loading && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadData(true)}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-3.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center justify-center gap-1.5 self-start sm:self-auto"
          >
            {loadingMore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />}
            <span>{loadingMore ? 'Loading all logs...' : 'Showing latest 200 — Load full history'}</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Total Logs', value: stats.total, icon: History, color: 'text-blue-600', bg: 'bg-blue-50 border-blue-200' },
          { label: 'Today\'s Activity', value: stats.today, icon: Clock, color: 'text-emerald-600', bg: 'bg-emerald-50 border-emerald-200' },
          { label: 'Active Users', value: stats.users, icon: User, color: 'text-amber-600', bg: 'bg-amber-50 border-amber-200' },
          { label: 'Modules Tracked', value: stats.modules, icon: Shield, color: 'text-indigo-600', bg: 'bg-indigo-50 border-indigo-200' },
        ].map((stat, i) => (
          <div key={i} className="bg-white p-3.5 sm:p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3 sm:gap-3.5">
            <div className={cn("w-9 h-9 sm:w-10 sm:h-10 rounded-lg border flex items-center justify-center shrink-0", stat.bg)}>
              <stat.icon className={cn("w-4 h-4 sm:w-5 sm:h-5", stat.color)} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] sm:text-xs font-medium text-slate-500 uppercase tracking-wider truncate">{stat.label}</p>
              <p className="text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">{stat.value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/60 flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input 
              type="text"
              aria-label="Search audit logs"
              placeholder="Search by user name, employee ID, notified recipient, next owner, action..."
              className="w-full h-11 sm:h-10 pl-9 pr-4 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <select
              aria-label="Filter by entity type"
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="w-full sm:w-auto h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm sm:text-xs font-medium text-slate-700 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              <option value="all">All Report / Entity Types ({entityCounts.all})</option>
              <option value="assessment_report">Evaluation Reports ({entityCounts.assessment_report})</option>
              <option value="training_register">Training Registers ({entityCounts.training_register})</option>
              <option value="template">Templates ({entityCounts.template})</option>
              <option value="assignment">Assignments ({entityCounts.assignment})</option>
              <option value="system">System / Auth ({entityCounts.system})</option>
            </select>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-none sm:w-36">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                <input 
                  type="date"
                  aria-label="Start date"
                  className="w-full h-11 sm:h-10 pl-8 pr-2.5 bg-white border border-slate-200 rounded-lg text-sm sm:text-xs text-slate-700 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums"
                  value={dateFilter.start}
                  onChange={(e) => setDateFilter({ ...dateFilter, start: e.target.value })}
                />
              </div>
              <span className="text-slate-400 text-xs font-medium shrink-0">to</span>
              <div className="relative flex-1 sm:flex-none sm:w-36">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                <input 
                  type="date"
                  aria-label="End date"
                  className="w-full h-11 sm:h-10 pl-8 pr-2.5 bg-white border border-slate-200 rounded-lg text-sm sm:text-xs text-slate-700 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums"
                  value={dateFilter.end}
                  onChange={(e) => setDateFilter({ ...dateFilter, end: e.target.value })}
                />
              </div>
            </div>
            {(dateFilter.start || dateFilter.end || searchQuery || entityFilter !== 'all') && (
              <button 
                type="button"
                onClick={handleClearFilters}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 h-11 w-11 sm:h-10 sm:w-10 inline-flex items-center justify-center bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors"
                title="Clear all filters"
                aria-label="Clear all filters"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button 
              type="button"
              onClick={handleSearch}
              className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 h-11 sm:h-10 flex items-center justify-center gap-1.5 px-3.5 bg-primary text-primary-foreground rounded-lg font-medium hover:bg-primary/90 transition-colors whitespace-nowrap shrink-0 text-xs"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf}
              className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 h-11 sm:h-10 flex items-center justify-center gap-1.5 px-3.5 bg-sky-600 text-white rounded-lg font-medium hover:bg-sky-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 text-xs"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              <span>Final Audit Report PDF</span>
            </button>
            <button 
              type="button"
              onClick={handleDownloadCSV}
              className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 h-11 sm:h-10 flex items-center justify-center gap-1.5 px-3.5 bg-emerald-600 text-white rounded-lg font-medium hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[68vh] overflow-y-auto">
          {loading ? (
            <div className="p-4 space-y-3 animate-pulse">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-12 bg-slate-100 rounded-lg" />
              ))}
            </div>
          ) : (
            paginatedLogs.map((log, index) => {
              const safeChanges = formatCompactAuditChanges(log.changes);
              const cleanAction = sanitizeAuditDisplayText(log.action);
              const globalIndex = (currentPage - 1) * pageSize + index;
              return (
                <div
                  key={log.id}
                  className="px-4 py-3 hover:bg-slate-50/70 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <HistoryActionIcon stage={log.stage} action={log.action} />
                    <div className="space-y-0.5 text-xs min-w-0 break-words">
                      <p className="text-slate-900 leading-snug break-words">
                        <span className="font-mono tabular-nums font-semibold text-slate-600 mr-1.5">
                          Step {String(globalIndex + 1).padStart(2, '0')}
                        </span>
                        <span className="font-semibold text-slate-800 mr-1.5">[{log.stage}]</span>
                        <span className="font-medium text-slate-900">
                          {normalizeSyMetricText(cleanAction)}
                          {log.entityTitle ? ` — ${normalizeSyMetricText(log.entityTitle)}` : ''}
                        </span>
                        <span className="text-slate-700">
                          {' '}— Performed by{' '}
                          <span className="font-semibold text-slate-900">
                            {normalizeSyMetricText(log.actor.name || 'System')}
                          </span>
                          {log.actor.employeeId ? (
                            <span className="font-mono tabular-nums text-slate-700"> [{log.actor.employeeId}]</span>
                          ) : null}
                          {log.actor.email ? (
                            <span className="font-mono text-slate-600 break-all"> ({log.actor.email})</span>
                          ) : null}
                        </span>
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500">
                        {log.timestamp ? formatAuditTimestamp(log.timestamp) : 'N/A'}
                      </p>
                      {safeChanges.length > 0 && (
                        <div className="pt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-700 break-words">
                          {safeChanges.map((c, cIdx) => (
                            <span key={cIdx}>
                              <span className="font-semibold text-slate-800">{c.field}:</span>{' '}
                              <span className="text-rose-700 line-through">{String(c.from ?? '—')}</span>{' '}
                              &rarr;{' '}
                              <span className="text-emerald-700 font-semibold">{String(c.to ?? '—')}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0 pl-0 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => openActivityInspector(log)}
                      className="min-h-[40px] sm:min-h-0 px-3 sm:px-0 py-1.5 sm:py-0 rounded-lg sm:rounded-none bg-slate-50 sm:bg-transparent border border-slate-200 sm:border-0 text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <History className="w-3 h-3" />
                      <span>Inspect Full Flow</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadRowAuditPdf(log)}
                      disabled={exportingPdf}
                      className="min-h-[40px] sm:min-h-0 px-3 sm:px-0 py-1.5 sm:py-0 rounded-lg sm:rounded-none bg-sky-50 sm:bg-transparent border border-sky-200 sm:border-0 text-[11px] font-semibold text-sky-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                      title="Download Final Audit Report PDF for this entry"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download PDF</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {filteredRawLogs.length === 0 && !loading && (
            <div className="px-6 py-16 text-center text-sm text-slate-500">
              No audit logs found matching your search.
            </div>
          )}
        </div>
        {!loading && (
          <PaginationBar
            currentPage={currentPage}
            totalItems={filteredRawLogs.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            itemLabel="audit logs"
          />
        )}
      </div>

      {/* Single Activity & Full Lifecycle Inspector Modal */}
      {(selectedActivityLog || selectedLifecycle) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="audit-inspector-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-5xl max-h-[92dvh] sm:max-h-[90vh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl flex flex-col overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
              <div className="min-w-0">
                <h3 id="audit-inspector-title" className="text-base sm:text-lg font-semibold text-slate-900">
                  Activity Details &amp; End-to-End Workflow Traceability
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {selectedLifecycle?.entityTitle || selectedActivityLog?.entityTitle || selectedActivityLog?.action}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => {
                  setSelectedActivityLog(null);
                  setSelectedLifecycle(null);
                }}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-6">
              <Suspense fallback={<div className="py-8 text-center text-xs text-slate-500">Loading audit details...</div>}>
                {selectedActivityLog && (
                  <LazySingleActivityDetailCard log={selectedActivityLog} />
                )}
                {selectedLifecycle && (
                  <LazyAuditLifecyclePanel
                    summary={selectedLifecycle}
                    title="Complete Workflow Lifecycle (Initiation to Closure)"
                  />
                )}
              </Suspense>
            </div>
            <div className="p-4 border-t border-slate-200 bg-slate-50/50 flex flex-wrap justify-end gap-2.5 pb-safe shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedActivityLog(null);
                  setSelectedLifecycle(null);
                }}
                className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-4 border border-slate-200 bg-white text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50 whitespace-nowrap shrink-0 transition-colors"
              >
                Close
              </button>
              {selectedActivityLog && (
                <button
                  type="button"
                  onClick={() => handleDownloadRowAuditPdf(selectedActivityLog, selectedLifecycle)}
                  disabled={exportingPdf}
                  className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-4 bg-sky-600 text-white rounded-lg text-xs font-medium hover:bg-sky-700 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>Download Final Audit Report PDF</span>
                </button>
              )}
              {selectedLifecycle?.entityType === 'training_register' && (() => {
                const matchedReg = registers.find(r => r.id === selectedLifecycle.entityId);
                if (!matchedReg) return null;
                return (
                  <>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={async () => {
                        setExportingPdf(true);
                        try {
                          await trainingRegisterService.generateTrainingRegisterPDF(matchedReg, branding);
                          toast.success('Training Register PDF downloaded');
                        } finally {
                          setExportingPdf(false);
                        }
                      }}
                      className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-4 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={async () => {
                        setExportingPdf(true);
                        try {
                          await trainingRegisterService.generateTrainingRegisterPDF(matchedReg, branding, {
                            lifecycleSummary: selectedLifecycle
                          });
                          toast.success('Document with Final Audit Report downloaded');
                        } finally {
                          setExportingPdf(false);
                        }
                      }}
                      className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-4 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Download Document with Final Audit Report</span>
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
