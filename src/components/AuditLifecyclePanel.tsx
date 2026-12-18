import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FileText,
  History,
  Loader2,
  Mail,
  PenTool,
  PlayCircle,
  ShieldCheck,
  UserCheck,
  Users
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import {
  cn,
  formatAuditTimestamp,
  formatDate,
  formatDateTime,
  normalizeSyMetricText
} from '../lib/utils';
import {
  EnrichedAuditLog,
  formatActorInline,
  formatCompactAuditChanges,
  formatDetailEntries,
  LifecycleReportSummary,
  LifecycleStage,
  LifecycleTimelineEvent,
  sanitizeAuditDisplayText
} from '../utils/auditLifecycle';
import { sanitizeReportBrandName } from '../utils/pdfBranding';
import { saveBlobDownload } from '../utils/mobileDownload';

interface AuditLifecyclePanelProps {
  summary: LifecycleReportSummary;
  compact?: boolean;
  onExportCsv?: () => void;
  title?: string;
}

const getStageBadgeClass = (stage: LifecycleStage) => {
  switch (stage) {
    case 'Initiation':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'In Progress':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'Review / Signature':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Closing':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Post-Closure':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200';
  }
};

const getStageDotClass = (stage: LifecycleStage) => {
  switch (stage) {
    case 'Initiation':
      return 'bg-blue-600 text-white';
    case 'In Progress':
      return 'bg-indigo-600 text-white';
    case 'Review / Signature':
      return 'bg-amber-500 text-white';
    case 'Closing':
      return 'bg-emerald-600 text-white';
    case 'Post-Closure':
      return 'bg-purple-600 text-white';
    default:
      return 'bg-slate-600 text-white';
  }
};

const StageIcon = ({ stage }: { stage: LifecycleStage }) => {
  switch (stage) {
    case 'Initiation':
      return <PlayCircle className="w-3.5 h-3.5" />;
    case 'In Progress':
      return <Clock className="w-3.5 h-3.5" />;
    case 'Review / Signature':
      return <FileCheck2 className="w-3.5 h-3.5" />;
    case 'Closing':
      return <CheckCircle2 className="w-3.5 h-3.5" />;
    case 'Post-Closure':
      return <ShieldCheck className="w-3.5 h-3.5" />;
    default:
      return <History className="w-3.5 h-3.5" />;
  }
};

export function exportLifecycleCsv(summary: LifecycleReportSummary, filenamePrefix: string) {
  const headers = [
    'Step #',
    'Stage',
    'Event',
    'Performed By (Name)',
    'Employee ID',
    'Email ID',
    'Timestamp',
    'Status / Field Changes'
  ];

  const rows = summary.events.map((ev, idx) => {
    const safeChanges = formatCompactAuditChanges(ev.changes);
    return [
      String(idx + 1).padStart(2, '0'),
      ev.stage,
      normalizeSyMetricText(sanitizeAuditDisplayText(ev.action)),
      normalizeSyMetricText(ev.actor.name || 'System'),
      ev.actor.employeeId || '—',
      ev.actor.email || '—',
      ev.timestamp ? formatAuditTimestamp(ev.timestamp) : 'N/A',
      safeChanges.map((c) => `${c.field}: ${c.from ?? '-'} -> ${c.to ?? '-'}`).join('; ')
    ];
  });

  const csv = [headers, ...rows]
    .map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  saveBlobDownload(blob, `${filenamePrefix}_${summary.entityId}_${new Date().toISOString().split('T')[0]}.csv`, 'text/csv;charset=utf-8;');
}

export const SingleActivityDetailCard: React.FC<{ log: EnrichedAuditLog }> = ({ log }) => {
  const { branding } = useAuth();
  const [exportingSinglePdf, setExportingSinglePdf] = useState(false);
  const detailPairs = formatDetailEntries(log.details);
  const safeChanges = formatCompactAuditChanges(log.changes);

  const handleDownloadActivityPdf = async () => {
    setExportingSinglePdf(true);
    try {
      const { generateSingleActivityAuditReportPdf } = await import('../utils/finalAuditReportPdf');
      await generateSingleActivityAuditReportPdf(log, branding);
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to download activity Final Audit Report PDF:', err);
      toast.error('Failed to download Final Audit Report PDF');
    } finally {
      setExportingSinglePdf(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('px-2 py-0.5 rounded-full border text-[11px] font-medium', getStageBadgeClass(log.stage))}>
              {log.stage}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 text-[11px] font-medium capitalize">
              {log.resolvedEntityType.replace(/_/g, ' ')}
            </span>
            <h4 className="text-base font-semibold text-slate-900">{normalizeSyMetricText(sanitizeAuditDisplayText(log.action))}</h4>
          </div>
          <p className="text-xs text-slate-500">
            Module: <span className="font-semibold text-slate-800">{log.module}</span>
            {log.entityTitle ? ` • ${normalizeSyMetricText(log.entityTitle)}` : ''}
            {log.entityId ? ` • ID: ${log.entityId}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className="text-xs font-mono tabular-nums text-slate-500">{formatAuditTimestamp(log.timestamp)}</span>
          <button
            type="button"
            onClick={handleDownloadActivityPdf}
            disabled={exportingSinglePdf}
            className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 h-10 sm:h-8 px-3 bg-sky-600 text-white rounded-lg text-xs font-semibold hover:bg-sky-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {exportingSinglePdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
            <span>Final Audit Report PDF</span>
          </button>
        </div>
      </div>

      {/* Activity Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Date &amp; Time</p>
          <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">{formatAuditTimestamp(log.timestamp)}</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Performed By</p>
          <p className="font-semibold text-slate-900 mt-0.5">{normalizeSyMetricText(formatActorInline(log.actor))}</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Event</p>
          <p className="font-semibold text-slate-900 mt-0.5">{normalizeSyMetricText(sanitizeAuditDisplayText(log.action))}</p>
        </div>
      </div>

      {/* Who Initiated & Performed By */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Performed By (This Activity)</p>
          <p className="text-sm font-semibold text-slate-900">{log.actor.name}</p>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {log.actor.employeeId && (
              <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono font-semibold text-primary tabular-nums">
                EMP: {log.actor.employeeId}
              </span>
            )}
            {log.actor.role && (
              <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 font-medium">{log.actor.role}</span>
            )}
          </div>
          {log.actor.email && <p className="text-[11px] font-mono text-slate-500">{log.actor.email}</p>}
        </div>

        <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/50 space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">Who Initiated</p>
          {log.initiatedBy ? (
            <>
              <p className="text-sm font-semibold text-slate-900">{log.initiatedBy.name}</p>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {log.initiatedBy.employeeId && (
                  <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono font-semibold text-primary tabular-nums">
                    EMP: {log.initiatedBy.employeeId}
                  </span>
                )}
                {log.initiatedBy.role && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-medium">
                    {log.initiatedBy.role}
                  </span>
                )}
              </div>
              {log.initiatedBy.email && (
                <p className="text-[11px] font-mono text-slate-600">{log.initiatedBy.email}</p>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-600">{formatActorInline(log.actor)}</p>
          )}
        </div>
      </div>

      {/* All Involved in This Activity */}
      <div className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-primary" />
          <span>All People Involved in This Activity ({log.involvedParties.length})</span>
        </p>
        <div className="flex flex-wrap gap-1.5">
          {log.involvedParties.map((p, idx) => (
            <div key={idx} className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] text-slate-700">
              <span className="font-semibold text-primary">{p.roleInActivity}:</span>{' '}
              <span className="font-semibold text-slate-900">{p.name}</span>
              {p.employeeId && <span className="font-mono text-slate-500"> [{p.employeeId}]</span>}
              {p.email && <span className="font-mono text-slate-500"> ({p.email})</span>}
            </div>
          ))}
        </div>
      </div>

      {/* Status & Field Changes */}
      {safeChanges.length > 0 && (
        <div className="bg-slate-50 p-3.5 rounded-lg border border-slate-200 space-y-1 text-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Status &amp; Field Changes</p>
          {safeChanges.map((c, idx) => (
            <div key={idx} className="flex flex-wrap gap-1.5 font-mono">
              <span className="font-semibold text-slate-900">{c.field}:</span>
              <span className="text-rose-600 line-through">{String(c.from ?? '—')}</span>
              <span className="text-slate-400">&rarr;</span>
              <span className="text-emerald-700 font-semibold">{String(c.to ?? '—')}</span>
            </div>
          ))}
        </div>
      )}

      {/* Additional Metadata */}
      {detailPairs.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
          {detailPairs.map((pair, idx) => (
            <div key={idx}>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{pair.label}</p>
              <p className="text-slate-800 font-medium break-words mt-0.5">{pair.value}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const HistoryActionIcon: React.FC<{ stage: LifecycleStage; action: string }> = ({ stage, action }) => {
  const act = action.toLowerCase();
  if (stage === 'Closing' || act.includes('completed') || act.includes('closed')) {
    return <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />;
  }
  if (stage === 'Review / Signature' || act.includes('signed')) {
    return <PenTool className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />;
  }
  if (act.includes('email') || act.includes('assigned') || act.includes('started signing') || act.includes('notif')) {
    return <Mail className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />;
  }
  if (stage === 'In Progress' && act.includes('opened')) {
    return <FileText className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />;
  }
  return <FileText className="w-4 h-4 text-orange-700 shrink-0 mt-0.5" />;
};

export const AuditLifecyclePanel: React.FC<AuditLifecyclePanelProps> = ({
  summary,
  compact = false,
  onExportCsv,
  title
}) => {
  const { branding } = useAuth();
  const [viewMode, setViewMode] = useState<'final_report' | 'lifecycle_trace'>('final_report');
  const [exportingPdf, setExportingPdf] = useState(false);

  const cleanReportTitle =
    normalizeSyMetricText(sanitizeReportBrandName(summary.entityTitle)) || 'Audit Report';
  const initiatorLine = [
    normalizeSyMetricText(summary.initiatedBy.name),
    summary.initiatedBy.employeeId ? `[${summary.initiatedBy.employeeId}]` : '',
    summary.initiatedBy.email ? `(${summary.initiatedBy.email})` : ''
  ]
    .filter(Boolean)
    .join(' ');
  const createdDateStr = formatDate(
    summary.initiatedBy.timestamp || summary.events[0]?.timestamp
  );
  const generatedDateStr = formatDate(new Date());

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      const { generateFinalAuditReportPdf } = await import('../utils/finalAuditReportPdf');
      await generateFinalAuditReportPdf(summary, branding);
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to generate Final Audit Report PDF:', err);
      toast.error('Failed to generate Final Audit Report PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Lifecycle Summary Overview */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-primary/10 text-primary border border-primary/20">
              <History className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  {title || 'End-to-End Activity & Audit Lifecycle'}
                </h3>
                <span
                  className={cn(
                    'px-2.5 py-0.5 rounded-full text-[11px] font-medium border',
                    summary.isClosed
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  )}
                >
                  {sanitizeAuditDisplayText(summary.currentStatus)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {cleanReportTitle} • {summary.events.length} tracked steps
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 max-sm:w-full">
              <button
                type="button"
                aria-pressed={viewMode === 'final_report'}
                onClick={() => setViewMode('final_report')}
                className={cn(
                  'max-sm:flex-1 max-sm:min-h-[40px] px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
                  viewMode === 'final_report'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Final Audit Report
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'lifecycle_trace'}
                onClick={() => setViewMode('lifecycle_trace')}
                className={cn(
                  'max-sm:flex-1 max-sm:min-h-[40px] px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
                  viewMode === 'lifecycle_trace'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Full Lifecycle Trace
              </button>
            </div>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf}
              className="flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 h-10 sm:h-8 px-3 bg-sky-600 text-white rounded-lg text-xs font-semibold hover:bg-sky-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 max-sm:flex-1"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              <span>Final Audit Report PDF</span>
            </button>
            <button
              type="button"
              onClick={onExportCsv || (() => exportLifecycleCsv(summary, 'lifecycle_audit'))}
              className="flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 h-10 sm:h-8 px-3 border border-slate-200 bg-white text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 max-sm:flex-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'final_report' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 sm:p-6 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-lg sm:text-xl font-semibold text-sky-700 leading-snug break-words">
                  {cleanReportTitle}
                </h2>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800">
                  <span className="font-medium">Final Audit Report</span>
                  <span className="font-mono tabular-nums text-slate-600">{generatedDateStr}</span>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-300 rounded-lg px-4 py-3 text-xs">
                <dl className="grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-y-1.5 sm:gap-y-2 gap-x-4">
                  <dt className="text-slate-600 font-medium">Created:</dt>
                  <dd className="text-slate-900 font-mono tabular-nums">{createdDateStr}</dd>

                  <dt className="text-slate-600 font-medium">By:</dt>
                  <dd className="text-slate-900 break-words">{initiatorLine}</dd>

                  <dt className="text-slate-600 font-medium">Status:</dt>
                  <dd className="text-slate-900 font-medium break-words">{sanitizeAuditDisplayText(summary.currentStatus)}</dd>
                </dl>
              </div>

              {/* "<Report Title>" History */}
              <div className="space-y-4 pt-2">
                <h3 className="text-base font-semibold text-slate-900">
                  &ldquo;{cleanReportTitle}&rdquo; History
                </h3>

                {summary.events.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 border border-slate-200 rounded-lg px-4 bg-slate-50">
                    No activity history recorded yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {summary.events.map((ev, idx) => {
                      const safeEvChanges = formatCompactAuditChanges(ev.changes);
                      return (
                      <div key={`${ev.id || 'ev'}-${idx}`} className="flex items-start gap-2.5">
                        <HistoryActionIcon stage={ev.stage} action={ev.action} />
                        <div className="space-y-0.5 text-xs min-w-0 flex-1">
                          <p className="text-slate-900 leading-snug break-words">
                            <span className="font-mono tabular-nums font-semibold text-slate-600 mr-1.5">
                              Step {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="font-semibold text-slate-800 mr-1.5">[{ev.stage}]</span>
                            <span className="font-medium text-slate-900">
                              {normalizeSyMetricText(sanitizeAuditDisplayText(ev.action))}
                            </span>
                            <span className="text-slate-700">
                              {' '}— Performed by{' '}
                              <span className="font-semibold text-slate-900">
                                {normalizeSyMetricText(ev.actor.name || 'System')}
                              </span>
                              {ev.actor.employeeId ? (
                                <span className="font-mono tabular-nums text-slate-700"> [{ev.actor.employeeId}]</span>
                              ) : null}
                              {ev.actor.email ? (
                                <span className="font-mono text-slate-600 break-all"> ({ev.actor.email})</span>
                              ) : null}
                            </span>
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500">
                            {ev.timestamp ? formatAuditTimestamp(ev.timestamp) : 'N/A'}
                          </p>
                          {safeEvChanges.length > 0 && (
                            <div className="pt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-700">
                              {safeEvChanges.map((c, cIdx) => (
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
                      );
                    })}
                  </div>
                )}
              </div>
        </div>
      ) : (
        <React.Fragment>
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-5 space-y-4">

        {/* Key Ownership Cards: Who Initiated -> To Whom Triggered -> Completion Details */}
        <div className={cn('grid gap-3', compact ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-3')}>
          <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/50 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">Who Initiated</p>
            <p className="text-sm font-semibold text-slate-900">{summary.initiatedBy.name}</p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              {summary.initiatedBy.employeeId && (
                <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono font-semibold text-slate-800 tabular-nums">
                  ID: {summary.initiatedBy.employeeId}
                </span>
              )}
              {summary.initiatedBy.role && (
                <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-medium">
                  {summary.initiatedBy.role}
                </span>
              )}
            </div>
            {summary.initiatedBy.email && (
              <p className="text-[11px] font-mono text-slate-600 truncate">{summary.initiatedBy.email}</p>
            )}
            <p className="text-[11px] text-slate-500 pt-0.5 tabular-nums">
              Initiated: {summary.initiatedBy.timestamp ? formatDateTime(summary.initiatedBy.timestamp) : 'N/A'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {summary.participant ? 'To Whom Triggered & Assessor' : 'To Whom Triggered / Trainer'}
            </p>
            {summary.participant && (
              <div className="pb-1 border-b border-dashed border-slate-200">
                <p className="text-xs font-semibold text-slate-900">
                  Trainee: {summary.participant.name}
                  {summary.participant.employeeId ? ` (${summary.participant.employeeId})` : ''}
                </p>
                <p className="text-[11px] text-slate-500">
                  {summary.participant.email || '—'}
                  {summary.participant.department ? ` • ${summary.participant.department}` : ''}
                </p>
              </div>
            )}
            {summary.assignedOwner ? (
              <div>
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-primary shrink-0" />
                  <span>{summary.assignedOwner.name}</span>
                  {summary.assignedOwner.employeeId && (
                    <span className="font-mono text-[11px] text-slate-500">
                      ({summary.assignedOwner.employeeId})
                    </span>
                  )}
                </p>
                {summary.assignedOwner.email && (
                  <p className="text-[11px] font-mono text-slate-500 truncate">{summary.assignedOwner.email}</p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Not assigned</p>
            )}
          </div>

          <div
            className={cn(
              'p-3.5 rounded-lg border space-y-1',
              summary.closedBy ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'
            )}
          >
            <p
              className={cn(
                'text-[11px] font-semibold uppercase tracking-wider',
                summary.closedBy ? 'text-emerald-700' : 'text-amber-700'
              )}
            >
              Completion Details
            </p>
            {summary.closedBy ? (
              <>
                <p className="text-sm font-semibold text-slate-900">{summary.closedBy.name}</p>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                  {summary.closedBy.employeeId && (
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono font-semibold text-slate-800 tabular-nums">
                      ID: {summary.closedBy.employeeId}
                    </span>
                  )}
                  {summary.closedBy.role && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                      {summary.closedBy.role}
                    </span>
                  )}
                </div>
                {summary.closedBy.email && (
                  <p className="text-[11px] font-mono text-slate-600 truncate">{summary.closedBy.email}</p>
                )}
                <p className="text-[11px] text-slate-500 pt-0.5 tabular-nums">
                  Completed: {summary.closedBy.timestamp ? formatDateTime(summary.closedBy.timestamp) : 'Completed'}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-amber-900">Pending Completion</p>
                <p className="text-xs text-amber-800/80">{sanitizeAuditDisplayText(summary.currentStatus)}</p>
              </>
            )}
          </div>
        </div>

        {/* All Involved Parties */}
        <div className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-primary" />
            <span>All People Involved ({summary.allInvolvedParties.length})</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {summary.allInvolvedParties.map((p, idx) => (
              <div key={idx} className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                <span className="font-semibold text-primary">{p.roleInActivity}:</span>{' '}
                <span className="font-semibold text-slate-900">{p.name}</span>
                {p.employeeId && <span className="font-mono text-slate-500"> [{p.employeeId}]</span>}
                {p.email && <span className="font-mono text-slate-500"> ({p.email})</span>}
              </div>
            ))}
          </div>
        </div>

        {/* Summary Metrics Strip */}
        {summary.metrics && summary.metrics.length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-1">
            {summary.metrics.map((m, idx) => (
              <div key={idx} className="px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{m.label}</p>
                <p className="text-xs font-semibold text-slate-900 mt-0.5 truncate tabular-nums" title={m.value}>
                  {m.value}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Step-by-Step Chronological Timeline */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-4">
          Chronological Activity Timeline
        </h4>

        {summary.events.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
            No lifecycle events available for this record yet.
          </div>
        ) : (
          <div className="relative pl-6 space-y-3 before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
            {summary.events.map((ev: LifecycleTimelineEvent, idx: number) => {
              const safeEvChanges = formatCompactAuditChanges(ev.changes);
              return (
                <div key={`${ev.id || 'ev'}-${idx}`} className="relative">
                  {/* Timeline node */}
                  <div
                    className={cn(
                      'absolute -left-6 top-1 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-white shadow-2xs',
                      getStageDotClass(ev.stage)
                    )}
                    title={ev.stage}
                  >
                    <StageIcon stage={ev.stage} />
                  </div>

                  <div className="border border-slate-200 rounded-lg p-3 bg-white hover:bg-slate-50/70 transition-colors space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono font-semibold text-slate-600 tabular-nums">
                          Step {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded-full border text-[11px] font-medium',
                            getStageBadgeClass(ev.stage)
                          )}
                        >
                          {ev.stage}
                        </span>
                        <span className="text-xs font-semibold text-slate-900">
                          {normalizeSyMetricText(sanitizeAuditDisplayText(ev.action))}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap tabular-nums">
                        {ev.timestamp ? formatAuditTimestamp(ev.timestamp) : 'N/A'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-700">
                      Performed by{' '}
                      <span className="font-semibold text-slate-900">{normalizeSyMetricText(ev.actor.name || 'System')}</span>
                      {ev.actor.employeeId ? (
                        <span className="font-mono tabular-nums text-slate-700"> [{ev.actor.employeeId}]</span>
                      ) : null}
                      {ev.actor.email ? (
                        <span className="font-mono text-slate-600"> ({ev.actor.email})</span>
                      ) : null}
                    </p>

                    {/* Status & Field Changes */}
                    {safeEvChanges.length > 0 && (
                      <div className="pt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-700">
                        {safeEvChanges.map((c, cIdx) => (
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
              );
            })}
          </div>
        )}
      </div>
        </React.Fragment>
      )}
    </div>
  );
};
