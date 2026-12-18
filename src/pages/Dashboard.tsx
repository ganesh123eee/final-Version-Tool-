import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { 
  Users, 
  FileText, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  TrendingUp,
  ArrowUpRight,
  ArrowDownRight,
  Send,
  Info,
  Settings as SettingsIcon,
  Mail,
  Edit2,
  X,
  Save,
  Loader2,
  RotateCcw,
  Trash2
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../firebase';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { firestoreService } from '../services/firestoreService';
import { Submission, Evaluation, Template, Assignment } from '../types';
import { cn, formatDate, formatDateTime } from '../lib/utils';
import { startPerfTimer } from '../utils/perfMonitor';
import { saveBlobDownload } from '../utils/mobileDownload';

const StatCard = ({ title, value, icon: Icon, trend, trendValue, color, onClick }: any) => (
  <div 
    role="button"
    tabIndex={0}
    onClick={onClick}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick?.();
      }
    }}
    className="bg-card p-5 rounded-xl border border-slate-200 shadow-xs hover:border-slate-300 hover:shadow-sm transition-all cursor-pointer group focus-visible:ring-2 focus-visible:ring-primary/30"
  >
    <div className="flex items-start justify-between">
      <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center shadow-xs", color)}>
        <Icon className="w-[18px] h-[18px] text-white" />
      </div>
      {trend && (
        <div className={cn(
          "inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border tabular-nums",
          trend === 'up' ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
        )}>
          {trend === 'up' ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
          {trendValue}%
        </div>
      )}
    </div>
    <div className="mt-4">
      <h3 className="text-xs font-medium text-slate-500 uppercase tracking-wider">{title}</h3>
      <p className="text-2xl font-semibold tracking-tight text-slate-900 mt-1 tabular-nums group-hover:text-primary transition-colors">{value}</p>
    </div>
  </div>
);

interface SMTPStatus {
  SMTP_HOST: boolean;
  SMTP_PORT: boolean;
  SMTP_USER: boolean;
  SMTP_PASS: boolean;
  SMTP_FROM: boolean;
  host: string;
  port: string;
  user: string;
  from: string;
  configured: boolean;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { user: currentUser, hasPermission, isAdmin, branding } = useAuth();
  const canViewReports = hasPermission('view_reports');
  const userRoles = currentUser?.roles || (currentUser?.role ? [currentUser.role] : []);
  const isEmployeeOnly = !isAdmin && userRoles.every(r => r === 'employee');

  useEffect(() => {
    // If user doesn't have permission to view dashboard, redirect to my-assessments
    if (currentUser && !hasPermission('view_dashboard')) {
      navigate('/my-assessments', { replace: true });
    }
  }, [currentUser, navigate, hasPermission]);
  const [loading, setLoading] = useState(true);
  const [smtpStatus, setSmtpStatus] = useState<SMTPStatus | null>(null);
  const [isEditingSmtp, setIsEditingSmtp] = useState(false);
  const [showSmtpGuide, setShowSmtpGuide] = useState(false);
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [smtpForm, setSmtpForm] = useState({
    host: '',
    port: '587',
    user: '',
    pass: '',
    from: ''
  });

  const [stats, setStats] = useState({
    total: 0,
    completed: 0,
    pending: 0,
    underReview: 0,
    passed: 0,
    failed: 0,
    retest: 0,
    expired: 0
  });

  const [recentSubmissions, setRecentSubmissions] = useState<any[]>([]);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetConfirmInput, setResetConfirmInput] = useState('');
  const [isResetting, setIsResetting] = useState(false);

  const handleResetData = async () => {
    if (!isAdmin) {
      toast.error('Access Denied: Only Super Admins can reset transaction data.');
      return;
    }
    if (resetConfirmInput !== 'RESET') {
      toast.error('Please type RESET to confirm.');
      return;
    }

    setIsResetting(true);
    const toastId = toast.loading('Resetting transaction data...');
    try {
      await firestoreService.resetTransactionData();
      toast.success('All transaction data has been deleted and counters reset to zero.', { id: toastId });
      setIsResetModalOpen(false);
      setResetConfirmInput('');
      
      // Reset local state counters
      setStats({
        total: 0,
        completed: 0,
        pending: 0,
        underReview: 0,
        passed: 0,
        failed: 0,
        retest: 0,
        expired: 0
      });
      setRecentSubmissions([]);

      if (currentUser) {
        await firestoreService.logActivity('Reset Transaction Data', 'Dashboard', { action: 'Full Transaction Purge' }, currentUser.uid, currentUser.email);
      }
    } catch (err: any) {
      console.error('Reset transaction data error:', err);
      toast.error(err.message || 'Failed to reset transaction data', { id: toastId });
    } finally {
      setIsResetting(false);
    }
  };

  const fetchSmtpStatus = async () => {
    if (isAdmin) {
      try {
        const smtpRes = await fetch('/api/smtp-status');
        if (smtpRes.ok) {
          const data = await smtpRes.json();
          setSmtpStatus(data);
          
          // If we have data from Firestore, it might be useful to pre-fill the form
          // But the server doesn't tell us if it's from Firestore or Env
          // Let's try to fetch directly from Firestore for the form
          const smtpDoc = await getDoc(doc(db, 'settings', 'smtp'));
          if (smtpDoc.exists()) {
            const firestoreData = smtpDoc.data().data;
            setSmtpForm({
              host: firestoreData.host || '',
              port: firestoreData.port || '587',
              user: firestoreData.user || '',
              pass: firestoreData.pass || '',
              from: firestoreData.from || ''
            });
          } else {
            // Fallback to what we got from the API (masked)
            setSmtpForm({
              host: data.host === 'Not Set' ? '' : data.host,
              port: data.port === 'Not Set' ? '587' : data.port,
              user: data.user === 'Not Set' ? '' : data.user,
              pass: '', // Never pre-fill password
              from: data.from === 'Not Set' ? '' : data.from
            });
          }
        }
      } catch (e) {
        console.error('Failed to fetch SMTP status', e);
      }
    }
  };

  useEffect(() => {
    const loadDashboardData = async () => {
      if (!currentUser) {
        setLoading(false);
        return;
      }
      const stopTimer = startPerfTimer('page', 'Dashboard');
      const cachedSummary = firestoreService.getDashboardSummaryCache<{
        stats: typeof stats;
        recentSubmissions: any[];
      }>(currentUser.uid);
      if (cachedSummary) {
        setStats(cachedSummary.stats);
        setRecentSubmissions(cachedSummary.recentSubmissions);
        setLoading(false);
      } else {
        setLoading(true);
      }

      try {
        const [subs, evals, templates, assigns, users, departments] = await Promise.all([
          firestoreService.getCollection<Submission>('submissions'),
          firestoreService.getCollection<Evaluation>('reviews'),
          firestoreService.getCollection<Template>('templates'),
          firestoreService.getCollection<Assignment>('assignments'),
          firestoreService.getCollection<any>('users'),
          firestoreService.getCollection<any>('departments'),
          fetchSmtpStatus()
        ]);

        const assignById = new Map(assigns.map(a => [a.id, a]));
        const templateById = new Map(templates.map(t => [t.id, t]));
        const evalBySubId = new Map(evals.map(e => [e.submissionId, e]));
        const userByUid = new Map(users.map((u: any) => [u.uid, u]));
        const deptById = new Map(departments.map((d: any) => [d.id, d]));

        let nextStats: typeof stats;
        let nextRecent: any[];

        if (isEmployeeOnly) {
          const myAssigns = assigns.filter(a => {
            if (a.type === 'individual') return a.targetIds.includes(currentUser.uid);
            if (a.type === 'department') return a.targetIds.includes(currentUser.departmentId || '');
            return false;
          });
          const mySubs = subs.filter(s => s.employeeId === currentUser.uid);
          const mySubIdSet = new Set(mySubs.map(s => s.id));
          const myEvals = evals.filter(e => mySubIdSet.has(e.submissionId));

          const completedAssignIds = new Set<string>();
          const underReviewAssignIds = new Set<string>();
          const submittedAssignIds = new Set<string>();
          for (const s of mySubs) {
            if (s.status === 'completed') completedAssignIds.add(s.assignmentId);
            if (s.status === 'submitted' || s.status === 'under_review') underReviewAssignIds.add(s.assignmentId);
            if (s.status === 'submitted' || s.status === 'under_review' || s.status === 'completed') {
              submittedAssignIds.add(s.assignmentId);
            }
          }

          const now = new Date();
          const expiredAssignIds = new Set<string>();
          const pendingAssignIds = new Set<string>();
          
          myAssigns.forEach(a => {
            if (!submittedAssignIds.has(a.id)) {
              const isExpired = a.status === 'expired' || 
                               (a.dueDate && new Date(a.dueDate) < now) || 
                               (a.linkExpiryDate && new Date(a.linkExpiryDate) < now);
              if (isExpired) {
                expiredAssignIds.add(a.id);
              } else {
                pendingAssignIds.add(a.id);
              }
            }
          });

          nextStats = {
            total: myAssigns.length,
            completed: completedAssignIds.size,
            pending: pendingAssignIds.size,
            underReview: underReviewAssignIds.size,
            passed: myEvals.filter(e => e.result === 'pass').length,
            failed: myEvals.filter(e => e.result === 'fail').length,
            retest: myEvals.filter(e => e.retestRequired).length,
            expired: expiredAssignIds.size
          };

          const myDeptName = (currentUser.departmentId && deptById.get(currentUser.departmentId)?.name) || currentUser.departmentId || 'N/A';
          nextRecent = [...mySubs]
            .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
            .slice(0, 5)
            .map(s => {
              const assign = assignById.get(s.assignmentId);
              const template = assign?.templateId ? templateById.get(assign.templateId) : undefined;
              const evalData = evalBySubId.get(s.id);

              return {
                id: s.id,
                name: currentUser.displayName,
                dept: myDeptName,
                assessment: template?.name || 'Unknown',
                date: formatDate(s.submittedAt),
                status: s.status === 'completed' ? 'Completed' : 'Submitted',
                score: evalData ? evalData.finalScore.toFixed(1) : '-',
                result: evalData?.result === 'pass' ? 'Pass' : evalData?.result === 'fail' ? 'Fail' : '-'
              };
            });
        } else {
          const usersByDeptId = new Map<string, string[]>();
          for (const u of users) {
            if (u.departmentId) {
              const list = usersByDeptId.get(u.departmentId);
              if (list) list.push(u.uid);
              else usersByDeptId.set(u.departmentId, [u.uid]);
            }
          }

          const subByEmpAssign = new Map<string, Submission>();
          for (const s of subs) {
            const key = `${s.employeeId}_${s.assignmentId}`;
            if (!subByEmpAssign.has(key)) subByEmpAssign.set(key, s);
          }

          let totalExpected = 0;
          const completedPairs = new Set<string>();
          const underReviewPairs = new Set<string>();
          const retestPairs = new Set<string>();
          const expiredPairs = new Set<string>();
          const pendingPairs = new Set<string>();

          const now = new Date();

          assigns.forEach(a => {
            const isExpired = a.status === 'expired' || 
                             (a.dueDate && new Date(a.dueDate) < now) || 
                             (a.linkExpiryDate && new Date(a.linkExpiryDate) < now);
            
            let targetUids: string[] = [];
            if (a.type === 'individual') {
              targetUids = a.targetIds;
              totalExpected += a.targetIds.length;
            } else if (a.type === 'department') {
              for (const dId of a.targetIds) {
                const deptUids = usersByDeptId.get(dId);
                if (deptUids) targetUids.push(...deptUids);
              }
              totalExpected += targetUids.length;
            }

            targetUids.forEach(uid => {
              const pairKey = `${uid}_${a.id}`;
              const userSub = subByEmpAssign.get(pairKey);
              const evaluation = userSub ? evalBySubId.get(userSub.id) : undefined;

              if (userSub && (userSub.status === 'completed' || evaluation)) {
                if (evaluation?.retestRequired) {
                  retestPairs.add(pairKey);
                } else {
                  completedPairs.add(pairKey);
                }
              } else if (userSub && (userSub.status === 'under_review' || userSub.status === 'submitted')) {
                underReviewPairs.add(pairKey);
              } else {
                if (isExpired) {
                  expiredPairs.add(pairKey);
                } else {
                  pendingPairs.add(pairKey);
                }
              }
            });
          });

          const total = totalExpected || assigns.length;

          nextStats = {
            total,
            completed: completedPairs.size,
            pending: pendingPairs.size,
            underReview: underReviewPairs.size,
            passed: evals.filter(e => e.result === 'pass').length,
            failed: evals.filter(e => e.result === 'fail').length,
            retest: retestPairs.size,
            expired: expiredPairs.size
          };

          nextRecent = [...subs]
            .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
            .slice(0, 5)
            .map(s => {
              const employee = userByUid.get(s.employeeId);
              const assign = assignById.get(s.assignmentId);
              const template = assign?.templateId ? templateById.get(assign.templateId) : undefined;
              const evalData = evalBySubId.get(s.id);
              const department = employee?.departmentId ? deptById.get(employee.departmentId) : undefined;

              return {
                id: s.id,
                name: employee?.displayName || 'Unknown',
                dept: department?.name || employee?.departmentId || 'N/A',
                assessment: template?.name || 'Unknown',
                date: formatDate(s.submittedAt),
                status: s.status === 'completed' ? 'Completed' : s.status === 'under_review' ? 'Under Review' : 'Submitted',
                score: evalData ? evalData.finalScore.toFixed(1) : '-',
                result: evalData?.result === 'pass' ? 'Pass' : evalData?.result === 'fail' ? 'Fail' : '-'
              };
            });
        }

        setStats(nextStats);
        setRecentSubmissions(nextRecent);
        firestoreService.setDashboardSummaryCache(currentUser.uid, {
          stats: nextStats,
          recentSubmissions: nextRecent
        });
      } catch (error) {
        console.error('Error loading dashboard data:', error);
      } finally {
        setLoading(false);
        stopTimer();
      }
    };

    loadDashboardData();
  }, [currentUser]);

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !isAdmin) {
      toast.error('Access Denied: Only Super Admins can modify SMTP settings.');
      return;
    }
    
    setSavingSmtp(true);
    try {
      await setDoc(doc(db, 'settings', 'smtp'), {
        id: 'smtp',
        data: smtpForm,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.uid
      });
      
      toast.success('SMTP settings saved to Firestore. The server will use these settings for future emails.');
      await firestoreService.logActivity('Updated SMTP Settings', 'Dashboard', { host: smtpForm.host, user: smtpForm.user }, currentUser.uid, currentUser.email, {
        entityType: 'system',
        entityId: 'smtp_settings',
        entityTitle: smtpForm.host || 'SMTP Settings'
      });
      await fetch('/api/smtp-cache/invalidate', { method: 'POST' }).catch(() => {});
      setIsEditingSmtp(false);
      await fetchSmtpStatus();
    } catch (error: any) {
      console.error('Error saving SMTP settings:', error);
      toast.error('Failed to save SMTP settings.', {
        description: error.message || 'Check your permissions.'
      });
    } finally {
      setSavingSmtp(false);
    }
  };

  const handleSendTestEmail = async () => {
    if (!isAdmin) {
      toast.error('Access Restricted: Only Super Admin role users can send test emails.');
      return;
    }

    if (!currentUser?.email) {
      toast.error('No email address found in your profile. Please update your profile first.');
      return;
    }
    
    const portalName = branding?.companyName || 'SyMetric Systems';
    const toastId = toast.loading(`Sending test email to ${currentUser.email}...`);
    try {
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: currentUser.email,
          subject: `${portalName} SMTP Test`,
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
              <h1 style="color: #2563eb;">SMTP Configuration Success!</h1>
              <p>This is a test email from your ${portalName} instance.</p>
              <p>If you are seeing this, your SMTP settings are correctly configured.</p>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
              <p style="font-size: 12px; color: #64748b;">Sent at: ${formatDateTime(new Date())}</p>
            </div>
          `
        }),
      });
      
      const result = await response.json();
      if (result.status === 'ok') {
        toast.success('Test email sent successfully!', { id: toastId });
        await firestoreService.logActivity('Sent Test Email', 'Dashboard', { recipient: currentUser.email }, currentUser.uid, currentUser.email);
      } else if (result.status === 'warning') {
        toast.warning(result.message, { id: toastId, duration: 6000 });
      } else {
        toast.error(result.error || 'Failed to send test email', { 
          id: toastId,
          description: result.details,
          duration: 8000
        });
      }
    } catch (error) {
      console.error('Test email error:', error);
      toast.error('Network error while sending test email', { id: toastId });
    }
  };

  const handleExportDashboardCsv = async () => {
    if (!canViewReports) {
      toast.error('Access Denied: You do not have permission to export report data.');
      return;
    }
    const headers = ['S.No', 'Employee', 'Department', 'Assessment', 'Date', 'Status', 'Score', 'Result'];
    const rows = recentSubmissions.map((sub, i) => [
      String(i + 1),
      sub.name,
      sub.dept,
      sub.assessment,
      sub.date,
      sub.status,
      String(sub.score),
      sub.result
    ]);
    const csv = [headers, ...rows]
      .map(r => r.map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    saveBlobDownload(blob, `dashboard_summary_${formatDate(new Date())}.csv`, 'text/csv;charset=utf-8;');
    toast.success('Dashboard summary exported');
    if (currentUser) {
      await firestoreService.logActivity('Exported Dashboard Summary', 'Dashboard', { count: recentSubmissions.length }, currentUser.uid, currentUser.email, {
        entityType: 'system',
        entityId: 'dashboard_export',
        entityTitle: 'Dashboard Summary CSV'
      });
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-52 bg-slate-200 rounded-md" />
            <div className="h-4 w-72 bg-slate-200/80 rounded-md" />
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-28 bg-slate-200 rounded-lg" />
            <div className="h-9 w-28 bg-slate-200 rounded-lg" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {[...Array(5)].map((_, idx) => (
            <div key={idx} className="bg-card p-5 rounded-xl border border-slate-200 space-y-4">
              <div className="w-9 h-9 bg-slate-200 rounded-lg" />
              <div className="space-y-2">
                <div className="h-3 w-24 bg-slate-200 rounded" />
                <div className="h-7 w-14 bg-slate-200 rounded" />
              </div>
            </div>
          ))}
        </div>
        <div className="bg-card rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <div className="h-5 w-40 bg-slate-200 rounded" />
          </div>
          <div className="p-6 space-y-3">
            {[...Array(4)].map((_, idx) => (
              <div key={idx} className="h-11 w-full bg-slate-100 rounded-lg" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Executive Overview</h1>
          <p className="text-sm text-slate-500 mt-1">Real-time performance analytics for your organization.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <div className="relative">
              <button
                type="button"
                aria-label="SMTP troubleshooting guide"
                aria-expanded={showSmtpGuide}
                onClick={() => setShowSmtpGuide((prev) => !prev)}
                className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 h-10 w-10 sm:h-9 sm:w-9 inline-flex items-center justify-center border border-slate-200 bg-white hover:bg-slate-50 rounded-lg text-slate-500 hover:text-primary transition-colors"
              >
                <Info className="w-4 h-4" />
              </button>
              {showSmtpGuide && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowSmtpGuide(false)}
                  />
                  <div className="sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-80 max-sm:fixed max-sm:inset-x-3 max-sm:top-20 max-sm:w-auto bg-white border border-slate-200 rounded-xl shadow-xl p-4 z-50">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h4 className="font-semibold text-sm text-slate-900">SMTP Troubleshooting (M365)</h4>
                      <button
                        type="button"
                        onClick={() => setShowSmtpGuide(false)}
                        aria-label="Close SMTP guide"
                        className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="text-xs text-slate-600 space-y-2">
                      <p>If you see "535 5.7.139 Authentication unsuccessful":</p>
                      <ol className="list-decimal list-inside space-y-1">
                        <li>Enable <strong>Authenticated SMTP</strong> in M365 Admin Center (Users {'>'} Active Users {'>'} Mail {'>'} Manage email apps).</li>
                        <li>Use an <strong>App Password</strong> if MFA is enabled. Regular passwords will fail.</li>
                        <li>Ensure <strong>Security Defaults</strong> are disabled in Azure AD / Entra ID.</li>
                        <li>Use host <strong>smtp.office365.com</strong> and port <strong>587</strong>.</li>
                        <li>The <strong>From Email</strong> must match the <strong>Username</strong> unless you have "Send As" permissions.</li>
                        <li>For <strong>Shared Mailboxes</strong>, use Username: <code className="font-mono bg-slate-100 px-1 rounded break-all">primary@domain.com/shared@domain.com</code></li>
                      </ol>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          {isAdmin && (
            <>
              <button 
                type="button"
                onClick={handleSendTestEmail}
                className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 inline-flex items-center justify-center gap-2 px-3.5 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <Send className="w-4 h-4 text-slate-500" />
                <span>Test Email</span>
              </button>
              <button 
                type="button"
                onClick={() => {
                  setResetConfirmInput('');
                  setIsResetModalOpen(true);
                }}
                className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 inline-flex items-center justify-center gap-2 px-3.5 bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg text-sm font-medium transition-colors whitespace-nowrap"
                title="Reset application transaction data"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset Data</span>
              </button>
            </>
          )}
          {canViewReports && (
            <button
              type="button"
              onClick={handleExportDashboardCsv}
              className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 inline-flex items-center justify-center px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors whitespace-nowrap shadow-xs"
            >
              Export Data
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        <StatCard 
          title="Total Assessments" 
          value={stats.total} 
          icon={FileText} 
          color="bg-blue-600" 
          trend="up" 
          trendValue="12" 
          onClick={() => navigate('/submissions', { state: { filter: 'all' } })}
        />
        <StatCard 
          title="Completed" 
          value={stats.completed} 
          icon={CheckCircle2} 
          color="bg-emerald-600" 
          trend="up" 
          trendValue="8" 
          onClick={() => navigate('/submissions', { state: { filter: 'completed' } })}
        />
        <StatCard 
          title="Under Review" 
          value={stats.underReview} 
          icon={Clock} 
          color="bg-amber-500" 
          onClick={() => navigate('/submissions', { state: { filter: 'under_review' } })}
        />
        <StatCard 
          title="Re-assessment Required" 
          value={stats.retest} 
          icon={AlertCircle} 
          color="bg-rose-600" 
          trend="down" 
          trendValue="2" 
          onClick={() => navigate('/submissions', { state: { filter: 'retest' } })}
        />
        <StatCard 
          title="Expired" 
          value={stats.expired} 
          icon={X} 
          color="bg-slate-600" 
          onClick={() => navigate('/submissions', { state: { filter: 'expired' } })}
        />
      </div>

      {isAdmin && smtpStatus && (
        <div className="bg-card border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4 text-primary" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">SMTP Configuration Status</h2>
                <p className="text-xs text-slate-500 mt-0.5">Current email server settings (Firestore overrides Environment Secrets).</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border",
                smtpStatus.configured
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-rose-50 text-rose-700 border-rose-200"
              )}>
                <span className={cn(
                  "w-1.5 h-1.5 rounded-full",
                  smtpStatus.configured ? "bg-emerald-600" : "bg-rose-600"
                )} />
                {smtpStatus.configured ? "Configured" : "Incomplete"}
              </span>
              <button 
                type="button"
                onClick={() => setIsEditingSmtp(true)}
                className="min-h-[44px] sm:min-h-0 h-10 sm:h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <Edit2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Edit Settings</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Host</p>
              <p className="text-sm font-mono text-slate-900 truncate">{smtpStatus.host}</p>
              <div className="mt-2 flex items-center gap-1.5">
                {smtpStatus.SMTP_HOST ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                )}
                <span className="text-[11px] font-medium text-slate-500">{smtpStatus.SMTP_HOST ? "Set" : "Missing"}</span>
              </div>
            </div>
            <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Port</p>
              <p className="text-sm font-mono text-slate-900 tabular-nums">{smtpStatus.port}</p>
              <div className="mt-2 flex items-center gap-1.5">
                {smtpStatus.SMTP_PORT ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                )}
                <span className="text-[11px] font-medium text-slate-500">{smtpStatus.SMTP_PORT ? "Set" : "Missing"}</span>
              </div>
            </div>
            <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">User</p>
              <p className="text-sm font-mono text-slate-900 truncate">{smtpStatus.user}</p>
              <div className="mt-2 flex items-center gap-1.5">
                {smtpStatus.SMTP_USER ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                )}
                <span className="text-[11px] font-medium text-slate-500">{smtpStatus.SMTP_USER ? "Set" : "Missing"}</span>
              </div>
            </div>
            <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Password</p>
              <p className="text-sm font-mono text-slate-900">••••••••••••</p>
              <div className="mt-2 flex items-center gap-1.5">
                {smtpStatus.SMTP_PASS ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                )}
                <span className="text-[11px] font-medium text-slate-500">{smtpStatus.SMTP_PASS ? "Set" : "Missing"}</span>
              </div>
            </div>
          </div>

          {!smtpStatus.configured && (
            <div className="mt-4 p-3.5 bg-amber-50 border border-amber-200 rounded-lg flex gap-3">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-amber-900">SMTP is not fully configured</p>
                <p className="text-xs text-amber-800 mt-0.5">
                  Email notifications will not be sent. Please click "Edit Settings" to configure SMTP via Firestore or add variables to the <strong>Secrets</strong> panel.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SMTP Edit Modal */}
      {isEditingSmtp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="smtp-modal-title"
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center z-[100] p-0 sm:p-4"
        >
          <div className="bg-card w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl max-h-[92dvh] border border-slate-200 shadow-xl overflow-hidden flex flex-col">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center shrink-0">
                  <SettingsIcon className="w-4 h-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <h3 id="smtp-modal-title" className="font-semibold text-base text-slate-900 truncate">Edit SMTP Configuration</h3>
                  <p className="text-xs text-slate-500 truncate">These settings will be stored securely in Firestore.</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsEditingSmtp(false)}
                aria-label="Close SMTP modal"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            
            <form onSubmit={handleSaveSmtp} className="p-4 sm:p-6 space-y-4 overflow-y-auto touch-scroll flex-1">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5 col-span-2 md:col-span-1">
                  <label htmlFor="smtp-host" className="text-xs font-semibold uppercase tracking-wider text-slate-500">SMTP Host</label>
                  <input 
                    id="smtp-host"
                    type="text"
                    required
                    placeholder="smtp.office365.com"
                    className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                    value={smtpForm.host}
                    onChange={e => setSmtpForm({...smtpForm, host: e.target.value})}
                  />
                </div>
                <div className="space-y-1.5 col-span-2 md:col-span-1">
                  <label htmlFor="smtp-port" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Port</label>
                  <input 
                    id="smtp-port"
                    type="text"
                    required
                    placeholder="587"
                    className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm font-mono tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                    value={smtpForm.port}
                    onChange={e => setSmtpForm({...smtpForm, port: e.target.value})}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="smtp-user" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Username / Email</label>
                <input 
                  id="smtp-user"
                  type="email"
                  required
                  placeholder="info@symetricsystems.com"
                  className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                  value={smtpForm.user}
                  onChange={e => setSmtpForm({...smtpForm, user: e.target.value})}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="smtp-pass" className="text-xs font-semibold uppercase tracking-wider text-slate-500">Password / App Password</label>
                <input 
                  id="smtp-pass"
                  type="password"
                  required
                  placeholder="••••••••••••"
                  className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                  value={smtpForm.pass}
                  onChange={e => setSmtpForm({...smtpForm, pass: e.target.value})}
                />
                <p className="text-[11px] text-slate-500">
                  For Office 365 with MFA, you <strong>must</strong> use an App Password.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="smtp-from" className="text-xs font-semibold uppercase tracking-wider text-slate-500">From Email (Optional)</label>
                <input 
                  id="smtp-from"
                  type="email"
                  placeholder="info@symetricsystems.com"
                  className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                  value={smtpForm.from}
                  onChange={e => setSmtpForm({...smtpForm, from: e.target.value})}
                />
              </div>

              <div className="pt-3 pb-safe flex flex-col-reverse sm:flex-row justify-end gap-2.5 border-t border-slate-100">
                <button 
                  type="button"
                  onClick={() => setIsEditingSmtp(false)}
                  className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 px-4 border border-slate-200 bg-white rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={savingSmtp}
                  className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {savingSmtp ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save Settings</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Recent Submissions */}
      <div className="bg-card rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-semibold text-base text-slate-900">Recent Submissions</h3>
          <button 
            type="button"
            onClick={() => navigate('/submissions')}
            className="min-h-[40px] sm:min-h-0 px-2 text-sm font-medium text-primary hover:underline"
          >
            View All
          </button>
        </div>

        {/* Mobile Cards View (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {recentSubmissions.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">No submissions recorded yet</p>
              <p className="text-xs text-slate-500 mt-0.5">Recent assessment activity will appear here once submitted.</p>
            </div>
          ) : (
            recentSubmissions.map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => navigate('/submissions')}
                className="w-full text-left p-4 hover:bg-slate-50/80 transition-colors space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 bg-primary/10 border border-primary/15 rounded-full flex items-center justify-center text-primary font-semibold text-xs shrink-0">
                      {sub.name.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{sub.name}</p>
                      <p className="text-xs text-slate-500 truncate">{sub.dept}</p>
                    </div>
                  </div>
                  <span className={cn(
                    "inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0",
                    sub.status === 'Completed' ? "bg-emerald-50 text-emerald-700 border-emerald-200" : 
                    sub.status === 'Under Review' ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-slate-100 text-slate-700 border-slate-200"
                  )}>
                    {sub.status}
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-700 break-words">{sub.assessment}</p>
                <div className="flex items-center justify-between text-xs pt-1 text-slate-500 tabular-nums">
                  <span>{sub.date}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{sub.score}{typeof sub.score === 'string' && sub.score !== '-' ? '%' : ''}</span>
                    <span className={cn(
                      "px-2 py-0.5 rounded-full text-[11px] font-semibold",
                      sub.result === 'Pass' ? "bg-emerald-50 text-emerald-700 border border-emerald-200" :
                      sub.result === 'Fail' ? "bg-rose-50 text-rose-700 border border-rose-200" : "text-slate-400"
                    )}>
                      {sub.result}
                    </span>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Desktop Table View (>= md) */}
        <div className="hidden md:block overflow-x-auto max-h-[420px]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200">
              <tr className="text-slate-500 text-[11px] font-semibold uppercase tracking-wider">
                <th className="px-5 py-3">S.No</th>
                <th className="px-5 py-3">Employee</th>
                <th className="px-5 py-3">Assessment</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Score</th>
                <th className="px-5 py-3">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentSubmissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-700">No submissions recorded yet</p>
                    <p className="text-xs text-slate-500 mt-0.5">Recent assessment activity will appear here once submitted.</p>
                  </td>
                </tr>
              ) : (
                recentSubmissions.map((sub, index) => (
                  <tr key={sub.id} className="hover:bg-slate-50/80 transition-colors cursor-pointer group" onClick={() => navigate('/submissions')}>
                    <td className="px-5 py-3.5 text-sm font-medium text-slate-500 tabular-nums">
                      {index + 1}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-primary/10 border border-primary/15 rounded-full flex items-center justify-center text-primary font-semibold text-xs shrink-0">
                          {sub.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 group-hover:text-primary transition-colors truncate">{sub.name}</p>
                          <p className="text-xs text-slate-500 truncate">{sub.dept}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-sm text-slate-700">{sub.assessment}</td>
                    <td className="px-5 py-3.5 text-sm text-slate-500 tabular-nums whitespace-nowrap">{sub.date}</td>
                    <td className="px-5 py-3.5">
                      <span className={cn(
                        "inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap",
                        sub.status === 'Completed' ? "bg-emerald-50 text-emerald-700 border-emerald-200" : 
                        sub.status === 'Under Review' ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-slate-100 text-slate-700 border-slate-200"
                      )}>
                        {sub.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-sm font-medium text-slate-900 tabular-nums">{sub.score}{typeof sub.score === 'string' && sub.score !== '-' ? '%' : ''}</td>
                    <td className="px-5 py-3.5">
                      <span className={cn(
                        "inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold",
                        sub.result === 'Pass' ? "bg-emerald-50 text-emerald-700 border border-emerald-200" :
                        sub.result === 'Fail' ? "bg-rose-50 text-rose-700 border border-rose-200" : "text-slate-400"
                      )}>
                        {sub.result}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reset Confirmation Modal */}
      {isResetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-card w-full sm:max-w-md rounded-t-2xl sm:rounded-xl max-h-[92dvh] border border-rose-200 shadow-xl overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-rose-100 flex items-center justify-between bg-rose-50/70">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-rose-100 text-rose-600 rounded-lg flex items-center justify-center">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="reset-modal-title" className="font-semibold text-base text-slate-900">Reset Transaction Data</h3>
                  <p className="text-xs text-slate-500">Permanent deletion of transactions</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsResetModalOpen(false)}
                disabled={isResetting}
                aria-label="Close reset dialog"
                className="p-1.5 hover:bg-rose-100/70 rounded-lg text-slate-500 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto touch-scroll flex-1">
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg space-y-1.5">
                <p className="text-xs font-semibold text-amber-800">
                  This action will permanently delete:
                </p>
                <ul className="text-xs text-amber-800/90 list-disc list-inside space-y-1">
                  <li>All assignments &amp; employee submissions</li>
                  <li>All evaluation results, scores, &amp; feedback</li>
                  <li>All training registers &amp; signatures</li>
                  <li>All transaction audit logs &amp; notifications</li>
                </ul>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                <p className="text-xs font-medium text-emerald-800">
                  <strong>Protected:</strong> Templates, users, roles, departments, and branding settings will NOT be affected.
                </p>
              </div>

              <div className="space-y-1.5 pt-1">
                <label htmlFor="reset-confirm-input" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Type <span className="text-rose-600 font-mono font-bold">RESET</span> to confirm:
                </label>
                <input 
                  id="reset-confirm-input"
                  type="text"
                  value={resetConfirmInput}
                  onChange={e => setResetConfirmInput(e.target.value)}
                  placeholder="RESET"
                  className="w-full h-10 px-3 border border-rose-300 rounded-lg bg-white text-sm font-mono tracking-widest outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20"
                  disabled={isResetting}
                />
              </div>
            </div>

            <div className="px-4 sm:px-6 py-3.5 sm:py-4 pb-safe border-t border-slate-200 bg-slate-50/80 flex flex-col-reverse sm:flex-row justify-end gap-2.5 shrink-0">
              <button 
                type="button"
                onClick={() => setIsResetModalOpen(false)}
                disabled={isResetting}
                className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 px-4 border border-slate-200 bg-white rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button 
                type="button"
                onClick={handleResetData}
                disabled={isResetting || resetConfirmInput !== 'RESET'}
                className="min-h-[44px] sm:min-h-0 h-10 sm:h-9 px-4 bg-destructive text-destructive-foreground rounded-lg text-sm font-semibold hover:bg-destructive/90 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
              >
                {isResetting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Confirm Reset</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
