import React, { useState, useEffect, useRef, useMemo, useDeferredValue, Suspense, lazy } from 'react';
import { 
  Download, 
  FileSpreadsheet, 
  FileText, 
  Search,
  Filter,
  Loader2,
  Eye,
  X,
  ClipboardList,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  User,
  Award,
  Calendar,
  Layers,
  BarChart3,
  History,
  FileCheck2
} from 'lucide-react';
import { toast } from 'sonner';
import { cn, formatDate, formatDateTime, formatSignatureDate, formatId, formatQuestionnaireVersion, normalizeSyMetricText } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { firestoreService, where, orderBy, limit } from '../services/firestoreService';
import { trainingRegisterService } from '../services/trainingRegisterService';
import { Submission, Evaluation, Template, Assignment, User as UserType, Department, TrainingRegister, AuditLog } from '../types';
import { BrandLogo } from '../components/BrandLogo';
import { drawPdfBrandingHeader, sanitizeReportBrandName } from '../utils/pdfBranding';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';
import { savePdfDocument, saveXlsxWorkbook } from '../utils/mobileDownload';
import {
  getCachedAuditLifecycleSummary,
  setCachedAuditLifecycleSummary
} from '../utils/auditReportCache';
import {
  buildEvaluationReportLifecycle,
  buildTemplateLifecycle,
  EnrichedAuditLog,
  enrichAuditLogEntry,
  LifecycleReportSummary,
  matchesSubmissionOrAssignmentLog
} from '../utils/auditLifecycle';

const LazyAuditLifecyclePanel = lazy(() =>
  import('../components/AuditLifecyclePanel').then((m) => ({ default: m.AuditLifecyclePanel }))
);

export default function Reports() {
  const { user: currentUser, branding } = useAuth();
  const reportCompanyName = sanitizeReportBrandName(branding.companyName || branding.appName) || 'SyMetric Systems';
  const [exporting, setExporting] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [users, setUsers] = useState<UserType[]>([]);
  const [previewData, setPreviewData] = useState<{ title: string; headers: string[]; rows: any[] } | null>(null);
  const [selectedIndividualReport, setSelectedIndividualReport] = useState<any>(null);
  const [individualAuditLogs, setIndividualAuditLogs] = useState<AuditLog[]>([]);
  const [individualLifecycleSummary, setIndividualLifecycleSummary] = useState<LifecycleReportSummary | null>(null);
  
  // Tab navigation
  const [activeReportTab, setActiveReportTab] = useState<'summary' | 'custom'>('summary');

  const [exportingAuditPdf, setExportingAuditPdf] = useState(false);
  const [auditModalSummary, setAuditModalSummary] = useState<LifecycleReportSummary | null>(null);
  const [auditModalLoading, setAuditModalLoading] = useState(false);
  const [mobileSummaryFiltersOpen, setMobileSummaryFiltersOpen] = useState(true);
  const [mobileCustomFiltersOpen, setMobileCustomFiltersOpen] = useState(true);

  // User Summary Report State
  const [summaryUserId, setSummaryUserId] = useState<string>('all');
  const [summaryUserFilterText, setSummaryUserFilterText] = useState<string>('');
  const [summaryDateRange, setSummaryDateRange] = useState<string>('all');
  const [summaryStartDate, setSummaryStartDate] = useState<string>('');
  const [summaryEndDate, setSummaryEndDate] = useState<string>('');
  const [summaryLoading, setSummaryLoading] = useState<boolean>(false);
  const [summaryReportData, setSummaryReportData] = useState<{
    userName: string;
    employeeId: string;
    email: string;
    departmentName: string;
    totalAssigned: number;
    totalCompleted: number;
    totalPass: number;
    totalFail: number;
    totalPending: number;
    passRate: string;
    items: Array<{
      sNo: number;
      title: string;
      type: string;
      assignedDate: string;
      completedDate: string;
      score: string;
      status: 'Pass' | 'Fail' | 'Pending Review' | 'In Progress' | 'Not Started';
      reviewer: string;
      employeeName?: string;
      submissionId?: string;
      assignmentId?: string;
      templateId?: string;
      employeeUid?: string;
      isReassessment?: boolean;
    }>;
  } | null>(null);

  const [filters, setFilters] = useState({
    dateRange: 'all',
    startDate: '',
    endDate: '',
    departmentId: 'all',
    templateId: 'all',
    userId: 'all',
    status: 'all'
  });

  const [summaryPage, setSummaryPage] = useState(1);
  const [summaryPageSize, setSummaryPageSize] = useState(25);
  const [customPage, setCustomPage] = useState(1);
  const [customPageSize, setCustomPageSize] = useState(25);

  const customResultsRef = useRef<HTMLDivElement>(null);
  const shouldScrollToCustomResultsRef = useRef(false);
  const debouncedFilters = useDebouncedValue(filters, 300);
  const prevFiltersRef = useRef(debouncedFilters);

  useEffect(() => {
    const loadFilters = async () => {
      const endPerf = startPerfTimer('page', 'Reports');
      setSummaryLoading(true);
      try {
        const [depts, temps, allUsers, assigns, subs, evals] = await Promise.all([
          firestoreService.getCollection<Department>('departments'),
          firestoreService.getCollection<Template>('templates'),
          firestoreService.getCollection<UserType>('users'),
          firestoreService.getCollection<Assignment>('assignments'),
          firestoreService.getCollection<Submission>('submissions'),
          firestoreService.getCollection<Evaluation>('reviews')
        ]);
        setDepartments(depts);
        setTemplates(temps);
        setUsers(allUsers);
        await handleGenerateSummaryReport(allUsers, depts, temps, assigns, subs, evals);
        endPerf({ users: allUsers.length, submissions: subs.length });
      } catch (err) {
        console.error('Failed to load initial reports data:', err);
        endPerf({ error: true });
        setSummaryLoading(false);
      }
    };
    loadFilters();
  }, []);

  useEffect(() => {
    if (previewData && activeReportTab === 'custom' && shouldScrollToCustomResultsRef.current) {
      shouldScrollToCustomResultsRef.current = false;
      requestAnimationFrame(() => {
        customResultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [previewData, activeReportTab]);

  useEffect(() => {
    if (prevFiltersRef.current === debouncedFilters) return;
    prevFiltersRef.current = debouncedFilters;
    if (activeReportTab === 'custom' && previewData !== null) {
      handleView('Custom Report');
    }
  }, [debouncedFilters]);

  const applyFilters = (subs: Submission[], evals: Evaluation[], allUsers: UserType[], assigns: Assignment[]) => {
    let filteredSubs = [...subs];
    let filteredEvals = [...evals];

    // Filter by User
    if (filters.userId !== 'all') {
      filteredSubs = filteredSubs.filter(s => s.employeeId === filters.userId);
    }

    // Filter by Department
    if (filters.departmentId !== 'all') {
      const deptUsers = allUsers.filter(u => u.departmentId === filters.departmentId).map(u => u.uid);
      filteredSubs = filteredSubs.filter(s => deptUsers.includes(s.employeeId));
    }

    // Filter by Template
    if (filters.templateId !== 'all') {
      const templateAssigns = assigns.filter(a => a.templateId === filters.templateId).map(a => a.id);
      filteredSubs = filteredSubs.filter(s => templateAssigns.includes(s.assignmentId));
    }

    // Filter by Status
    if (filters.status !== 'all') {
      if (filters.status === 'pass' || filters.status === 'fail') {
        filteredEvals = filteredEvals.filter(e => e.result === filters.status);
        filteredSubs = filteredSubs.filter(s => filteredEvals.some(e => e.submissionId === s.id));
      } else if (filters.status === 'retest') {
        filteredEvals = filteredEvals.filter(e => e.retestRequired);
        filteredSubs = filteredSubs.filter(s => filteredEvals.some(e => e.submissionId === s.id));
      }
    }

    // Filter by Date
    if (filters.dateRange !== 'all' && filters.dateRange !== 'custom') {
      const now = new Date();
      let startDate = new Date();
      if (filters.dateRange === '30') startDate.setDate(now.getDate() - 30);
      else if (filters.dateRange === '90') startDate.setDate(now.getDate() - 90);
      else if (filters.dateRange === '365') startDate.setDate(now.getDate() - 365);
      
      filteredSubs = filteredSubs.filter(s => new Date(s.submittedAt) >= startDate);
    } else if (filters.dateRange === 'custom' && filters.startDate && filters.endDate) {
      const start = new Date(filters.startDate);
      const end = new Date(filters.endDate);
      end.setHours(23, 59, 59, 999);
      filteredSubs = filteredSubs.filter(s => {
        const date = new Date(s.submittedAt);
        return date >= start && date <= end;
      });
    }

    return { filteredSubs, filteredEvals };
  };

  const handleView = async (reportType: string) => {
    const endPerf = startPerfTimer('action', `Reports.handleView(${reportType})`);
    setExporting(true);
    try {
      const [subs, evals, allUsers, depts, temps, assigns] = await Promise.all([
        firestoreService.getCollection<Submission>('submissions'),
        firestoreService.getCollection<Evaluation>('reviews'),
        firestoreService.getCollection<UserType>('users'),
        firestoreService.getCollection<Department>('departments'),
        firestoreService.getCollection<Template>('templates'),
        firestoreService.getCollection<Assignment>('assignments')
      ]);

      let { filteredSubs, filteredEvals } = applyFilters(subs, evals, allUsers, assigns);

      // Sort by newest date descending (newest first)
      filteredSubs.sort((a, b) => {
        const bTs = new Date(b.submittedAt || (b as any).createdAt || 0).getTime() || 0;
        const aTs = new Date(a.submittedAt || (a as any).createdAt || 0).getTime() || 0;
        return bTs - aTs;
      });

      const usersByUid = new Map(allUsers.map((u) => [u.uid, u]));
      const deptsById = new Map(depts.map((d) => [d.id, d]));
      const tempsById = new Map(temps.map((t) => [t.id, t]));
      const assignsById = new Map(assigns.map((a) => [a.id, a]));
      const evalsBySubId = new Map(filteredEvals.map((e) => [e.submissionId, e]));

      let data: any[] = [];
      let headers: string[] = [];

      if (reportType === 'Employee Report' || reportType === 'Custom Report') {
        headers = ['S.No', 'Employee ID', 'Employee Name', 'Department', 'Assessment', 'Submitted At', 'Score', 'Result', 'Reviewer', 'Actions'];
        data = filteredSubs.map((s, index) => {
          const user = usersByUid.get(s.employeeId);
          const dept = user?.departmentId ? deptsById.get(user.departmentId) : undefined;
          const evalData = evalsBySubId.get(s.id);
          const assign = assignsById.get(s.assignmentId);
          const template = tempsById.get(s.templateId || assign?.templateId || '');
          const reviewer = evalData?.reviewerId ? usersByUid.get(evalData.reviewerId) : undefined;
          
          return [
            index + 1,
            user?.employeeId || 'N/A',
            user?.displayName || 'Unknown',
            dept?.name || 'N/A',
            { type: 'assessment', title: template?.name || 'Unknown', isReassessment: Boolean(assign?.isReassessment) },
            formatDate(s.submittedAt),
            evalData ? evalData.finalScore.toFixed(1) : '-',
            evalData?.result || 'Pending',
            reviewer?.displayName === 'System Admin' ? (user?.displayName || 'Super Admin') : (reviewer?.displayName || '-'),
            { type: 'action', submissionId: s.id, assignmentId: s.assignmentId, disabled: !evalData }
          ];
        });
      } else if (reportType === 'Department Report') {
        headers = ['S.No', 'Department', 'Total Assessments', 'Completed', 'Pass Rate (%)', 'Avg Score'];
        const subsByDeptId = new Map<string, Submission[]>();
        for (const s of filteredSubs) {
          const dId = usersByUid.get(s.employeeId)?.departmentId;
          if (!dId) continue;
          const arr = subsByDeptId.get(dId);
          if (arr) arr.push(s);
          else subsByDeptId.set(dId, [s]);
        }
        data = depts.map((d, index) => {
          const deptSubs = subsByDeptId.get(d.id) || [];
          const deptEvals: Evaluation[] = [];
          let completed = 0;
          for (const s of deptSubs) {
            if (s.status === 'completed') completed++;
            const ev = evalsBySubId.get(s.id);
            if (ev) deptEvals.push(ev);
          }
          
          const total = deptSubs.length;
          const passes = deptEvals.filter(e => e.result === 'pass').length;
          const avgScore = deptEvals.length > 0 
            ? (deptEvals.reduce((sum, e) => sum + e.finalScore, 0) / deptEvals.length).toFixed(1)
            : '0';
          
          return [
            index + 1,
            d.name,
            total,
            completed,
            total > 0 ? ((passes / total) * 100).toFixed(1) : '0',
            avgScore
          ];
        });
      } else if (reportType === 'Assessment Report') {
        headers = ['S.No', 'Assessment Name', 'Trainer Name', 'Difficulty', 'Total Attempts', 'Avg Score', 'Pass Rate (%)'];
        const subsByTemplateId = new Map<string, Submission[]>();
        for (const s of filteredSubs) {
          const tId = assignsById.get(s.assignmentId)?.templateId || s.templateId;
          if (!tId) continue;
          const arr = subsByTemplateId.get(tId);
          if (arr) arr.push(s);
          else subsByTemplateId.set(tId, [s]);
        }
        const firstAssignReviewerByTemplate = new Map<string, string>();
        for (const a of assigns) {
          if (a.templateId && a.reviewerId && !firstAssignReviewerByTemplate.has(a.templateId)) {
            firstAssignReviewerByTemplate.set(a.templateId, a.reviewerId);
          }
        }
        data = temps.map((t, index) => {
          const templateSubs = subsByTemplateId.get(t.id) || [];
          const templateEvals: Evaluation[] = [];
          for (const s of templateSubs) {
            const ev = evalsBySubId.get(s.id);
            if (ev) templateEvals.push(ev);
          }
          
          const total = templateSubs.length;
          const passes = templateEvals.filter(e => e.result === 'pass').length;
          const avgScore = templateEvals.length > 0 
            ? (templateEvals.reduce((sum, e) => sum + e.finalScore, 0) / templateEvals.length).toFixed(1)
            : '0';
 
          const reviewerId = templateEvals[0]?.reviewerId || firstAssignReviewerByTemplate.get(t.id);
          const reviewer = reviewerId ? usersByUid.get(reviewerId) : undefined;
          const trainerName = reviewer?.displayName || 'N/A';
 
          return [
            index + 1,
            t.name,
            trainerName,
            t.difficulty,
            total,
            avgScore,
            total > 0 ? ((passes / total) * 100).toFixed(1) : '0'
          ];
        });
      } else {
        headers = ['S.No', 'Reviewer', 'Pending Reviews', 'Completed Reviews', 'Avg Score Given'];
        const reviewers = allUsers.filter(u => u.role === 'reviewer' || u.role === 'hr_admin');
        const evalsByReviewerId = new Map<string, Evaluation[]>();
        for (const ev of filteredEvals) {
          if (!ev.reviewerId) continue;
          const arr = evalsByReviewerId.get(ev.reviewerId);
          if (arr) arr.push(ev);
          else evalsByReviewerId.set(ev.reviewerId, [ev]);
        }
        const pendingByReviewerId = new Map<string, number>();
        for (const s of filteredSubs) {
          if (s.status !== 'submitted') continue;
          const rId = assignsById.get(s.assignmentId)?.reviewerId;
          if (!rId) continue;
          pendingByReviewerId.set(rId, (pendingByReviewerId.get(rId) || 0) + 1);
        }
        data = reviewers.map((r, index) => {
          const reviewerEvals = evalsByReviewerId.get(r.uid) || [];
          const pending = pendingByReviewerId.get(r.uid) || 0;
 
          const avgScore = reviewerEvals.length > 0
            ? (reviewerEvals.reduce((sum, e) => sum + e.finalScore, 0) / reviewerEvals.length).toFixed(1)
            : '0';
 
          return [
            index + 1,
            r.displayName,
            pending,
            reviewerEvals.length,
            avgScore
          ];
        });
      }

      setCustomPage(1);
      setPreviewData({ title: reportType, headers, rows: data });
      endPerf({ rows: data.length });
    } catch (error) {
      console.error('View failed:', error);
      toast.error('Failed to load report preview.');
      endPerf({ error: true });
    } finally {
      setExporting(false);
    }
  };

  const fetchIndividualReportData = async (submissionId: string) => {
    if (!submissionId) {
      throw new Error('Invalid submission ID provided.');
    }
    console.log('Fetching data for submission:', submissionId);
    const submission = await firestoreService.getDocument<Submission>('submissions', submissionId);
    if (!submission) {
      throw new Error('Submission not found.');
    }

    const evaluations = await firestoreService.getCollection<Evaluation>('reviews', [
      where('submissionId', '==', submissionId)
    ]);

    const evaluation = evaluations[0];
    if (!evaluation) {
      throw new Error('Evaluation report not found for this submission.');
    }

    const [user, assignment] = await Promise.all([
      submission.employeeId ? firestoreService.getDocument<UserType>('users', submission.employeeId) : Promise.resolve(null),
      submission.assignmentId ? firestoreService.getDocument<Assignment>('assignments', submission.assignmentId) : Promise.resolve(null)
    ]);

    const templateId = submission.templateId || assignment?.templateId;
    if (!templateId) {
      console.error('Missing template ID. Submission:', submission, 'Assignment:', assignment);
      throw new Error('Template ID not found in submission or assignment.');
    }

    const template = await firestoreService.getDocument<Template>('templates', templateId);
    if (!template) {
      throw new Error('Assessment template not found.');
    }

    const reviewer = await firestoreService.getDocument<UserType>('users', evaluation.reviewerId);
    const dept = user?.departmentId ? await firestoreService.getDocument<Department>('departments', user.departmentId) : null;

    return { submission, evaluation, user, assignment, template, reviewer, dept };
  };

  const viewIndividualReport = async (submissionId: string) => {
    setExporting(true);
    try {
      const data = await fetchIndividualReportData(submissionId);
      setSelectedIndividualReport(data);

      try {
        const cacheKey = `assessment_report:${submissionId}`;
        const versionKey = `${data.submission.status}:${data.evaluation?.reviewedAt || ''}`;
        const cachedSummary = getCachedAuditLifecycleSummary(cacheKey, versionKey);
        if (cachedSummary) {
          setIndividualAuditLogs([]);
          setIndividualLifecycleSummary(cachedSummary);
        } else {
          const entityIds = [submissionId, data.assignment?.id].filter(Boolean) as string[];
          const [logs, allUsers, tmplCfg] = await Promise.all([
            firestoreService.getAuditLogsForEntity<AuditLog>(entityIds),
            users.length > 0 ? Promise.resolve(users) : firestoreService.getCollection<UserType>('users'),
            trainingRegisterService.getTemplateConfig().catch(() => null)
          ]);
          const related = logs
            .filter(l => matchesSubmissionOrAssignmentLog(l, submissionId, data.assignment?.id))
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
          setIndividualAuditLogs(related);
          const builtSummary = buildEvaluationReportLifecycle({
            submission: data.submission,
            assignment: data.assignment,
            evaluation: data.evaluation,
            template: data.template,
            users: allUsers,
            departments,
            logs: related,
            templateConfig: tmplCfg
          });
          setCachedAuditLifecycleSummary(
            cacheKey,
            versionKey,
            builtSummary,
            data.submission.status === 'completed'
          );
          setIndividualLifecycleSummary(builtSummary);
        }
      } catch {
        setIndividualAuditLogs([]);
        setIndividualLifecycleSummary(null);
      }
    } catch (error: any) {
      console.error('Evaluation report view failed:', error);
      toast.error(error.message || 'Failed to load evaluation report.');
    } finally {
      setExporting(false);
    }
  };

  const downloadIndividualReport = async (submissionId: string, withFinalAuditReport = false) => {
    setExporting(true);
    try {
      const [{ submission, evaluation, user, assignment, template, reviewer, dept }, { jsPDF }, { default: autoTable }] = await Promise.all([
        fetchIndividualReportData(submissionId),
        import('jspdf'),
        import('jspdf-autotable')
      ]);

      const doc = new jsPDF();
      const primaryColor = branding.primaryColor || '#0f172a';

      // Render consistent branding header preserving logo aspect ratio and typography (without AssessPro)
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
      doc.text(`Employee Information`, 14, infoHeaderY);
      doc.text(`SOP Information`, 110, infoHeaderY);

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
      const sopDisplayTitle = `${template?.name || 'N/A'}${assignment?.isReassessment ? ' (Re-Assessment)' : ''}`;
      doc.text(`SOP Name: ${sopDisplayTitle}`, 110, infoStartY);
      doc.text(`SOP Version: ${formatQuestionnaireVersion(template?.version) || '—'}`, 110, infoStartY + 6);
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
        styles: {
          fontSize: 8.5,
          cellPadding: 3,
          overflow: 'linebreak',
          valign: 'top'
        },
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
      const reviewerDisplay = reviewer?.displayName === 'System Admin' ? (user?.displayName || 'Super Admin') : (reviewer?.displayName || 'Unknown');
      const commentText = `Overall Comments: ${evaluation.overallComments || 'None'}`;
      const splitComment = doc.splitTextToSize(commentText, 182);
      const commentBlockHeight = Math.max(8, splitComment.length * 5);

      if (finalY + commentBlockHeight + 45 < 275) {
        doc.setFontSize(12);
        doc.text('Reviewer Feedback', 14, finalY);
        doc.setFontSize(10);
        doc.text(splitComment, 14, finalY + 8);
        const reviewerY = finalY + 8 + commentBlockHeight + 2;
        doc.text(`Reviewer: ${reviewerDisplay}`, 14, reviewerY);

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
        doc.text(reviewerDisplay, 120, sigY - 2);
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
        doc.text(splitComment, 14, 28);
        const reviewerY = 28 + commentBlockHeight + 2;
        doc.text(`Reviewer: ${reviewerDisplay}`, 14, reviewerY);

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
        doc.text(reviewerDisplay, 120, sigY - 2);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100);
        doc.setFontSize(8);
        doc.text('Reviewer Digital Signature', 120, sigY + 5);
        doc.text(`Date & Time: ${formatSignatureDate(evaluation.reviewedAt)}`, 120, sigY + 10);
      }

      const userName = (user?.displayName || 'Unknown').replace(/\s+/g, '_');
      const templateName = (template?.name || 'Assessment').replace(/\s+/g, '_');

      if (withFinalAuditReport) {
        const cacheKey = `assessment_report:${submissionId}`;
        const versionKey = `${submission.status}:${evaluation?.reviewedAt || ''}`;
        let lifecycleSummary: LifecycleReportSummary | null =
          selectedIndividualReport?.submission?.id === submissionId && individualLifecycleSummary
            ? individualLifecycleSummary
            : getCachedAuditLifecycleSummary(cacheKey, versionKey);
        if (!lifecycleSummary) {
          const entityIds = [submissionId, assignment?.id].filter(Boolean) as string[];
          const [allLogs, allUsers, tmplCfg] = await Promise.all([
            firestoreService.getAuditLogsForEntity<AuditLog>(entityIds).catch(() => [] as AuditLog[]),
            users.length > 0 ? Promise.resolve(users) : firestoreService.getCollection<UserType>('users'),
            trainingRegisterService.getTemplateConfig().catch(() => null)
          ]);
          const related = allLogs.filter(l =>
            matchesSubmissionOrAssignmentLog(l, submissionId, assignment?.id)
          );
          lifecycleSummary = buildEvaluationReportLifecycle({
            submission,
            assignment,
            evaluation,
            template,
            users: allUsers,
            departments,
            logs: related,
            templateConfig: tmplCfg
          });
          setCachedAuditLifecycleSummary(
            cacheKey,
            versionKey,
            lifecycleSummary,
            submission.status === 'completed'
          );
        }
        const { appendFinalAuditReportPagesToDoc } = await import('../utils/finalAuditReportPdf');
        await appendFinalAuditReportPagesToDoc(doc, lifecycleSummary, branding, {
          startOnNewPage: true
        });
        savePdfDocument(doc, `Report_${userName}_${templateName}_With_Final_Audit_Report.pdf`);
        toast.success('Document with Final Audit Report downloaded');
      } else {
        savePdfDocument(doc, `Report_${userName}_${templateName}.pdf`);
        toast.success('Evaluation Report PDF downloaded');
      }

      await firestoreService.logActivity(
        withFinalAuditReport ? 'Downloaded Evaluation Report with Final Audit Report' : 'Downloaded Evaluation Report',
        'Reports',
        { submissionId, templateName: template?.name, withFinalAuditReport },
        currentUser?.uid,
        currentUser?.email,
        {
          entityType: 'assessment_report',
          entityId: submissionId,
          entityTitle: `${user?.displayName || 'Employee'} - ${template?.name || 'Assessment'}`
        }
      );

    } catch (error: any) {
      console.error('Evaluation report download failed:', error);
      toast.error(error.message || 'Failed to download evaluation report.');
    } finally {
      setExporting(false);
    }
  };

  const buildRowAuditSummary = async (params: {
    submissionId?: string;
    assignmentId?: string;
    templateId?: string;
    employeeUid?: string;
  }): Promise<LifecycleReportSummary | null> => {
    const [allSubs, allAssigns, allEvals, allTemps, allUsers, allDepts, tmplCfg] = await Promise.all([
      firestoreService.getCollection<Submission>('submissions'),
      firestoreService.getCollection<Assignment>('assignments'),
      firestoreService.getCollection<Evaluation>('reviews'),
      firestoreService.getCollection<Template>('templates'),
      users.length > 0 ? Promise.resolve(users) : firestoreService.getCollection<UserType>('users'),
      departments.length > 0 ? Promise.resolve(departments) : firestoreService.getCollection<Department>('departments'),
      trainingRegisterService.getTemplateConfig().catch(() => null)
    ]);

    const submission = params.submissionId
      ? allSubs.find(s => s.id === params.submissionId) || null
      : params.assignmentId
      ? allSubs.find(s => s.assignmentId === params.assignmentId && (!params.employeeUid || s.employeeId === params.employeeUid)) || null
      : null;
    const assignment = params.assignmentId
      ? allAssigns.find(a => a.id === params.assignmentId) || null
      : submission?.assignmentId
      ? allAssigns.find(a => a.id === submission.assignmentId) || null
      : null;
    const evaluation = submission
      ? allEvals.find(e => e.submissionId === submission.id) || null
      : null;
    const templateId = submission?.templateId || assignment?.templateId || params.templateId;
    const template = templateId ? allTemps.find(t => t.id === templateId) || null : null;

    const entityIds = [submission?.id, assignment?.id, template?.id].filter(Boolean) as string[];
    const cacheKey = submission?.id
      ? `assessment_report:${submission.id}`
      : assignment?.id
      ? `assignment:${assignment.id}`
      : template?.id
      ? `template:${template.id}`
      : '';
    const versionKey = `${submission?.status || ''}:${evaluation?.reviewedAt || ''}:${assignment?.updatedAt || ''}:${template?.updatedAt || ''}`;

    if (cacheKey) {
      const cached = getCachedAuditLifecycleSummary(cacheKey, versionKey);
      if (cached) return cached;
    }

    const scopedLogs = entityIds.length > 0
      ? await firestoreService.getAuditLogsForEntity<AuditLog>(entityIds)
      : [];

    if (submission || assignment) {
      const built = buildEvaluationReportLifecycle({
        submission,
        assignment,
        evaluation,
        template,
        users: allUsers,
        departments: allDepts,
        logs: scopedLogs,
        templateConfig: tmplCfg
      });
      if (cacheKey) {
        setCachedAuditLifecycleSummary(cacheKey, versionKey, built, submission?.status === 'completed');
      }
      return built;
    }
    if (template) {
      const built = buildTemplateLifecycle({ template, users: allUsers, logs: scopedLogs });
      if (cacheKey) {
        setCachedAuditLifecycleSummary(cacheKey, versionKey, built, false);
      }
      return built;
    }
    return null;
  };

  const openRowAuditReport = async (params: {
    submissionId?: string;
    assignmentId?: string;
    templateId?: string;
    employeeUid?: string;
  }) => {
    setAuditModalLoading(true);
    try {
      const summary = await buildRowAuditSummary(params);
      if (!summary) {
        toast.error('No audit trail records found for this report.');
        return;
      }
      setAuditModalSummary(summary);
    } catch (err) {
      console.error('Failed to load report audit trail:', err);
      toast.error('Failed to load Final Audit Report.');
    } finally {
      setAuditModalLoading(false);
    }
  };

  const downloadRowAuditReportPdf = async (params: {
    submissionId?: string;
    assignmentId?: string;
    templateId?: string;
    employeeUid?: string;
  }) => {
    setExportingAuditPdf(true);
    try {
      const [summary, { generateFinalAuditReportPdf }] = await Promise.all([
        buildRowAuditSummary(params),
        import('../utils/finalAuditReportPdf')
      ]);
      if (!summary) {
        toast.error('No audit trail records found for this report.');
        return;
      }
      await generateFinalAuditReportPdf(summary, branding);
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to generate Final Audit Report PDF:', err);
      toast.error('Failed to generate Final Audit Report PDF.');
    } finally {
      setExportingAuditPdf(false);
    }
  };

  const fetchMatchingEnrichedAuditLogs = async (options: {
    submissionIds?: Set<string>;
    assignmentIds?: Set<string>;
    userId?: string;
    subs?: Submission[];
    assigns?: Assignment[];
    evals?: Evaluation[];
    temps?: Template[];
    allUsers?: UserType[];
    depts?: Department[];
  }): Promise<EnrichedAuditLog[]> => {
    const scopedEntityIds = Array.from(
      new Set([
        ...(options.submissionIds ? Array.from(options.submissionIds) : []),
        ...(options.assignmentIds ? Array.from(options.assignmentIds) : [])
      ].filter(Boolean))
    );

    const fetchScopedLogs = async (): Promise<AuditLog[]> => {
      if (scopedEntityIds.length > 0 && scopedEntityIds.length <= 40) {
        return firestoreService.getAuditLogsForEntity<AuditLog>(scopedEntityIds);
      }
      if (options.userId && options.userId !== 'all') {
        try {
          return await firestoreService.getCollection<AuditLog>('auditLogs', [
            where('userId', '==', options.userId),
            orderBy('timestamp', 'desc'),
            limit(200)
          ]);
        } catch {
          return await firestoreService.getCollection<AuditLog>('auditLogs', [
            where('userId', '==', options.userId),
            limit(200)
          ]);
        }
      }
      return firestoreService.getCollection<AuditLog>('auditLogs', [
        orderBy('timestamp', 'desc'),
        limit(500)
      ]);
    };

    const [rawLogs, fetchedUsers, fetchedDepts, fetchedSubs, fetchedAssigns, fetchedEvals, fetchedTemps, fetchedRegs, tmplCfg] =
      await Promise.all([
        fetchScopedLogs().catch(() => [] as AuditLog[]),
        options.allUsers ? Promise.resolve(options.allUsers) : firestoreService.getCollection<UserType>('users'),
        options.depts ? Promise.resolve(options.depts) : firestoreService.getCollection<Department>('departments'),
        options.subs ? Promise.resolve(options.subs) : firestoreService.getCollection<Submission>('submissions'),
        options.assigns ? Promise.resolve(options.assigns) : firestoreService.getCollection<Assignment>('assignments'),
        options.evals ? Promise.resolve(options.evals) : firestoreService.getCollection<Evaluation>('reviews'),
        options.temps ? Promise.resolve(options.temps) : firestoreService.getCollection<Template>('templates'),
        firestoreService.getCollection<TrainingRegister>('training_registers').catch(() => [] as TrainingRegister[]),
        trainingRegisterService.getTemplateConfig().catch(() => null)
      ]);

    const enriched = rawLogs.map((l) =>
      enrichAuditLogEntry(l, fetchedUsers, {
        submissions: fetchedSubs,
        assignments: fetchedAssigns,
        evaluations: fetchedEvals,
        registers: fetchedRegs,
        templates: fetchedTemps,
        departments: fetchedDepts,
        templateConfig: tmplCfg
      })
    );

    const hasIdScope = Boolean((options.submissionIds && options.submissionIds.size > 0) || (options.assignmentIds && options.assignmentIds.size > 0));
    const filtered = enriched.filter((log) => {
      if (hasIdScope) {
        const subId = log.details?.submissionId || (log.resolvedEntityType === 'assessment_report' ? log.entityId : undefined);
        const assignId = log.details?.assignmentId || (log.resolvedEntityType === 'assignment' ? log.entityId : undefined);
        if (subId && options.submissionIds?.has(subId)) return true;
        if (assignId && options.assignmentIds?.has(assignId)) return true;
        if (Array.isArray(log.details?.assignmentIds) && log.details.assignmentIds.some((id: string) => options.assignmentIds?.has(id))) {
          return true;
        }
        return false;
      }
      if (options.userId && options.userId !== 'all') {
        return log.userId === options.userId || log.actor.uid === options.userId;
      }
      return log.resolvedEntityType === 'assessment_report' || log.resolvedEntityType === 'assignment';
    });

    return filtered;
  };

  const handleDownloadCustomAuditPdf = async (reportType: string) => {
    setExportingAuditPdf(true);
    try {
      const [subs, evals, allUsers, depts, temps, assigns] = await Promise.all([
        firestoreService.getCollection<Submission>('submissions'),
        firestoreService.getCollection<Evaluation>('reviews'),
        firestoreService.getCollection<UserType>('users'),
        firestoreService.getCollection<Department>('departments'),
        firestoreService.getCollection<Template>('templates'),
        firestoreService.getCollection<Assignment>('assignments')
      ]);
      const { filteredSubs } = applyFilters(subs, evals, allUsers, assigns);
      const submissionIds = new Set(filteredSubs.map((s) => s.id));
      const assignmentIds = new Set(filteredSubs.map((s) => s.assignmentId).filter(Boolean) as string[]);
      const [relatedLogs, { generateAuditLogsListPdf }] = await Promise.all([
        fetchMatchingEnrichedAuditLogs({
          submissionIds,
          assignmentIds,
          userId: filters.userId,
          subs,
          assigns,
          evals,
          temps,
          allUsers,
          depts
        }),
        import('../utils/finalAuditReportPdf')
      ]);
      await generateAuditLogsListPdf(relatedLogs, `${reportType} — Final Audit Report`, branding, {
        filenamePrefix: `${reportType.toLowerCase().replace(/\s+/g, '_')}_final_audit_report`,
        status: `${relatedLogs.length} Audited Event${relatedLogs.length === 1 ? '' : 's'}`
      });
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to download Final Audit Report PDF:', err);
      toast.error('Failed to generate Final Audit Report PDF.');
    } finally {
      setExportingAuditPdf(false);
    }
  };

  const handleDownloadSummaryAuditPdf = async () => {
    if (!summaryReportData) {
      toast.error('Please search and view report first.');
      return;
    }
    setExportingAuditPdf(true);
    try {
      const submissionIds = new Set(summaryReportData.items.map((i) => i.submissionId).filter(Boolean) as string[]);
      const assignmentIds = new Set(summaryReportData.items.map((i) => i.assignmentId).filter(Boolean) as string[]);
      const [relatedLogs, { generateAuditLogsListPdf }] = await Promise.all([
        fetchMatchingEnrichedAuditLogs({
          submissionIds,
          assignmentIds,
          userId: summaryUserId
        }),
        import('../utils/finalAuditReportPdf')
      ]);
      await generateAuditLogsListPdf(
        relatedLogs,
        `User Assessment Summary (${summaryReportData.userName}) — Final Audit Report`,
        branding,
        {
          filenamePrefix: `summary_final_audit_report_${summaryReportData.userName.replace(/\s+/g, '_')}`,
          status: `${relatedLogs.length} Audited Event${relatedLogs.length === 1 ? '' : 's'}`
        }
      );
      toast.success('Final Audit Report PDF downloaded');
    } catch (err) {
      console.error('Failed to generate Summary Final Audit Report PDF:', err);
      toast.error('Failed to generate Final Audit Report PDF.');
    } finally {
      setExportingAuditPdf(false);
    }
  };

  const handleExport = async (reportType: string, format: 'pdf' | 'excel', withFinalAuditReport = false) => {
    setExporting(true);
    try {
      const [subs, evals, allUsers, depts, temps, assigns] = await Promise.all([
        firestoreService.getCollection<Submission>('submissions'),
        firestoreService.getCollection<Evaluation>('reviews'),
        firestoreService.getCollection<UserType>('users'),
        firestoreService.getCollection<Department>('departments'),
        firestoreService.getCollection<Template>('templates'),
        firestoreService.getCollection<Assignment>('assignments')
      ]);

      let { filteredSubs, filteredEvals } = applyFilters(subs, evals, allUsers, assigns);

      // Sort by newest date descending (newest first)
      filteredSubs.sort((a, b) => {
        const bTs = new Date(b.submittedAt || (b as any).createdAt || 0).getTime() || 0;
        const aTs = new Date(a.submittedAt || (a as any).createdAt || 0).getTime() || 0;
        return bTs - aTs;
      });

      const usersByUid = new Map(allUsers.map((u) => [u.uid, u]));
      const deptsById = new Map(depts.map((d) => [d.id, d]));
      const tempsById = new Map(temps.map((t) => [t.id, t]));
      const assignsById = new Map(assigns.map((a) => [a.id, a]));
      const evalsBySubId = new Map(filteredEvals.map((e) => [e.submissionId, e]));

      let data: any[] = [];
      let headers: string[] = [];
      let filename = `${reportType.toLowerCase().replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}`;

      if (reportType === 'Employee Report' || reportType === 'Custom Report') {
        headers = ['S.No', 'Employee ID', 'Employee Name', 'Department', 'Assessment', 'Submitted At', 'Reviewed On', 'Score', 'Result', 'Reviewer'];
        data = filteredSubs.map((s, index) => {
          const user = usersByUid.get(s.employeeId);
          const dept = user?.departmentId ? deptsById.get(user.departmentId) : undefined;
          const evalData = evalsBySubId.get(s.id);
          const assign = assignsById.get(s.assignmentId);
          const template = tempsById.get(s.templateId || assign?.templateId || '');
          const reviewer = evalData?.reviewerId ? usersByUid.get(evalData.reviewerId) : undefined;
          
          const baseAssessmentName = template?.name || 'Unknown';
          return [
            index + 1,
            user?.employeeId || 'N/A',
            user?.displayName || 'Unknown',
            dept?.name || 'N/A',
            assign?.isReassessment ? `${baseAssessmentName} (Re-Assessment)` : baseAssessmentName,
            formatDate(s.submittedAt),
            evalData ? formatDate(evalData.reviewedAt) : '-',
            evalData ? evalData.finalScore.toFixed(1) : '-',
            evalData?.result || 'Pending',
            reviewer?.displayName === 'System Admin' ? (user?.displayName || 'Super Admin') : (reviewer?.displayName || '-')
          ];
        });
      } else if (reportType === 'Department Report') {
        headers = ['S.No', 'Department', 'Total Assessments', 'Completed', 'Pass Rate (%)', 'Avg Score'];
        const subsByDeptId = new Map<string, Submission[]>();
        for (const s of filteredSubs) {
          const dId = usersByUid.get(s.employeeId)?.departmentId;
          if (!dId) continue;
          const arr = subsByDeptId.get(dId);
          if (arr) arr.push(s);
          else subsByDeptId.set(dId, [s]);
        }
        data = depts.map((d, index) => {
          const deptSubs = subsByDeptId.get(d.id) || [];
          const deptEvals: Evaluation[] = [];
          let completed = 0;
          for (const s of deptSubs) {
            if (s.status === 'completed') completed++;
            const ev = evalsBySubId.get(s.id);
            if (ev) deptEvals.push(ev);
          }
          
          const total = deptSubs.length;
          const passes = deptEvals.filter(e => e.result === 'pass').length;
          const avgScore = deptEvals.length > 0 
            ? (deptEvals.reduce((sum, e) => sum + e.finalScore, 0) / deptEvals.length).toFixed(1)
            : '0';
          
          return [
            index + 1,
            d.name,
            total,
            completed,
            total > 0 ? ((passes / total) * 100).toFixed(1) : '0',
            avgScore
          ];
        });
      } else if (reportType === 'Assessment Report') {
        headers = ['S.No', 'Assessment Name', 'Trainer Name', 'Difficulty', 'Total Attempts', 'Avg Score', 'Pass Rate (%)'];
        const subsByTemplateId = new Map<string, Submission[]>();
        for (const s of filteredSubs) {
          const tId = assignsById.get(s.assignmentId)?.templateId || s.templateId;
          if (!tId) continue;
          const arr = subsByTemplateId.get(tId);
          if (arr) arr.push(s);
          else subsByTemplateId.set(tId, [s]);
        }
        const firstAssignReviewerByTemplate = new Map<string, string>();
        for (const a of assigns) {
          if (a.templateId && a.reviewerId && !firstAssignReviewerByTemplate.has(a.templateId)) {
            firstAssignReviewerByTemplate.set(a.templateId, a.reviewerId);
          }
        }
        data = temps.map((t, index) => {
          const templateSubs = subsByTemplateId.get(t.id) || [];
          const templateEvals: Evaluation[] = [];
          for (const s of templateSubs) {
            const ev = evalsBySubId.get(s.id);
            if (ev) templateEvals.push(ev);
          }
          
          const total = templateSubs.length;
          const passes = templateEvals.filter(e => e.result === 'pass').length;
          const avgScore = templateEvals.length > 0 
            ? (templateEvals.reduce((sum, e) => sum + e.finalScore, 0) / templateEvals.length).toFixed(1)
            : '0';
 
          const reviewerId = templateEvals[0]?.reviewerId || firstAssignReviewerByTemplate.get(t.id);
          const reviewer = reviewerId ? usersByUid.get(reviewerId) : undefined;
          const trainerName = reviewer?.displayName || 'N/A';
 
          return [
            index + 1,
            t.name,
            trainerName,
            t.difficulty,
            total,
            avgScore,
            total > 0 ? ((passes / total) * 100).toFixed(1) : '0'
          ];
        });
      } else {
        // Fallback for Reviewer Report
        headers = ['S.No', 'Reviewer', 'Pending Reviews', 'Completed Reviews', 'Avg Score Given'];
        const reviewers = allUsers.filter(u => u.role === 'reviewer' || u.role === 'hr_admin');
        const evalsByReviewerId = new Map<string, Evaluation[]>();
        for (const ev of filteredEvals) {
          if (!ev.reviewerId) continue;
          const arr = evalsByReviewerId.get(ev.reviewerId);
          if (arr) arr.push(ev);
          else evalsByReviewerId.set(ev.reviewerId, [ev]);
        }
        const pendingByReviewerId = new Map<string, number>();
        for (const s of filteredSubs) {
          if (s.status !== 'submitted') continue;
          const rId = assignsById.get(s.assignmentId)?.reviewerId;
          if (!rId) continue;
          pendingByReviewerId.set(rId, (pendingByReviewerId.get(rId) || 0) + 1);
        }
        data = reviewers.map((r, index) => {
          const reviewerEvals = evalsByReviewerId.get(r.uid) || [];
          const pending = pendingByReviewerId.get(r.uid) || 0;
 
          const avgScore = reviewerEvals.length > 0
            ? (reviewerEvals.reduce((sum, e) => sum + e.finalScore, 0) / reviewerEvals.length).toFixed(1)
            : '0';
 
          return [
            index + 1,
            r.displayName,
            pending,
            reviewerEvals.length,
            avgScore
          ];
        });
      }

      if (format === 'excel') {
        const XLSX = await import('xlsx');
        const wsData = [
          [reportCompanyName],
          [reportType],
          [`Generated on: ${formatDateTime(new Date())}`],
          [],
          headers,
          ...data
        ];
        const ws = XLSX.utils.aoa_to_sheet(wsData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Report');
        saveXlsxWorkbook(XLSX, wb, `${filename}.xlsx`);
      } else {
        const [{ jsPDF }, { default: autoTable }] = await Promise.all([
          import('jspdf'),
          import('jspdf-autotable')
        ]);
        const doc = new jsPDF();
        
        // Add consistent Branding preserving aspect ratio (without AssessPro)
        const { nextY } = await drawPdfBrandingHeader(doc, branding, {
          margin: 14,
          topY: 10,
          rightHeaderText: 'Summary Report',
          showDivider: true,
          hideAppName: true
        });

        doc.setFontSize(13);
        doc.setTextColor(branding.primaryColor || '#0f172a');
        doc.text(reportType, 14, nextY + 3);

        doc.setFontSize(8.5);
        doc.setTextColor(120);
        doc.text(`Generated on: ${formatDateTime(new Date())}`, 14, nextY + 8);

        autoTable(doc, {
          head: [headers],
          body: data,
          startY: nextY + 12,
          margin: { left: 14, right: 14 },
          theme: 'grid',
          styles: { fontSize: 8, overflow: 'linebreak', valign: 'top' }
        });

        if (withFinalAuditReport) {
          const submissionIds = new Set(filteredSubs.map((s) => s.id));
          const assignmentIds = new Set(filteredSubs.map((s) => s.assignmentId).filter(Boolean) as string[]);
          const [relatedLogs, { appendAuditLogsReportPagesToDoc }] = await Promise.all([
            fetchMatchingEnrichedAuditLogs({
              submissionIds,
              assignmentIds,
              userId: filters.userId,
              subs,
              assigns,
              evals,
              temps,
              allUsers,
              depts
            }),
            import('../utils/finalAuditReportPdf')
          ]);
          await appendAuditLogsReportPagesToDoc(doc, relatedLogs, `${reportType} — Final Audit Report`, branding, {
            startOnNewPage: true,
            status: `${relatedLogs.length} Audited Event${relatedLogs.length === 1 ? '' : 's'}`
          });
          savePdfDocument(doc, `${filename}_with_final_audit_report.pdf`);
          toast.success('Document with Final Audit Report downloaded');
        } else {
          savePdfDocument(doc, `${filename}.pdf`);
          toast.success(`${reportType} PDF downloaded`);
        }
      }
      await firestoreService.logActivity(
        withFinalAuditReport ? 'Exported Report with Final Audit Report' : 'Exported Report',
        'Reports',
        { reportType, format, withFinalAuditReport },
        currentUser?.uid,
        currentUser?.email
      );
    } catch (error) {
      console.error('Export failed:', error);
      toast.error('Failed to generate report. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const handleGenerateSummaryReport = async (
    overrideUsers?: UserType[],
    overrideDepts?: Department[],
    overrideTemps?: Template[],
    overrideAssigns?: Assignment[],
    overrideSubs?: Submission[],
    overrideEvals?: Evaluation[]
  ) => {
    const endPerf = startPerfTimer('action', 'Reports.handleGenerateSummaryReport');
    setSummaryLoading(true);
    try {
      // Exclusively query assessment records; ignore training registers
      const [allUsers, depts, temps, assigns, subs, evals] = await Promise.all([
        overrideUsers ? Promise.resolve(overrideUsers) : firestoreService.getCollection<UserType>('users'),
        overrideDepts ? Promise.resolve(overrideDepts) : firestoreService.getCollection<Department>('departments'),
        overrideTemps ? Promise.resolve(overrideTemps) : firestoreService.getCollection<Template>('templates'),
        overrideAssigns ? Promise.resolve(overrideAssigns) : firestoreService.getCollection<Assignment>('assignments'),
        overrideSubs ? Promise.resolve(overrideSubs) : firestoreService.getCollection<Submission>('submissions'),
        overrideEvals ? Promise.resolve(overrideEvals) : firestoreService.getCollection<Evaluation>('reviews')
      ]);

      const usersByUid = new Map(allUsers.map((u) => [u.uid, u]));
      const deptsById = new Map(depts.map((d) => [d.id, d]));
      const tempsById = new Map(temps.map((t) => [t.id, t]));
      const evalsBySubId = new Map(evals.map((e) => [e.submissionId, e]));
      const subsByAssignAndEmp = new Map<string, Submission>();
      for (const s of subs) {
        subsByAssignAndEmp.set(`${s.assignmentId}:${s.employeeId}`, s);
      }

      const selectedUser = summaryUserId !== 'all' ? usersByUid.get(summaryUserId) || null : null;
      const targetUsers = selectedUser ? [selectedUser] : allUsers.filter(u => u.status === 'active' || !u.status);
      const userDept = selectedUser?.departmentId ? deptsById.get(selectedUser.departmentId) : undefined;

      // Index assignments by target user/department for O(1) lookup
      const assignsByUserTarget = new Map<string, Set<Assignment>>();
      const assignsByDeptTarget = new Map<string, Set<Assignment>>();
      for (const a of assigns) {
        if (!Array.isArray(a.targetIds)) continue;
        if (a.type === 'department') {
          for (const dId of a.targetIds) {
            let set = assignsByDeptTarget.get(dId);
            if (!set) { set = new Set(); assignsByDeptTarget.set(dId, set); }
            set.add(a);
          }
        } else {
          for (const uId of a.targetIds) {
            let set = assignsByUserTarget.get(uId);
            if (!set) { set = new Set(); assignsByUserTarget.set(uId, set); }
            set.add(a);
          }
        }
      }

      // Date filtering calculation
      let filterStartDate: Date | null = null;
      let filterEndDate: Date | null = null;
      const now = new Date();

      if (summaryDateRange === '30') {
        filterStartDate = new Date();
        filterStartDate.setDate(now.getDate() - 30);
      } else if (summaryDateRange === '90') {
        filterStartDate = new Date();
        filterStartDate.setDate(now.getDate() - 90);
      } else if (summaryDateRange === '365') {
        filterStartDate = new Date();
        filterStartDate.setDate(now.getDate() - 365);
      } else if (summaryDateRange === 'custom' && summaryStartDate && summaryEndDate) {
        filterStartDate = new Date(summaryStartDate);
        filterEndDate = new Date(summaryEndDate);
        filterEndDate.setHours(23, 59, 59, 999);
      }

      const isDateInRange = (dateStr?: string) => {
        if (!dateStr || !filterStartDate) return true;
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return true;
        if (filterStartDate && d < filterStartDate) return false;
        if (filterEndDate && d > filterEndDate) return false;
        return true;
      };

      interface RawSummaryItem {
        title: string;
        type: string;
        assignedDate: string;
        completedDate: string;
        score: string;
        status: 'Pass' | 'Fail' | 'Pending Review' | 'In Progress' | 'Not Started';
        reviewer: string;
        employeeName?: string;
        submissionId?: string;
        assignmentId?: string;
        templateId?: string;
        employeeUid?: string;
        isReassessment?: boolean;
        sortTs: number;
        tieTs: number;
      }

      const rawItems: RawSummaryItem[] = [];

      let totalAssigned = 0;
      let totalCompleted = 0;
      let totalPass = 0;
      let totalFail = 0;
      let totalPending = 0;

      for (const u of targetUsers) {
        // Exclusively process Assessment Assignments for this employee
        const userAssignSet = new Set<Assignment>();
        const direct = assignsByUserTarget.get(u.uid);
        if (direct) direct.forEach((a) => userAssignSet.add(a));
        if (u.departmentId) {
          const deptSet = assignsByDeptTarget.get(u.departmentId);
          if (deptSet) deptSet.forEach((a) => userAssignSet.add(a));
        }

        for (const assign of userAssignSet) {
          if (!isDateInRange(assign.createdAt || assign.startDate)) continue;

          totalAssigned++;
          const template = tempsById.get(assign.templateId);
          const reviewer = assign.reviewerId ? usersByUid.get(assign.reviewerId) : undefined;
          const userSub = subsByAssignAndEmp.get(`${assign.id}:${u.uid}`);
          const evaluation = userSub ? evalsBySubId.get(userSub.id) : null;

          let status: 'Pass' | 'Fail' | 'Pending Review' | 'In Progress' | 'Not Started' = 'Not Started';
          let scoreStr = '-';
          let completedDateStr = '-';

          if (evaluation) {
            if (evaluation.result === 'pass') {
              status = 'Pass';
              totalPass++;
              totalCompleted++;
            } else {
              status = 'Fail';
              totalFail++;
              totalCompleted++;
            }
            scoreStr = `${evaluation.finalScore !== undefined ? evaluation.finalScore.toFixed(1) : 0}%`;
            completedDateStr = formatDate(evaluation.reviewedAt || userSub?.submittedAt);
          } else if (userSub) {
            if (userSub.status === 'submitted' || userSub.status === 'under_review') {
              status = 'Pending Review';
              totalPending++;
              completedDateStr = formatDate(userSub.submittedAt);
            } else if (userSub.status === 'in_progress') {
              status = 'In Progress';
              totalPending++;
            } else {
              status = 'Not Started';
              totalPending++;
            }
          } else {
            status = 'Not Started';
            totalPending++;
          }

          const primaryDateStr = evaluation?.reviewedAt || userSub?.submittedAt || assign.createdAt || assign.startDate || '';
          const assignedDateRaw = assign.createdAt || assign.startDate || '';
          const sortTs = new Date(primaryDateStr || 0).getTime() || 0;
          const tieTs = new Date(assignedDateRaw || 0).getTime() || 0;

          rawItems.push({
            title: template?.name || 'Assessment Test',
            type: 'Assessment Test',
            assignedDate: formatDate(assign.createdAt || assign.startDate),
            completedDate: completedDateStr,
            score: scoreStr,
            status,
            reviewer: reviewer?.displayName || 'Assigned Reviewer',
            employeeName: u.displayName,
            submissionId: userSub?.id,
            assignmentId: assign.id,
            templateId: assign.templateId,
            employeeUid: u.uid,
            isReassessment: Boolean(assign.isReassessment),
            sortTs,
            tieTs
          });
        }
      }

      // Sort newest-first before numbering S.No (applies identically to table + Excel + PDF)
      rawItems.sort((a, b) => (b.sortTs - a.sortTs) || (b.tieTs - a.tieTs));

      const items = rawItems.map(({ sortTs: _s, tieTs: _t, ...item }, idx) => ({
        sNo: idx + 1,
        ...item
      }));

      const passRate = totalCompleted > 0 ? ((totalPass / totalCompleted) * 100).toFixed(1) : '0';

      setSummaryPage(1);
      setSummaryReportData({
        userName: selectedUser ? selectedUser.displayName : 'All Employees (Organization-wide)',
        employeeId: selectedUser?.employeeId || (selectedUser ? 'N/A' : 'ALL'),
        email: selectedUser?.email || 'All Accounts',
        departmentName: userDept?.name || (selectedUser ? 'General' : 'All Departments'),
        totalAssigned,
        totalCompleted,
        totalPass,
        totalFail,
        totalPending,
        passRate,
        items
      });
      endPerf({ rows: items.length });
    } catch (err) {
      console.error('Failed to generate summary report:', err);
      toast.error('Failed to load user summary report.');
      endPerf({ error: true });
    } finally {
      setSummaryLoading(false);
    }
  };

  const handleExportSummary = async (format: 'pdf' | 'excel', withFinalAuditReport = false) => {
    if (!summaryReportData) {
      toast.error('Please search and view report first.');
      return;
    }
    setExporting(true);
    try {
      const filename = `User_Assessment_Summary_${summaryReportData.userName.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}`;
      const headers = ['S.No', 'Assessment Title', 'Type', 'Assigned Date', 'Completed Date', 'Score', 'Result', 'Assigned Reviewer'];
      const rows = summaryReportData.items.map(item => [
        item.sNo,
        item.isReassessment ? `${item.title} (Re-Assessment)` : item.title,
        item.type,
        item.assignedDate,
        item.completedDate,
        item.score,
        item.status,
        item.reviewer
      ]);

      if (format === 'excel') {
        const XLSX = await import('xlsx');
        const wsData = [
          [reportCompanyName],
          ['User Assessment Performance Summary Report'],
          [`Employee: ${summaryReportData.userName} (ID: ${summaryReportData.employeeId})`],
          [`Department: ${summaryReportData.departmentName} | Email: ${summaryReportData.email}`],
          [`Generated on: ${formatDateTime(new Date())}`],
          [],
          ['METRICS SUMMARY'],
          ['Total Assessments Assigned', summaryReportData.totalAssigned],
          ['Total Assessments Completed', summaryReportData.totalCompleted],
          ['Total Passed', summaryReportData.totalPass],
          ['Total Failed', summaryReportData.totalFail],
          ['Total Pending', summaryReportData.totalPending],
          ['Pass Rate', `${summaryReportData.passRate}%`],
          [],
          headers,
          ...rows
        ];
        const ws = XLSX.utils.aoa_to_sheet(wsData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Summary');
        saveXlsxWorkbook(XLSX, wb, `${filename}.xlsx`);
        toast.success('Summary report exported to Excel');
      } else {
        const [{ jsPDF }, { default: autoTable }] = await Promise.all([
          import('jspdf'),
          import('jspdf-autotable')
        ]);
        const doc = new jsPDF();
        const { nextY } = await drawPdfBrandingHeader(doc, branding, {
          margin: 14,
          topY: 10,
          rightHeaderText: 'User Assessment Summary Report',
          showDivider: true,
          hideAppName: true
        });

        doc.setFontSize(13);
        doc.setTextColor(branding.primaryColor || '#0f172a');
        doc.setFont('helvetica', 'bold');
        doc.text('User Assessment Performance Summary', 14, nextY + 3);

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(80);
        doc.text(`Employee: ${summaryReportData.userName}  |  Emp ID: ${summaryReportData.employeeId}  |  Dept: ${summaryReportData.departmentName}`, 14, nextY + 8);
        doc.text(`Generated on: ${formatDateTime(new Date())}`, 14, nextY + 12);

        // Metric summary row table in PDF
        autoTable(doc, {
          startY: nextY + 15,
          margin: { left: 14, right: 14 },
          head: [['Total Assigned', 'Total Completed', 'Total Passed', 'Total Failed', 'Total Pending', 'Pass Rate']],
          body: [[
            summaryReportData.totalAssigned,
            summaryReportData.totalCompleted,
            summaryReportData.totalPass,
            summaryReportData.totalFail,
            summaryReportData.totalPending,
            `${summaryReportData.passRate}%`
          ]],
          theme: 'grid',
          styles: { halign: 'center', fontStyle: 'bold', fontSize: 9, overflow: 'linebreak' }
        });

        const currentY = (doc as any).lastAutoTable?.finalY || (nextY + 35);
        autoTable(doc, {
          startY: currentY + 6,
          margin: { left: 14, right: 14 },
          head: [headers],
          body: rows,
          theme: 'grid',
          styles: { fontSize: 8, overflow: 'linebreak', valign: 'top' }
        });

        if (withFinalAuditReport) {
          const submissionIds = new Set(summaryReportData.items.map((i) => i.submissionId).filter(Boolean) as string[]);
          const assignmentIds = new Set(summaryReportData.items.map((i) => i.assignmentId).filter(Boolean) as string[]);
          const [relatedLogs, { appendAuditLogsReportPagesToDoc }] = await Promise.all([
            fetchMatchingEnrichedAuditLogs({
              submissionIds,
              assignmentIds,
              userId: summaryUserId
            }),
            import('../utils/finalAuditReportPdf')
          ]);
          await appendAuditLogsReportPagesToDoc(
            doc,
            relatedLogs,
            `User Assessment Performance Summary — ${summaryReportData.userName}`,
            branding,
            {
              startOnNewPage: true,
              status: `${relatedLogs.length} Audited Event${relatedLogs.length === 1 ? '' : 's'}`
            }
          );
          savePdfDocument(doc, `${filename}_With_Final_Audit_Report.pdf`);
          toast.success('Document with Final Audit Report exported');
        } else {
          savePdfDocument(doc, `${filename}.pdf`);
          toast.success('Summary report exported to PDF');
        }
      }
      await firestoreService.logActivity(
        withFinalAuditReport ? 'Exported Summary Report with Final Audit Report' : 'Exported Summary Report',
        'Reports',
        { format, userId: summaryUserId, withFinalAuditReport },
        currentUser?.uid,
        currentUser?.email
      );
    } catch (err) {
      console.error('Export failed:', err);
      toast.error('Failed to export summary report.');
    } finally {
      setExporting(false);
    }
  };

  const deferredSummaryUserFilter = useDeferredValue(summaryUserFilterText);
  const filteredUsersForSummary = useMemo(() => {
    if (!deferredSummaryUserFilter.trim()) return users;
    const q = deferredSummaryUserFilter.toLowerCase().trim();
    return users.filter(u =>
      u.displayName?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      u.employeeId?.toLowerCase().includes(q)
    );
  }, [users, deferredSummaryUserFilter]);

  const paginatedSummaryItems = useMemo(() => {
    const items = summaryReportData?.items || [];
    const totalPages = Math.max(1, Math.ceil(items.length / summaryPageSize));
    const safePage = Math.min(Math.max(1, summaryPage), totalPages);
    const start = (safePage - 1) * summaryPageSize;
    return items.slice(start, start + summaryPageSize);
  }, [summaryReportData?.items, summaryPage, summaryPageSize]);

  const paginatedPreviewRows = useMemo(() => {
    const rows = previewData?.rows || [];
    const totalPages = Math.max(1, Math.ceil(rows.length / customPageSize));
    const safePage = Math.min(Math.max(1, customPage), totalPages);
    const start = (safePage - 1) * customPageSize;
    return rows.slice(start, start + customPageSize);
  }, [previewData?.rows, customPage, customPageSize]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Reporting &amp; Analytics</h1>
          <p className="text-sm text-slate-500 mt-1">Generate and download detailed performance reports for audits and management.</p>
        </div>
        <div className="flex items-center gap-3.5 bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200 shadow-xs shrink-0">
          <BrandLogo area="reports" size="lg" />
          <div className="text-right">
            <p className="text-sm font-semibold text-primary">{reportCompanyName}</p>
            <p className="text-[11px] text-slate-500 uppercase font-medium tracking-wider">Official Report Portal</p>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4">
        <button
          type="button"
          aria-pressed={activeReportTab === 'summary'}
          onClick={() => setActiveReportTab('summary')}
          className={cn(
            'h-10 flex items-center gap-2 px-4 rounded-lg font-medium text-sm transition-colors',
            activeReportTab === 'summary'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          )}
        >
          <BarChart3 className="w-4 h-4" />
          <span>User Training Summary Report</span>
        </button>
        <button
          type="button"
          aria-pressed={activeReportTab === 'custom'}
          onClick={() => setActiveReportTab('custom')}
          className={cn(
            'h-10 flex items-center gap-2 px-4 rounded-lg font-medium text-sm transition-colors',
            activeReportTab === 'custom'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          )}
        >
          <Layers className="w-4 h-4" />
          <span>Custom Report Builder</span>
        </button>
      </div>

      {activeReportTab === 'summary' ? (
        <div className="space-y-6">
          {/* Controls: User selection, date filter, search button, export buttons */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 sm:p-6">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <h3 className="font-semibold text-base text-slate-900 flex items-center gap-2">
                  <User className="w-4 h-4 text-primary" />
                  User Training Performance Summary
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Assessment records only. Search and click <strong className="text-slate-900 font-semibold">View Report</strong> to review before selecting download format.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
                <button 
                  type="button"
                  onClick={() => handleGenerateSummaryReport()}
                  disabled={summaryLoading}
                  className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-white text-slate-700 border border-slate-200 rounded-lg text-xs font-medium hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                  title="Search employee assessment records"
                >
                  <Search className="w-3.5 h-3.5 text-primary" />
                  <span>Search</span>
                </button>
                <button 
                  type="button"
                  onClick={() => handleGenerateSummaryReport()}
                  disabled={summaryLoading}
                  className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                  title="View report details"
                >
                  {summaryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>View Report</span>
                </button>
                
                <div className="h-6 w-px bg-slate-200 hidden sm:block mx-0.5" />
                
                <div className="w-full sm:w-auto grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 bg-slate-50 p-1.5 sm:p-1 rounded-lg border border-slate-200">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-1.5 hidden md:inline">Download:</span>
                  <button 
                    type="button"
                    onClick={() => handleExportSummary('excel')}
                    disabled={!summaryReportData || summaryLoading}
                    className="min-h-[40px] sm:min-h-0 sm:h-8 px-2.5 bg-emerald-600 text-white rounded-md text-xs font-medium hover:bg-emerald-700 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    title={summaryReportData ? "Download Excel format" : "Search and click View Report first"}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSummaryAuditPdf}
                    disabled={!summaryReportData || summaryLoading || exportingAuditPdf}
                    className="min-h-[40px] sm:min-h-0 sm:h-8 px-2.5 bg-sky-600 text-white rounded-md text-xs font-medium hover:bg-sky-700 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    title={summaryReportData ? "Download Final Audit Report PDF" : "Search and click View Report first"}
                  >
                    <History className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Final Audit PDF</span>
                  </button>
                  <button 
                    type="button"
                    onClick={() => handleExportSummary('pdf', false)}
                    disabled={!summaryReportData || summaryLoading}
                    className="min-h-[40px] sm:min-h-0 sm:h-8 px-2.5 bg-blue-600 text-white rounded-md text-xs font-medium hover:bg-blue-700 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    title={summaryReportData ? "Download PDF format" : "Search and click View Report first"}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSummary('pdf', true)}
                    disabled={!summaryReportData || summaryLoading || exporting}
                    className="col-span-2 sm:col-span-1 min-h-[40px] sm:min-h-0 sm:h-8 px-2.5 bg-indigo-600 text-white rounded-md text-xs font-medium hover:bg-indigo-700 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    title={summaryReportData ? "Download Document with Final Audit Report PDF" : "Search and click View Report first"}
                  >
                    <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Document + Final Audit Report</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Mobile Filter Accordion Toggle */}
            <div className="md:hidden pt-3">
              <button
                type="button"
                onClick={() => setMobileSummaryFiltersOpen((prev) => !prev)}
                className="w-full min-h-[44px] px-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 flex items-center justify-between"
              >
                <span className="flex items-center gap-2">
                  <Filter className="w-4 h-4 text-primary" />
                  <span>Filters</span>
                </span>
                <span>{mobileSummaryFiltersOpen ? 'Hide' : 'Show'}</span>
              </button>
            </div>

            <div className={cn('pt-5 grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4', mobileSummaryFiltersOpen ? 'grid' : 'hidden md:grid')}>
              {/* Employee Selection */}
              <div className="space-y-1.5 lg:col-span-2">
                <label htmlFor="summary-employee-select" className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center justify-between">
                  <span>Select Employee</span>
                  {summaryUserId !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSummaryUserId('all')}
                      className="text-[11px] text-primary hover:underline lowercase font-medium"
                    >
                      clear selection
                    </button>
                  )}
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative sm:w-1/2">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      aria-label="Filter employee list"
                      value={summaryUserFilterText}
                      onChange={(e) => setSummaryUserFilterText(e.target.value)}
                      placeholder="Search employee name/ID..."
                      className="w-full h-11 md:h-10 pl-8 pr-3 bg-white border border-slate-200 rounded-lg text-base md:text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                  <select
                    id="summary-employee-select"
                    value={summaryUserId}
                    onChange={(e) => setSummaryUserId(e.target.value)}
                    className="w-full sm:w-1/2 h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="all">All Employees (Organization-wide)</option>
                    {filteredUsersForSummary.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.displayName} {u.employeeId ? `[ID: ${u.employeeId}]` : ''} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Date Filter */}
              <div className="space-y-1.5">
                <label htmlFor="summary-date-filter" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Date Filter</label>
                <select 
                  id="summary-date-filter"
                  value={summaryDateRange}
                  onChange={e => setSummaryDateRange(e.target.value)}
                  className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                >
                  <option value="all">All Time</option>
                  <option value="30">Last 30 Days</option>
                  <option value="90">Last Quarter (90 Days)</option>
                  <option value="365">Year to Date (365 Days)</option>
                  <option value="custom">Custom Date Range</option>
                </select>
              </div>

              {summaryDateRange === 'custom' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <label htmlFor="summary-start-date" className="text-xs font-semibold uppercase tracking-wider text-slate-500">From</label>
                    <input 
                      id="summary-start-date"
                      type="date"
                      value={summaryStartDate}
                      onChange={e => setSummaryStartDate(e.target.value)}
                      className="w-full h-11 md:h-10 px-2.5 bg-white border border-slate-200 rounded-lg text-sm md:text-xs text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="summary-end-date" className="text-xs font-semibold uppercase tracking-wider text-slate-500">To</label>
                    <input 
                      id="summary-end-date"
                      type="date"
                      value={summaryEndDate}
                      onChange={e => setSummaryEndDate(e.target.value)}
                      className="w-full h-11 md:h-10 px-2.5 bg-white border border-slate-200 rounded-lg text-sm md:text-xs text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* User Details & 5 Metric Summary Cards */}
          {summaryReportData && (
            <div className="space-y-6">
              {/* Selected User Banner */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-200 text-primary font-semibold flex items-center justify-center shrink-0">
                    <User className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-semibold text-slate-900 text-base flex items-center gap-2 flex-wrap">
                      <span className="break-words">{summaryReportData.userName}</span>
                      {summaryReportData.employeeId && summaryReportData.employeeId !== 'ALL' && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 font-mono font-medium tabular-nums">
                          ID: {summaryReportData.employeeId}
                        </span>
                      )}
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5 break-all">
                      {summaryReportData.departmentName} • {summaryReportData.email}
                    </p>
                  </div>
                </div>
                <div className="text-left sm:text-right pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                  <p className="text-xs text-slate-500 font-medium">Overall Pass Rate</p>
                  <p className="text-xl font-semibold text-slate-900 tabular-nums">{summaryReportData.passRate}%</p>
                </div>
              </div>

              {/* 5 Distinct Metric Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
                {/* 1. Total Assigned */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Assigned</span>
                    <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
                      <ClipboardList className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="mt-3">
                    <span className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                      {summaryReportData.totalAssigned}
                    </span>
                    <p className="text-xs text-slate-500 mt-0.5">Assigned assessments</p>
                  </div>
                </div>

                {/* 2. Total Completed */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Completed</span>
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="mt-3">
                    <span className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                      {summaryReportData.totalCompleted}
                    </span>
                    <p className="text-xs text-slate-500 mt-0.5">Completed assessments</p>
                  </div>
                </div>

                {/* 3. Total Pass */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Passed</span>
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                      <Award className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="mt-3">
                    <span className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
                      {summaryReportData.totalPass}
                    </span>
                    <p className="text-xs text-slate-500 mt-0.5">Cleared criteria</p>
                  </div>
                </div>

                {/* 4. Total Fail */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Failed</span>
                    <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                      <XCircle className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="mt-3">
                    <span className="text-2xl font-semibold text-rose-700 font-mono tabular-nums">
                      {summaryReportData.totalFail}
                    </span>
                    <p className="text-xs text-slate-500 mt-0.5">Needs re-assessment</p>
                  </div>
                </div>

                {/* 5. Total Pending */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs col-span-2 md:col-span-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Pending</span>
                    <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                      <Clock className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="mt-3">
                    <span className="text-2xl font-semibold text-amber-700 font-mono tabular-nums">
                      {summaryReportData.totalPending}
                    </span>
                    <p className="text-xs text-slate-500 mt-0.5">In review / progress</p>
                  </div>
                </div>
              </div>

              {/* Detailed Breakdown List Table */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                  <h4 className="font-semibold text-sm text-slate-900 flex items-center gap-2 flex-wrap">
                    <ClipboardList className="w-4 h-4 text-primary" />
                    <span>Employee Assessment Records</span>
                    <span className="text-xs font-medium text-slate-600 px-2.5 py-0.5 bg-white border border-slate-200 rounded-full tabular-nums">
                      {summaryReportData.items.length} records
                    </span>
                  </h4>
                </div>

                {/* Mobile Stacked Cards (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {summaryReportData.items.length > 0 ? (
                    paginatedSummaryItems.map((item, idx) => (
                      <div key={`${item.assignmentId || idx}-${item.employeeUid || item.sNo}`} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {summaryUserId === 'all' && item.employeeName && (
                              <p className="text-xs font-semibold text-primary truncate">{item.employeeName}</p>
                            )}
                            <div className="flex items-center gap-2 flex-wrap mt-0.5">
                              <p className="text-sm font-semibold text-slate-900 break-words">
                                {item.sNo}. {item.title}
                              </p>
                              {item.isReassessment && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                                  Re-Assessment
                                </span>
                              )}
                            </div>
                          </div>
                          <span
                            className={cn(
                              'px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide border shrink-0',
                              item.status === 'Pass' && 'bg-emerald-50 text-emerald-700 border-emerald-200',
                              item.status === 'Fail' && 'bg-rose-50 text-rose-700 border-rose-200',
                              item.status === 'Pending Review' && 'bg-amber-50 text-amber-700 border-amber-200',
                              item.status === 'In Progress' && 'bg-blue-50 text-blue-700 border-blue-200',
                              item.status === 'Not Started' && 'bg-slate-50 text-slate-700 border-slate-200'
                            )}
                          >
                            {item.status}
                          </span>
                        </div>

                        <div className="bg-slate-50/80 border border-slate-200/70 rounded-lg p-3 grid grid-cols-2 gap-2.5 text-xs">
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Assigned / Completed</p>
                            <p className="font-mono text-slate-700 tabular-nums mt-0.5">{item.assignedDate}</p>
                            <p className="font-mono text-slate-500 tabular-nums">{item.completedDate}</p>
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Score &amp; Reviewer</p>
                            <p className="font-semibold font-mono text-slate-900 tabular-nums mt-0.5">{item.score}</p>
                            <p className="text-slate-600 truncate">{item.reviewer}</p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => item.submissionId && viewIndividualReport(item.submissionId)}
                            disabled={!item.submissionId || (item.status !== 'Pass' && item.status !== 'Fail') || exporting}
                            className="flex-1 min-w-[100px] min-h-[44px] bg-white border border-slate-200 rounded-lg text-xs font-semibold text-primary hover:bg-blue-50 transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                          >
                            <Eye className="w-4 h-4" />
                            <span>View</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openRowAuditReport({
                                submissionId: item.submissionId,
                                assignmentId: item.assignmentId,
                                templateId: item.templateId,
                                employeeUid: item.employeeUid
                              })
                            }
                            disabled={auditModalLoading}
                            className="flex-1 min-w-[110px] min-h-[44px] bg-white border border-slate-200 rounded-lg text-xs font-semibold text-primary hover:bg-blue-50 transition-colors inline-flex items-center justify-center gap-1.5"
                          >
                            <History className="w-4 h-4" />
                            <span>Audit Trail</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadRowAuditReportPdf({
                                submissionId: item.submissionId,
                                assignmentId: item.assignmentId,
                                templateId: item.templateId,
                                employeeUid: item.employeeUid
                              })
                            }
                            disabled={exportingAuditPdf}
                            className="min-w-[44px] min-h-[44px] bg-white border border-slate-200 rounded-lg text-sky-700 hover:bg-sky-50 transition-colors inline-flex items-center justify-center"
                            aria-label="Download Final Audit Report PDF"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                          {item.submissionId && (item.status === 'Pass' || item.status === 'Fail') && (
                            <>
                              <button
                                type="button"
                                onClick={() => downloadIndividualReport(item.submissionId!, false)}
                                disabled={exporting}
                                className="min-w-[44px] min-h-[44px] bg-white border border-slate-200 rounded-lg text-primary hover:bg-blue-50 transition-colors inline-flex items-center justify-center disabled:opacity-50"
                                aria-label="Download Report PDF"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadIndividualReport(item.submissionId!, true)}
                                disabled={exporting}
                                className="min-w-[44px] min-h-[44px] border border-indigo-200 bg-indigo-50 rounded-lg text-indigo-700 hover:bg-indigo-100 transition-colors inline-flex items-center justify-center disabled:opacity-50"
                                aria-label="Download Document with Final Audit Report"
                              >
                                <FileCheck2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="py-12 px-6 text-center text-slate-500">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <ClipboardList className="w-8 h-8 text-slate-300" />
                        <p className="font-semibold text-slate-700">No training or assessment records found.</p>
                        <p className="text-xs text-slate-500">Try adjusting the employee selection or date filter.</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto max-h-[65vh]">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-xs uppercase font-semibold text-slate-500 tracking-wider">
                      <tr>
                        <th className="py-3.5 px-4 w-12 text-center">#</th>
                        {summaryUserId === 'all' && <th className="py-3.5 px-4">Employee</th>}
                        <th className="py-3.5 px-4">Assessment Title</th>
                        <th className="py-3.5 px-4">Type</th>
                        <th className="py-3.5 px-4">Assigned Date</th>
                        <th className="py-3.5 px-4">Completed Date</th>
                        <th className="py-3.5 px-4 text-center">Score</th>
                        <th className="py-3.5 px-4 text-center">Result</th>
                        <th className="py-3.5 px-4">Assigned Reviewer</th>
                        <th className="py-3.5 px-4 text-right whitespace-nowrap">Audit Report</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {summaryReportData.items.length > 0 ? (
                        paginatedSummaryItems.map((item, idx) => (
                          <tr key={`${item.assignmentId || idx}-${item.employeeUid || item.sNo}`} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4 text-center font-mono tabular-nums text-slate-500">{item.sNo}</td>
                            {summaryUserId === 'all' && (
                              <td className="py-3.5 px-4 font-semibold text-slate-900">{item.employeeName || '-'}</td>
                            )}
                            <td className="py-3.5 px-4 font-medium text-slate-900">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span>{item.title}</span>
                                {item.isReassessment && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                                    Re-Assessment
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-600">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-700">
                                {item.type}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-slate-500 font-mono tabular-nums">{item.assignedDate}</td>
                            <td className="py-3.5 px-4 text-slate-500 font-mono tabular-nums">{item.completedDate}</td>
                            <td className="py-3.5 px-4 text-center font-semibold font-mono tabular-nums text-slate-900">{item.score}</td>
                            <td className="py-3.5 px-4 text-center">
                              <span
                                className={cn(
                                  'px-2.5 py-0.5 rounded-full text-[11px] font-medium uppercase tracking-wide inline-block border',
                                  item.status === 'Pass' && 'bg-emerald-50 text-emerald-700 border-emerald-200',
                                  item.status === 'Fail' && 'bg-rose-50 text-rose-700 border-rose-200',
                                  item.status === 'Pending Review' && 'bg-amber-50 text-amber-700 border-amber-200',
                                  item.status === 'In Progress' && 'bg-blue-50 text-blue-700 border-blue-200',
                                  item.status === 'Not Started' && 'bg-slate-50 text-slate-700 border-slate-200'
                                )}
                              >
                                {item.status}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-slate-600">{item.reviewer}</td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => item.submissionId && viewIndividualReport(item.submissionId)}
                                  disabled={!item.submissionId || (item.status !== 'Pass' && item.status !== 'Fail') || exporting}
                                  className="p-1.5 bg-white border border-slate-200 rounded-md text-primary hover:bg-blue-50 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                                  title="View"
                                  aria-label="View"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openRowAuditReport({
                                      submissionId: item.submissionId,
                                      assignmentId: item.assignmentId,
                                      templateId: item.templateId,
                                      employeeUid: item.employeeUid
                                    })
                                  }
                                  disabled={auditModalLoading}
                                  className="px-2.5 py-1 bg-white border border-slate-200 rounded-md text-[11px] font-medium text-primary hover:bg-blue-50 transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                  title="View Final Audit Report (Changes & Activities)"
                                >
                                  <History className="w-3.5 h-3.5" />
                                  <span>Audit Trail</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadRowAuditReportPdf({
                                      submissionId: item.submissionId,
                                      assignmentId: item.assignmentId,
                                      templateId: item.templateId,
                                      employeeUid: item.employeeUid
                                    })
                                  }
                                  disabled={exportingAuditPdf}
                                  className="p-1.5 bg-white border border-slate-200 rounded-md text-sky-700 hover:bg-sky-50 transition-colors shrink-0"
                                  title="Final Audit Report PDF"
                                  aria-label="Download Final Audit Report PDF"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                </button>
                                {item.submissionId && (item.status === 'Pass' || item.status === 'Fail') && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => downloadIndividualReport(item.submissionId!, false)}
                                      disabled={exporting}
                                      className="p-1.5 bg-white border border-slate-200 rounded-md text-primary hover:bg-blue-50 transition-colors shrink-0 disabled:opacity-50"
                                      title="Download Report PDF"
                                      aria-label="Download Report PDF"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => downloadIndividualReport(item.submissionId!, true)}
                                      disabled={exporting}
                                      className="p-1.5 border border-indigo-200 bg-indigo-50 rounded-md text-indigo-700 hover:bg-indigo-100 transition-colors shrink-0 disabled:opacity-50"
                                      title="Download Document with Final Audit Report"
                                      aria-label="Download Document with Final Audit Report"
                                    >
                                      <FileCheck2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={summaryUserId === 'all' ? 10 : 9} className="py-12 text-center text-slate-500">
                            <div className="flex flex-col items-center justify-center gap-2">
                              <ClipboardList className="w-8 h-8 text-slate-300" />
                              <p className="font-semibold text-slate-700">No training or assessment records found.</p>
                              <p className="text-xs text-slate-500">Try adjusting the employee selection or date filter.</p>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  currentPage={summaryPage}
                  totalItems={summaryReportData.items.length}
                  pageSize={summaryPageSize}
                  onPageChange={setSummaryPage}
                  onPageSizeChange={(size) => {
                    setSummaryPageSize(size);
                    setSummaryPage(1);
                  }}
                  itemLabel="records"
                />
              </div>
            </div>
          )}

          {!summaryReportData && summaryLoading && (
            <div className="space-y-6 animate-pulse">
              <div className="bg-white p-4 rounded-xl border border-slate-200 h-20" />
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="bg-white p-4 rounded-xl border border-slate-200 h-24" />
                ))}
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-9 bg-slate-100 rounded" />
                ))}
              </div>
            </div>
          )}

          {!summaryReportData && !summaryLoading && (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-4 shadow-xs">
              <div className="w-12 h-12 bg-blue-50 border border-blue-200 text-primary rounded-xl flex items-center justify-center mx-auto">
                <Search className="w-6 h-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h4 className="font-semibold text-base text-slate-900">View Assessment Performance Summary</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Select an employee filter or date range above, then click <span className="font-semibold text-primary">View Report</span> to generate the assessment report. Once viewed, choose your desired download format (Excel or PDF).
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleGenerateSummaryReport()}
                className="h-10 px-5 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 transition-colors inline-flex items-center gap-2"
              >
                <Eye className="w-4 h-4" />
                <span>View Report Now</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 bg-slate-50/70">
              <h3 className="font-semibold text-base text-slate-900">Custom Report Builder</h3>
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
                <button 
                  type="button"
                  disabled={exporting}
                  onClick={() => {
                    shouldScrollToCustomResultsRef.current = true;
                    handleView('Custom Report');
                  }}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Eye className="w-3.5 h-3.5 text-primary" />
                  <span>View Report</span>
                </button>
              <button 
                type="button"
                disabled={exporting}
                onClick={() => handleExport('Custom Report', 'excel')}
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadCustomAuditPdf('Custom Report')}
                disabled={exportingAuditPdf}
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-sky-600 text-white rounded-lg text-xs font-medium hover:bg-sky-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <History className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Final Audit PDF</span>
              </button>
              <button 
                type="button"
                disabled={exporting}
                onClick={() => handleExport('Custom Report', 'pdf', false)}
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('Custom Report', 'pdf', true)}
                disabled={exporting}
                className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Document + Final Audit Report</span>
              </button>
            </div>
          </div>

          {/* Mobile Filters Accordion Toggle */}
          <div className="md:hidden px-4 pt-3">
            <button
              type="button"
              onClick={() => setMobileCustomFiltersOpen((prev) => !prev)}
              className="w-full min-h-[44px] px-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 flex items-center justify-between"
            >
              <span className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-primary" />
                <span>Filters</span>
              </span>
              <span>{mobileCustomFiltersOpen ? 'Hide' : 'Show'}</span>
            </button>
          </div>

          <div className={cn('p-4 sm:p-6 grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4', mobileCustomFiltersOpen ? 'grid' : 'hidden md:grid')}>
            <div className="space-y-1.5">
              <label htmlFor="custom-date-range" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Date Range</label>
              <select 
                id="custom-date-range"
                value={filters.dateRange}
                onChange={e => setFilters({...filters, dateRange: e.target.value})}
                className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              >
                <option value="all">All Time</option>
                <option value="30">Last 30 Days</option>
                <option value="90">Last Quarter</option>
                <option value="365">Year to Date</option>
                <option value="custom">Custom Range</option>
              </select>
            </div>
            {filters.dateRange === 'custom' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="custom-start-date" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Start Date</label>
                  <input 
                    id="custom-start-date"
                    type="date"
                    value={filters.startDate}
                    onChange={e => setFilters({...filters, startDate: e.target.value})}
                    className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="custom-end-date" className="text-xs font-semibold uppercase tracking-wider text-slate-500">End Date</label>
                  <input 
                    id="custom-end-date"
                    type="date"
                    value={filters.endDate}
                    onChange={e => setFilters({...filters, endDate: e.target.value})}
                    className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 tabular-nums"
                  />
                </div>
              </>
            )}
            <div className="space-y-1.5">
              <label htmlFor="custom-employee" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Employee</label>
              <select 
                id="custom-employee"
                value={filters.userId}
                onChange={e => setFilters({...filters, userId: e.target.value})}
                className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              >
                <option value="all">All Employees</option>
                {users.map(u => (
                  <option key={u.uid} value={u.uid}>{u.displayName}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="custom-department" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Department</label>
              <select 
                id="custom-department"
                value={filters.departmentId}
                onChange={e => setFilters({...filters, departmentId: e.target.value})}
                className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              >
                <option value="all">All Departments</option>
                {departments.map(d => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="custom-template" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Assessment</label>
              <select 
                id="custom-template"
                value={filters.templateId}
                onChange={e => setFilters({...filters, templateId: e.target.value})}
                className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              >
                <option value="all">All Templates</option>
                {templates.map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="custom-status" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Result Status</label>
              <select 
                id="custom-status"
                value={filters.status}
                onChange={e => setFilters({...filters, status: e.target.value})}
                className="w-full h-11 md:h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm md:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              >
                <option value="all">All Results</option>
                <option value="pass">Pass Only</option>
                <option value="fail">Fail Only</option>
                <option value="retest">Re-assessment Required</option>
              </select>
            </div>
          </div>
        </div>

          {previewData && (
            <div
              ref={customResultsRef}
              className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden scroll-mt-6"
            >
              <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h4 className="font-semibold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-primary" />
                    <span>{previewData.title}</span>
                  </h4>
                  <span className="text-xs font-medium text-slate-600 px-2.5 py-0.5 bg-white border border-slate-200 rounded-full tabular-nums">
                    Showing {previewData.rows.length} {previewData.rows.length === 1 ? 'record' : 'records'}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Close Custom Report results"
                  onClick={() => setPreviewData(null)}
                  className="min-h-[40px] sm:min-h-0 sm:h-8 px-3 border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Close</span>
                </button>
              </div>

              {previewData.rows.length > 0 ? (
                <>
                {/* Mobile Stacked Cards (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {paginatedPreviewRows.map((row, idx) => {
                    const rowMap = new Map<string, any>();
                    previewData.headers.forEach((h, hIdx) => rowMap.set(h, row[hIdx]));
                    const assessmentCell = rowMap.get('Assessment');
                    const actionCell = rowMap.get('Actions');
                    const resultVal = String(rowMap.get('Result') || '');
                    const normResult = resultVal.toLowerCase();
                    return (
                      <div key={idx} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {rowMap.get('S.No')}. {rowMap.get('Employee Name')}
                            </p>
                            <p className="text-xs font-mono text-slate-500 mt-0.5">
                              {rowMap.get('Employee ID')} • {rowMap.get('Department') || ''}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide border shrink-0',
                              normResult === 'pass' && 'bg-emerald-50 text-emerald-700 border-emerald-200',
                              normResult === 'fail' && 'bg-rose-50 text-rose-700 border-rose-200',
                              normResult === 'pending' && 'bg-amber-50 text-amber-700 border-amber-200',
                              normResult !== 'pass' && normResult !== 'fail' && normResult !== 'pending' && 'bg-slate-50 text-slate-700 border-slate-200'
                            )}
                          >
                            {resultVal}
                          </span>
                        </div>

                        <div className="bg-slate-50/80 border border-slate-200/70 rounded-lg p-3 space-y-2 text-xs">
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Assessment</p>
                            <div className="flex items-center gap-2 flex-wrap mt-0.5">
                              <span className="font-medium text-slate-900 break-words">
                                {typeof assessmentCell === 'object' && assessmentCell?.type === 'assessment'
                                  ? assessmentCell.title
                                  : assessmentCell}
                              </span>
                              {typeof assessmentCell === 'object' && assessmentCell?.isReassessment && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                                  Re-Assessment
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-200/70">
                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Score</p>
                              <p className="font-semibold font-mono text-slate-900 tabular-nums mt-0.5">{rowMap.get('Score')}</p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Submitted At</p>
                              <p className="font-mono text-slate-700 tabular-nums mt-0.5">{rowMap.get('Submitted At')}</p>
                            </div>
                          </div>
                        </div>

                        {typeof actionCell === 'object' && actionCell?.type === 'action' && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => viewIndividualReport(actionCell.submissionId)}
                              disabled={actionCell.disabled || exporting}
                              className="flex-1 min-w-[100px] min-h-[44px] bg-white border border-slate-200 hover:bg-blue-50 rounded-lg text-xs font-semibold text-primary disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                            >
                              <Eye className="w-4 h-4" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openRowAuditReport({
                                  submissionId: actionCell.submissionId,
                                  assignmentId: actionCell.assignmentId
                                })
                              }
                              className="flex-1 min-w-[110px] min-h-[44px] bg-white border border-slate-200 hover:bg-sky-50 rounded-lg text-xs font-semibold text-sky-700 inline-flex items-center justify-center gap-1.5"
                            >
                              <History className="w-4 h-4" />
                              <span>Audit Trail</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadRowAuditReportPdf({
                                  submissionId: actionCell.submissionId,
                                  assignmentId: actionCell.assignmentId
                                })
                              }
                              disabled={exportingAuditPdf}
                              className="min-w-[44px] min-h-[44px] bg-white border border-slate-200 hover:bg-sky-50 rounded-lg text-sky-700 disabled:opacity-50 inline-flex items-center justify-center"
                              aria-label="Final Audit Report PDF"
                            >
                              <FileText className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadIndividualReport(actionCell.submissionId, false)}
                              disabled={actionCell.disabled || exporting}
                              className="min-w-[44px] min-h-[44px] bg-white border border-slate-200 hover:bg-blue-50 rounded-lg text-primary disabled:opacity-50 inline-flex items-center justify-center"
                              aria-label="Download PDF"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadIndividualReport(actionCell.submissionId, true)}
                              disabled={actionCell.disabled || exporting}
                              className="min-w-[44px] min-h-[44px] bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg text-indigo-700 disabled:opacity-50 inline-flex items-center justify-center"
                              aria-label="Download Document with Final Audit Report"
                            >
                              <FileCheck2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto lg:overflow-x-visible max-h-[65vh] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        {previewData.headers.map((header, i) => (
                          <th
                            key={i}
                            className={cn(
                              'px-2.5 xl:px-3 py-3 font-semibold whitespace-nowrap',
                              header === 'S.No' && 'w-10 text-center',
                              (header === 'Score' || header === 'Result') && 'text-center',
                              header === 'Actions' && 'text-right'
                            )}
                          >
                            {header === 'S.No' ? 'No' : header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {paginatedPreviewRows.map((row, i) => (
                        <tr key={i} className="hover:bg-slate-50/80 transition-colors">
                          {row.map((cell: any, j: number) => {
                            const headerLabel = previewData.headers[j];
                            const isActionCell = typeof cell === 'object' && cell?.type === 'action';
                            const isAssessmentCell = typeof cell === 'object' && cell?.type === 'assessment';
                            const isResultCell = headerLabel === 'Result' && typeof cell === 'string';
                            const normalizedResult = isResultCell ? cell.toLowerCase() : '';
                            return (
                              <td
                                key={j}
                                className={cn(
                                  'px-2.5 xl:px-3 py-3 text-slate-700 align-middle',
                                  headerLabel === 'S.No' && 'text-center font-mono tabular-nums text-slate-500 whitespace-nowrap',
                                  headerLabel === 'Employee ID' && 'font-mono tabular-nums whitespace-nowrap text-slate-600',
                                  headerLabel === 'Employee Name' && 'font-semibold text-slate-900',
                                  headerLabel === 'Assessment' && 'font-medium text-slate-900',
                                  headerLabel === 'Submitted At' && 'font-mono tabular-nums text-slate-500 whitespace-nowrap',
                                  headerLabel === 'Score' && 'text-center font-semibold font-mono tabular-nums text-slate-900 whitespace-nowrap',
                                  headerLabel === 'Result' && 'text-center whitespace-nowrap',
                                  headerLabel === 'Actions' && 'text-right whitespace-nowrap'
                                )}
                              >
                                {isActionCell ? (
                                  <div className="inline-flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      onClick={() => viewIndividualReport(cell.submissionId)}
                                      disabled={cell.disabled || exporting}
                                      className="p-1.5 bg-white border border-slate-200 hover:bg-blue-50 rounded-md text-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                      title="View Individual Report"
                                      aria-label="View Individual Report"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        downloadRowAuditReportPdf({
                                          submissionId: cell.submissionId,
                                          assignmentId: cell.assignmentId
                                        })
                                      }
                                      disabled={exportingAuditPdf}
                                      className="p-1.5 bg-white border border-slate-200 hover:bg-sky-50 rounded-md text-sky-700 disabled:opacity-50 transition-colors"
                                      title="Final Audit Report PDF"
                                      aria-label="Final Audit Report PDF"
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => downloadIndividualReport(cell.submissionId, false)}
                                      disabled={cell.disabled || exporting}
                                      className="p-1.5 bg-white border border-slate-200 hover:bg-blue-50 rounded-md text-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                      title="Download PDF"
                                      aria-label="Download PDF"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => downloadIndividualReport(cell.submissionId, true)}
                                      disabled={cell.disabled || exporting}
                                      className="p-1.5 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md text-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                      title="Download Document with Final Audit Report"
                                      aria-label="Download Document with Final Audit Report"
                                    >
                                      <FileCheck2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openRowAuditReport({
                                          submissionId: cell.submissionId,
                                          assignmentId: cell.assignmentId
                                        })
                                      }
                                      className="p-1.5 bg-white border border-slate-200 hover:bg-sky-50 rounded-md text-sky-700 transition-colors"
                                      title="View Final Audit Report (Changes & Activities)"
                                      aria-label="View Final Audit Report"
                                    >
                                      <History className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : isAssessmentCell ? (
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span>{cell.title}</span>
                                    {cell.isReassessment && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                                        Re-Assessment
                                      </span>
                                    )}
                                  </div>
                                ) : isResultCell ? (
                                  <span
                                    className={cn(
                                      'px-2 py-0.5 rounded-full text-[11px] font-medium uppercase tracking-wide inline-block border',
                                      normalizedResult === 'pass' && 'bg-emerald-50 text-emerald-700 border-emerald-200',
                                      normalizedResult === 'fail' && 'bg-rose-50 text-rose-700 border-rose-200',
                                      normalizedResult === 'pending' && 'bg-amber-50 text-amber-700 border-amber-200',
                                      normalizedResult !== 'pass' && normalizedResult !== 'fail' && normalizedResult !== 'pending' && 'bg-slate-50 text-slate-700 border-slate-200'
                                    )}
                                  >
                                    {cell}
                                  </span>
                                ) : (
                                  cell
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  currentPage={customPage}
                  totalItems={previewData.rows.length}
                  pageSize={customPageSize}
                  onPageChange={setCustomPage}
                  onPageSizeChange={(size) => {
                    setCustomPageSize(size);
                    setCustomPage(1);
                  }}
                  itemLabel="records"
                />
                </>
              ) : (
                <div className="py-12 px-6 text-center text-slate-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <ClipboardList className="w-8 h-8 text-slate-300" />
                    <p className="font-semibold text-sm text-slate-700">No records found</p>
                    <p className="text-xs text-slate-500">Try adjusting your filters to view matching assessment records.</p>
                  </div>
                </div>
              )}

              <div className="p-4 border-t border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:flex-wrap justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const title = previewData.title;
                    handleDownloadCustomAuditPdf(title);
                  }}
                  disabled={exportingAuditPdf}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-sky-600 text-white rounded-lg text-xs font-medium hover:bg-sky-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {exportingAuditPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />}
                  <span>Final Audit Report PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const title = previewData.title;
                    handleExport(title, 'pdf', false);
                  }}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const title = previewData.title;
                    handleExport(title, 'pdf', true);
                  }}
                  disabled={exporting}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Download Document with Final Audit Report</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {selectedIndividualReport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="individual-report-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-4xl max-h-[92dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl flex flex-col overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-3 min-w-0">
                <BrandLogo area="reports" size="lg" />
                <div className="min-w-0">
                  <h3 id="individual-report-modal-title" className="text-base sm:text-lg font-semibold text-slate-900 truncate">{reportCompanyName}</h3>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <span className="text-xs font-medium text-primary">Evaluation Report</span>
                    <span className="text-slate-300">•</span>
                    <p className="text-xs text-slate-500 break-words">
                      {selectedIndividualReport.user?.displayName} - {selectedIndividualReport.template?.name}
                    </p>
                  </div>
                </div>
              </div>
              <button 
                type="button"
                aria-label="Close modal"
                onClick={() => setSelectedIndividualReport(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-2 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="flex-1 overflow-auto p-4 sm:p-6 space-y-6">
              {/* Info Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h4 className="font-semibold text-xs uppercase text-slate-500 tracking-wider border-b border-slate-200 pb-1.5">Employee Details</h4>
                  <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[120px_1fr] gap-x-3 sm:gap-x-4 gap-y-2 text-sm">
                    <span className="text-slate-500">Name:</span>
                    <span className="font-medium text-slate-900 break-words">{selectedIndividualReport.user?.displayName || 'N/A'}</span>
                    <span className="text-slate-500">Employee ID:</span>
                    <span className="font-mono tabular-nums text-primary font-semibold break-words">{selectedIndividualReport.user?.employeeId || 'N/A'}</span>
                    <span className="text-slate-500">Email:</span>
                    <span className="font-medium text-slate-900 break-all">{selectedIndividualReport.user?.email || 'N/A'}</span>
                    <span className="text-slate-500">Department:</span>
                    <span className="font-medium text-slate-900 break-words">{selectedIndividualReport.dept?.name || 'N/A'}</span>
                    <span className="text-slate-500">Designation:</span>
                    <span className="font-medium text-slate-900 break-words">{selectedIndividualReport.user?.designation || 'N/A'}</span>
                  </div>
                </div>
                <div className="space-y-3">
                  <h4 className="font-semibold text-xs uppercase text-slate-500 tracking-wider border-b border-slate-200 pb-1.5">SOP Information</h4>
                  <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[120px_1fr] gap-x-3 sm:gap-x-4 gap-y-2 text-sm">
                    <span className="text-slate-500">SOP Name:</span>
                    <span className="font-medium text-slate-900 break-words flex items-center gap-2 flex-wrap">
                      <span>{selectedIndividualReport.template?.name || 'N/A'}</span>
                      {selectedIndividualReport.assignment?.isReassessment && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                          Re-Assessment
                        </span>
                      )}
                    </span>
                    <span className="text-slate-500">SOP Version:</span>
                    <span className="font-mono tabular-nums font-semibold text-primary">{formatQuestionnaireVersion(selectedIndividualReport.template?.version) || '—'}</span>
                    <span className="text-slate-500">Trainer Name:</span>
                    <span className="font-medium text-slate-900 break-words">
                      {selectedIndividualReport.reviewer?.displayName === 'System Admin' 
                        ? (selectedIndividualReport.user?.displayName || 'Super Admin') 
                        : (selectedIndividualReport.reviewer?.displayName || 'N/A')}
                    </span>
                    <span className="text-slate-500">Submitted At:</span>
                    <span className="font-medium text-slate-900 tabular-nums">{formatDateTime(selectedIndividualReport.submission.submittedAt)}</span>
                    <span className="text-slate-500">Duration:</span>
                    <span className="font-medium text-slate-900 tabular-nums">
                      {Math.floor(selectedIndividualReport.submission.durationTaken / 60)}m {selectedIndividualReport.submission.durationTaken % 60}s
                    </span>
                  </div>
                </div>
              </div>

              {/* SOP Overview */}
              {selectedIndividualReport.template?.description && (
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Template Details</p>
                  <p className="text-sm text-slate-800">{selectedIndividualReport.template.description}</p>
                </div>
              )}

              {/* Summary Card */}
              <div className="bg-slate-50 rounded-xl p-4 sm:p-5 flex items-center justify-around border border-slate-200">
                <div className="text-center">
                  <p className="text-xs text-slate-500 uppercase font-semibold tracking-wider mb-1.5">Result</p>
                  <span className={cn(
                    "px-3.5 py-1 rounded-full border text-sm font-semibold",
                    selectedIndividualReport.evaluation.result === 'pass' 
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200" 
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  )}>
                    {selectedIndividualReport.evaluation.result.toUpperCase()}
                  </span>
                </div>
                <div className="w-px h-12 bg-slate-200" />
                <div className="text-center">
                  <p className="text-xs text-slate-500 uppercase font-semibold tracking-wider mb-1">Final Score</p>
                  <span className="text-2xl font-semibold text-primary tabular-nums">
                    {selectedIndividualReport.evaluation.finalScore.toFixed(1)}%
                  </span>
                </div>
              </div>

              {/* Detailed Results */}
              <div className="space-y-3">
                <h4 className="font-semibold text-base text-slate-900">Detailed SOP Results</h4>

                {/* Mobile Q&A Cards (< md) */}
                <div className="md:hidden space-y-2.5">
                  {selectedIndividualReport.template.questions.map((q: any, index: number) => {
                    const score = selectedIndividualReport.evaluation.questionScores[q.id] || 0;
                    const isCorrect = score > 0;
                    const answer = selectedIndividualReport.submission.answers[q.id];
                    const formatAnswer = (ans: any) => {
                      if (ans === undefined || ans === null) return '-';
                      if (typeof ans === 'string') return ans;
                      if (Array.isArray(ans)) return ans.join(', ');
                      if (typeof ans === 'object' && ans.name) return `File: ${ans.name}`;
                      return String(ans);
                    };
                    return (
                      <div key={q.id} className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-slate-900 break-words">
                            {index + 1}. {q.text}
                          </p>
                          <span className={cn(
                            "px-2 py-0.5 rounded-full border text-[10px] font-semibold uppercase shrink-0",
                            isCorrect ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                          )}>
                            {isCorrect ? 'Correct' : 'Wrong'}
                          </span>
                        </div>
                        <div className="bg-slate-50 rounded-lg p-2.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Employee Answer</p>
                          <p className="text-slate-700 break-words mt-0.5">{formatAnswer(answer)}</p>
                        </div>
                        {selectedIndividualReport.evaluation.questionComments[q.id] && (
                          <p className="text-slate-500 italic break-words">
                            Comment: {selectedIndividualReport.evaluation.questionComments[q.id]}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block border border-slate-200 rounded-xl overflow-x-auto max-h-[50vh]">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-semibold w-12 text-center">#</th>
                        <th className="px-4 py-3 font-semibold">Question</th>
                        <th className="px-4 py-3 font-semibold">Employee Answer</th>
                        <th className="px-4 py-3 font-semibold w-32 text-center">Result</th>
                        <th className="px-4 py-3 font-semibold">Comments</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {selectedIndividualReport.template.questions.map((q: any, index: number) => {
                        const score = selectedIndividualReport.evaluation.questionScores[q.id] || 0;
                        const isCorrect = score > 0;
                        const answer = selectedIndividualReport.submission.answers[q.id];
                        
                        const formatAnswer = (ans: any) => {
                          if (ans === undefined || ans === null) return '-';
                          if (typeof ans === 'string') return ans;
                          if (Array.isArray(ans)) return ans.join(', ');
                          if (typeof ans === 'object' && ans.name) return `File: ${ans.name}`;
                          return String(ans);
                        };

                        return (
                          <tr key={q.id} className="hover:bg-slate-50/80 transition-colors align-top">
                            <td className="px-4 py-3 text-center text-slate-500 tabular-nums align-top whitespace-nowrap">{index + 1}</td>
                            <td className="px-4 py-3 font-medium text-slate-900 align-top">{q.text}</td>
                            <td className="px-4 py-3 text-slate-600 align-top break-words">
                              {formatAnswer(answer)}
                            </td>
                            <td className="px-4 py-3 text-center align-top whitespace-nowrap">
                              <span className={cn(
                                "px-2.5 py-0.5 rounded-full border text-[11px] font-medium uppercase",
                                isCorrect ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                              )}>
                                {isCorrect ? 'Correct' : 'Wrong'}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-500 italic text-xs align-top break-words">
                              {selectedIndividualReport.evaluation.questionComments[q.id] || '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Reviewer Feedback */}
              <div className="space-y-4 bg-blue-50/50 p-4 sm:p-5 rounded-xl border border-blue-200">
                <h4 className="font-semibold text-base text-slate-900 flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-primary" />
                  Reviewer Feedback
                </h4>
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Overall Comments</p>
                    <p className="text-sm text-slate-800">{selectedIndividualReport.evaluation.overallComments || 'No overall comments provided.'}</p>
                  </div>
                  <div className="pt-4 border-t border-blue-200/80 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-blue-100 border border-blue-200 flex items-center justify-center text-primary font-semibold text-xs">
                        {(selectedIndividualReport.reviewer?.displayName === 'System Admin' ? (selectedIndividualReport.user?.displayName || 'Super Admin') : (selectedIndividualReport.reviewer?.displayName || 'Unknown Reviewer')).charAt(0)}
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Evaluated by</p>
                        <p className="text-sm font-semibold text-slate-900">{selectedIndividualReport.reviewer?.displayName === 'System Admin' ? (selectedIndividualReport.user?.displayName || 'Super Admin') : (selectedIndividualReport.reviewer?.displayName || 'Unknown Reviewer')}</p>
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 italic tabular-nums">
                      Reviewed on {formatDateTime(selectedIndividualReport.evaluation.reviewedAt)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Report-Wise Full Lifecycle Audit Trail */}
              {individualLifecycleSummary ? (
                <Suspense fallback={<div className="h-24 bg-slate-50 rounded-xl border border-slate-200 animate-pulse" />}>
                  <LazyAuditLifecyclePanel
                    summary={individualLifecycleSummary}
                    compact
                    title="Complete Report Audit Trail (Initiation to Closure)"
                  />
                </Suspense>
              ) : (
                <div className="space-y-2 bg-slate-50 p-5 rounded-xl border border-slate-200">
                  <h4 className="font-semibold text-xs uppercase tracking-wider text-slate-500 flex items-center gap-2">
                    <History className="w-4 h-4 text-primary" />
                    <span className="tabular-nums">Report Audit Trail ({individualAuditLogs.length})</span>
                  </h4>
                  <p className="text-xs text-slate-500">No audit events recorded for this report yet.</p>
                </div>
              )}
            </div>

            <div className="p-4 pb-safe border-t border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:flex-wrap justify-end gap-2.5">
              <button 
                type="button"
                onClick={() => setSelectedIndividualReport(null)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 border border-slate-200 bg-white text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Close
              </button>
              {individualLifecycleSummary && (
                <button
                  type="button"
                  onClick={async () => {
                    setExportingAuditPdf(true);
                    try {
                      const { generateFinalAuditReportPdf } = await import('../utils/finalAuditReportPdf');
                      await generateFinalAuditReportPdf(individualLifecycleSummary, branding);
                      toast.success('Final Audit Report PDF downloaded');
                    } catch (err) {
                      console.error('Failed to generate Final Audit Report PDF:', err);
                      toast.error('Failed to generate Final Audit Report PDF.');
                    } finally {
                      setExportingAuditPdf(false);
                    }
                  }}
                  disabled={exportingAuditPdf}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-sky-600 text-white rounded-lg text-xs font-medium hover:bg-sky-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {exportingAuditPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />}
                  <span>Final Audit Report PDF</span>
                </button>
              )}
              <button 
                type="button"
                onClick={() => {
                  const subId = selectedIndividualReport.submission.id;
                  downloadIndividualReport(subId, false);
                }}
                disabled={exporting}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const subId = selectedIndividualReport.submission.id;
                  downloadIndividualReport(subId, true);
                }}
                disabled={exporting}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileCheck2 className="w-3.5 h-3.5" />}
                <span>Download Document with Final Audit Report</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {auditModalSummary && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-wise-audit-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-5xl max-h-[92dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl flex flex-col overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-3 min-w-0">
                <BrandLogo area="reports" size="md" />
                <div className="min-w-0">
                  <h3 id="report-wise-audit-modal-title" className="text-base sm:text-lg font-semibold text-slate-900 truncate">
                    Report-Wise Final Audit Report
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {normalizeSyMetricText(auditModalSummary.entityTitle)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setAuditModalSummary(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-2 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto flex-1">
              <Suspense fallback={<div className="h-32 bg-slate-50 rounded-xl border border-slate-200 animate-pulse" />}>
                <LazyAuditLifecyclePanel
                  summary={auditModalSummary}
                  compact
                  title="Report-Wise Final Audit Report (Changes & Activities)"
                />
              </Suspense>
            </div>
            <div className="p-4 pb-safe border-t border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setAuditModalSummary(null)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 border border-slate-200 bg-white text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50 whitespace-nowrap shrink-0 transition-colors"
              >
                Close
              </button>
              <button
                type="button"
                disabled={exportingAuditPdf}
                onClick={async () => {
                  setExportingAuditPdf(true);
                  try {
                    const { generateFinalAuditReportPdf } = await import('../utils/finalAuditReportPdf');
                    await generateFinalAuditReportPdf(auditModalSummary, branding);
                    toast.success('Final Audit Report PDF downloaded');
                  } catch (err) {
                    console.error('Failed to download Final Audit Report PDF:', err);
                    toast.error('Failed to download Final Audit Report PDF.');
                  } finally {
                    setExportingAuditPdf(false);
                  }
                }}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-sky-600 text-white rounded-lg text-xs font-medium hover:bg-sky-700 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                {exportingAuditPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />}
                <span>Final Audit Report PDF</span>
              </button>
              {auditModalSummary.entityType === 'assessment_report' && auditModalSummary.entityId && (
                <>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => downloadIndividualReport(auditModalSummary.entityId, false)}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => downloadIndividualReport(auditModalSummary.entityId, true)}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-4 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>Download Document with Final Audit Report</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {(exporting || auditModalLoading) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Generating report"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs"
        >
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xl flex flex-col items-center gap-3 text-center max-w-xs w-full">
            <Loader2 className="w-9 h-9 text-primary animate-spin" />
            <p className="font-semibold text-base text-slate-900">{auditModalLoading ? 'Loading Audit Report...' : 'Generating Report...'}</p>
            <p className="text-xs text-slate-500">This may take a few moments depending on data size.</p>
          </div>
        </div>
      )}
    </div>
  );
}
