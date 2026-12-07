import React, { useState, useEffect } from 'react';
import { Search, Filter, CheckCircle2, Clock, AlertCircle, Eye, User, RotateCcw, X, FileText } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { firestoreService } from '../services/firestoreService';
import { Submission, Assignment, Template, User as UserType, Evaluation } from '../types';
import { formatDateTime, formatDate, cn, formatId } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';

export default function SubmissionList() {
  const { user: currentUser, isAdmin, isHR, isQM, isReviewer } = useAuth();
  const location = useLocation();
  const [tasks, setTasks] = useState<any[]>([]);
  const [filteredTasks, setFilteredTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(location.state?.filter || 'all');

  const [departments, setDepartments] = useState<any[]>([]);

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
      const [subs, evals, allAssigns, templates, users, depts] = await Promise.all([
        firestoreService.getCollection<Submission>('submissions', []),
        firestoreService.getCollection<Evaluation>('reviews', []),
        firestoreService.getCollection<Assignment>('assignments', []),
        firestoreService.getCollection<Template>('templates', []),
        firestoreService.getCollection<UserType>('users', []),
        firestoreService.getCollection<any>('departments', [])
      ]);

      setDepartments(depts);

      // Determine which assignments to track based on role
      let visibleAssigns = allAssigns;
      
      // Admin role and Quality role see all employee submissions
      if (hasAdminOrQualityRole) {
        visibleAssigns = allAssigns;
      } else if (isReviewerRole) {
        // Reviewer role only sees assessments where they were assigned as the reviewer
        visibleAssigns = allAssigns.filter(a => 
          a.reviewerId === currentUser?.uid || 
          a.reviewerId === currentUser?.email || 
          a.reviewerId === currentUser?.id
        );
      } else if (isEmployeeOnlyRole) {
        // Employee role only sees assessments assigned to them
        visibleAssigns = allAssigns.filter(a => {
          if (a.type === 'individual') return a.targetIds?.includes(currentUser?.uid || '') || a.targetIds?.includes(currentUser?.email || '');
          if (a.type === 'department') return a.targetIds?.includes(currentUser?.departmentId || '');
          return false;
        });
      }

      const now = new Date();
      const allTasks: any[] = [];

      visibleAssigns.forEach(a => {
        const template = templates.find(t => t.id === a.templateId);
        const isExpired = a.status === 'expired' || 
                         (a.dueDate && new Date(a.dueDate) < now) || 
                         (a.linkExpiryDate && new Date(a.linkExpiryDate) < now);

        // Get target user IDs
        let targetUids: string[] = [];
        if (a.type === 'individual') {
          targetUids = a.targetIds || [];
        } else if (a.type === 'department') {
          targetUids = users.filter(u => u.departmentId && a.targetIds?.includes(u.departmentId)).map(u => u.uid || u.email || u.id);
        }

        // Filter targetUids only if purely employee role
        if (isEmployeeOnlyRole) {
          targetUids = targetUids.filter(uid => uid === currentUser?.uid || uid === currentUser?.email);
        }

        const reviewerUser = users.find(u => u.uid === a.reviewerId || u.email === a.reviewerId || u.id === a.reviewerId);
        const reviewerName = reviewerUser?.displayName || a.reviewerId || 'Unassigned';
        const isAssignedReviewer = Boolean(
          currentUser &&
          a.reviewerId &&
          (a.reviewerId === currentUser.uid || a.reviewerId === currentUser.email || a.reviewerId === currentUser.id)
        );
        const canEvaluate = isAssignedReviewer;

        targetUids.forEach(uid => {
          const employee = users.find(u => u.uid === uid || u.email === uid || u.id === uid);
          const dept = depts.find(d => d.id === employee?.departmentId);
          const submission = subs.find(s => (s.employeeId === uid || s.employeeId === employee?.email || s.employeeId === employee?.uid) && s.assignmentId === a.id);
          const evaluation = submission ? evals.find(e => e.submissionId === submission.id) : undefined;

          const isEvaluated = Boolean(submission && (submission.status === 'completed' || evaluation));

          let status = 'pending';
          if (submission) {
            if (isEvaluated) {
              if (evaluation?.retestRequired) {
                status = 'retest';
              } else {
                status = 'completed';
              }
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

      // Sort by submission date if exists, then by creation
      allTasks.sort((a, b) => {
        if (a.submittedAt && b.submittedAt) return new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime();
        if (a.submittedAt) return -1;
        if (b.submittedAt) return 1;
        return 0;
      });

      setTasks(allTasks);
      setLoading(false);
    };

    loadData();
  }, [currentUser]);

  useEffect(() => {
    let filtered = [...tasks];

    // Status Filter
    if (statusFilter !== 'all') {
      if (statusFilter === 'pending') {
        filtered = filtered.filter(t => t.status === 'pending' || t.status === 'in_progress');
      } else if (statusFilter === 'under_review') {
        filtered = filtered.filter(t => t.status === 'under_review' || t.status === 'submitted');
      } else {
        filtered = filtered.filter(t => t.status === statusFilter);
      }
    }

    // Search Filter
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(t => 
        t.employeeName.toLowerCase().includes(term) ||
        t.templateName.toLowerCase().includes(term)
      );
    }

    setFilteredTasks(filtered);
  }, [tasks, statusFilter, searchTerm]);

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
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{tasks.length}</p>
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
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{tasks.filter(t => t.status === 'completed').length}</p>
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
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{tasks.filter(t => t.status === 'under_review').length}</p>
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
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{tasks.filter(t => t.status === 'retest').length}</p>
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
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{tasks.filter(t => t.status === 'expired').length}</p>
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
            <p className="text-xl font-semibold text-slate-900 tabular-nums">{tasks.filter(t => t.status === 'pending' || t.status === 'in_progress').length}</p>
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
              className="w-full h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
            />
          </div>
        </div>

        <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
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
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center gap-2.5">
                      <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                      <p className="text-sm text-slate-500">Loading performance tracking records...</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredTasks.map((task, index) => (
                  <tr key={task.id} className="hover:bg-slate-50/80 transition-colors group">
                    <td className="px-6 py-4 text-sm font-medium text-slate-600 tabular-nums">
                      {index + 1}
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
      </div>
    </div>
  );
}
