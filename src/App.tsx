import React, { useState, useEffect, useRef, Suspense, lazy, useCallback } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Link, useLocation, useNavigate } from 'react-router-dom';
import { Toaster, toast } from 'sonner';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { 
  LayoutDashboard, 
  FileText, 
  Users, 
  ClipboardList, 
  CheckSquare, 
  BarChart3, 
  Bell, 
  LogOut, 
  User as UserIcon,
  Menu,
  X,
  Settings,
  Building2,
  Shield,
  CheckCircle2,
  AlertCircle,
  Info,
  ArrowLeft,
  BookOpen,
  ShieldAlert,
  Download
} from 'lucide-react';
import { cn, formatDate } from './lib/utils';
import { firestoreService, where, orderBy, limit } from './services/firestoreService';
import { notificationService, isNotificationUnread, NotificationRecord } from './services/notificationService';
import { BrandLogo } from './components/BrandLogo';
import { Permission } from './types';
import { Login } from './components/Login';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const TemplateList = lazy(() => import('./pages/TemplateList'));
const TemplateEditor = lazy(() => import('./pages/TemplateEditor'));
const AssignmentList = lazy(() => import('./pages/AssignmentList'));
const AssignmentForm = lazy(() => import('./pages/AssignmentForm'));
const SubmissionList = lazy(() => import('./pages/SubmissionList'));
const EvaluationForm = lazy(() => import('./pages/EvaluationForm'));
const AssessmentPortal = lazy(() => import('./pages/AssessmentPortal'));
const UserManagement = lazy(() => import('./pages/UserManagement'));
const RoleManagement = lazy(() => import('./pages/RoleManagement'));
const DepartmentManagement = lazy(() => import('./pages/DepartmentManagement'));
const AuditLogs = lazy(() => import('./pages/AuditLogs'));
const Reports = lazy(() => import('./pages/Reports'));
const MyAssessments = lazy(() => import('./pages/MyAssessments'));
const BrandingSettings = lazy(() => import('./pages/BrandingSettings'));
const TrainingRegisterList = lazy(() => import('./pages/TrainingRegisterList'));
const TrainingRegisterDetail = lazy(() => import('./pages/TrainingRegisterDetail'));

const prefetchedRouteTimestamps = new Map<string, number>();

function prefetchRoute(to: string) {
  const now = Date.now();
  const last = prefetchedRouteTimestamps.get(to) || 0;
  if (now - last < 30_000) return;
  prefetchedRouteTimestamps.set(to, now);

  switch (to) {
    case '/':
      void import('./pages/Dashboard');
      void firestoreService.getCollection('assignments').catch(() => {});
      void firestoreService.getCollection('submissions').catch(() => {});
      break;
    case '/my-assessments':
      void import('./pages/MyAssessments');
      void firestoreService.getCollection('assignments').catch(() => {});
      void firestoreService.getCollection('templates').catch(() => {});
      break;
    case '/training-registers':
      void import('./pages/TrainingRegisterList');
      void firestoreService.getCollection('training_registers').catch(() => {});
      break;
    case '/templates':
      void import('./pages/TemplateList');
      void firestoreService.getCollection('templates').catch(() => {});
      void firestoreService.getCollection('departments').catch(() => {});
      break;
    case '/assignments':
      void import('./pages/AssignmentList');
      void firestoreService.getCollection('assignments').catch(() => {});
      void firestoreService.getCollection('users').catch(() => {});
      break;
    case '/submissions':
      void import('./pages/SubmissionList');
      void firestoreService.getCollection('submissions').catch(() => {});
      void firestoreService.getCollection('reviews').catch(() => {});
      break;
    case '/users':
      void import('./pages/UserManagement');
      void firestoreService.getCollection('users').catch(() => {});
      break;
    case '/roles':
      void import('./pages/RoleManagement');
      void firestoreService.getCollection('roles').catch(() => {});
      break;
    case '/departments':
      void import('./pages/DepartmentManagement');
      void firestoreService.getCollection('departments').catch(() => {});
      break;
    case '/branding':
      void import('./pages/BrandingSettings');
      break;
    case '/audit-logs':
      void import('./pages/AuditLogs');
      void firestoreService.getCollection('users').catch(() => {});
      break;
    case '/reports':
      void import('./pages/Reports');
      void firestoreService.getCollection('users').catch(() => {});
      void firestoreService.getCollection('departments').catch(() => {});
      break;
  }
}

const RouteLoader = () => (
  <div className="flex items-center justify-center min-h-[320px]">
    <div className="flex flex-col items-center gap-2.5">
      <div className="w-7 h-7 border-2 border-slate-200 border-t-primary rounded-full animate-spin" />
      <p className="text-xs font-medium text-slate-500">Loading view...</p>
    </div>
  </div>
);

const SidebarItem = ({ 
  to, 
  icon: Icon, 
  label, 
  active,
  onClick
}: { 
  to: string, 
  icon: any, 
  label: string, 
  active: boolean,
  onClick?: () => void
}) => (
  <Link
    to={to}
    onClick={onClick}
    onMouseEnter={() => prefetchRoute(to)}
    onFocus={() => prefetchRoute(to)}
    aria-current={active ? 'page' : undefined}
    className={cn(
      "flex items-center gap-3 px-3 py-2 text-sm font-medium transition-colors rounded-lg",
      active 
        ? "bg-primary/10 text-primary font-semibold border border-primary/15" 
        : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 border border-transparent"
    )}
  >
    <Icon className={cn("w-[18px] h-[18px] shrink-0", active ? "text-primary" : "text-slate-400")} />
    <span className="truncate">{label}</span>
  </Link>
);

const SidebarContent = ({
  onClose,
  canInstallPwa,
  onInstallPwa
}: {
  onClose?: () => void;
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
}) => {
  const { user, isAdmin, isHR, isReviewer, isQM, branding, hasPermission } = useAuth();
  const location = useLocation();

  return (
    <div className="flex flex-col h-full bg-card text-card-foreground">
      <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 bg-card shrink-0">
        <BrandLogo 
          area="nav"
          size="md" 
          showAppName 
          appNameClassName="text-sm sm:text-base font-semibold tracking-tight text-slate-900"
          companyNameClassName="text-[10px] text-slate-500"
        />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 flex items-center justify-center p-1.5 -mr-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg lg:hidden transition-colors"
            aria-label="Close navigation menu"
            title="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <nav aria-label="Main navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {hasPermission('view_dashboard') && (
          <SidebarItem to="/" icon={LayoutDashboard} label="Dashboard" active={location.pathname === "/"} onClick={onClose} />
        )}
        
        <div className="pt-4 pb-1.5 px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Employee</div>
        <SidebarItem to="/my-assessments" icon={ClipboardList} label="My Assessments" active={location.pathname === "/my-assessments"} onClick={onClose} />
        <SidebarItem to="/training-registers" icon={BookOpen} label="Training Registers" active={location.pathname.startsWith("/training-registers")} onClick={onClose} />

        {(hasPermission('manage_templates') || hasPermission('manage_assignments')) && (
          <>
            <div className="pt-4 pb-1.5 px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Management</div>
            {hasPermission('manage_templates') && <SidebarItem to="/templates" icon={FileText} label="Templates" active={location.pathname.startsWith("/templates")} onClick={onClose} />}
            {hasPermission('manage_assignments') && <SidebarItem to="/assignments" icon={ClipboardList} label="Assignments" active={location.pathname.startsWith("/assignments")} onClick={onClose} />}
          </>
        )}

        {(hasPermission('evaluate_submissions') || isReviewer || isQM || isAdmin || isHR) && (
          <>
            <div className="pt-4 pb-1.5 px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Evaluation</div>
            <SidebarItem to="/submissions" icon={CheckSquare} label="Submissions" active={location.pathname.startsWith("/submissions")} onClick={onClose} />
          </>
        )}

        {(hasPermission('manage_users') || hasPermission('manage_departments') || hasPermission('manage_branding') || hasPermission('view_audit_logs')) && (
          <>
            <div className="pt-4 pb-1.5 px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Admin</div>
            {hasPermission('manage_users') && <SidebarItem to="/users" icon={Users} label="Users" active={location.pathname === "/users"} onClick={onClose} />}
            {hasPermission('manage_users') && <SidebarItem to="/roles" icon={Shield} label="Roles" active={location.pathname === "/roles"} onClick={onClose} />}
            {hasPermission('manage_departments') && <SidebarItem to="/departments" icon={Building2} label="Departments" active={location.pathname === "/departments"} onClick={onClose} />}
            {hasPermission('manage_branding') && <SidebarItem to="/branding" icon={LayoutDashboard} label="Branding" active={location.pathname === "/branding"} onClick={onClose} />}
            {hasPermission('view_audit_logs') && <SidebarItem to="/audit-logs" icon={Settings} label="Audit Logs" active={location.pathname === "/audit-logs"} onClick={onClose} />}
          </>
        )}

        {hasPermission('view_reports') && (
          <>
            <div className="pt-4 pb-1.5 px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Insights</div>
            <SidebarItem to="/reports" icon={BarChart3} label="Reports" active={location.pathname === "/reports"} onClick={onClose} />
          </>
        )}
      </nav>

      <div className="p-3 pb-safe border-t border-slate-200 shrink-0 space-y-2">
        {canInstallPwa && onInstallPwa && (
          <button
            type="button"
            onClick={onInstallPwa}
            className="lg:hidden w-full min-h-[44px] px-3 py-2 rounded-lg bg-primary/10 text-primary border border-primary/20 hover:bg-primary/15 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Install AssessPro App</span>
          </button>
        )}
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
          <div className="w-8 h-8 bg-primary/10 text-primary rounded-full flex items-center justify-center shrink-0 text-xs font-semibold">
            {user?.displayName ? user.displayName.charAt(0).toUpperCase() : <UserIcon className="w-4 h-4" />}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-slate-900 truncate">{user?.displayName}</p>
            <p className="text-[11px] text-slate-500 truncate capitalize">{user?.role?.replace('_', ' ')}</p>
          </div>
        </div>
      </div>
    </div>
  );
};

const Header = ({ onOpenMobileMenu }: { onOpenMobileMenu: () => void }) => {
  const { logout, branding, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const optimisticallyReadIdsRef = useRef<Set<string>>(new Set());

  const fetchUnreadNotifications = useCallback(async () => {
    if (!user?.uid) return;
    try {
      let rows: NotificationRecord[];
      try {
        rows = await firestoreService.getCollection<NotificationRecord>('notifications', [
          where('userId', '==', user.uid),
          where('isRead', '==', false),
          orderBy('createdAt', 'desc'),
          limit(50)
        ]);
      } catch {
        rows = await firestoreService.getCollection<NotificationRecord>('notifications', [
          where('userId', '==', user.uid),
          orderBy('createdAt', 'desc'),
          limit(50)
        ]);
      }
      const unread = rows
        .filter((n) => isNotificationUnread(n) && !optimisticallyReadIdsRef.current.has(n.id))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setNotifications(unread);
      setUnreadCount(unread.length);
    } catch (err) {
      console.warn('Notification fetch failed:', err);
    }
  }, [user?.uid]);

  useEffect(() => {
    optimisticallyReadIdsRef.current.clear();
    setNotifications([]);
    setUnreadCount(0);
    setShowNotifications(false);

    if (!user?.uid) return;

    void fetchUnreadNotifications();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchUnreadNotifications();
      }
    }, 45_000);

    const onRefreshEvent = () => {
      if (document.visibilityState === 'visible') {
        void fetchUnreadNotifications();
      }
    };
    window.addEventListener('assesspro:notifications-changed', onRefreshEvent);
    window.addEventListener('focus', onRefreshEvent);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('assesspro:notifications-changed', onRefreshEvent);
      window.removeEventListener('focus', onRefreshEvent);
      optimisticallyReadIdsRef.current.clear();
    };
  }, [user?.uid, fetchUnreadNotifications]);

  const handleNotificationClick = async (n: NotificationRecord) => {
    if (!user?.uid) return;
    const prevList = notifications;
    optimisticallyReadIdsRef.current.add(n.id);
    setNotifications((prev) => {
      const next = prev.filter((item) => item.id !== n.id);
      setUnreadCount(next.length);
      return next;
    });
    setShowNotifications(false);
    try {
      await notificationService.markAsRead(n.id, user.uid);
      if (n.link) {
        navigate(n.link);
      }
    } catch (err) {
      console.error('Failed to mark notification as read:', err);
      optimisticallyReadIdsRef.current.delete(n.id);
      setNotifications(prevList);
      setUnreadCount(prevList.length);
      toast.error('Could not update notification status.');
    }
  };

  const markAllAsRead = async () => {
    if (!user?.uid || markingAllRead || notifications.length === 0) return;
    const prevList = notifications;
    const ids = prevList.map((n) => n.id);
    ids.forEach((id) => optimisticallyReadIdsRef.current.add(id));
    setMarkingAllRead(true);
    setNotifications([]);
    setUnreadCount(0);
    try {
      await notificationService.markAllAsRead(ids, user.uid);
    } catch (err) {
      console.error('Failed to mark all notifications as read:', err);
      ids.forEach((id) => optimisticallyReadIdsRef.current.delete(id));
      setNotifications(prevList);
      setUnreadCount(prevList.length);
      toast.error('Could not mark notifications as read.');
    } finally {
      setMarkingAllRead(false);
    }
  };

  const currentPageLabel =
    location.pathname === '/' ? 'Dashboard' :
    location.pathname.startsWith('/my-assessments') ? 'My Assessments' :
    location.pathname.startsWith('/training-registers') ? 'Training Registers' :
    location.pathname.startsWith('/templates') ? 'Templates' :
    location.pathname.startsWith('/assignments') ? 'Assignments' :
    location.pathname.startsWith('/submissions') ? 'Submissions' :
    location.pathname.startsWith('/evaluate') ? 'Evaluation Review' :
    location.pathname.startsWith('/users') ? 'Users' :
    location.pathname.startsWith('/roles') ? 'Roles & Permissions' :
    location.pathname.startsWith('/departments') ? 'Departments' :
    location.pathname.startsWith('/branding') ? 'Branding Settings' :
    location.pathname.startsWith('/audit-logs') ? 'Audit Logs' :
    location.pathname.startsWith('/reports') ? 'Reports' :
    `${branding.appName} Portal`;

  return (
    <header className="min-h-14 pt-safe border-b border-slate-200 bg-white/95 backdrop-blur-xs flex items-center justify-between px-3 sm:px-6 lg:px-8 relative shrink-0 z-20">
      <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
        {/* Mobile menu toggle hamburger */}
        <button 
          type="button"
          onClick={onOpenMobileMenu}
          className="min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 flex items-center justify-center p-2 -ml-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg lg:hidden transition-colors shrink-0"
          aria-label="Open navigation menu"
          title="Open Menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        {location.pathname !== '/' && (
          <button 
            type="button"
            onClick={() => navigate(-1)}
            className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-8 px-2.5 border border-slate-200 bg-white hover:bg-slate-50 rounded-lg transition-colors group flex items-center justify-center gap-1.5 shrink-0"
            title="Go Back"
            aria-label="Go back"
          >
            <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-500 group-hover:text-slate-900 transition-transform group-hover:-translate-x-0.5" />
            <span className="text-xs font-medium text-slate-600 group-hover:text-slate-900 hidden sm:inline">Back</span>
          </button>
        )}
        
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <BrandLogo area="nav" size="xs" className="lg:hidden shrink-0" />
          <div className="flex items-center gap-2 min-w-0">
            <span className="hidden sm:inline text-xs font-medium text-slate-400 truncate">
              {branding.appName}
            </span>
            <span className="hidden sm:inline text-slate-300 text-xs">/</span>
            <h2 className="text-sm font-semibold text-slate-900 truncate">
              {currentPageLabel}
            </h2>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
        <div className="relative">
          <button 
            type="button"
            onClick={() => setShowNotifications(!showNotifications)}
            aria-label="Notifications"
            aria-expanded={showNotifications}
            className="min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 flex items-center justify-center p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors relative"
            title="Notifications"
          >
            <Bell className="w-[18px] h-[18px]" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 lg:top-1 lg:right-1 min-w-[16px] h-4 px-1 bg-destructive text-destructive-foreground text-[10px] font-semibold rounded-full flex items-center justify-center border-2 border-white tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>

          {showNotifications && (
            <>
              <div 
                className="fixed inset-0 z-40 max-sm:bg-slate-950/25" 
                onClick={() => setShowNotifications(false)}
              />
              <div className="sm:absolute sm:right-0 sm:mt-2 sm:w-80 max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:w-auto bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/80">
                  <h3 className="font-semibold text-sm text-slate-900">Notifications</h3>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button 
                        type="button"
                        disabled={markingAllRead}
                        onClick={markAllAsRead}
                        className="text-xs text-primary hover:underline font-medium disabled:opacity-50 disabled:cursor-not-allowed py-1"
                      >
                        {markingAllRead ? 'Marking...' : 'Mark all as read'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      aria-label="Close notifications"
                      className="sm:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="max-h-[65dvh] sm:max-h-96 overflow-y-auto touch-scroll">
                  {notifications.length > 0 ? (
                    <div className="divide-y divide-slate-100">
                      {notifications.map((n) => (
                        <button
                          type="button"
                          key={n.id} 
                          className="w-full text-left p-3.5 min-h-[44px] hover:bg-slate-50 transition-colors cursor-pointer flex gap-3 bg-primary/5"
                          onClick={() => handleNotificationClick(n)}
                        >
                          <div className={cn(
                            "w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border",
                            n.type === 'success' ? "bg-emerald-50 text-emerald-600 border-emerald-200" :
                            n.type === 'warning' ? "bg-amber-50 text-amber-600 border-amber-200" :
                            "bg-sky-50 text-sky-600 border-sky-200"
                          )}>
                            {n.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> :
                             n.type === 'warning' ? <AlertCircle className="w-4 h-4" /> :
                             <Info className="w-4 h-4" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-slate-900 font-semibold break-words">{n.title}</p>
                            <p className="text-xs text-slate-500 line-clamp-2 mt-0.5 break-words">{n.message}</p>
                            <p className="text-[11px] text-slate-400 mt-1 tabular-nums">{formatDate(n.createdAt)}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="p-8 text-center">
                      <Bell className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                      <p className="text-sm font-medium text-slate-600">No new notifications</p>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 pl-1.5 sm:pl-2 border-l border-slate-200">
          <div
            className="w-8 h-8 md:w-7 md:h-7 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0"
            title={user?.displayName || 'User'}
          >
            {user?.displayName ? user.displayName.charAt(0).toUpperCase() : <UserIcon className="w-3.5 h-3.5" />}
          </div>
          <span className="hidden md:inline text-xs font-medium text-slate-700 max-w-[140px] truncate">{user?.displayName}</span>
        </div>

        <button 
          type="button"
          onClick={logout}
          className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          title="Logout"
          aria-label="Logout"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden sm:inline">Logout</span>
        </button>
      </div>
    </header>
  );
};

const ProtectedRoute = ({
  children,
  requiredPermissions,
  fallbackPath
}: {
  children: React.ReactNode;
  requiredPermissions?: Permission[];
  fallbackPath?: string;
}) => {
  const { user, loading, hasPermission } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-dvh bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-slate-200 border-t-primary rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-500">Loading workspace...</p>
        </div>
      </div>
    );
  }
  if (!user) {
    return <Login />;
  }

  if (requiredPermissions && requiredPermissions.length > 0) {
    const allowed = requiredPermissions.some((perm) => hasPermission(perm));
    if (!allowed) {
      if (fallbackPath) {
        return <Navigate to={fallbackPath} replace />;
      }
      return (
        <div className="max-w-md mx-auto mt-16 p-8 bg-card border border-slate-200 rounded-xl shadow-xs text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
            <p className="text-sm text-slate-500">
              You do not have permission to access this module. Please contact your system administrator if you believe this is an error.
            </p>
          </div>
          <Link
            to="/my-assessments"
            className="inline-flex items-center justify-center px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            Go to My Assessments
          </Link>
        </div>
      );
    }
  }

  return <>{children}</>;
};

const MainLayout = ({ children }: { children: React.ReactNode }) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const location = useLocation();

  // Close mobile drawer automatically when route changes
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  // Listen for browser PWA install prompt (Android Chrome / Chromium)
  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const handleInstalled = () => setDeferredInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!deferredInstallPrompt) return;
    try {
      await deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
    } catch {
      // ignore
    } finally {
      setDeferredInstallPrompt(null);
      setIsMobileMenuOpen(false);
    }
  };

  // Keep focused mobile form controls cleanly visible above virtual keyboard
  useEffect(() => {
    const handleFocusIn = (e: FocusEvent) => {
      if (window.innerWidth >= 1024) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        window.setTimeout(() => {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 280);
      }
    };
    document.addEventListener('focusin', handleFocusIn);
    return () => document.removeEventListener('focusin', handleFocusIn);
  }, []);

  // Lock background scrolling on mobile while drawer is active
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileMenuOpen]);

  return (
    <div className="flex h-dvh bg-slate-50 text-slate-900 overflow-hidden">
      {/* Desktop Sidebar: Always visible on large screens (lg:) */}
      <aside className="hidden lg:flex flex-col w-64 h-dvh border-r border-slate-200 bg-card text-card-foreground shrink-0">
        <SidebarContent />
      </aside>

      {/* Mobile Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-label="Close navigation menu backdrop"
        />
      )}

      {/* Mobile Slide-in Drawer */}
      <div 
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] h-dvh pt-safe bg-card text-card-foreground shadow-xl flex flex-col border-r border-slate-200 lg:hidden transition-transform duration-200 ease-out",
          isMobileMenuOpen ? "translate-x-0" : "-translate-x-full pointer-events-none"
        )}
      >
        <SidebarContent
          onClose={() => setIsMobileMenuOpen(false)}
          canInstallPwa={Boolean(deferredInstallPrompt)}
          onInstallPwa={handleInstallPwa}
        />
      </div>

      {/* Main Content: Takes 100% full screen width on mobile! */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header onOpenMobileMenu={() => setIsMobileMenuOpen(true)} />
        <main className="flex-1 overflow-y-auto overflow-x-clip touch-scroll p-3.5 sm:p-6 lg:p-8 pb-safe">
          {children}
        </main>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <>
      <Toaster position="top-right" richColors />
      <Router>
        <Suspense fallback={<RouteLoader />}>
          <Routes>
            {/* Public Assessment Link - Now Protected to ensure identity */}
            <Route path="/portal/:assignmentId" element={
              <ProtectedRoute>
                <AssessmentPortal />
              </ProtectedRoute>
            } />
            
            {/* Protected Routes */}
            <Route path="/*" element={
              <ProtectedRoute>
                <MainLayout>
                  <Suspense fallback={<RouteLoader />}>
                    <Routes>
                      <Route path="/" element={<ProtectedRoute requiredPermissions={['view_dashboard']} fallbackPath="/my-assessments"><Dashboard /></ProtectedRoute>} />
                      <Route path="/my-assessments" element={<MyAssessments />} />
                      <Route path="/templates" element={<ProtectedRoute requiredPermissions={['manage_templates']}><TemplateList /></ProtectedRoute>} />
                      <Route path="/templates/department/:departmentId" element={<ProtectedRoute requiredPermissions={['manage_templates']}><TemplateList /></ProtectedRoute>} />
                      <Route path="/templates/new" element={<ProtectedRoute requiredPermissions={['manage_templates']}><TemplateEditor /></ProtectedRoute>} />
                      <Route path="/templates/edit/:id" element={<ProtectedRoute requiredPermissions={['manage_templates']}><TemplateEditor /></ProtectedRoute>} />
                      <Route path="/assignments" element={<ProtectedRoute requiredPermissions={['manage_assignments']}><AssignmentList /></ProtectedRoute>} />
                      <Route path="/assignments/new" element={<ProtectedRoute requiredPermissions={['manage_assignments']}><AssignmentForm /></ProtectedRoute>} />
                      <Route path="/submissions" element={<ProtectedRoute requiredPermissions={['evaluate_submissions', 'view_reports']}><SubmissionList /></ProtectedRoute>} />
                      <Route path="/evaluate/:submissionId" element={<ProtectedRoute requiredPermissions={['evaluate_submissions', 'view_reports']}><EvaluationForm /></ProtectedRoute>} />
                      <Route path="/users" element={<ProtectedRoute requiredPermissions={['manage_users']}><UserManagement /></ProtectedRoute>} />
                      <Route path="/roles" element={<ProtectedRoute requiredPermissions={['manage_users']}><RoleManagement /></ProtectedRoute>} />
                      <Route path="/departments" element={<ProtectedRoute requiredPermissions={['manage_departments']}><DepartmentManagement /></ProtectedRoute>} />
                      <Route path="/branding" element={<ProtectedRoute requiredPermissions={['manage_branding']}><BrandingSettings /></ProtectedRoute>} />
                      <Route path="/audit-logs" element={<ProtectedRoute requiredPermissions={['view_audit_logs']}><AuditLogs /></ProtectedRoute>} />
                      <Route path="/reports" element={<ProtectedRoute requiredPermissions={['view_reports']}><Reports /></ProtectedRoute>} />
                      <Route path="/training-registers" element={<TrainingRegisterList />} />
                      <Route path="/training-registers/new" element={<ProtectedRoute requiredPermissions={['manage_training_registers']}><TrainingRegisterDetail /></ProtectedRoute>} />
                      <Route path="/training-registers/:id" element={<TrainingRegisterDetail />} />
                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                  </Suspense>
                </MainLayout>
              </ProtectedRoute>
            } />
          </Routes>
        </Suspense>
      </Router>
    </>
  );
}
