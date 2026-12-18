import type { jsPDF } from 'jspdf';
import { formatAuditTimestamp, formatDate, formatIsoDateOnly, normalizeSyMetricText } from '../lib/utils';
import {
  EnrichedAuditLog,
  formatCompactAuditChanges,
  LifecycleReportSummary,
  sanitizeAuditDisplayText
} from './auditLifecycle';
import { BrandingInfo, drawPdfBrandingHeader, sanitizeReportBrandName } from './pdfBranding';
import { savePdfDocument } from './mobileDownload';

export interface AuditReportPdfRow {
  step: number;
  stage: string;
  timestamp: string;
  action: string;
  changes?: string;
  performedByName: string;
  performedByEmployeeId: string;
  performedByEmail: string;
}

interface AuditReportPdfData {
  title: string;
  createdDate: string;
  initiatedByDisplay: string;
  status: string;
  generatedDate: string;
  rows: AuditReportPdfRow[];
}

function drawAuditStepMarker(doc: jsPDF, x: number, y: number, stage: string, action: string) {
  const act = action.toLowerCase();
  const st = stage.toLowerCase();

  if (st === 'closing' || act.includes('completed') || act.includes('closed')) {
    // Emerald filled circle with crisp check
    doc.setFillColor(22, 163, 74);
    doc.circle(x + 2, y - 1, 2, 'F');
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.45);
    doc.line(x + 1.1, y - 0.9, x + 1.8, y - 0.2);
    doc.line(x + 1.8, y - 0.2, x + 3.0, y - 1.7);
  } else if (st.includes('signature') || act.includes('signed')) {
    // Green-teal signature nib square
    doc.setDrawColor(16, 185, 129);
    doc.setFillColor(236, 253, 245);
    doc.roundedRect(x + 0.2, y - 2.9, 3.6, 3.6, 0.5, 0.5, 'FD');
    doc.setDrawColor(5, 150, 105);
    doc.setLineWidth(0.35);
    doc.line(x + 1.0, y - 0.3, x + 3.0, y - 2.1);
  } else if (act.includes('email') || act.includes('notif') || act.includes('assigned') || act.includes('started signing')) {
    // Blue envelope/dispatch icon
    doc.setDrawColor(2, 132, 199);
    doc.setFillColor(240, 249, 255);
    doc.roundedRect(x + 0.1, y - 2.6, 3.8, 2.9, 0.3, 0.3, 'FD');
    doc.line(x + 0.2, y - 2.5, x + 2.0, y - 1.0);
    doc.line(x + 2.0, y - 1.0, x + 3.8, y - 2.5);
  } else {
    // Warm amber/slate document icon matching reference layout
    doc.setDrawColor(194, 65, 12);
    doc.setFillColor(255, 247, 237);
    doc.rect(x + 0.5, y - 3.0, 3.0, 3.6, 'FD');
    doc.setDrawColor(194, 65, 12);
    doc.setLineWidth(0.25);
    doc.line(x + 1.1, y - 1.9, x + 2.9, y - 1.9);
    doc.line(x + 1.1, y - 1.1, x + 2.9, y - 1.1);
    doc.line(x + 1.1, y - 0.3, x + 2.3, y - 0.3);
  }
}

async function renderFinalAuditReportIntoDoc(
  doc: jsPDF,
  data: AuditReportPdfData,
  branding?: BrandingInfo,
  options?: { startOnNewPage?: boolean }
): Promise<void> {
  if (options?.startOnNewPage) {
    doc.addPage();
  }

  const startPage = (doc as any).internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const companyName = sanitizeReportBrandName(branding?.companyName) || 'SyMetric Systems';

  // Top branding strip (sanitized, preserves logo aspect ratio)
  const headerRes = await drawPdfBrandingHeader(doc, branding, {
    margin,
    topY: 10,
    hideAppName: true,
    rightHeaderText: 'FINAL AUDIT REPORT'
  });

  let curY = headerRes.nextY + 2;

  // Large Sky-Blue Document Title (matching reference screenshot)
  const cleanTitle = normalizeSyMetricText(sanitizeReportBrandName(data.title)) || 'Audit Report';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(19);
  doc.setTextColor(2, 132, 199); // #0284c7
  const titleLines = doc.splitTextToSize(cleanTitle, contentWidth);
  doc.text(titleLines, margin, curY);
  curY += titleLines.length * 7.5 + 1;

  // Sub-header row: "Final Audit Report" left, Date right
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Final Audit Report', margin, curY);
  doc.text(data.generatedDate, pageWidth - margin, curY, { align: 'right' });
  curY += 4.5;

  // Light-gray bordered metadata box: Created / By / Status
  const boxTopY = curY;
  const labelWidth = 34;
  const valWidth = contentWidth - labelWidth - 8;
  const byLines = doc.splitTextToSize(normalizeSyMetricText(data.initiatedByDisplay), valWidth);
  const statusLines = doc.splitTextToSize(normalizeSyMetricText(data.status), valWidth);

  const rowHeight = 5.5;
  const boxHeight =
    6 +
    rowHeight + // Created
    Math.max(rowHeight, byLines.length * 4.5 + 1.5) + // By
    Math.max(rowHeight, statusLines.length * 4.5 + 1.5) + // Status
    3;

  doc.setFillColor(243, 244, 246); // #f3f4f6
  doc.setDrawColor(51, 65, 85); // #334155
  doc.setLineWidth(0.35);
  doc.rect(margin, boxTopY, contentWidth, boxHeight, 'FD');

  let metaY = boxTopY + 6;
  const drawMetaRow = (label: string, valueLines: string[]) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(label, margin + 4, metaY);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(valueLines, margin + 4 + labelWidth, metaY);
    metaY += Math.max(rowHeight, valueLines.length * 4.5 + 1.5);
  };

  drawMetaRow('Created:', [data.createdDate || 'N/A']);
  drawMetaRow('By:', byLines);
  drawMetaRow('Status:', statusLines);

  curY = boxTopY + boxHeight + 10;

  // "<Report Title>" History section
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  const historyHeadingLines = doc.splitTextToSize(`"${cleanTitle}" History`, contentWidth);
  doc.text(historyHeadingLines, margin, curY);
  curY += historyHeadingLines.length * 6 + 3;

  if (data.rows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('No recorded audit trail activity entries found for this selection.', margin, curY + 2);
  }

  // Compact one-event chronological timeline rows
  const textX = margin + 6.5;
  const textWidth = contentWidth - 6.5;
  const eventLineHeight = 3.8;
  const timeLineHeight = 3.3;
  const changeLineHeight = 3.4;
  const eventGap = 2.4;

  for (const row of data.rows) {
    const cleanAction = sanitizeAuditDisplayText(row.action);
    const actorParts = [normalizeSyMetricText(row.performedByName || 'System')];
    if (row.performedByEmployeeId && row.performedByEmployeeId !== '—') {
      actorParts.push(`[${row.performedByEmployeeId}]`);
    }
    if (row.performedByEmail && row.performedByEmail !== '—') {
      actorParts.push(`(${row.performedByEmail})`);
    }
    const performerStr = actorParts.join(' ');
    const eventLine = `Step ${String(row.step).padStart(2, '0')} [${row.stage}] ${normalizeSyMetricText(cleanAction)} — Performed by ${performerStr}`;
    const timeLine = row.timestamp || 'N/A';
    const cleanChanges = row.changes ? normalizeSyMetricText(sanitizeAuditDisplayText(row.changes)) : '';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    const eventLines = doc.splitTextToSize(eventLine, textWidth);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    const timeLines = doc.splitTextToSize(timeLine, textWidth);

    let changeLines: string[] = [];
    if (cleanChanges) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      changeLines = doc.splitTextToSize(cleanChanges, textWidth);
    }

    const blockHeight =
      eventLines.length * eventLineHeight +
      timeLines.length * timeLineHeight +
      (changeLines.length > 0 ? changeLines.length * changeLineHeight + 0.6 : 0) +
      eventGap;

    if (curY + blockHeight > pageHeight - 16) {
      doc.addPage();
      curY = 14;
    }

    drawAuditStepMarker(doc, margin, curY, row.stage, row.action);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(eventLines, textX, curY);
    curY += eventLines.length * eventLineHeight;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(100, 116, 139);
    doc.text(timeLines, textX, curY);
    curY += timeLines.length * timeLineHeight;

    if (changeLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(21, 128, 61);
      doc.text(changeLines, textX, curY + 0.3);
      curY += changeLines.length * changeLineHeight + 0.6;
    }

    curY += eventGap;
  }

  // Consistent footers on the Final Audit Report pages
  const endPage = (doc as any).internal.getNumberOfPages();
  const auditPageCount = endPage - startPage + 1;
  for (let i = startPage; i <= endPage; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${companyName} • Final Audit Report`, margin, pageHeight - 7);
    const pageLabel =
      startPage === 1
        ? `Page ${i} of ${endPage}`
        : `Final Audit Report • Page ${i - startPage + 1} of ${auditPageCount}`;
    doc.text(pageLabel, pageWidth - margin, pageHeight - 7, { align: 'right' });
  }
}

async function renderFinalAuditReportDocument(
  data: AuditReportPdfData,
  filename: string,
  branding?: BrandingInfo
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  await renderFinalAuditReportIntoDoc(doc, data, branding, { startOnNewPage: false });
  savePdfDocument(doc, filename);
}

function buildAuditReportDataFromSummary(summary: LifecycleReportSummary): AuditReportPdfData {
  const initiatorParts = [normalizeSyMetricText(summary.initiatedBy.name)];
  if (summary.initiatedBy.employeeId) initiatorParts.push(`[${summary.initiatedBy.employeeId}]`);
  if (summary.initiatedBy.email) initiatorParts.push(`(${summary.initiatedBy.email})`);

  const rows: AuditReportPdfRow[] = summary.events.map((ev, idx) => {
    const safeChanges = formatCompactAuditChanges(ev.changes);
    const changeStr =
      safeChanges.length > 0
        ? safeChanges
            .map((c) => `${c.field}: ${String(c.from ?? '—')} -> ${String(c.to ?? '—')}`)
            .join(' | ')
        : undefined;

    return {
      step: idx + 1,
      stage: ev.stage,
      timestamp: ev.timestamp ? formatAuditTimestamp(ev.timestamp) : 'N/A',
      action: sanitizeAuditDisplayText(ev.action),
      changes: changeStr,
      performedByName: ev.actor.name || 'System',
      performedByEmployeeId: ev.actor.employeeId || '—',
      performedByEmail: ev.actor.email || '—'
    };
  });

  return {
    title: sanitizeAuditDisplayText(summary.entityTitle || 'Audit Report'),
    createdDate: formatDate(summary.initiatedBy.timestamp || summary.events[0]?.timestamp),
    initiatedByDisplay: initiatorParts.join(' '),
    status: sanitizeAuditDisplayText(summary.currentStatus),
    generatedDate: formatDate(new Date()),
    rows
  };
}

function buildAuditReportDataFromLogs(
  logs: EnrichedAuditLog[],
  reportTitle: string,
  status?: string
): AuditReportPdfData {
  const chronological = [...logs].sort(
    (a, b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime()
  );

  const first = chronological[0];
  const initiator = first?.initiatedBy || first?.actor;
  const initiatorParts = initiator ? [normalizeSyMetricText(initiator.name)] : ['System'];
  if (initiator?.employeeId) initiatorParts.push(`[${initiator.employeeId}]`);
  if (initiator?.email) initiatorParts.push(`(${initiator.email})`);

  const rows: AuditReportPdfRow[] = chronological.map((log, idx) => {
    const safeChanges = formatCompactAuditChanges(log.changes);
    const changeStr =
      safeChanges.length > 0
        ? safeChanges
            .map((c) => `${c.field}: ${String(c.from ?? '—')} -> ${String(c.to ?? '—')}`)
            .join(' | ')
        : undefined;

    return {
      step: idx + 1,
      stage: log.stage,
      timestamp: log.timestamp ? formatAuditTimestamp(log.timestamp) : 'N/A',
      action: sanitizeAuditDisplayText(log.entityTitle ? `${log.action} — ${log.entityTitle}` : log.action),
      changes: changeStr,
      performedByName: log.actor.name || 'System',
      performedByEmployeeId: log.actor.employeeId || '—',
      performedByEmail: log.actor.email || '—'
    };
  });

  return {
    title: reportTitle,
    createdDate: first?.timestamp ? formatDate(first.timestamp) : formatDate(new Date()),
    initiatedByDisplay: initiatorParts.join(' '),
    status: sanitizeAuditDisplayText(status || `${rows.length} Verified Audit Event${rows.length === 1 ? '' : 's'}`),
    generatedDate: formatDate(new Date()),
    rows
  };
}

export async function appendFinalAuditReportPagesToDoc(
  doc: jsPDF,
  summary: LifecycleReportSummary,
  branding?: BrandingInfo,
  options?: { startOnNewPage?: boolean }
): Promise<void> {
  const data = buildAuditReportDataFromSummary(summary);
  await renderFinalAuditReportIntoDoc(doc, data, branding, {
    startOnNewPage: options?.startOnNewPage ?? true
  });
}

export async function appendAuditLogsReportPagesToDoc(
  doc: jsPDF,
  logs: EnrichedAuditLog[],
  reportTitle: string,
  branding?: BrandingInfo,
  options?: { startOnNewPage?: boolean; status?: string }
): Promise<void> {
  const data = buildAuditReportDataFromLogs(logs, reportTitle, options?.status);
  await renderFinalAuditReportIntoDoc(doc, data, branding, {
    startOnNewPage: options?.startOnNewPage ?? true
  });
}

export async function generateFinalAuditReportPdf(
  summary: LifecycleReportSummary,
  branding?: BrandingInfo
): Promise<void> {
  const data = buildAuditReportDataFromSummary(summary);
  const safeId = (summary.entityId || 'report').replace(/[^a-zA-Z0-9_-]/g, '_');
  await renderFinalAuditReportDocument(
    data,
    `final_audit_report_${safeId}_${formatIsoDateOnly(new Date())}.pdf`,
    branding
  );
}

export async function generateAuditLogsListPdf(
  logs: EnrichedAuditLog[],
  reportTitle: string,
  branding?: BrandingInfo,
  options?: {
    status?: string;
    filenamePrefix?: string;
  }
): Promise<void> {
  const data = buildAuditReportDataFromLogs(logs, reportTitle, options?.status);
  const prefix = options?.filenamePrefix || 'final_audit_report';
  await renderFinalAuditReportDocument(
    data,
    `${prefix}_${formatIsoDateOnly(new Date())}.pdf`,
    branding
  );
}

export async function generateSingleActivityAuditReportPdf(
  log: EnrichedAuditLog,
  branding?: BrandingInfo
): Promise<void> {
  const initiator = log.initiatedBy || log.actor;
  const initiatorParts = [normalizeSyMetricText(initiator.name || 'System')];
  if (initiator.employeeId) initiatorParts.push(`[${initiator.employeeId}]`);
  if (initiator.email) initiatorParts.push(`(${initiator.email})`);

  const safeChanges = formatCompactAuditChanges(log.changes);
  const changesText =
    safeChanges.length > 0
      ? safeChanges
          .map((c) => `${c.field}: ${String(c.from ?? '—')} -> ${String(c.to ?? '—')}`)
          .join(' | ')
      : undefined;

  const combinedAction = sanitizeAuditDisplayText(
    log.entityTitle ? `${log.action} — ${log.entityTitle}` : log.action
  );

  const safeId = (log.entityId || log.id || 'activity').replace(/[^a-zA-Z0-9_-]/g, '_');
  const title = log.entityTitle
    ? `${log.entityTitle} (${log.action})`
    : `${log.action} — ${log.module}`;

  await renderFinalAuditReportDocument(
    {
      title,
      createdDate: formatDate(log.timestamp),
      initiatedByDisplay: initiatorParts.join(' '),
      status: `${log.stage} • ${log.resolvedEntityType.replace(/_/g, ' ').toUpperCase()}`,
      generatedDate: formatDate(new Date()),
      rows: [
        {
          step: 1,
          stage: log.stage,
          timestamp: log.timestamp ? formatAuditTimestamp(log.timestamp) : 'N/A',
          action: combinedAction,
          changes: changesText,
          performedByName: log.actor.name || 'System',
          performedByEmployeeId: log.actor.employeeId || '—',
          performedByEmail: log.actor.email || '—'
        }
      ]
    },
    `final_audit_report_${safeId}_${formatIsoDateOnly(log.timestamp || new Date())}.pdf`,
    branding
  );
}

