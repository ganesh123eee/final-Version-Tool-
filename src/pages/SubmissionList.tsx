import React, { useState, useEffect, useMemo } from 'react';
import { Search, Filter, CheckCircle2, Clock, Eye, RotateCcw, X, FileText } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { firestoreService } from '../services/firestoreService';
import { Submission, Assignment, Template, User as UserType, Evaluation } from '../types';
import { formatDateTime, formatDate, cn } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';

export default function SubmissionList() {
  const { user: currentUser, isAdmin, isHR, isQM, isReviewer } = useAuth();
  const location = useLocation();
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebouncedValue(searchTerm, 300);
  const [statusFilter, setStatusFilter] = useState<string>(location.state?.filter || 'all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const userRoles = currentUser?.roles && currentUser.roles.length > 0 
    ? currentUser.roles 
    : (currentUser?.role ? [currentUser.role] : []);

  const hasAdminOrQualityRole = 
    isAdmin || 
    isHR || 
    isQM || 
    userRoles.some(r => ['super_admin', 'hr_admin', 'quality_management'].includes(r as any));

  const isReviewerRole = 
    isReviewer || 
    userRoles.includes('reviewer' as any);

  const isEmployeeOnlyRole = !hasAdminOrQualityRole && !isReviewerRole;

  useEffect(() => {
    const loadData = async () => {
      const endTimer = startPerfTimer('page', 'SubmissionList');
      try {
        const [subs, evals, allAssigns, templates, users, depts] = await Promise.all([
          firestoreService.getCollection<Submission>('submissions', []),
          firestoreService.getCollection<Evaluation>('reviews', []),
          firestoreService.getCollection<Assignment>('assignments', []),
          firestoreService.getCollection<Template>('templates', []),
          firestoreService.getCollection<UserType>('users', []),
          firestoreService.getCollection<any>('departments', [])
        ]);

        // O(1) lookup maps
        const templatesById = new Map<string, Template>();
        for (const t of templates) templatesById.set(t.id, t);

        const deptsById = new Map<string, any>();
        for (const d of depts) deptsById.set(d.id, d);

        const usersByKey = new Map<string, UserType>();
        const usersByDept = new Map<string, string[]>();
        for (const u of users) {
          if (u.uid) usersByKey.set(u.uid, u);
          if (u.email) usersByKey.set(u.email, u);
          if (u.id) usersByKey.set(u.id, u);
          if (u.departmentId) {
            const arr = usersByDept.get(u.departmentId) || [];
            arr.push(u.uid || u.email || u.id || '');
            usersByDept.set(u.departmentId, arr);
          }
        }

        const evalBySubId = new Map<string, Evaluation>();
        for (const e of evals) {
          if (e.submissionId && !evalBySubId.has(e.submissionId)) {
            evalBySubId.set(e.submissionId, e);
          }
        }

        const subByAssignAndEmp = new Map<string, Submission>();
        for (const s of subs) {
          if (s.assignmentId && s.employeeId) {
            subByAssignAndEmp.set(`${s.assignmentId}|${s.employeeId}`, s);
          }
        }

        // Determine which assignments to track based on role
        let visibleAssigns = allAssigns;
        if (hasAdminOrQualityRole) {
          visibleAssigns = allAssigns;
        } else if (isReviewerRole) {
          visibleAssigns = allAssigns.filter(a => 
            a.reviewerId === currentUser?.uid || 
            a.reviewerId === currentUser?.email || 
            a.reviewerId === currentUser?.id
          );
        } else if (isEmployeeOnlyRole) {
          visibleAssigns = allAssigns.filter(a => {
            if (a.type === 'individual') return a.targetIds?.includes(currentUser?.uid || '') || a.targetIds?.includes(currentUser?.email || '');
            if (a.type === 'department') return a.targetIds?.includes(currentUser?.departmentId || '');
            return false;
          });
        }

        const now = new Date();
        const allTasks: any[] = [];

        visibleAssigns.forEach(a => {
          const template = templatesById.get(a.templateId);
          const isExpired = a.status === 'expired' || 
                           (a.dueDate && new Date(a.dueDate) < now) || 
                           (a.linkExpiryDate && new Date(a.linkExpiryDate) < now);

          let targetUids: string[] = [];
          if (a.type === 'individual') {
            targetUids = a.targetIds || [];
          } else if (a.type === 'department') {
            for (const deptId of a.targetIds || []) {
              const deptUsers = usersByDept.get(deptId);
              if (deptUsers) targetUids.push(...deptUsers);
            }
          }

          if (isEmployeeOnlyRole) {
            targetUids = targetUids.filter(uid => uid === currentUser?.uid || uid === currentUser?.email);
          }

          const reviewerUser = a.reviewerId ? usersByKey.get(a.reviewerId) : undefined;
          const reviewerName = reviewerUser?.displayName || a.reviewerId || 'Unassigned';
          const isAssignedReviewer = Boolean(
            currentUser &&
            a.reviewerId &&
            (a.reviewerId === currentUser.uid || a.reviewerId === currentUser.email || a.reviewerId === currentUser.id)
          );
          const canEvaluate = isAssignedReviewer;

          targetUids.forEach(uid => {
            const employee = usersByKey.get(uid);
            const dept = employee?.departmentId ? deptsById.get(employee.departmentId) : undefined;
            const submission =
              subByAssignAndEmp.get(`${a.id}|${uid}`) ||
              (employee?.email ? subByAssignAndEmp.get(`${a.id}|${employee.email}`) : undefined) ||
              (employee?.uid ? subByAssignAndEmp.get(`${a.id}|${employee.uid}`) : undefined);
            const evaluation = submission ? evalBySubId.get(submission.id) : undefined;

            const isEvaluated = Boolean(submission && (submission.status === 'completed' || evaluation));

            let status = 'pending';
            if (submission) {
              if (isEvaluated) {
                status = evaluation?.retestRequired ? 'retest' : 'completed';
              } else if (submission.status === 'submitted' || submission.status === 'under_review') {
                status = 'under_review';
              } else {
                status = 'in_progress';
              }
            } else if (isExpired) {
              status = 'expired';
            }

            allTasks.push({
              id: submission?.id || `${uid}_${a.id}`,
              employee,
              template,
              assignment: a,
              submission,
              evaluation,
              isEvaluated,
              status,
              submittedAt: submission?.submittedAt || null,
              employeeName: employee?.displayName || employee?.email || 'Unknown',
              templateName: template?.name || 'Unknown',
              departmentName: dept?.name || employee?.departmentId || 'N/A',
              reviewerName,
              isAssignedReviewer,
              canEvaluate: canEvaluate && !isEvaluated
            });
          });
        });

        allTasks.sort((a, b) => {
          if (a.submittedAt && b.submittedAt) return new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime();
          if (a.submittedAt) return -1;
          if (b.submittedAt) return 1;
          return 0;
        });

        setTasks(allTasks);
        endTimer({ count: allTasks.length });
      } finally {
        setLoading(false);
      }
    };

    void loadData();
  }, [currentUser]);

  const statusCounts = useMemo(() => {
    let completed = 0;
    let under_review = 0;
    let retest = 0;
    let expired = 0;
    let pending = 0;
    for (const t of tasks) {
      if (t.status === 'completed') completed++;
      else if (t.status === 'under_review') under_review++;
      else if (t.status === 'retest') retest++;
      else if (t.status === 'expired') expired++;
      else if (t.status === 'pending' || t.status === 'in_progress') pending++;
    }
    return { total: tasks.length, completed, under_review, retest, expired, pending };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const term = debouncedSearch.trim().toLowerCase();
    return tasks.filter((t) => {
      if (statusFilter !== 'all') {
        if (statusFilter === 'pending') {
          if (t.status !== 'pending' && t.status !== 'in_progress') return false;
        } else if (statusFilter === 'under_review') {
          if (t.status !== 'under_review' && t.status !== 'submitted') return false;
        } else if (t.status !== statusFilter) {
          return false;
        }
      }
      if (term) {
        return (
          t.employeeName.toLowerCase().includes(term) ||
          t.templateName.toLowerCase().includes(term)
        );
      }
      return true;
    });
  }, [tasks, statusFilter, debouncedSearch]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, debouncedSearch]);

  const paginatedTasks = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredTasks.slice(start, start + pageSize);
  }, [filteredTasks, currentPage, pageSize]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Assessment Performance Tracking</h1>
          <p className="text-sm text-slate-600 mt-1">Real-time status tracking and evaluation for all assigned assessments.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <button
          onClick={() => setStatusFilter('all')}
          aria-pressed={statusFilter === 'all'}
          className={cn(
            "bg-white p-4 rounded-xl border shadow-xs flex items-center gap-3 transition-all text-left",
            statusFilter === 'all' ? "border-primary ring-2 ring-primary/20" : "border-slate-200 hover:border-slate-300"
          )}
        >
          <div className="p-2 bg-blue-50 border border-blue-200 rounded-lg text-blue-600 shrink-0">
            <Filter className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Total</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{statusCounts.total}</p>
          </div>
        </button>
        <button
          onClick={() => setStatusFilter('completed')}
          aria-pressed={statusFilter === 'completed'}
          className={cn(
            "bg-white p-4 rounded-xl border shadow-xs flex items-center gap-3 transition-all text-left",
            statusFilter === 'completed' ? "border-primary ring-2 ring-primary/20" : "border-slate-200 hover:border-slate-300"
          )}
        >
          <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-600 shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Completed</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{statusCounts.completed}</p>
          </div>
        </button>
        <button
          onClick={() => setStatusFilter('under_review')}
          aria-pressed={statusFilter === 'under_review'}
          className={cn(
            "bg-white p-4 rounded-xl border shadow-xs flex items-center gap-3 transition-all text-left",
            statusFilter === 'under_review' ? "border-primary ring-2 ring-primary/20" : "border-slate-200 hover:border-slate-300"
          )}
        >
          <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-amber-600 shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Review</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{statusCounts.under_review}</p>
          </div>
        </button>
        <button
          onClick={() => setStatusFilter('retest')}
          aria-pressed={statusFilter === 'retest'}
          className={cn(
            "bg-white p-4 rounded-xl border shadow-xs flex items-center gap-3 transition-all text-left",
            statusFilter === 'retest' ? "border-primary ring-2 ring-primary/20" : "border-slate-200 hover:border-slate-300"
          )}
        >
          <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-600 shrink-0">
            <RotateCcw className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Retest</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{statusCounts.retest}</p>
          </div>
        </button>
        <button
          onClick={() => setStatusFilter('expired')}
          aria-pressed={statusFilter === 'expired'}
          className={cn(
            "bg-white p-4 rounded-xl border shadow-xs flex items-center gap-3 transition-all text-left",
            statusFilter === 'expired' ? "border-primary ring-2 ring-primary/20" : "border-slate-200 hover:border-slate-300"
          )}
        >
          <div className="p-2 bg-slate-100 border border-slate-200 rounded-lg text-slate-600 shrink-0">
            <X className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Expired</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{statusCounts.expired}</p>
          </div>
        </button>
        <button
          onClick={() => setStatusFilter('pending')}
          aria-pressed={statusFilter === 'pending'}
          className={cn(
            "bg-white p-4 rounded-xl border shadow-xs flex items-center gap-3 transition-all text-left",
            statusFilter === 'pending' ? "border-primary ring-2 ring-primary/20" : "border-slate-200 hover:border-slate-300"
          )}
        >
          <div className="p-2 bg-sky-50 border border-sky-200 rounded-lg text-sky-600 shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Pending</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{statusCounts.pending}</p>
          </div>
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              aria-label="Search by employee name or assessment"
              placeholder="Search by employee name or assessment..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full h-11 md:h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg text-base md:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
            />
          </div>
        </div>

        {/* Mobile Stacked Card List (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {loading ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="p-4 rounded-xl border border-slate-200 animate-pulse space-y-3">
                  <div className="h-4 w-40 bg-slate-200 rounded" />
                  <div className="h-4 w-56 bg-slate-100 rounded" />
                  <div className="h-10 w-full bg-slate-100 rounded-lg" />
                </div>
              ))}
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <div className="flex flex-col items-center gap-2">
                <FileText className="w-8 h-8 text-slate-300" />
                <p className="text-sm font-medium text-slate-700">
                  {isReviewerRole && !hasAdminOrQualityRole
                    ? 'No assessments currently assigned to you for review.'
                    : 'No matching records found.'}
                </p>
                <p className="text-xs text-slate-500">Adjust your status filter or search query to view records.</p>
              </div>
            </div>
          ) : (
            paginatedTasks.map((task, index) => (
              <div key={task.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 bg-slate-100 border border-slate-200 rounded-full flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                      {task.employeeName.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {(currentPage - 1) * pageSize + index + 1}. {task.employeeName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">{task.departmentName}</p>
                    </div>
                  </div>
                  <span className={cn(
                    "px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border shrink-0",
                    task.status === 'completed' ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                    task.status === 'under_review' ? "bg-amber-50 text-amber-700 border-amber-200" :
                    task.status === 'retest' ? "bg-rose-50 text-rose-700 border-rose-200" :
                    task.status === 'expired' ? "bg-slate-100 text-slate-600 border-slate-200" :
                    "bg-blue-50 text-blue-700 border-blue-200"
                  )}>
                    {task.status.replace('_', ' ')}
                  </span>
                </div>

                <div className="bg-slate-50/80 border border-slate-200/70 rounded-lg p-3 space-y-2 text-xs">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Assessment</p>
                    <div className="flex items-center gap-2 flex-wrap mt-0.5">
                      <p className="font-semibold text-slate-900 break-words">{task.templateName}</p>
                      {task.assignment?.isReassessment && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                          Re-Assessment
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/70">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Reviewer</p>
                      <p className="font-medium text-slate-800 truncate mt-0.5">{task.reviewerName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {task.submittedAt ? 'Submitted' : 'Due Date'}
                      </p>
                      <p className="font-medium text-slate-800 tabular-nums mt-0.5">
                        {task.submittedAt ? formatDateTime(task.submittedAt) : formatDate(task.assignment.dueDate)}
                      </p>
                    </div>
                  </div>
                </div>

                <div>
                  {task.submission ? (
                    <Link
                      to={`/evaluate/${task.submission.id}`}
                      className={cn(
                        "w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 rounded-lg text-xs font-semibold transition-colors",
                        task.isEvaluated
                          ? "bg-white hover:bg-slate-50 text-slate-700 border border-slate-200"
                          : task.canEvaluate
                            ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs"
                            : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                      )}
                    >
                      <Eye className="w-4 h-4" />
                      <span>{task.isEvaluated ? 'View Only' : (task.canEvaluate ? 'Evaluate Submission' : 'View (Read Only)')}</span>
                    </Link>
                  ) : (
                    <div className="min-h-[40px] flex items-center justify-center rounded-lg bg-slate-50 border border-slate-200/70 text-xs text-slate-400 italic">
                      No submission yet
                    </div>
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
                <th className="px-6 py-3.5">Employee</th>
                <th className="px-6 py-3.5">Assessment</th>
                <th className="px-6 py-3.5">Assigned Reviewer</th>
                <th className="px-6 py-3.5">Submission/Due</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                [1, 2, 3, 4, 5].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-6 py-4"><div className="h-4 w-6 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-36 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-48 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-28 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-24 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-5 w-20 bg-slate-200 rounded-full" /></td>
                    <td className="px-6 py-4"><div className="h-8 w-24 bg-slate-200 rounded-lg" /></td>
                  </tr>
                ))
              ) : (
                paginatedTasks.map((task, index) => (
                  <tr key={task.id} className="hover:bg-slate-50/80 transition-colors group">
                    <td className="px-6 py-4 text-sm font-medium text-slate-600 tabular-nums">
                      {(currentPage - 1) * pageSize + index + 1}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-slate-100 border border-slate-200 rounded-full flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                          {task.employeeName.charAt(0)}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-slate-900">{task.employeeName}</p>
                          <p className="text-xs text-slate-500">{task.departmentName}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium text-slate-900">{task.templateName}</p>
                        {task.assignment?.isReassessment && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                            Re-Assessment
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">{task.template?.skillCategory}</p>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 bg-primary/10 border border-primary/15 rounded-full flex items-center justify-center text-[10px] font-semibold text-primary shrink-0">
                          {task.reviewerName.charAt(0).toUpperCase()}
                        </div>
                        <span className="text-xs font-medium text-slate-700">{task.reviewerName}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-sm text-slate-600">
                      {task.submittedAt ? (
                        <div className="flex flex-col">
                          <span className="tabular-nums text-xs font-medium text-slate-800">{formatDateTime(task.submittedAt)}</span>
                          <span className="text-[10px] text-emerald-700 font-semibold uppercase tracking-wider mt-0.5">Submitted</span>
                        </div>
                      ) : (
                        <div className="flex flex-col">
                          <span className="tabular-nums text-xs font-medium text-slate-800">{formatDate(task.assignment.dueDate)}</span>
                          <span className="text-[10px] text-amber-700 font-semibold uppercase tracking-wider mt-0.5">Due Date</span>
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col gap-1">
                        <span className={cn(
                          "px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border w-fit",
                          task.status === 'completed' ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                          task.status === 'under_review' ? "bg-amber-50 text-amber-700 border-amber-200" :
                          task.status === 'retest' ? "bg-rose-50 text-rose-700 border-rose-200" :
                          task.status === 'expired' ? "bg-slate-100 text-slate-600 border-slate-200" :
                          "bg-blue-50 text-blue-700 border-blue-200"
                        )}>
                          {task.status.replace('_', ' ')}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {task.submission ? (
                        <Link
                          to={`/evaluate/${task.submission.id}`}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-semibold transition-colors w-fit",
                            task.isEvaluated
                              ? "bg-white hover:bg-slate-50 text-slate-700 border border-slate-200"
                              : task.canEvaluate
                                ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs"
                                : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                          )}
                          title={
                            task.isEvaluated
                              ? 'Evaluation submitted — View Only'
                              : !task.canEvaluate
                                ? `Only the assigned Assessor (${task.reviewerName}) can evaluate`
                                : undefined
                          }
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{task.isEvaluated ? 'View Only' : (task.canEvaluate ? 'Evaluate' : 'View (Read Only)')}</span>
                        </Link>
                      ) : (
                        <span className="text-xs text-slate-400 italic">No submission</span>
                      )}
                    </td>
                  </tr>
                ))
              )}

              {filteredTasks.length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <FileText className="w-8 h-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-700">
                        {isReviewerRole && !hasAdminOrQualityRole
                          ? 'No assessments currently assigned to you for review.'
                          : 'No matching records found.'}
                      </p>
                      <p className="text-xs text-slate-500">Adjust your status filter or search query to view records.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!loading && (
          <PaginationBar
            currentPage={currentPage}
            totalItems={filteredTasks.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            itemLabel="submissions"
          />
        )}
      </div>
    </div>
  );
}
