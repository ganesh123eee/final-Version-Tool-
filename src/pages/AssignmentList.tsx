import React, { useState, useEffect, useMemo } from 'react';
import { 
  Plus, 
  Search, 
  Filter, 
  Calendar, 
  User, 
  Link as LinkIcon, 
  ExternalLink, 
  Trash2, 
  X, 
  AlertCircle, 
  Loader2,
  BarChart3,
  CheckCircle2,
  Clock,
  History,
  ChevronRight,
  ArrowRight,
  UserCheck,
  UserX,
  RotateCcw,
  Eye
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { firestoreService } from '../services/firestoreService';
import { where } from 'firebase/firestore';
import { Assignment, Template, User as UserType, Submission, Evaluation, Department } from '../types';
import { formatDate, formatDateTime, cn, formatId, formatQuestionnaireVersion } from '../lib/utils';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';

interface AssignmentProgress {
  user: UserType;
  submission?: Submission;
  evaluation?: Evaluation;
  status: 'in-process' | 'review-required' | 'completed' | 'retest-required';
}

export default function AssignmentList() {
  const { user, hasPermission } = useAuth();
  const canManageAssignments = hasPermission('manage_assignments');
  const location = useLocation();
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(location.state?.filter || 'all');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  
  // Progress Modal State
  const [selectedAssignment, setSelectedAssignment] = useState<any | null>(null);
  const [progressData, setProgressData] = useState<AssignmentProgress[]>([]);
  const [loadingProgress, setLoadingProgress] = useState(false);
  const [viewingInProgress, setViewingInProgress] = useState<Submission | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 300);

  const loadData = async () => {
    const stopTimer = startPerfTimer('page', 'AssignmentList');
    setLoading(true);
    try {
      const [assigns, templates, users, submissions, evaluations, depts] = await Promise.all([
        firestoreService.getCollection<Assignment>('assignments'),
        firestoreService.getCollection<Template>('templates'),
        firestoreService.getCollection<UserType>('users'),
        firestoreService.getCollection<Submission>('submissions'),
        firestoreService.getCollection<Evaluation>('reviews'),
        firestoreService.getCollection<Department>('departments')
      ]);

      setDepartments(depts);

      const templateMap = new Map(templates.map(t => [t.id, t]));
      const userMap = new Map(users.map(u => [u.uid, u]));
      const deptMap = new Map(depts.map(d => [d.id, d]));
      const evalBySubId = new Map(evaluations.map(e => [e.submissionId, e]));
      const subsByAssignId = new Map<string, Submission[]>();
      for (const s of submissions) {
        const list = subsByAssignId.get(s.assignmentId);
        if (list) list.push(s);
        else subsByAssignId.set(s.assignmentId, [s]);
      }
      const usersCountByDept = new Map<string, number>();
      for (const u of users) {
        if (u.departmentId) {
          usersCountByDept.set(u.departmentId, (usersCountByDept.get(u.departmentId) || 0) + 1);
        }
      }

      const enriched = assigns.map(a => {
        const template = templateMap.get(a.templateId);
        const reviewer = userMap.get(a.reviewerId);
        
        // Map target names
        let targetNames: string[] = [];
        if (a.type === 'individual') {
          targetNames = a.targetIds.map(id => userMap.get(id)?.displayName || id);
        } else {
          targetNames = a.targetIds.map(id => deptMap.get(id)?.name || id);
        }

        // Calculate progress summary
        const assignmentSubs = subsByAssignId.get(a.id) || [];
        
        let totalAssigned = 0;
        if (a.type === 'individual') {
          totalAssigned = a.targetIds.length;
        } else {
          totalAssigned = a.targetIds.reduce((sum, dId) => sum + (usersCountByDept.get(dId) || 0), 0);
        }

        let reviewRequired = 0;
        let completed = 0;
        let retestRequired = 0;
        let inProcess = 0;
        for (const s of assignmentSubs) {
          if (s.status === 'submitted' || s.status === 'under_review') reviewRequired++;
          if (s.status === 'in_progress') inProcess++;
          const evalItem = evalBySubId.get(s.id);
          if ((s.status === 'completed' || evalItem) && !evalItem?.retestRequired) completed++;
          if (evalItem?.retestRequired) retestRequired++;
        }
        const notStarted = totalAssigned - assignmentSubs.length;

        return {
          ...a,
          template,
          reviewer,
          targetNames,
          summary: {
            total: totalAssigned,
            notStarted,
            inProcess,
            reviewRequired,
            completed,
            retestRequired
          }
        };
      }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      setAssignments(enriched);
    } catch (error) {
      console.error('Error loading assignments:', error);
      toast.error('Failed to load assignments');
    } finally {
      setLoading(false);
      stopTimer();
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleViewProgress = async (assignment: any) => {
    setSelectedAssignment(assignment);
    setLoadingProgress(true);
    try {
      const [allUsers, assignmentSubs, allEvaluations, allDepartments] = await Promise.all([
        firestoreService.getCollection<UserType>('users'),
        firestoreService.getCollection<Submission>('submissions', [where('assignmentId', '==', assignment.id)]),
        firestoreService.getCollection<Evaluation>('reviews'),
        firestoreService.getCollection<any>('departments')
      ]);

      const subByEmpId = new Map(assignmentSubs.map(s => [s.employeeId, s]));
      const evalBySubId = new Map(allEvaluations.map(e => [e.submissionId, e]));
      const deptMap = new Map(allDepartments.map((d: any) => [d.id, d]));

      // Determine target users
      let targetUsers: UserType[] = [];
      if (assignment.type === 'individual') {
        const targetSet = new Set(assignment.targetIds);
        targetUsers = allUsers.filter(u => targetSet.has(u.uid));
      } else {
        // Department assignment
        const targetDeptSet = new Set(assignment.targetIds);
        targetUsers = allUsers.filter(u => u.departmentId && targetDeptSet.has(u.departmentId));
      }

      const progress = targetUsers.map(u => {
        const submission = subByEmpId.get(u.uid);
        const evaluation = submission ? evalBySubId.get(submission.id) : undefined;
        const department = u.departmentId ? deptMap.get(u.departmentId) : undefined;

        let status: AssignmentProgress['status'] = 'in-process';
        if (submission) {
          if (submission.status === 'in_progress') {
            status = 'in-process';
          } else if (submission.status === 'completed' || evaluation) {
            if (evaluation?.retestRequired) {
              status = 'retest-required';
            } else {
              status = 'completed';
            }
          } else {
            status = 'review-required';
          }
        }

        return {
          user: {
            ...u,
            departmentName: department?.name || u.departmentId || 'N/A'
          },
          submission,
          evaluation,
          status
        };
      });

      setProgressData(progress);
    } catch (error) {
      console.error('Error loading progress:', error);
      toast.error('Failed to load assignment progress');
    } finally {
      setLoadingProgress(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canManageAssignments) {
      toast.error('Access denied: You do not have permission to delete assignments.');
      setDeleteConfirmId(null);
      return;
    }
    const assignment = assignments.find(a => a.id === id);
    setDeleting(true);
    try {
      // Delete related submissions first
      const submissions = await firestoreService.getCollection<any>('submissions', [
        where('assignmentId', '==', id)
      ]);
      
      await firestoreService.deleteDocumentsBatch('submissions', submissions.map((s) => s.id));

      await firestoreService.deleteDocument('assignments', id);
      await firestoreService.logActivity(
        'Deleted Assignment',
        'Assignments',
        { 
          id, 
          templateName: assignment?.template?.name,
          deletedSubmissionsCount: submissions.length
        },
        user?.uid,
        user?.email,
        { entityType: 'assignment', entityId: id, entityTitle: assignment?.template?.name, why: 'To cancel and remove an obsolete assessment assignment and its associated submissions.' }
      );
      setAssignments(prev => prev.filter(a => a.id !== id));
      toast.success(`Assignment and ${submissions.length} related submissions deleted successfully`);
      setDeleteConfirmId(null);
    } catch (error) {
      console.error(error);
      toast.error('Failed to delete assignment');
    } finally {
      setDeleting(false);
    }
  };

  const filteredAssignments = useMemo(() => {
    const q = debouncedSearchQuery.toLowerCase();
    return assignments.filter(a => {
      const matchesSearch = !q || a.template?.name?.toLowerCase().includes(q);
      const matchesDate = !dateFilter || a.dueDate.startsWith(dateFilter);
      
      let matchesStatus = true;
      if (statusFilter === 'expired') {
        const now = new Date();
        const isExpired = a.status === 'expired' || 
                          (a.dueDate && new Date(a.dueDate) < now) || 
                          (a.linkExpiryDate && new Date(a.linkExpiryDate) < now);
        matchesStatus = isExpired;
      }
      
      return matchesSearch && matchesDate && matchesStatus;
    });
  }, [assignments, debouncedSearchQuery, dateFilter, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearchQuery, dateFilter, statusFilter]);

  const paginatedAssignments = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredAssignments.slice(start, start + pageSize);
  }, [filteredAssignments, page, pageSize]);

  const getStatusColor = (dueDate: string, summary: any) => {
    const isFullyCompleted = summary && summary.notStarted === 0 && summary.inProcess === 0;
    if (isFullyCompleted) return "bg-emerald-50 text-emerald-700 border-emerald-200";
    
    const now = new Date();
    const due = new Date(dueDate);
    if (due < now) return "bg-rose-50 text-rose-700 border-rose-200";
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Assessment Assignments</h1>
          <p className="text-sm text-slate-600 mt-1">Manage and track active assessment assignments.</p>
        </div>
        {canManageAssignments && (
          <Link
            to="/assignments/new"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-[44px] sm:min-h-0 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors shadow-2xs"
          >
            <Plus className="w-4 h-4" />
            <span>New Assignment</span>
          </Link>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
          <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              aria-label="Search assignments"
              placeholder="Search assignments..."
              className="w-full h-11 sm:h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
              <input
                type="date"
                aria-label="Filter by due date"
                className="w-full sm:w-auto h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-sm text-slate-700"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
              <select
                aria-label="Filter by assignment status"
                className="w-full sm:w-auto h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-sm text-slate-700"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Status</option>
                <option value="expired">Expired</option>
              </select>
            </div>
          </div>
          <button
            onClick={() => { setSearchQuery(''); setDateFilter(''); setStatusFilter('all'); }}
            className="h-11 sm:h-10 px-3.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors text-xs font-medium text-slate-700 w-full sm:w-auto"
          >
            Clear
          </button>
        </div>

        {/* Mobile Stacked Card List (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {loading ? (
            <div className="p-4 space-y-3">
              {[...Array(4)].map((_, idx) => (
                <div key={`m-skeleton-${idx}`} className="p-4 rounded-xl border border-slate-200 animate-pulse space-y-3">
                  <div className="h-4 w-48 bg-slate-200 rounded" />
                  <div className="h-4 w-32 bg-slate-100 rounded" />
                  <div className="h-10 w-full bg-slate-100 rounded-lg" />
                </div>
              ))}
            </div>
          ) : filteredAssignments.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <div className="flex flex-col items-center gap-2">
                <FileText className="w-8 h-8 text-slate-300" />
                <p className="text-sm font-medium text-slate-700">No assignments found</p>
                <p className="text-xs text-slate-500">Try clearing your filters or create a new assignment.</p>
              </div>
            </div>
          ) : (
            paginatedAssignments.map((item, index) => (
              <div key={item.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-9 h-9 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center text-primary shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-sm font-semibold text-slate-900 break-words">
                          {(page - 1) * pageSize + index + 1}. {item.template?.name || 'Unknown Template'}
                        </p>
                        {formatQuestionnaireVersion(item.template?.version) && (
                          <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 text-[10px] font-mono font-semibold">
                            {formatQuestionnaireVersion(item.template?.version)}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{item.template?.skillCategory}</p>
                    </div>
                  </div>
                  <span className={cn(
                    "px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border shrink-0",
                    getStatusColor(item.dueDate, item.summary)
                  )}>
                    {item.summary && item.summary.notStarted === 0 && item.summary.inProcess === 0
                      ? 'Completed'
                      : new Date(item.dueDate) < new Date()
                        ? 'Expired'
                        : 'Active'}
                  </span>
                </div>

                <div className="bg-slate-50/80 border border-slate-200/70 rounded-lg p-3 grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Target</p>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className={cn(
                        "px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border",
                        item.type === 'department' ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-blue-50 text-blue-700 border-blue-200"
                      )}>
                        {item.type}
                      </span>
                      <span className="font-medium text-slate-700 tabular-nums">{item.summary?.total} Users</span>
                    </div>
                    <p className="text-slate-600 mt-1 line-clamp-2 break-words">{(item as any).targetNames?.join(', ')}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Reviewer &amp; Due</p>
                    <p className="font-medium text-slate-800 truncate mt-0.5">{item.reviewer?.displayName}</p>
                    <p className="text-slate-600 tabular-nums mt-0.5 flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-slate-400" />
                      {formatDate(item.dueDate)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleViewProgress(item)}
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 bg-primary text-primary-foreground rounded-lg text-xs font-semibold hover:bg-primary/90 transition-colors"
                  >
                    <BarChart3 className="w-4 h-4" />
                    <span>Progress</span>
                  </button>
                  <button
                    onClick={() => {
                      const url = `${window.location.origin}/portal/${item.id}`;
                      navigator.clipboard.writeText(url);
                      toast.success('Assessment link copied to clipboard!');
                    }}
                    className="min-w-[44px] min-h-[44px] px-3 inline-flex items-center justify-center gap-1.5 border border-slate-200 bg-white hover:bg-slate-50 rounded-lg text-slate-700 text-xs font-medium transition-colors"
                    aria-label={`Copy assessment link for ${item.template?.name || 'assignment'}`}
                  >
                    <LinkIcon className="w-4 h-4" />
                    <span>Copy</span>
                  </button>
                  {canManageAssignments && (
                    <button
                      onClick={() => setDeleteConfirmId(item.id)}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center border border-rose-200 bg-white hover:bg-rose-50 rounded-lg text-rose-600 transition-colors"
                      aria-label={`Delete assignment ${item.template?.name || ''}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table (>= md) */}
        <div className="hidden md:block overflow-x-auto max-h-[600px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200">
              <tr className="text-slate-600 text-xs font-semibold uppercase tracking-wider">
                <th className="px-6 py-3.5">S.No</th>
                <th className="px-6 py-3.5">Assessment</th>
                <th className="px-6 py-3.5">Target</th>
                <th className="px-6 py-3.5">Reviewer</th>
                <th className="px-6 py-3.5">Due Date</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                [...Array(6)].map((_, idx) => (
                  <tr key={`skeleton-${idx}`} className="animate-pulse">
                    <td className="px-6 py-4"><div className="h-4 w-6 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 bg-slate-200 rounded-lg shrink-0" />
                        <div className="space-y-2">
                          <div className="h-4 w-44 bg-slate-200 rounded" />
                          <div className="h-3 w-24 bg-slate-100 rounded" />
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4"><div className="h-4 w-28 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-28 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-20 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4 text-right"><div className="h-6 w-24 bg-slate-100 rounded ml-auto" /></td>
                  </tr>
                ))
              ) : filteredAssignments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <FileText className="w-8 h-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-700">No assignments found</p>
                      <p className="text-xs text-slate-500">Try clearing your filters or create a new assignment.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedAssignments.map((item, index) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors group">
                    <td className="px-6 py-4 text-sm font-medium text-slate-600 tabular-nums">
                      {(page - 1) * pageSize + index + 1}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center text-primary shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-slate-900">{item.template?.name || 'Unknown Template'}</p>
                            {formatQuestionnaireVersion(item.template?.version) && (
                              <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 text-[10px] font-mono font-semibold">
                                {formatQuestionnaireVersion(item.template?.version)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <p className="text-xs text-slate-500">{item.template?.skillCategory}</p>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className={cn(
                            "px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase border",
                            item.type === 'department' ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-blue-50 text-blue-700 border-blue-200"
                          )}>
                            {item.type}
                          </span>
                          <span className="text-xs font-medium text-slate-600 tabular-nums">
                            {item.summary?.total} Users
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 truncate max-w-[180px]" title={(item as any).targetNames?.join(', ')}>
                          {(item as any).targetNames?.join(', ')}
                        </p>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 bg-slate-100 border border-slate-200 rounded-full flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                          {item.reviewer?.displayName?.charAt(0)}
                        </div>
                        <span className="text-sm text-slate-700">{item.reviewer?.displayName}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {formatDate(item.dueDate)}
                        </div>
                        <span className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border block w-fit",
                          getStatusColor(item.dueDate, item.summary)
                        )}>
                          {item.summary && item.summary.notStarted === 0 && item.summary.inProcess === 0
                            ? 'Completed'
                            : new Date(item.dueDate) < new Date()
                              ? 'Expired'
                              : 'Active'}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => handleViewProgress(item)}
                          className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-primary transition-colors"
                          title="View Progress"
                          aria-label={`View progress for ${item.template?.name || 'assignment'}`}
                        >
                          <BarChart3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => {
                            const url = `${window.location.origin}/portal/${item.id}`;
                            navigator.clipboard.writeText(url);
                            toast.success('Assessment link copied to clipboard!');
                          }}
                          className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-primary transition-colors"
                          title="Copy Link"
                          aria-label={`Copy assessment link for ${item.template?.name || 'assignment'}`}
                        >
                          <LinkIcon className="w-4 h-4" />
                        </button>
                        {canManageAssignments && (
                          <button
                            onClick={() => setDeleteConfirmId(item.id)}
                            className="p-2 hover:bg-rose-50 rounded-lg text-slate-500 hover:text-rose-600 transition-colors"
                            title="Delete"
                            aria-label={`Delete assignment ${item.template?.name || ''}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          pageSize={pageSize}
          totalItems={filteredAssignments.length}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
        />
      </div>

      {/* Progress Modal */}
      {selectedAssignment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assignment-progress-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
        >
          <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl shadow-xl max-w-5xl w-full max-h-[92dvh] sm:max-h-[90dvh] overflow-hidden flex flex-col">
              <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/80">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center text-primary shrink-0">
                    <BarChart3 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 id="assignment-progress-title" className="text-base sm:text-lg font-semibold text-slate-900 break-words">{selectedAssignment.template?.name}</h3>
                      {formatQuestionnaireVersion(selectedAssignment.template?.version) && (
                        <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 text-xs font-mono font-semibold">
                          {formatQuestionnaireVersion(selectedAssignment.template?.version)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">Detailed Assignment Progress &amp; Status</p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedAssignment(null)}
                  aria-label="Close progress modal"
                  className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-1.5 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-6">
                {loadingProgress ? (
                  <div className="flex flex-col items-center justify-center py-20 gap-3">
                    <Loader2 className="w-7 h-7 text-primary animate-spin" />
                    <p className="text-sm text-slate-600 font-medium">Loading progress data...</p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Summary Cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      <div className="bg-slate-50 p-3.5 sm:p-4 rounded-xl border border-slate-200">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Total Assigned</p>
                        <p className="text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">{progressData.length}</p>
                      </div>
                      <div className="bg-slate-50 p-3.5 sm:p-4 rounded-xl border border-slate-200">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">Not Started</p>
                        <p className="text-xl sm:text-2xl font-semibold text-slate-800 tabular-nums">
                          {progressData.filter(p => p.status === 'in-process' && !p.submission).length}
                        </p>
                      </div>
                      <div className="bg-blue-50/70 p-3.5 sm:p-4 rounded-xl border border-blue-200">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 mb-1">In Process</p>
                        <p className="text-xl sm:text-2xl font-semibold text-blue-800 tabular-nums">
                          {progressData.filter(p => p.status === 'in-process' && p.submission?.status === 'in_progress').length}
                        </p>
                      </div>
                      <div className="bg-amber-50/70 p-3.5 sm:p-4 rounded-xl border border-amber-200">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 mb-1">Review Required</p>
                        <p className="text-xl sm:text-2xl font-semibold text-amber-800 tabular-nums">
                          {progressData.filter(p => p.status === 'review-required').length}
                        </p>
                      </div>
                      <div className="bg-emerald-50/70 p-3.5 sm:p-4 rounded-xl border border-emerald-200">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 mb-1">Completed</p>
                        <p className="text-xl sm:text-2xl font-semibold text-emerald-800 tabular-nums">
                          {progressData.filter(p => p.status === 'completed').length}
                        </p>
                      </div>
                      <div className="bg-rose-50/70 p-3.5 sm:p-4 rounded-xl border border-rose-200">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-700 mb-1">Re-assessment</p>
                        <p className="text-xl sm:text-2xl font-semibold text-rose-800 tabular-nums">
                          {progressData.filter(p => p.status === 'retest-required').length}
                        </p>
                      </div>
                    </div>

                    {/* Mobile Progress Cards (< md) */}
                    <div className="md:hidden border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {progressData.map((item, index) => (
                        <div key={item.user.uid} className="p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 bg-slate-100 border border-slate-200 rounded-full flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                                {item.user.displayName?.charAt(0)}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-900 truncate">{index + 1}. {item.user.displayName}</p>
                                <p className="text-xs text-slate-500 truncate">{(item.user as any).departmentName}</p>
                              </div>
                            </div>
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border inline-flex items-center gap-1 shrink-0",
                              item.status === 'in-process' ? "bg-blue-50 text-blue-700 border-blue-200" :
                              item.status === 'review-required' ? "bg-amber-50 text-amber-700 border-amber-200" :
                              item.status === 'completed' ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                              "bg-rose-50 text-rose-700 border-rose-200"
                            )}>
                              {item.status.replace('-', ' ')}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 space-y-1 bg-slate-50 p-2.5 rounded-lg">
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500">Assigned:</span>
                              <span className="font-medium text-slate-800 tabular-nums">{formatDateTime(selectedAssignment.createdAt)}</span>
                            </div>
                            {item.submission && (
                              <div className="flex justify-between gap-2">
                                <span className="text-slate-500">{item.submission.status === 'in_progress' ? 'Started:' : 'Submitted:'}</span>
                                <span className="font-medium text-slate-800 tabular-nums">{formatDateTime(item.submission.submittedAt)}</span>
                              </div>
                            )}
                            {item.evaluation && (
                              <div className="flex justify-between gap-2 items-center pt-1 border-t border-slate-200">
                                <span className="text-slate-500">Result:</span>
                                <span className="font-semibold text-slate-900 tabular-nums">
                                  {item.evaluation.result.toUpperCase()} ({item.evaluation.finalScore.toFixed(1)}%)
                                </span>
                              </div>
                            )}
                          </div>
                          {item.submission?.status === 'in_progress' && (
                            <button
                              onClick={() => setViewingInProgress(item.submission || null)}
                              className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-primary/10 text-primary rounded-lg text-xs font-semibold hover:bg-primary/15 transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                              <span>Check Current Progress</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Desktop Detailed Table (>= md) */}
                    <div className="hidden md:block border border-slate-200 rounded-xl overflow-hidden">
                      <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                        <table className="w-full text-left border-collapse">
                          <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200">
                            <tr className="text-slate-600 text-xs font-semibold uppercase tracking-wider">
                              <th className="px-5 py-3.5">S.No</th>
                              <th className="px-5 py-3.5">Employee</th>
                              <th className="px-5 py-3.5">Current Status</th>
                              <th className="px-5 py-3.5">Timeline</th>
                              <th className="px-5 py-3.5">Result</th>
                              <th className="px-5 py-3.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {progressData.map((item, index) => (
                              <tr key={item.user.uid} className="hover:bg-slate-50/80 transition-colors">
                                <td className="px-5 py-3.5 text-sm font-medium text-slate-600 tabular-nums">
                                  {index + 1}
                                </td>
                                <td className="px-5 py-3.5">
                                  <div className="flex items-center gap-3">
                                    <div className="w-8 h-8 bg-slate-100 border border-slate-200 rounded-full flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                                      {item.user.displayName?.charAt(0)}
                                    </div>
                                    <div>
                                      <p className="text-sm font-medium text-slate-900">{item.user.displayName}</p>
                                      <p className="text-xs text-slate-500">{(item.user as any).departmentName}</p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-5 py-3.5">
                                  <span className={cn(
                                    "px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider border inline-flex items-center gap-1.5 w-fit",
                                    item.status === 'in-process' ? "bg-blue-50 text-blue-700 border-blue-200" :
                                    item.status === 'review-required' ? "bg-amber-50 text-amber-700 border-amber-200" :
                                    item.status === 'completed' ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                                    "bg-rose-50 text-rose-700 border-rose-200"
                                  )}>
                                    {item.status === 'in-process' && <Clock className="w-3 h-3" />}
                                    {item.status === 'review-required' && <AlertCircle className="w-3 h-3" />}
                                    {item.status === 'completed' && <CheckCircle2 className="w-3 h-3" />}
                                    {item.status === 'retest-required' && <RotateCcw className="w-3 h-3" />}
                                    {item.status.replace('-', ' ')}
                                  </span>
                                </td>
                                <td className="px-5 py-3.5">
                                  <div className="space-y-1.5">
                                    <div className="flex items-center gap-2 text-xs">
                                      <div className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                                      <span className="text-slate-500">Assigned:</span>
                                      <span className="font-medium text-slate-800 tabular-nums">{formatDateTime(selectedAssignment.createdAt)}</span>
                                    </div>
                                    {item.submission && (
                                      <div className="flex items-center gap-2 text-xs">
                                        <div className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                        <span className="text-slate-500">
                                          {item.submission.status === 'in_progress' ? 'Started:' : 'Submitted:'}
                                        </span>
                                        <span className="font-medium text-slate-800 tabular-nums">{formatDateTime(item.submission.submittedAt)}</span>
                                      </div>
                                    )}
                                    {item.evaluation && (
                                      <div className="flex items-center gap-2 text-xs">
                                        <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                        <span className="text-slate-500">Reviewed:</span>
                                        <span className="font-medium text-slate-800 tabular-nums">{formatDateTime(item.evaluation.reviewedAt)}</span>
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5">
                                  {item.evaluation ? (
                                    <div className="flex items-center gap-2">
                                      <span className={cn(
                                        "text-xs font-semibold px-2 py-0.5 rounded-full border",
                                        item.evaluation.result === 'pass'
                                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                          : "bg-rose-50 text-rose-700 border-rose-200"
                                      )}>
                                        {item.evaluation.result.toUpperCase()}
                                      </span>
                                      <span className="text-xs text-slate-600 font-medium tabular-nums">
                                        ({item.evaluation.finalScore.toFixed(1)}%)
                                      </span>
                                    </div>
                                  ) : item.submission?.status === 'in_progress' ? (
                                    <div className="flex flex-col gap-1 min-w-[120px]">
                                      <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                                        <div
                                          className="bg-primary h-1.5 rounded-full transition-all"
                                          style={{ width: `${(Object.keys(item.submission.answers || {}).length / (selectedAssignment.template?.questions?.length || 1)) * 100}%` }}
                                        />
                                      </div>
                                      <span className="text-[11px] text-slate-500 tabular-nums">
                                        {Object.keys(item.submission.answers || {}).length} / {selectedAssignment.template?.questions?.length} Answered
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-sm text-slate-400">-</span>
                                  )}
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  {item.submission?.status === 'in_progress' && (
                                    <button
                                      onClick={() => setViewingInProgress(item.submission || null)}
                                      className="p-2 hover:bg-slate-100 rounded-lg text-primary transition-colors"
                                      title="Check Current Progress"
                                      aria-label={`Check current progress for ${item.user.displayName}`}
                                    >
                                      <Eye className="w-4 h-4" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-4 sm:px-6 py-4 pb-safe border-t border-slate-200 bg-slate-50/80 flex justify-end">
                <button
                  onClick={() => setSelectedAssignment(null)}
                  className="w-full sm:w-auto px-5 min-h-[44px] sm:min-h-0 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
                >
                  Close
                </button>
            </div>
          </div>
        </div>
      )}

      {/* In Progress Details Modal */}
      {viewingInProgress && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="in-progress-modal-title"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
        >
          <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl shadow-xl max-w-2xl w-full max-h-[92dvh] sm:max-h-[85dvh] overflow-hidden flex flex-col">
              <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/80">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-center text-blue-600 shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 id="in-progress-modal-title" className="text-base font-semibold text-slate-900">Current Progress Check</h3>
                    <p className="text-xs text-slate-600 truncate">Viewing real-time answers for this employee</p>
                  </div>
                </div>
                <button
                  onClick={() => setViewingInProgress(null)}
                  aria-label="Close current progress modal"
                  className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-1.5 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
                <div className="grid grid-cols-2 gap-3 sm:gap-4">
                  <div className="p-3.5 sm:p-4 bg-slate-50 rounded-xl border border-slate-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Time Remaining</p>
                    <p className="text-xl font-semibold text-blue-700 font-mono tabular-nums">
                      {Math.floor((viewingInProgress.timeLeft || 0) / 60)}:{(viewingInProgress.timeLeft || 0) % 60 < 10 ? '0' : ''}{(viewingInProgress.timeLeft || 0) % 60}
                    </p>
                  </div>
                  <div className="p-3.5 sm:p-4 bg-slate-50 rounded-xl border border-slate-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Questions Answered</p>
                    <p className="text-xl font-semibold text-emerald-700 tabular-nums">
                      {Object.keys(viewingInProgress.answers || {}).length} / {selectedAssignment.template?.questions?.length}
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">Current Answers</h4>
                  {selectedAssignment.template?.questions.map((q: any, idx: number) => (
                    <div key={q.id} className="p-3.5 sm:p-4 bg-slate-50/70 rounded-xl border border-slate-200">
                      <div className="flex items-start gap-3">
                        <span className="w-6 h-6 bg-white border border-slate-200 rounded-md flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="space-y-2 flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-900 break-words">{q.text}</p>
                          <div className="p-3 bg-white rounded-lg border border-slate-200 text-sm break-words">
                            {viewingInProgress.answers?.[q.id] ? (
                              <span className="text-slate-800">
                                {Array.isArray(viewingInProgress.answers[q.id])
                                  ? viewingInProgress.answers[q.id].join(', ')
                                  : String(viewingInProgress.answers[q.id])}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">Not answered yet</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="px-4 sm:px-6 py-4 pb-safe border-t border-slate-200 bg-slate-50/80 flex justify-end">
                <button
                  onClick={() => setViewingInProgress(null)}
                  className="w-full sm:w-auto px-5 min-h-[44px] sm:min-h-0 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
                >
                  Close
                </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-assign-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
        >
          <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl shadow-xl max-w-md w-full overflow-hidden">
              <div className="p-5 sm:p-6 pb-safe">
                <div className="flex items-center gap-3.5 text-rose-600 mb-4">
                  <div className="w-11 h-11 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                    <AlertCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 id="delete-assign-title" className="text-base font-semibold text-slate-900">Delete Assignment</h3>
                    <p className="text-xs text-slate-500 mt-0.5">This action cannot be undone.</p>
                  </div>
                </div>
                <p className="text-sm text-slate-600 mb-6 leading-relaxed">
                  Are you sure you want to delete the assignment for <span className="font-semibold text-slate-900">&ldquo;{assignments.find(a => a.id === deleteConfirmId)?.template?.name}&rdquo;</span>?{' '}
                  This will remove access for all assigned users.
                </p>
                <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
                  <button
                    onClick={() => setDeleteConfirmId(null)}
                    className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-10 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                    disabled={deleting}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleDelete(deleteConfirmId)}
                    className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 sm:h-10 bg-rose-600 text-white rounded-lg text-sm font-medium hover:bg-rose-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                    disabled={deleting}
                  >
                    {deleting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Deleting...</span>
                      </>
                    ) : (
                      <span>Delete</span>
                    )}
                  </button>
                </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FileText(props: any) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 9H8" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
    </svg>
  )
}
