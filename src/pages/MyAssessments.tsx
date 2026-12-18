import React, { useEffect, useState, useMemo, Suspense, lazy } from 'react';
import { 
  ClipboardList, 
  Clock, 
  CheckCircle2, 
  ArrowRight, 
  Search, 
  Filter, 
  Download, 
  FileText,
  Eye,
  X,
  Loader2,
  Calendar,
  History,
  FileCheck2,
  RotateCcw
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { firestoreService } from '../services/firestoreService';
import { trainingRegisterService } from '../services/trainingRegisterService';
import { useAuth } from '../contexts/AuthContext';
import { Assignment, Template, Submission, Evaluation, User as UserType, Department, AuditLog, TrainingRegisterTemplateConfig } from '../types';
import { formatDate, formatDateTime, formatSignatureDate, cn, formatQuestionnaireVersion } from '../lib/utils';
import { drawPdfBrandingHeader } from '../utils/pdfBranding';
import { BrandLogo } from '../components/BrandLogo';
import { buildEvaluationReportLifecycle, LifecycleReportSummary } from '../utils/auditLifecycle';
import { getCachedAuditLifecycleSummary, setCachedAuditLifecycleSummary } from '../utils/auditReportCache';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';
import { savePdfDocument } from '../utils/mobileDownload';

const LazyAuditLifecyclePanel = lazy(() =>
  import('../components/AuditLifecyclePanel').then((m) => ({ default: m.AuditLifecyclePanel }))
);

interface ResultItem {
  submission: Submission;
  evaluation?: Evaluation;
  template?: Template;
  assignment?: Assignment;
}

export default function MyAssessments() {
  const { user, branding } = useAuth();
  const [assignments, setAssignments] = useState<(Assignment & { template?: Template })[]>([]);
  const [results, setResults] = useState<ResultItem[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pass' | 'fail'>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [exporting, setExporting] = useState(false);
  const [tempSearch, setTempSearch] = useState('');
  const debouncedTempSearch = useDebouncedValue(tempSearch, 300);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedResult, setSelectedResult] = useState<ResultItem | null>(null);
  const [modalExtraData, setModalExtraData] = useState<{ reviewerName: string; deptName: string; } | null>(null);
  const [resultLifecycleSummary, setResultLifecycleSummary] = useState<LifecycleReportSummary | null>(null);
  const [exportingAuditPdf, setExportingAuditPdf] = useState(false);

  useEffect(() => {
    const loadData = async () => {
      if (!user) return;
      const endTimer = startPerfTimer('page', 'MyAssessments');
      setLoading(true);
      try {
        const [allAssignments, allSubmissions, allEvaluations, allTemplates, allDepts] = await Promise.all([
          firestoreService.getCollection<Assignment>('assignments'),
          firestoreService.getCollection<Submission>('submissions'),
          firestoreService.getCollection<Evaluation>('reviews'),
          firestoreService.getCollection<Template>('templates'),
          firestoreService.getCollection<Department>('departments')
        ]);

        setDepartments(allDepts);

        const templateById = new Map<string, Template>();
        for (const t of allTemplates) templateById.set(t.id, t);

        const assignById = new Map<string, Assignment>();
        for (const a of allAssignments) assignById.set(a.id, a);

        const evalBySubId = new Map<string, Evaluation>();
        for (const e of allEvaluations) {
          if (e.submissionId && !evalBySubId.has(e.submissionId)) {
            evalBySubId.set(e.submissionId, e);
          }
        }

        const userIds = new Set(
          [user.uid, user.id, user.email].filter(Boolean).map(v => String(v).trim().toLowerCase())
        );
        const matchesCurrentUser = (val?: string | null) =>
          Boolean(val && userIds.has(String(val).trim().toLowerCase()));

        const userSubmissions = allSubmissions.filter(s => matchesCurrentUser(s.employeeId));
        const subsByAssignId = new Map<string, Submission[]>();
        for (const s of userSubmissions) {
          const arr = subsByAssignId.get(s.assignmentId) || [];
          arr.push(s);
          subsByAssignId.set(s.assignmentId, arr);
        }

        const nowMs = Date.now();
        const userAssignments = allAssignments.filter(a => {
          const isTarget =
            (a.targetIds || []).some(tid => matchesCurrentUser(tid)) ||
            (user.departmentId && (a.targetIds || []).includes(user.departmentId));
          if (!isTarget || a.status !== 'active') return false;

          if (new Date(a.dueDate).getTime() < nowMs) return false;

          const assignmentSubs = subsByAssignId.get(a.id) || [];
          const isPending = assignmentSubs.some(s => s.status === 'submitted' || s.status === 'under_review');
          if (isPending) return false;

          const hasPassed = assignmentSubs.some(s => {
            if (s.status !== 'completed') return false;
            return evalBySubId.get(s.id)?.result === 'pass';
          });
          if (hasPassed) return false;

          const attemptLimit = a.attemptLimit || 1;
          const completedSubsCount = assignmentSubs.filter(s => s.status !== 'in_progress').length;
          const hasInProgress = assignmentSubs.some(s => s.status === 'in_progress');
          if (completedSubsCount >= attemptLimit && !hasInProgress) return false;

          return true;
        });

        const assignmentsWithTemplates = userAssignments
          .map(a => ({
            ...a,
            template: templateById.get(a.templateId),
            submission: (subsByAssignId.get(a.id) || []).find(s => s.status === 'in_progress')
          }))
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        setAssignments(assignmentsWithTemplates);

        const resultsData = userSubmissions
          .filter(s => s.status === 'submitted' || s.status === 'under_review' || s.status === 'completed')
          .map(s => {
            const evaluation = evalBySubId.get(s.id);
            const assignment = assignById.get(s.assignmentId);
            const template = templateById.get(assignment?.templateId || (s as any).templateId || '');
            return {
              submission: s,
              evaluation,
              template,
              assignment
            };
          });

        setResults(resultsData.sort((a, b) => 
          new Date(b.submission.submittedAt).getTime() - new Date(a.submission.submittedAt).getTime()
        ));
        endTimer({ activeAssignments: assignmentsWithTemplates.length, results: resultsData.length });
      } catch (error) {
        console.error('Error loading data:', error);
      } finally {
        setLoading(false);
      }
    };

    void loadData();
  }, [user]);

  useEffect(() => {
    setSearchQuery(debouncedTempSearch);
    setCurrentPage(1);
  }, [debouncedTempSearch]);

  const filteredResults = useMemo(() => {
    const queryLower = searchQuery.toLowerCase();
    return results.filter(item => {
      const templateName = item.template?.name || 'Unknown Assessment';
      const assignmentId = item.assignment?.id || '';
      const matchesSearch = !queryLower || templateName.toLowerCase().includes(queryLower) || 
                           assignmentId.toLowerCase().includes(queryLower);
      const matchesStatus = statusFilter === 'all' || item.evaluation?.result === statusFilter;
      
      let matchesDate = true;
      if (startDate || endDate) {
        const submittedDate = new Date(item.submission.submittedAt);
        submittedDate.setHours(0, 0, 0, 0);
        
        if (startDate) {
          const start = new Date(startDate);
          start.setHours(0, 0, 0, 0);
          if (submittedDate < start) matchesDate = false;
        }
        
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(0, 0, 0, 0);
          if (submittedDate > end) matchesDate = false;
        }
      }

      return matchesSearch && matchesStatus && matchesDate;
    });
  }, [results, searchQuery, statusFilter, startDate, endDate]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, startDate, endDate]);

  const paginatedResults = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredResults.slice(start, start + pageSize);
  }, [filteredResults, currentPage, pageSize]);

  const buildResultLifecycleForItem = async (item: ResultItem): Promise<LifecycleReportSummary> => {
    const cacheKey = `eval:${item.submission.id}`;
    const versionKey = `${item.submission.status}|${item.evaluation?.reviewedAt || ''}`;
    const cached = getCachedAuditLifecycleSummary(cacheKey, versionKey);
    if (cached) return cached;

    const entityIds = [item.submission.id, item.assignment?.id || '', item.evaluation?.id || ''].filter(Boolean);
    const [relatedLogs, allUsers, tmplCfg] = await Promise.all([
      firestoreService.getAuditLogsForEntity<AuditLog>(entityIds).catch(() => [] as AuditLog[]),
      firestoreService.getCollection<UserType>('users').catch(() => (user ? [user] : [])),
      trainingRegisterService.getTemplateConfig().catch(() => null as TrainingRegisterTemplateConfig | null)
    ]);
    const summary = buildEvaluationReportLifecycle({
      submission: item.submission,
      assignment: item.assignment || null,
      evaluation: item.evaluation || null,
      template: item.template || null,
      users: allUsers.length > 0 ? allUsers : (user ? [user] : []),
      departments,
      logs: relatedLogs,
      templateConfig: tmplCfg
    });
    setCachedAuditLifecycleSummary(cacheKey, versionKey, summary, item.submission.status === 'completed');
    return summary;
  };

  const handleViewReport = async (item: ResultItem) => {
    setSelectedResult(item);
    setResultLifecycleSummary(null);
    if (item.evaluation) {
      try {
        const [reviewer, dept] = await Promise.all([
          firestoreService.getDocument<UserType>('users', item.evaluation.reviewerId),
          user?.departmentId ? firestoreService.getDocument<Department>('departments', user.departmentId) : Promise.resolve(null)
        ]);
        const trainerName = reviewer?.displayName === 'System Admin' ? (user?.displayName || 'Super Admin') : (reviewer?.displayName || 'N/A');
        setModalExtraData({
          reviewerName: trainerName,
          deptName: dept?.name || 'N/A'
        });
      } catch (error) {
        console.error('Error fetching modal extra data:', error);
        setModalExtraData({ reviewerName: 'N/A', deptName: 'N/A' });
      }
    } else {
      const dept = user?.departmentId
        ? await firestoreService.getDocument<Department>('departments', user.departmentId).catch(() => null)
        : null;
      setModalExtraData({ reviewerName: 'Pending Evaluation', deptName: dept?.name || 'N/A' });
    }

    try {
      const summary = await buildResultLifecycleForItem(item);
      setResultLifecycleSummary(summary);
    } catch (err) {
      console.error('Failed to build report lifecycle summary:', err);
    }
  };

  const handleDownloadRowAuditPdf = async (item: ResultItem) => {
    setExportingAuditPdf(true);
    try {
      const [summary, { generateFinalAuditReportPdf }] = await Promise.all([
        buildResultLifecycleForItem(item),
        import('../utils/finalAuditReportPdf')
      ]);
      await generateFinalAuditReportPdf(summary, branding);
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to download Final Audit Report PDF:', err);
      toast.error('Failed to download Final Audit Report PDF.');
    } finally {
      setExportingAuditPdf(false);
    }
  };

  const handleDownloadIndividualReport = async (item: ResultItem, withFinalAuditReport = false) => {
    if (!item.evaluation) {
      toast.error('Evaluation report not found for this submission.');
      return;
    }

    setExporting(true);
    try {
      const submission = item.submission;
      const evaluation = item.evaluation;
      const template = item.template;
      const assignment = item.assignment;

      // Fetch additional data and PDF libs in parallel
      const [reviewer, dept, { jsPDF }, { default: autoTable }] = await Promise.all([
        firestoreService.getDocument<UserType>('users', evaluation.reviewerId),
        user?.departmentId ? firestoreService.getDocument<Department>('departments', user.departmentId) : Promise.resolve(null),
        import('jspdf'),
        import('jspdf-autotable')
      ]);

      const doc = new jsPDF();
      const primaryColor = branding.primaryColor || '#0f172a';

      // Render consistent branding header preserving logo aspect ratio and typography (without AssessPro name)
      const { nextY } = await drawPdfBrandingHeader(doc, branding, {
        margin: 14,
        topY: 10,
        rightHeaderText: 'Confidential - Evaluation Report',
        showDivider: true,
        hideAppName: true
      });

      // Header
      doc.setFontSize(16);
      doc.setTextColor(primaryColor);
      doc.text('Evaluation Report', 14, nextY + 3);

      doc.setFontSize(9);
      doc.setTextColor(100);
      doc.text(`Generated on: ${formatDateTime(new Date())}`, 14, nextY + 9);

      // Employee Info
      doc.setDrawColor(220);
      doc.line(14, nextY + 13, 196, nextY + 13);

      const infoHeaderY = nextY + 20;
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text('Employee Information', 14, infoHeaderY);
      doc.text('SOP Information', 110, infoHeaderY);

      const infoStartY = infoHeaderY + 7;
      doc.setFontSize(9.5);
      doc.setTextColor(30, 41, 59);
      doc.text(`Name: ${user?.displayName || 'N/A'}`, 14, infoStartY);
      doc.text(`Employee ID: ${user?.employeeId || 'N/A'}`, 14, infoStartY + 6);
      doc.text(`Email: ${user?.email || 'N/A'}`, 14, infoStartY + 12);
      doc.text(`Department: ${dept?.name || 'N/A'}`, 14, infoStartY + 18);
      doc.text(`Designation: ${user?.designation || 'N/A'}`, 14, infoStartY + 24);

      // Assessment Info
      const trainerName = reviewer?.displayName === 'System Admin' ? (user?.displayName || 'Super Admin') : (reviewer?.displayName || 'N/A');
      doc.text(`SOP Name: ${template?.name || 'N/A'}`, 110, infoStartY);
      const sopVersion = formatQuestionnaireVersion(template?.version);
      doc.text(`SOP Version: ${sopVersion || '—'}`, 110, infoStartY + 6);
      doc.text(`Trainer Name: ${trainerName}`, 110, infoStartY + 12);
      doc.text(`Submitted At: ${formatDateTime(submission.submittedAt)}`, 110, infoStartY + 18);
      doc.text(`Duration: ${Math.floor(submission.durationTaken / 60)}m ${submission.durationTaken % 60}s`, 110, infoStartY + 24);

      // Assessment Description
      let currentY = infoStartY + 34;
      if (template?.description) {
        doc.setDrawColor(230);
        doc.line(14, currentY - 2, 196, currentY - 2);
        
        doc.setFontSize(10);
        doc.setTextColor(primaryColor);
        doc.text('SOP Overview', 14, currentY + 5);
        
        doc.setFontSize(8);
        doc.setTextColor(80);
        
        const descY = currentY + 10;
        const splitDesc = doc.splitTextToSize(`Template: ${template.description}`, 182);
        doc.text(splitDesc, 14, descY);
        currentY = descY + (splitDesc.length * 4) + 7;
      }

      // Summary
      doc.setFillColor(245, 247, 250);
      doc.rect(14, currentY, 182, 30, 'F');
      
      doc.setFontSize(14);
      doc.setTextColor(primaryColor);
      doc.text('Evaluation Summary', 20, currentY + 10);
      
      doc.setFontSize(12);
      doc.setTextColor(evaluation.result === 'pass' ? '#10b981' : '#ef4444');
      doc.text(`Result: ${evaluation.result.toUpperCase()}`, 20, currentY + 20);
      
      doc.setTextColor(0);
      doc.text(`Final Score: ${evaluation.finalScore.toFixed(1)}%`, 110, currentY + 20);

      // Detailed Marks
      doc.setFontSize(12);
      doc.text('Detailed SOP Results', 14, currentY + 40);

      const formatAnswer = (answer: any) => {
        if (answer === undefined || answer === null) return '-';
        if (typeof answer === 'string') return answer;
        if (Array.isArray(answer)) return answer.join(', ');
        if (typeof answer === 'object' && answer.name) return `File: ${answer.name}`;
        return String(answer);
      };

      const tableData = template?.questions.map((q, index) => {
        const score = (evaluation.questionScores || {})[q.id] || 0;
        const comment = (evaluation.questionComments || {})[q.id] || '-';
        const status = score > 0 ? 'Correct' : 'Wrong';
        const answer = submission.answers[q.id];
        
        return [
          index + 1,
          q.text,
          formatAnswer(answer),
          status,
          comment
        ];
      }) || [];

      autoTable(doc, {
        startY: currentY + 45,
        margin: { left: 14, right: 14 },
        head: [['#', 'Question', 'Employee Answer', 'Result', 'Comments']],
        body: tableData,
        theme: 'grid',
        styles: { fontSize: 8.5, cellPadding: 3, overflow: 'linebreak', valign: 'top' },
        headStyles: { fillColor: primaryColor, valign: 'middle' },
        columnStyles: {
          0: { cellWidth: 10, halign: 'center' },
          1: { cellWidth: 56 },
          2: { cellWidth: 48 },
          3: { cellWidth: 24, halign: 'center' },
          4: { cellWidth: 44 }
        }
      });

      const finalY = (doc as any).lastAutoTable.finalY + 10;

      // Reviewer Comments
      if (finalY < 245) {
        doc.setFontSize(12);
        doc.text('Reviewer Feedback', 14, finalY);
        doc.setFontSize(10);
        const splitComments = doc.splitTextToSize(`Overall Comments: ${evaluation.overallComments || 'None'}`, 182);
        doc.text(splitComments, 14, finalY + 8);
        const reviewerY = finalY + 8 + Math.max(splitComments.length * 5, 6) + 2;
        doc.text(`Reviewer: ${trainerName}`, 14, reviewerY);

        // Digital Signatures
        const sigY = reviewerY + 26;
        
        // Employee Signature
        doc.setDrawColor(200);
        doc.line(14, sigY, 90, sigY);
        doc.setFontSize(10);
        doc.setTextColor(primaryColor);
        doc.setFont('helvetica', 'italic');
        doc.text(user?.displayName || 'N/A', 14, sigY - 2);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100);
        doc.setFontSize(8);
        doc.text('Employee Digital Signature', 14, sigY + 5);
        doc.text(`Date & Time: ${formatSignatureDate(submission.submittedAt)}`, 14, sigY + 10);
        
        // Reviewer Signature
        doc.line(120, sigY, 196, sigY);
        doc.setTextColor(primaryColor);
        doc.setFont('helvetica', 'italic');
        doc.text(trainerName, 120, sigY - 2);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100);
        doc.setFontSize(8);
        doc.text('Reviewer Digital Signature', 120, sigY + 5);
        doc.text(`Date & Time: ${formatSignatureDate(evaluation.reviewedAt)}`, 120, sigY + 10);
      } else {
        doc.addPage();
        doc.setFontSize(12);
        doc.text('Reviewer Feedback', 14, 20);
        doc.setFontSize(10);
        const splitComments = doc.splitTextToSize(`Overall Comments: ${evaluation.overallComments || 'None'}`, 182);
        doc.text(splitComments, 14, 28);
        const reviewerY = 28 + Math.max(splitComments.length * 5, 6) + 2;
        doc.text(`Reviewer: ${trainerName}`, 14, reviewerY);

        // Digital Signatures on new page
        const sigY = reviewerY + 26;
        // Employee Signature
        doc.setDrawColor(200);
        doc.line(14, sigY, 90, sigY);
        doc.setFontSize(10);
        doc.setTextColor(primaryColor);
        doc.setFont('helvetica', 'italic');
        doc.text(user?.displayName || 'N/A', 14, sigY - 2);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100);
        doc.setFontSize(8);
        doc.text('Employee Digital Signature', 14, sigY + 5);
        doc.text(`Date & Time: ${formatSignatureDate(submission.submittedAt)}`, 14, sigY + 10);
        
        // Reviewer Signature
        doc.line(120, sigY, 196, sigY);
        doc.setTextColor(primaryColor);
        doc.setFont('helvetica', 'italic');
        doc.text(trainerName, 120, sigY - 2);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100);
        doc.setFontSize(8);
        doc.text('Reviewer Digital Signature', 120, sigY + 5);
        doc.text(`Date & Time: ${formatSignatureDate(evaluation.reviewedAt)}`, 120, sigY + 10);
      }

      const userName = (user?.displayName || 'Unknown').replace(/\s+/g, '_');
      const templateName = (template?.name || 'Assessment').replace(/\s+/g, '_');

      if (withFinalAuditReport) {
        const [lifecycleSummary, { appendFinalAuditReportPagesToDoc }] = await Promise.all([
          buildResultLifecycleForItem(item),
          import('../utils/finalAuditReportPdf')
        ]);
        await appendFinalAuditReportPagesToDoc(doc, lifecycleSummary, branding, {
          startOnNewPage: true
        });
        savePdfDocument(doc, `Final_Report_${userName}_${templateName}_With_Final_Audit_Report.pdf`);
        toast.success('Document with Final Audit Report downloaded successfully.');
      } else {
        savePdfDocument(doc, `Final_Report_${userName}_${templateName}.pdf`);
        toast.success('Report downloaded successfully.');
      }

      await firestoreService.logActivity(
        withFinalAuditReport ? 'Downloaded Evaluation Report with Final Audit Report' : 'Downloaded Evaluation Report',
        'Assessments',
        { submissionId: submission.id, templateName: template?.name, withFinalAuditReport },
        user?.uid,
        user?.email,
        { entityType: 'assessment_report', entityId: submission.id, entityTitle: `${user?.displayName || 'Employee'} - ${template?.name || 'Assessment'}` }
      );
    } catch (error: any) {
      console.error('Evaluation report download failed:', error);
      toast.error(error.message || 'Failed to download evaluation report.');
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-8 pb-12 animate-pulse">
        <div className="space-y-2">
          <div className="h-7 w-52 bg-slate-200 rounded-md" />
          <div className="h-4 w-80 bg-slate-200/80 rounded-md" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-card rounded-xl border border-slate-200 p-6 space-y-4">
              <div className="flex justify-between">
                <div className="w-9 h-9 bg-slate-200 rounded-lg" />
                <div className="w-16 h-5 bg-slate-200 rounded-full" />
              </div>
              <div className="h-5 w-3/4 bg-slate-200 rounded" />
              <div className="h-4 w-full bg-slate-100 rounded" />
              <div className="h-9 w-full bg-slate-200 rounded-lg pt-2" />
            </div>
          ))}
        </div>
        <div className="bg-card rounded-xl border border-slate-200 h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-10 pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">My Learning Portal</h1>
          <p className="text-sm text-slate-500 mt-1">Manage your assessments, view results, and track your progress.</p>
        </div>
      </div>

      {/* Active Assessments Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-primary" />
            <h2 className="text-base font-semibold text-slate-900">Active Assessments</h2>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">{assignments.length} Assigned</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {assignments.length > 0 ? (
            assignments.map((assignment) => (
              <div key={assignment.id} className="bg-card rounded-xl border border-slate-200 shadow-xs hover:border-slate-300 hover:shadow-sm transition-all overflow-hidden flex flex-col">
                <div className="p-5 flex-1">
                  <div className="flex items-center justify-between gap-2 mb-3.5">
                    <div className="w-9 h-9 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center shrink-0">
                      <ClipboardList className="w-4 h-4 text-primary" />
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {assignment.isReassessment && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          One-Time Re-Assessment
                        </span>
                      )}
                      <span className={cn(
                        "px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border",
                        assignment.status === 'active'
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-100 text-slate-700 border-slate-200"
                      )}>
                        {assignment.status}
                      </span>
                    </div>
                  </div>
                  
                  <h3 className="text-base font-semibold text-slate-900 mb-1.5">{assignment.template?.name || 'Untitled Assessment'}</h3>
                  <p className="text-sm text-slate-500 line-clamp-2 mb-4">
                    {assignment.template?.description || 'No description provided.'}
                  </p>

                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Due: <span className="font-medium text-slate-700">{formatDate(assignment.dueDate)}</span></span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
                      <span><span className="font-medium text-slate-700">{assignment.template?.questions.length || 0}</span> Questions</span>
                    </div>
                  </div>
                </div>

                <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-200/80">
                  <Link 
                    to={`/portal/${assignment.id}`}
                    className={cn(
                      "w-full h-9 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2",
                      (assignment as any).submission
                        ? "bg-amber-600 text-white hover:bg-amber-700"
                        : "bg-primary text-primary-foreground hover:bg-primary/90"
                    )}
                  >
                    <span>{(assignment as any).submission ? 'Resume Assessment' : 'Start Assessment'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            ))
          ) : (
            <div className="col-span-full py-12 text-center bg-card rounded-xl border border-dashed border-slate-300">
              <div className="w-11 h-11 bg-slate-100 rounded-xl flex items-center justify-center mx-auto mb-3">
                <ClipboardList className="w-5 h-5 text-slate-400" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">No assessments assigned</h3>
              <p className="text-sm text-slate-500 mt-1">You're all caught up! Check back later for new assignments.</p>
            </div>
          )}
        </div>
      </section>

      {/* Results Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-primary" />
            <h2 className="text-base font-semibold text-slate-900">Final Assessment Results</h2>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">{filteredResults.length} Records</span>
        </div>

        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between bg-card p-3.5 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex flex-1 w-full gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input 
                  type="text"
                  aria-label="Search by assessment name"
                  placeholder="Search by assessment name..."
                  className="w-full h-10 pl-9 pr-3 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                  value={tempSearch}
                  onChange={(e) => setTempSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && setSearchQuery(tempSearch)}
                />
              </div>
              <button 
                type="button"
                onClick={() => setSearchQuery(tempSearch)}
                className="h-10 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Search className="w-4 h-4" />
                <span>Search</span>
              </button>
            </div>
            
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto">
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
                <Calendar className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
                <input 
                  type="date"
                  aria-label="Filter from date"
                  className="flex-1 sm:flex-initial min-w-0 h-10 px-3 bg-white border border-slate-300 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-sm tabular-nums"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
                <span className="text-xs text-slate-400 shrink-0">to</span>
                <input 
                  type="date"
                  aria-label="Filter to date"
                  className="flex-1 sm:flex-initial min-w-0 h-10 px-3 bg-white border border-slate-300 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-sm tabular-nums"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Filter className="w-4 h-4 text-slate-400 shrink-0" />
                <select 
                  aria-label="Filter by result status"
                  className="flex-1 sm:flex-initial h-10 px-3 bg-white border border-slate-300 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-sm font-medium text-slate-700"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                >
                  <option value="all">All Results</option>
                  <option value="pass">Passed</option>
                  <option value="fail">Failed</option>
                </select>
              </div>
            </div>
          </div>

          <div className="bg-card rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            {/* Mobile Stacked Result Cards (< md) */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredResults.length > 0 ? (
                paginatedResults.map((item, index) => (
                  <div key={item.submission.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">#{(currentPage - 1) * pageSize + index + 1}</span>
                        <h3 className="text-sm font-semibold text-slate-900 break-words">{item.template?.name || 'Unknown Assessment'}</h3>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{formatDate(item.submission.submittedAt)}</p>
                      </div>
                      {item.evaluation ? (
                        <span className={cn(
                          "inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border shrink-0",
                          item.evaluation.result === 'pass'
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-rose-50 text-rose-700 border-rose-200"
                        )}>
                          {item.evaluation.result}
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                          Under Review
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 rounded-lg p-2.5 border border-slate-200/80">
                      <div>
                        <span className="text-slate-500 block">Status</span>
                        <span className="font-semibold text-slate-800 capitalize">{item.submission.status.replace('_', ' ')}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Score</span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {item.evaluation ? `${item.evaluation.finalScore.toFixed(1)}%` : 'Pending'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <button 
                        type="button"
                        onClick={() => handleViewReport(item)}
                        className="flex-1 min-h-[44px] px-3 bg-primary/10 text-primary border border-primary/20 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <Eye className="w-4 h-4" />
                        <span>View</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadRowAuditPdf(item)}
                        disabled={exportingAuditPdf}
                        aria-label="Download Final Audit Report PDF"
                        className="min-w-[44px] min-h-[44px] px-3 bg-sky-50 text-sky-700 border border-sky-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        {exportingAuditPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <History className="w-4 h-4" />}
                        <span>Audit</span>
                      </button>
                      {item.evaluation && (
                        <>
                          <button 
                            type="button"
                            onClick={() => handleDownloadIndividualReport(item, false)}
                            disabled={exporting}
                            aria-label="Download evaluation PDF"
                            className="min-w-[44px] min-h-[44px] px-3 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                            <span>PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadIndividualReport(item, true)}
                            disabled={exporting}
                            aria-label="Download document with Final Audit Report"
                            className="min-w-[44px] min-h-[44px] px-3 bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
                            <span>Full</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-4 py-10 text-center">
                  <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-700">No results found matching your criteria</p>
                  <p className="text-xs text-slate-500 mt-0.5">Try clearing your search or adjusting the date filters.</p>
                </div>
              )}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block overflow-x-auto max-h-[540px]">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200">
                  <tr className="text-slate-500 text-[11px] font-semibold uppercase tracking-wider">
                    <th className="px-5 py-3">S.No</th>
                    <th className="px-5 py-3">Assessment</th>
                    <th className="px-5 py-3">Submitted Date</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Score</th>
                    <th className="px-5 py-3">Result</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredResults.length > 0 ? (
                    paginatedResults.map((item, index) => (
                      <tr key={item.submission.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-5 py-3.5 text-sm font-medium text-slate-500 tabular-nums">
                          {(currentPage - 1) * pageSize + index + 1}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="text-sm font-medium text-slate-900">{item.template?.name || 'Unknown Assessment'}</div>
                        </td>
                        <td className="px-5 py-3.5 text-sm text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDate(item.submission.submittedAt)}
                        </td>
                        <td className="px-5 py-3.5">
                          <span className={cn(
                            "inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border whitespace-nowrap",
                            item.submission.status === 'completed'
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          )}>
                            {item.submission.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="text-sm font-semibold text-slate-900 tabular-nums">
                            {item.evaluation ? `${item.evaluation.finalScore.toFixed(1)}%` : 'Pending'}
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          {item.evaluation ? (
                            <span className={cn(
                              "inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border",
                              item.evaluation.result === 'pass'
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-rose-50 text-rose-700 border-rose-200"
                            )}>
                              {item.evaluation.result}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400 italic">Under Review</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="flex justify-end gap-1">
                            <button 
                              type="button"
                              onClick={() => handleViewReport(item)}
                              aria-label="View evaluation report"
                              className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-500 hover:text-slate-900"
                              title="View Report"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadRowAuditPdf(item)}
                              disabled={exportingAuditPdf}
                              aria-label="Download Final Audit Report PDF"
                              className="p-2 hover:bg-sky-50 rounded-lg transition-colors text-sky-600 disabled:opacity-50"
                              title="Final Audit Report PDF"
                            >
                              {exportingAuditPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <History className="w-4 h-4" />}
                            </button>
                            {item.evaluation && (
                              <>
                                <button 
                                  type="button"
                                  onClick={() => handleDownloadIndividualReport(item, false)}
                                  disabled={exporting}
                                  aria-label="Download evaluation PDF"
                                  className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-500 hover:text-primary disabled:opacity-50"
                                  title="Download PDF"
                                >
                                  {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadIndividualReport(item, true)}
                                  disabled={exporting}
                                  aria-label="Download document with Final Audit Report"
                                  className="p-2 hover:bg-indigo-50 rounded-lg transition-colors text-indigo-600 disabled:opacity-50"
                                  title="Download Document with Final Audit Report"
                                >
                                  {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="px-6 py-12 text-center">
                        <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                        <p className="text-sm font-medium text-slate-700">No results found matching your criteria</p>
                        <p className="text-xs text-slate-500 mt-0.5">Try clearing your search or adjusting the date filters.</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <PaginationBar
              currentPage={currentPage}
              totalItems={filteredResults.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setCurrentPage(1);
              }}
              itemLabel="results"
            />
          </div>
        </div>
      </section>

      {/* Result Details Modal */}
      {selectedResult && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="result-modal-title"
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-xs z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-card w-full sm:max-w-4xl rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90dvh]">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <BrandLogo area="reports" size="md" className="hidden sm:flex shrink-0" />
                <div className="min-w-0">
                  <h2 id="result-modal-title" className="text-base sm:text-lg font-semibold text-slate-900 truncate">{selectedResult.template?.name || 'Assessment Details'}</h2>
                  <p className="text-xs text-slate-500 tabular-nums">Submitted on {formatDateTime(selectedResult.submission.submittedAt)}</p>
                </div>
              </div>
              <button 
                type="button"
                aria-label="Close report modal"
                onClick={() => {
                  setSelectedResult(null);
                  setModalExtraData(null);
                  setResultLifecycleSummary(null);
                }}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-4 sm:p-8 overflow-y-auto touch-scroll flex-1 space-y-6">
              {/* Info Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3 p-4 rounded-xl bg-slate-50/70 border border-slate-200/80">
                  <h4 className="font-semibold text-[11px] uppercase text-slate-500 tracking-wider border-b border-slate-200 pb-2">Employee Information</h4>
                  <div className="grid grid-cols-[115px_1fr] gap-x-3 gap-y-2 text-sm">
                    <span className="text-slate-500">Name:</span>
                    <span className="font-medium text-slate-900 break-words">{user?.displayName || 'N/A'}</span>
                    <span className="text-slate-500">Employee ID:</span>
                    <span className="font-medium font-mono text-primary break-words">{user?.employeeId || 'N/A'}</span>
                    <span className="text-slate-500">Email:</span>
                    <span className="font-medium text-slate-900 break-words">{user?.email || 'N/A'}</span>
                    <span className="text-slate-500">Department:</span>
                    <span className="font-medium text-slate-900 break-words">{modalExtraData?.deptName || 'Loading...'}</span>
                    <span className="text-slate-500">Designation:</span>
                    <span className="font-medium text-slate-900 break-words">{user?.designation || 'N/A'}</span>
                  </div>
                </div>
                <div className="space-y-3 p-4 rounded-xl bg-slate-50/70 border border-slate-200/80">
                  <h4 className="font-semibold text-[11px] uppercase text-slate-500 tracking-wider border-b border-slate-200 pb-2">SOP Information</h4>
                  <div className="grid grid-cols-[115px_1fr] gap-x-3 gap-y-2 text-sm">
                    <span className="text-slate-500">SOP Name:</span>
                    <span className="font-medium text-slate-900 break-words">{selectedResult.template?.name || 'N/A'}</span>
                    <span className="text-slate-500">SOP Version:</span>
                    <span className="font-mono font-semibold text-primary break-words">{formatQuestionnaireVersion(selectedResult.template?.version) || '—'}</span>
                    <span className="text-slate-500">Trainer Name:</span>
                    <span className="font-medium text-slate-900 break-words">{modalExtraData?.reviewerName || 'Loading...'}</span>
                    <span className="text-slate-500">Submitted At:</span>
                    <span className="font-medium text-slate-900 tabular-nums break-words">{formatDateTime(selectedResult.submission.submittedAt)}</span>
                    <span className="text-slate-500">Duration:</span>
                    <span className="font-medium text-slate-900 tabular-nums break-words">
                      {Math.floor(selectedResult.submission.durationTaken / 60)}m {selectedResult.submission.durationTaken % 60}s
                    </span>
                  </div>
                </div>
              </div>

              {/* SOP Overview */}
              {selectedResult.template?.description && (
                <div className="bg-slate-50/60 p-4 rounded-xl border border-slate-200">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Template Details</p>
                  <p className="text-sm text-slate-700">{selectedResult.template.description}</p>
                </div>
              )}

              {/* Summary Section */}
              <div className="bg-slate-50/80 rounded-xl p-6 flex items-center justify-around border border-slate-200">
                <div className="text-center">
                  <p className="text-[11px] text-slate-500 uppercase font-semibold tracking-wider mb-2">Final Result</p>
                  <span className={cn(
                    "inline-flex px-5 py-1.5 rounded-full text-base font-semibold border",
                    selectedResult.evaluation?.result === 'pass' 
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200" 
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  )}>
                    {selectedResult.evaluation?.result?.toUpperCase() || 'PENDING'}
                  </span>
                </div>
                <div className="w-px h-14 bg-slate-200" />
                <div className="text-center">
                  <p className="text-[11px] text-slate-500 uppercase font-semibold tracking-wider mb-2">Final Score</p>
                  <span className="text-3xl font-semibold text-primary tabular-nums">
                    {selectedResult.evaluation ? `${selectedResult.evaluation.finalScore.toFixed(1)}%` : 'N/A'}
                  </span>
                </div>
              </div>

              {selectedResult.evaluation ? (
                <>
                  {/* Detailed Results Table & Mobile Cards */}
                  <div className="space-y-3">
                    <h4 className="font-semibold text-base text-slate-900 flex items-center gap-2">
                      <ClipboardList className="w-4 h-4 text-primary" />
                      <span>Detailed SOP Results</span>
                    </h4>
                    {/* Mobile Cards (< md) */}
                    <div className="md:hidden space-y-2.5">
                      {selectedResult.template?.questions.map((q, index) => {
                        const score = selectedResult.evaluation?.questionScores[q.id] || 0;
                        const isCorrect = score > 0;
                        const answer = selectedResult.submission.answers[q.id];
                        const formatAnswer = (ans: any) => {
                          if (ans === undefined || ans === null) return '-';
                          if (typeof ans === 'string') return ans;
                          if (Array.isArray(ans)) return ans.join(', ');
                          if (typeof ans === 'object' && ans.name) return `File: ${ans.name}`;
                          return String(ans);
                        };
                        return (
                          <div key={q.id} className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-mono font-semibold text-slate-500">Q{index + 1}</span>
                              <span className={cn(
                                "inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border",
                                isCorrect ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                              )}>
                                {isCorrect ? 'Correct' : 'Wrong'}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-slate-900 break-words">{q.text}</p>
                            <div className="text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200/80 space-y-1">
                              <p className="text-slate-500 font-semibold uppercase tracking-wider text-[10px]">Employee Answer</p>
                              <p className="text-slate-800 break-words">{formatAnswer(answer)}</p>
                            </div>
                            {selectedResult.evaluation?.questionComments[q.id] && (
                              <p className="text-xs text-slate-500 italic break-words">
                                Comment: {selectedResult.evaluation.questionComments[q.id]}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table (>= md) */}
                    <div className="hidden md:block border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-left text-sm border-collapse">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase tracking-wider">
                          <tr>
                            <th className="px-4 py-3 w-12 text-center">#</th>
                            <th className="px-4 py-3">Question</th>
                            <th className="px-4 py-3">Employee Answer</th>
                            <th className="px-4 py-3 w-28 text-center">Result</th>
                            <th className="px-4 py-3">Comments</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedResult.template?.questions.map((q, index) => {
                            const score = selectedResult.evaluation?.questionScores[q.id] || 0;
                            const isCorrect = score > 0;
                            const answer = selectedResult.submission.answers[q.id];
                            
                            const formatAnswer = (ans: any) => {
                              if (ans === undefined || ans === null) return '-';
                              if (typeof ans === 'string') return ans;
                              if (Array.isArray(ans)) return ans.join(', ');
                              if (typeof ans === 'object' && ans.name) return `File: ${ans.name}`;
                              return String(ans);
                            };

                            return (
                              <tr key={q.id} className="hover:bg-slate-50/70 transition-colors align-top">
                                <td className="px-4 py-3 text-center text-slate-500 tabular-nums whitespace-nowrap">{index + 1}</td>
                                <td className="px-4 py-3 font-medium text-slate-900">{q.text}</td>
                                <td className="px-4 py-3 text-slate-600 break-words">
                                  {formatAnswer(answer)}
                                </td>
                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                  <span className={cn(
                                    "inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border",
                                    isCorrect ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                                  )}>
                                    {isCorrect ? 'Correct' : 'Wrong'}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-slate-500 italic text-xs break-words">
                                  {selectedResult.evaluation?.questionComments[q.id] || '-'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Reviewer Feedback */}
                  <div className="space-y-4 bg-slate-50/80 p-5 rounded-xl border border-slate-200">
                    <h4 className="font-semibold text-base text-slate-900 flex items-center gap-2">
                      <FileText className="w-4 h-4 text-primary" />
                      <span>Reviewer Feedback</span>
                    </h4>
                    <div className="space-y-4">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Overall Comments</p>
                        <div className="p-3.5 bg-white rounded-lg border border-slate-200 italic text-sm text-slate-600">
                          "{selectedResult.evaluation.overallComments || 'No overall comments provided.'}"
                        </div>
                      </div>
                      
                      <div className="pt-4 border-t border-slate-200 flex flex-wrap justify-between items-center gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-primary/10 border border-primary/15 flex items-center justify-center text-primary font-semibold text-sm">
                            {(modalExtraData?.reviewerName || 'U').charAt(0)}
                          </div>
                          <div>
                            <p className="text-[11px] text-slate-500 uppercase font-semibold">Evaluated by</p>
                            <p className="text-sm font-semibold text-slate-900">{modalExtraData?.reviewerName || 'Loading...'}</p>
                          </div>
                        </div>
                        <div className="text-left sm:text-right">
                          <p className="text-[11px] text-slate-500 uppercase font-semibold">Reviewed on</p>
                          <p className="text-sm font-medium text-slate-700 tabular-nums">{selectedResult.evaluation.reviewedAt ? formatDateTime(selectedResult.evaluation.reviewedAt) : 'N/A'}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Re-assessment Status */}
                  <div className={cn(
                    "p-4 rounded-xl border flex items-center justify-between gap-4",
                    selectedResult.evaluation.retestRequired ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200"
                  )}>
                    <div className="flex items-center gap-3">
                      <RotateCcw className={cn("w-4 h-4 shrink-0", selectedResult.evaluation.retestRequired ? "text-amber-700" : "text-emerald-700")} />
                      <div>
                        <p className="text-sm font-semibold text-slate-900">Re-assessment Status</p>
                        <p className="text-xs text-slate-600">Based on current performance evaluation</p>
                      </div>
                    </div>
                    <span className={cn(
                      "px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap",
                      selectedResult.evaluation.retestRequired
                        ? "bg-amber-100 text-amber-800 border-amber-300"
                        : "bg-emerald-100 text-emerald-800 border-emerald-300"
                    )}>
                      {selectedResult.evaluation.retestRequired ? 'Required' : 'Not Required'}
                    </span>
                  </div>
                </>
              ) : (
                <div className="text-center py-14 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                  <Clock className="w-10 h-10 text-slate-400 mx-auto mb-3" />
                  <h3 className="text-base font-semibold text-slate-900">Under Review</h3>
                  <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">Your assessment is currently being reviewed by an administrator. Please check back later for your final score and feedback.</p>
                </div>
              )}

              {resultLifecycleSummary && (
                <Suspense fallback={<div className="p-4 text-xs text-slate-500">Loading audit trail...</div>}>
                  <LazyAuditLifecyclePanel
                    summary={resultLifecycleSummary}
                    compact
                    title="Report Audit Trail (Changes & Activities)"
                  />
                </Suspense>
              )}
            </div>

            <div className="px-4 sm:px-6 py-3.5 sm:py-4 pb-safe bg-slate-50/80 border-t border-slate-200 flex flex-wrap justify-end items-center gap-2 sm:gap-2.5 shrink-0">
              <button 
                type="button"
                onClick={() => {
                  setSelectedResult(null);
                  setModalExtraData(null);
                  setResultLifecycleSummary(null);
                }}
                className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 px-4 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 max-sm:flex-1"
              >
                Close
              </button>
              {resultLifecycleSummary && (
                <button
                  type="button"
                  onClick={async () => {
                    setExportingAuditPdf(true);
                    try {
                      const { generateFinalAuditReportPdf } = await import('../utils/finalAuditReportPdf');
                      await generateFinalAuditReportPdf(resultLifecycleSummary, branding);
                      toast.success('Final Audit Report PDF downloaded');
                    } catch (err) {
                      console.error('Failed to download Final Audit Report PDF:', err);
                      toast.error('Failed to download Final Audit Report PDF.');
                    } finally {
                      setExportingAuditPdf(false);
                    }
                  }}
                  disabled={exportingAuditPdf}
                  className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-sky-600 text-white rounded-lg text-sm font-medium hover:bg-sky-700 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 max-sm:flex-1"
                >
                  {exportingAuditPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <History className="w-4 h-4" />}
                  <span>Final Audit Report PDF</span>
                </button>
              )}
              {selectedResult.evaluation && (
                <>
                  <button 
                    type="button"
                    onClick={() => handleDownloadIndividualReport(selectedResult, false)}
                    disabled={exporting}
                    className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 max-sm:flex-1"
                  >
                    {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                    <span>Download PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadIndividualReport(selectedResult, true)}
                    disabled={exporting}
                    className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 max-sm:w-full"
                  >
                    {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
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
