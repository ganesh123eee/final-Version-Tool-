import React, { useState, useEffect, useMemo } from 'react';
import { Search, Filter, Download, UserPlus, Mail, Shield, Trash2, Edit2, X, AlertCircle, Plus, Send, Key } from 'lucide-react';
import { toast } from 'sonner';
import { firestoreService } from '../services/firestoreService';
import { User, Department, UserRole, RoleDefinition } from '../types';
import { cn, formatDateTime } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { PaginationBar } from '../components/PaginationBar';
import { startPerfTimer } from '../utils/perfMonitor';

export default function UserManagement() {
  const { user: currentUser, hasPermission, isAdmin, branding } = useAuth();
  const canManageUsers = hasPermission('manage_users');
  const canManageDepts = hasPermission('manage_departments');
  const portalName = branding?.companyName || 'SyMetric Systems';
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebouncedValue(searchTerm, 300);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [deleteConfirmUid, setDeleteConfirmUid] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeptModalOpen, setIsDeptModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [newUser, setNewUser] = useState({
    displayName: '',
    employeeId: '',
    email: '',
    password: '',
    roles: ['employee'] as UserRole[],
    departmentId: '',
    designation: '',
    status: 'active' as User['status']
  });
  const [newDept, setNewDept] = useState({
    name: '',
    description: ''
  });

  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [verificationCode, setVerificationCode] = useState<string | null>(null);
  const [enteredCode, setEnteredCode] = useState('');
  const [isVerifyingDelete, setIsVerifyingDelete] = useState(false);
  const [resetPasswordUser, setResetPasswordUser] = useState<User | null>(null);
  const [resetPasswordMode, setResetPasswordMode] = useState<'auto' | 'manual'>('auto');
  const [manualPassword, setManualPassword] = useState('');

  const generateVerificationCode = () => {
    return Math.floor(100000 + Math.random() * 900000).toString();
  };

  const initiateDeleteUser = async (uid: string) => {
    if (!canManageUsers) {
      toast.error('Access Denied: You do not have permission to delete users.');
      return;
    }
    if (uid === currentUser?.uid) {
      toast.error('You cannot delete your own account while signed in.');
      return;
    }
    const targetUser = users.find(u => u.uid === uid);
    const targetIsSuperAdmin = Boolean(targetUser?.roles?.includes('super_admin') || targetUser?.role === 'super_admin');
    if (targetIsSuperAdmin && !isAdmin) {
      toast.error('Access Denied: Only a Super Admin can delete another Super Admin account.');
      return;
    }

    const code = generateVerificationCode();
    setVerificationCode(code);
    setIsVerifyingDelete(true);
    setDeleteConfirmUid(uid);
    setEnteredCode('');
    
    const toastId = toast.loading('Sending verification code to super admin...');
    
    try {
      let superAdminEmail = '';
      if (isAdmin && currentUser?.email) {
        superAdminEmail = currentUser.email;
      } else {
        const superAdmin = users.find(u => 
          (u.roles?.includes('super_admin') || u.role === 'super_admin') && 
          u.status === 'active'
        );
        superAdminEmail = superAdmin?.email || '';
      }

      if (!superAdminEmail) {
        toast.error('No active Super Admin email found to receive the deletion verification code.', { id: toastId });
        return;
      }
      
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: superAdminEmail,
          subject: `${portalName} - User Deletion Verification Code`,
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
              <h2 style="color: #2563eb;">User Deletion Verification</h2>
              <p>A user deletion has been initiated for <strong>${targetUser?.displayName || uid}</strong> in the ${portalName} portal.</p>
              <p>Please use the following verification code to authorize this action:</p>
              <div style="background-color: #f8fafc; padding: 20px; border-radius: 8px; text-align: center; margin: 20px 0; border: 1px solid #e2e8f0;">
                <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #0f172a;">${code}</span>
              </div>
              <p style="font-size: 14px; color: #64748b;">If you did not initiate this action, please ignore this email.</p>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
              <p style="font-size: 12px; color: #94a3b8; text-align: center;">${portalName} Security System</p>
            </div>
          `
        }),
      });
      
      const result = await response.json();
      if (result.status === 'ok') {
        toast.success(`Verification code sent to super admin (${superAdminEmail}).`, { id: toastId });
      } else {
        toast.error(result.message || 'Failed to send verification code.', { id: toastId });
      }
    } catch (err) {
      console.error('Error sending verification code:', err);
      toast.error('Failed to send verification code.', { id: toastId });
    }
  };

  const loadData = async () => {
    const endPerf = startPerfTimer('page', 'UserManagement');
    setLoading(true);
    try {
      const [u, d, r] = await Promise.all([
        firestoreService.getCollection<User>('users'),
        firestoreService.getCollection<Department>('departments'),
        firestoreService.getCollection<RoleDefinition>('roles')
      ]);
      setUsers(u);
      setDepartments(d);
      setAvailableRoles(r);
      endPerf({ users: u.length, departments: d.length });
    } catch (err) {
      console.error('Error loading data:', err);
      endPerf({ error: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageUsers) {
      toast.error('Access Denied: You do not have permission to create or update users.');
      return;
    }
    if (!newUser.email || !newUser.displayName) return;

    const rolesToSave: UserRole[] = newUser.roles && newUser.roles.length > 0 ? newUser.roles : ['employee'];
    const editingIsSuperAdmin = Boolean(editingUser?.roles?.includes('super_admin') || editingUser?.role === 'super_admin');
    if ((rolesToSave.includes('super_admin') || editingIsSuperAdmin) && !isAdmin) {
      toast.error('Access Denied: Only a Super Admin can assign or modify Super Admin accounts.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const userData = {
        ...newUser,
        employeeId: newUser.employeeId?.trim() || '',
        roles: rolesToSave
      };

      if (editingUser) {
        await firestoreService.updateDocument('users', editingUser.uid, userData);
        await firestoreService.logActivity('Updated User', 'User Management', { 
          userId: editingUser.uid, 
          userName: newUser.displayName,
          roles: userData.roles 
        }, currentUser?.uid, currentUser?.email, {
          entityType: 'system',
          entityId: editingUser.uid,
          entityTitle: newUser.displayName
        });
      } else {
        // Create user in Firestore
        await firestoreService.createDocument('users', {
          ...userData,
          uid: newUser.email, // Use email as ID for Firestore-only auth
        }, newUser.email);
        
        await firestoreService.logActivity('Created User', 'User Management', { 
          userName: newUser.displayName,
          email: newUser.email,
          roles: userData.roles 
        }, currentUser?.uid, currentUser?.email, {
          entityType: 'system',
          entityId: newUser.email,
          entityTitle: newUser.displayName
        });

        // Send welcome email with credentials
        try {
          const response = await fetch('/api/send-email', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              to: newUser.email,
              subject: `Welcome to ${portalName} - Your Account Credentials`,
              background: true,
              html: `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 40px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff; color: #1e293b;">
                  <div style="text-align: center; margin-bottom: 30px;">
                    <h1 style="color: #2563eb; margin: 0; font-size: 28px; letter-spacing: -0.025em;">${portalName}</h1>
                    <p style="color: #64748b; margin-top: 5px;">Enterprise Assessment Portal</p>
                  </div>
                  
                  <h2 style="font-size: 20px; margin-bottom: 16px;">Welcome, ${newUser.displayName}!</h2>
                  <p style="line-height: 1.6; margin-bottom: 24px;">An account has been created for you on the ${portalName} portal. You can now log in to access your assigned assessments and track your progress.</p>
                  
                  <div style="background-color: #f8fafc; padding: 24px; border-radius: 12px; margin: 24px 0; border: 1px solid #e2e8f0;">
                    <h3 style="margin-top: 0; font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-bottom: 16px;">Your Login Credentials</h3>
                    <div style="margin-bottom: 12px;">
                      <span style="color: #64748b; font-size: 13px;">Username / Email:</span><br/>
                      <strong style="font-size: 16px; color: #0f172a;">${newUser.email}</strong>
                    </div>
                    ${newUser.employeeId ? `
                    <div style="margin-bottom: 12px;">
                      <span style="color: #64748b; font-size: 13px;">Employee ID:</span><br/>
                      <strong style="font-size: 16px; color: #0f172a;">${newUser.employeeId}</strong>
                    </div>
                    ` : ''}
                    <div>
                      <span style="color: #64748b; font-size: 13px;">Password:</span><br/>
                      <strong style="font-size: 16px; color: #0f172a; font-family: monospace;">${newUser.password}</strong>
                    </div>
                  </div>
                  
                  <div style="text-align: center; margin: 32px 0;">
                    <a href="${window.location.origin}" style="display: inline-block; background-color: #2563eb; color: #ffffff; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 16px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.2);">Login to Portal</a>
                  </div>
                  
                  <p style="font-size: 14px; color: #64748b; line-height: 1.6;">For security reasons, we recommend that you do not share these credentials with anyone.</p>
                  
                  <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 32px 0;" />
                  <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0;">&copy; ${new Date().getFullYear()} ${portalName}. All rights reserved.</p>
                </div>
              `
            }),
          });
          
          const result = await response.json();
          if (result.status === 'warning') {
            toast.warning(result.message);
          } else {
            toast.success(`Welcome email sent to ${newUser.email}`);
          }
        } catch (emailErr) {
          console.error('Failed to send welcome email:', emailErr);
          toast.warning('User created, but welcome email failed to send.');
        }
      }
      
      setIsModalOpen(false);
      setEditingUser(null);
      setNewUser({
        email: '',
        displayName: '',
        employeeId: '',
        password: '',
        roles: ['employee'],
        departmentId: '',
        designation: '',
        status: 'active'
      });
      loadData();
    } catch (err: any) {
      console.error('Error saving user:', err);
      setError(err.message || 'Failed to save user. Please check your permissions.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteUser = async (uid: string) => {
    if (!canManageUsers) {
      toast.error('Access Denied: You do not have permission to delete users.');
      return;
    }
    if (uid === currentUser?.uid) {
      toast.error('You cannot delete your own account.');
      return;
    }
    const targetUser = users.find(u => u.uid === uid);
    const targetIsSuperAdmin = Boolean(targetUser?.roles?.includes('super_admin') || targetUser?.role === 'super_admin');
    if (targetIsSuperAdmin && !isAdmin) {
      toast.error('Access Denied: Only a Super Admin can delete a Super Admin account.');
      return;
    }
    if (enteredCode !== verificationCode) {
      toast.error('Invalid verification code. Please check the code sent to the super admin.');
      return;
    }

    setIsSubmitting(true);
    try {
      await firestoreService.deleteDocument('users', uid);
      await firestoreService.logActivity('Deleted User', 'User Management', { userId: uid, userName: targetUser?.displayName }, currentUser?.uid, currentUser?.email, {
        entityType: 'system',
        entityId: uid,
        entityTitle: targetUser?.displayName || uid
      });
      setDeleteConfirmUid(null);
      setIsVerifyingDelete(false);
      setVerificationCode(null);
      setEnteredCode('');
      loadData();
      toast.success('User deleted successfully.');
    } catch (err) {
      console.error('Error deleting user:', err);
      toast.error('Failed to delete user.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageUsers && !canManageDepts) {
      toast.error('Access Denied: You do not have permission to add departments.');
      return;
    }
    if (!newDept.name) return;
    setIsSubmitting(true);
    try {
      const deptId = await firestoreService.createDocument('departments', newDept);
      await firestoreService.logActivity('Created Department', 'User Management', { departmentName: newDept.name }, currentUser?.uid, currentUser?.email, {
        entityType: 'system',
        entityId: deptId,
        entityTitle: newDept.name
      });
      setIsDeptModalOpen(false);
      setNewDept({ name: '', description: '' });
      toast.success('Department created');
      loadData();
    } catch (err) {
      console.error('Error adding department:', err);
      toast.error('Failed to create department');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendTestEmail = async (email: string) => {
    if (!canManageUsers) {
      toast.error('Access Denied: You do not have permission to send test emails.');
      return;
    }
    if (!email) {
      toast.error('This user does not have an email address.');
      return;
    }
    
    const toastId = toast.loading(`Sending test email to ${email}...`);
    try {
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: email,
          subject: `${portalName} SMTP Test`,
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
              <h1 style="color: #2563eb;">SMTP Configuration Success!</h1>
              <p>This is a test email from your ${portalName} instance.</p>
              <p>If you are seeing this, your SMTP settings are correctly configured in the Secrets panel.</p>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
              <p style="font-size: 12px; color: #64748b;">Sent at: ${formatDateTime(new Date())}</p>
            </div>
          `
        }),
      });
      
      const result = await response.json();
      if (result.status === 'ok') {
        toast.success('Test email sent successfully!', { id: toastId });
        await firestoreService.logActivity('Sent Test Email', 'User Management', { recipient: email }, currentUser?.uid, currentUser?.email);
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

  const handleResetPassword = async (user: User, customPassword?: string) => {
    if (!canManageUsers) {
      toast.error('Access Denied: You do not have permission to reset passwords.');
      return;
    }
    const targetIsSuperAdmin = Boolean(user.roles?.includes('super_admin') || user.role === 'super_admin');
    if (targetIsSuperAdmin && !isAdmin) {
      toast.error('Access Denied: Only a Super Admin can reset another Super Admin password.');
      return;
    }
    if (!user.email) {
      toast.error('This user does not have an email address.');
      return;
    }

    const newPassword = customPassword || Math.random().toString(36).slice(-8);
    const toastId = toast.loading(`Resetting password for ${user.displayName}...`);

    try {
      // Update password in Firestore
      await firestoreService.updateDocument('users', user.uid, { password: newPassword });
      
      // Log activity
      await firestoreService.logActivity('Reset Password', 'User Management', { 
        userId: user.uid, 
        userName: user.displayName,
        mode: customPassword ? 'manual' : 'auto'
      }, currentUser?.uid, currentUser?.email, {
        entityType: 'system',
        entityId: user.uid,
        entityTitle: user.displayName
      });

      // Send email with new password
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: user.email,
          subject: `${portalName} - Your Password has been Updated`,
          background: true,
          html: `
            <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 40px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff; color: #1e293b;">
              <div style="text-align: center; margin-bottom: 30px;">
                <h1 style="color: #2563eb; margin: 0; font-size: 28px; letter-spacing: -0.025em;">${portalName}</h1>
                <p style="color: #64748b; margin-top: 5px;">Enterprise Assessment Portal</p>
              </div>
              
              <h2 style="font-size: 20px; margin-bottom: 16px;">Password Updated Successfully</h2>
              <p style="line-height: 1.6; margin-bottom: 24px;">Hello ${user.displayName}, your password for the ${portalName} portal has been updated by an administrator.</p>
              
              <div style="background-color: #f8fafc; padding: 24px; border-radius: 12px; margin: 24px 0; border: 1px solid #e2e8f0;">
                <h3 style="margin-top: 0; font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-bottom: 16px;">Login Credentials</h3>
                <div style="margin-bottom: 12px;">
                  <span style="color: #64748b; font-size: 13px;">Username / Email:</span><br/>
                  <strong style="font-size: 16px; color: #0f172a;">${user.email}</strong>
                </div>
                <div>
                  <span style="color: #64748b; font-size: 13px;">New Password:</span><br/>
                  <strong style="font-size: 16px; color: #0f172a; font-family: monospace;">${newPassword}</strong>
                </div>
              </div>
              
              <div style="text-align: center; margin: 32px 0;">
                <a href="${window.location.origin}" style="display: inline-block; background-color: #2563eb; color: #ffffff; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 16px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.2);">Login to Portal</a>
              </div>
              
              <p style="font-size: 14px; color: #64748b; line-height: 1.6;">We recommend changing this password after your first login for better security.</p>
              
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 32px 0;" />
              <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0;">&copy; ${new Date().getFullYear()} ${portalName}. All rights reserved.</p>
            </div>
          `
        }),
      });

      const result = await response.json();
      if (result.status === 'ok' || result.status === 'accepted') {
        toast.success(`Password reset successfully. New password sent to ${user.email}`, { id: toastId });
        setResetPasswordUser(null);
        setManualPassword('');
        loadData();
      } else {
        toast.warning(`Password updated in system, but email failed to send: ${result.error || 'Unknown error'}`, { id: toastId, duration: 6000 });
        setResetPasswordUser(null);
        setManualPassword('');
        loadData();
      }
    } catch (err: any) {
      console.error('Error resetting password:', err);
      toast.error('Failed to reset password. Please try again.', { id: toastId });
    }
  };

  const departmentsById = useMemo(
    () => new Map(departments.map((d) => [d.id, d])),
    [departments]
  );

  const rolesById = useMemo(
    () => new Map(availableRoles.map((r) => [r.id, r])),
    [availableRoles]
  );

  const filteredUsers = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.employeeId && u.employeeId.toLowerCase().includes(q))
    );
  }, [users, debouncedSearch]);

  const paginatedUsers = useMemo(() => {
    const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredUsers.slice(start, start + pageSize);
  }, [filteredUsers, currentPage, pageSize]);

  if (!canManageUsers) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs max-w-lg mx-auto my-12 p-8 text-center space-y-3">
        <div className="w-12 h-12 bg-rose-50 text-rose-600 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
          <Shield className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
        <p className="text-sm text-slate-500">
          You do not have permission to view or manage user accounts. Contact your administrator for access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">User Management</h1>
          <p className="text-sm text-slate-500 mt-1">Manage employee roles, departments, and access levels.</p>
        </div>
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          {(canManageUsers || canManageDepts) && (
            <button 
              type="button"
              onClick={() => setIsDeptModalOpen(true)}
              className="min-h-[44px] sm:min-h-0 h-11 sm:h-10 flex items-center justify-center gap-2 px-4 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add Department</span>
            </button>
          )}
          {canManageUsers && (
            <button 
              type="button"
              onClick={() => {
                setEditingUser(null);
                setNewUser({
                  email: '',
                  displayName: '',
                  employeeId: '',
                  password: '',
                  roles: ['employee'],
                  departmentId: '',
                  designation: '',
                  status: 'active'
                });
                setIsModalOpen(true);
              }}
              className="min-h-[44px] sm:min-h-0 h-11 sm:h-10 flex items-center justify-center gap-2 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add User</span>
            </button>
          )}
        </div>
      </div>

      {/* Add/Edit User Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] sm:max-h-[90vh] flex flex-col">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between shrink-0">
              <h2 id="user-modal-title" className="text-lg font-semibold text-slate-900">{editingUser ? 'Edit User' : 'Add New User'}</h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setIsModalOpen(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddUser} className="p-4 sm:p-6 space-y-4 overflow-y-auto pb-safe">
              {error && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-sm rounded-lg flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="user-display-name" className="text-sm font-medium text-slate-700">Full Name <span className="text-rose-600">*</span></label>
                  <input 
                    id="user-display-name"
                    type="text" 
                    required
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    value={newUser.displayName}
                    onChange={(e) => setNewUser({...newUser, displayName: e.target.value})}
                    placeholder="e.g. John Doe"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="user-employee-id" className="text-sm font-medium text-slate-700">Employee ID</label>
                  <input 
                    id="user-employee-id"
                    type="text" 
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 font-mono"
                    value={newUser.employeeId}
                    onChange={(e) => setNewUser({...newUser, employeeId: e.target.value})}
                    placeholder="e.g. EMP-001 or SYM-102"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="user-email" className="text-sm font-medium text-slate-700">Email Address</label>
                <input 
                  id="user-email"
                  type="email" 
                  required
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  value={newUser.email}
                  onChange={(e) => setNewUser({...newUser, email: e.target.value})}
                  placeholder="e.g. john@company.com"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="user-password" className="text-sm font-medium text-slate-700">Login Password</label>
                  <button 
                    type="button"
                    onClick={() => {
                      const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*';
                      let pass = '';
                      for (let i = 0; i < 10; i++) {
                        pass += chars.charAt(Math.floor(Math.random() * chars.length));
                      }
                      setNewUser({...newUser, password: pass});
                    }}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Generate Random
                  </button>
                </div>
                <input 
                  id="user-password"
                  type="text" 
                  required={!editingUser}
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 font-mono"
                  value={newUser.password || ''}
                  onChange={(e) => setNewUser({...newUser, password: e.target.value})}
                  placeholder="Set a password for the user"
                />
                <p className="text-xs text-slate-500">
                  This password will be sent to the user via email.
                </p>
              </div>
              <div className="space-y-2">
                <label htmlFor="user-role-select" className="text-sm font-medium text-slate-700">Roles</label>
                <div className="flex flex-wrap gap-1.5">
                  {(newUser.roles || []).map(roleId => {
                    const roleLabel = availableRoles.find(r => r.id === roleId)?.name || roleId;
                    return (
                      <div key={roleId} className="flex items-center gap-1 bg-blue-50 text-blue-700 px-2.5 py-0.5 rounded-full text-xs font-medium border border-blue-200">
                        <span>{roleLabel}</span>
                        <button 
                          type="button"
                          aria-label={`Remove role ${roleLabel}`}
                          onClick={() => setNewUser({ ...newUser, roles: (newUser.roles || []).filter(r => r !== roleId) })}
                          className="hover:text-rose-600 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <select 
                  id="user-role-select"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  value=""
                  onChange={(e) => {
                    const roleId = e.target.value as UserRole;
                    if (roleId && !newUser.roles?.includes(roleId)) {
                      setNewUser({ ...newUser, roles: [...(newUser.roles || []), roleId] });
                    }
                  }}
                >
                  <option value="">Add a role...</option>
                  {availableRoles
                    .filter(r => !newUser.roles?.includes(r.id as UserRole) && (r.id !== 'super_admin' || isAdmin))
                    .map(role => (
                      <option key={role.id} value={role.id}>{role.name}</option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="user-dept-select" className="text-sm font-medium text-slate-700">Department</label>
                  <select 
                    id="user-dept-select"
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    value={newUser.departmentId}
                    onChange={(e) => setNewUser({...newUser, departmentId: e.target.value})}
                  >
                    <option value="">Select Department</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="user-designation" className="text-sm font-medium text-slate-700">Designation</label>
                  <input 
                    id="user-designation"
                    type="text" 
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    value={newUser.designation}
                    onChange={(e) => setNewUser({...newUser, designation: e.target.value})}
                    placeholder="e.g. Senior Engineer"
                  />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex gap-2.5">
                <button 
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>{editingUser ? 'Update Profile' : 'Create Profile'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Department Modal */}
      {isDeptModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-dept-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between shrink-0">
              <h2 id="add-dept-modal-title" className="text-lg font-semibold text-slate-900">Add Department</h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setIsDeptModalOpen(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddDept} className="p-4 sm:p-6 space-y-4 overflow-y-auto">
              <div className="space-y-1.5">
                <label htmlFor="quick-dept-name" className="text-sm font-medium text-slate-700">Department Name</label>
                <input 
                  id="quick-dept-name"
                  type="text" 
                  required
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  value={newDept.name}
                  onChange={(e) => setNewDept({...newDept, name: e.target.value})}
                  placeholder="e.g. Engineering"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="quick-dept-desc" className="text-sm font-medium text-slate-700">Description</label>
                <textarea 
                  id="quick-dept-desc"
                  className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[100px]"
                  value={newDept.description}
                  onChange={(e) => setNewDept({...newDept, description: e.target.value})}
                  placeholder="Brief description of the department..."
                />
              </div>
              <div className="pt-3 border-t border-slate-200 flex gap-2.5">
                <button 
                  type="button"
                  onClick={() => setIsDeptModalOpen(false)}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isSubmitting ? (
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <span>Create Department</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/60 flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input 
              type="text"
              aria-label="Search users"
              placeholder="Search by name, email or employee ID..."
              className="w-full h-11 sm:h-10 pl-9 pr-4 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <button
            type="button"
            aria-label="Filter users"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 h-11 w-11 sm:h-10 sm:w-10 inline-flex items-center justify-center bg-white border border-slate-200 rounded-lg text-slate-500 hover:bg-slate-50 transition-colors shrink-0"
          >
            <Filter className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Stacked Cards (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {loading && users.length === 0 ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="p-4 space-y-3 animate-pulse">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 bg-slate-200 rounded-full shrink-0" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-4 w-36 bg-slate-200 rounded" />
                    <div className="h-3 w-44 bg-slate-100 rounded" />
                  </div>
                </div>
                <div className="h-9 w-full bg-slate-100 rounded-lg" />
              </div>
            ))
          ) : paginatedUsers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No users found.
            </div>
          ) : (
            paginatedUsers.map((user, index) => {
              const rowNum = (currentPage - 1) * pageSize + index + 1;
              const targetIsSuperAdmin = Boolean(user.roles?.includes('super_admin') || user.role === 'super_admin');
              const canModifyTarget = canManageUsers && (!targetIsSuperAdmin || isAdmin);
              const canDeleteTarget = canModifyTarget && user.uid !== currentUser?.uid;
              return (
                <div key={user.uid} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 bg-blue-50 border border-blue-200 rounded-full flex items-center justify-center text-primary font-semibold text-sm shrink-0">
                        {user.displayName.charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-mono text-slate-400 tabular-nums">#{rowNum}</span>
                          <p className="text-sm font-semibold text-slate-900 break-words">{user.displayName}</p>
                        </div>
                        <p className="text-xs text-slate-500 break-all mt-0.5">{user.email}</p>
                      </div>
                    </div>
                    <span className={cn(
                      "inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium uppercase tracking-wider shrink-0",
                      user.status === 'active'
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-700 border-slate-200"
                    )}>
                      {user.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                    {user.employeeId && (
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium border border-blue-200">
                        {user.employeeId}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                      {departmentsById.get(user.departmentId || '')?.name || 'Unassigned'}
                    </span>
                    {(user.roles || (user.role ? [user.role] : [])).map((roleId) => {
                      const roleDef = rolesById.get(roleId);
                      return (
                        <span key={roleId} className="inline-flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-700">
                          <Shield className={cn(
                            "w-3 h-3",
                            roleId === 'super_admin' ? "text-rose-500" : 
                            roleId === 'hr_admin' ? "text-blue-500" : 
                            roleId === 'quality_management' ? "text-emerald-500" : "text-slate-400"
                          )} />
                          {roleDef?.name || roleId.replace('_', ' ')}
                        </span>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button 
                      type="button"
                      onClick={() => handleSendTestEmail(user.email)}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-lg text-slate-600 hover:text-blue-600 transition-colors"
                      title="Send Test Email"
                      aria-label={`Send test email to ${user.displayName}`}
                    >
                      <Send className="w-4 h-4" />
                    </button>
                    {canModifyTarget && (
                      <button 
                        type="button"
                        onClick={() => {
                          setResetPasswordUser(user);
                          setResetPasswordMode('auto');
                          setManualPassword('');
                        }}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center bg-slate-50 hover:bg-amber-50 border border-slate-200 rounded-lg text-slate-600 hover:text-amber-600 transition-colors"
                        title="Reset Password"
                        aria-label={`Reset password for ${user.displayName}`}
                      >
                        <Key className="w-4 h-4" />
                      </button>
                    )}
                    {canModifyTarget && (
                      <button 
                        type="button"
                        onClick={() => {
                          setEditingUser(user);
                          setNewUser({
                            email: user.email,
                            displayName: user.displayName,
                            employeeId: user.employeeId || '',
                            password: user.password || '',
                            roles: user.roles || (user.role ? [user.role] : ['employee']),
                            departmentId: user.departmentId || '',
                            designation: user.designation || '',
                            status: user.status
                          });
                          setIsModalOpen(true);
                        }}
                        className="min-h-[44px] px-3 inline-flex items-center justify-center gap-1.5 bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:text-primary transition-colors"
                        title="Edit User"
                        aria-label={`Edit ${user.displayName}`}
                      >
                        <Edit2 className="w-4 h-4" />
                        <span>Edit</span>
                      </button>
                    )}
                    {canDeleteTarget && (
                      <button 
                        type="button"
                        onClick={() => initiateDeleteUser(user.uid)}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg text-rose-600 transition-colors"
                        title="Delete User"
                        aria-label={`Delete ${user.displayName}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table (md+) */}
        <div className="hidden md:block overflow-x-auto max-h-[68vh]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200">
              <tr className="text-slate-500 text-xs uppercase tracking-wider">
                <th className="px-6 py-3.5 font-semibold text-center w-16">S.No</th>
                <th className="px-6 py-3.5 font-semibold">Employee</th>
                <th className="px-6 py-3.5 font-semibold">Role</th>
                <th className="px-6 py-3.5 font-semibold">Department</th>
                <th className="px-6 py-3.5 font-semibold">Status</th>
                <th className="px-6 py-3.5 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && users.length === 0 ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="px-6 py-4"><div className="h-4 w-6 mx-auto bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="flex items-center gap-3"><div className="w-9 h-9 bg-slate-200 rounded-full" /><div className="space-y-1.5"><div className="h-4 w-36 bg-slate-200 rounded" /><div className="h-3 w-44 bg-slate-100 rounded" /></div></div></td>
                    <td className="px-6 py-4"><div className="h-5 w-24 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-4 w-28 bg-slate-200 rounded" /></td>
                    <td className="px-6 py-4"><div className="h-5 w-16 bg-slate-200 rounded-full" /></td>
                    <td className="px-6 py-4"><div className="h-7 w-24 bg-slate-200 rounded" /></td>
                  </tr>
                ))
              ) : (
                paginatedUsers.map((user, index) => {
                  const rowNum = (currentPage - 1) * pageSize + index + 1;
                  return (
                <tr key={user.uid} className="hover:bg-slate-50/80 transition-colors group">
                  <td className="px-6 py-4 text-sm font-medium text-slate-500 text-center tabular-nums">
                    {rowNum}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 bg-blue-50 border border-blue-200 rounded-full flex items-center justify-center text-primary font-semibold text-sm shrink-0">
                        {user.displayName.charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-slate-900">{user.displayName}</p>
                          {user.employeeId && (
                            <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium border border-blue-200">
                              {user.employeeId}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{user.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap gap-1.5">
                      {(user.roles || (user.role ? [user.role] : [])).map((roleId) => {
                        const roleDef = rolesById.get(roleId);
                        return (
                          <div key={roleId} className="flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-200">
                            <Shield className={cn(
                              "w-3 h-3",
                              roleId === 'super_admin' ? "text-rose-500" : 
                              roleId === 'hr_admin' ? "text-blue-500" : 
                              roleId === 'quality_management' ? "text-emerald-500" : "text-slate-400"
                            )} />
                            <span className="text-[11px] font-medium text-slate-700">{roleDef?.name || roleId.replace('_', ' ')}</span>
                          </div>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-600">
                    {departmentsById.get(user.departmentId || '')?.name || 'Unassigned'}
                  </td>
                  <td className="px-6 py-4">
                    <span className={cn(
                      "inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-medium uppercase tracking-wider",
                      user.status === 'active'
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-700 border-slate-200"
                    )}>
                      {user.status}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    {(() => {
                      const targetIsSuperAdmin = Boolean(user.roles?.includes('super_admin') || user.role === 'super_admin');
                      const canModifyTarget = canManageUsers && (!targetIsSuperAdmin || isAdmin);
                      const canDeleteTarget = canModifyTarget && user.uid !== currentUser?.uid;
                      return (
                        <div className="flex items-center gap-1">
                          <button 
                            type="button"
                            onClick={() => handleSendTestEmail(user.email)}
                            className="p-2 hover:bg-blue-50 rounded-lg text-slate-500 hover:text-blue-600 transition-colors"
                            title="Send Test Email"
                            aria-label={`Send test email to ${user.displayName}`}
                          >
                            <Send className="w-4 h-4" />
                          </button>
                          {canModifyTarget && (
                            <button 
                              type="button"
                              onClick={() => {
                                setResetPasswordUser(user);
                                setResetPasswordMode('auto');
                                setManualPassword('');
                              }}
                              className="p-2 hover:bg-amber-50 rounded-lg text-slate-500 hover:text-amber-600 transition-colors"
                              title="Reset Password"
                              aria-label={`Reset password for ${user.displayName}`}
                            >
                              <Key className="w-4 h-4" />
                            </button>
                          )}
                          {canModifyTarget && (
                            <button 
                              type="button"
                              onClick={() => {
                                setEditingUser(user);
                                setNewUser({
                                  email: user.email,
                                  displayName: user.displayName,
                                  employeeId: user.employeeId || '',
                                  password: user.password || '',
                                  roles: user.roles || (user.role ? [user.role] : ['employee']),
                                  departmentId: user.departmentId || '',
                                  designation: user.designation || '',
                                  status: user.status
                                });
                                setIsModalOpen(true);
                              }}
                              className="p-2 hover:bg-blue-50 rounded-lg text-slate-500 hover:text-primary transition-colors"
                              title="Edit User"
                              aria-label={`Edit ${user.displayName}`}
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canDeleteTarget && (
                            <button 
                              type="button"
                              onClick={() => initiateDeleteUser(user.uid)}
                              className="p-2 hover:bg-rose-50 rounded-lg text-slate-500 hover:text-rose-600 transition-colors"
                              title="Delete User"
                              aria-label={`Delete ${user.displayName}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          currentPage={currentPage}
          totalItems={filteredUsers.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
          itemLabel="users"
        />
      </div>

      {/* Delete User Confirmation Modal */}
      {deleteConfirmUid && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-user-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden pb-safe">
            <div className="p-5 sm:p-6 text-center space-y-4">
              <div className="w-12 h-12 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6 text-rose-600" />
              </div>
              <div>
                <h2 id="delete-user-modal-title" className="text-lg font-semibold text-slate-900">Delete User</h2>
                <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                  {isVerifyingDelete 
                    ? "A verification code has been sent to the super admin email. Please enter it below to authorize this deletion."
                    : "Are you sure you want to delete this user? This action cannot be undone."}
                </p>
              </div>

              {isVerifyingDelete && (
                <div className="space-y-2">
                  <label htmlFor="delete-user-code" className="text-sm font-medium text-slate-700 text-left block">Verification Code</label>
                  <input
                    id="delete-user-code"
                    type="text"
                    inputMode="numeric"
                    value={enteredCode}
                    onChange={(e) => setEnteredCode(e.target.value)}
                    placeholder="Enter 6-digit code"
                    className="w-full h-11 px-4 border border-slate-200 rounded-lg text-center text-xl font-mono tracking-[0.5em] text-slate-900 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                    maxLength={6}
                  />
                  <button 
                    type="button"
                    onClick={() => initiateDeleteUser(deleteConfirmUid)}
                    className="text-xs font-medium text-primary hover:underline py-1"
                  >
                    Resend Code
                  </button>
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button 
                  type="button"
                  onClick={() => {
                    setDeleteConfirmUid(null);
                    setIsVerifyingDelete(false);
                    setVerificationCode(null);
                    setEnteredCode('');
                  }}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="button"
                  onClick={() => handleDeleteUser(deleteConfirmUid)}
                  disabled={isVerifyingDelete && enteredCode.length !== 6 || isSubmitting}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-rose-600 text-white rounded-lg text-sm font-medium hover:bg-rose-700 transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? "Deleting..." : "Delete User"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetPasswordUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-password-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden pb-safe">
            <div className="p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-center shrink-0">
                    <Key className="w-5 h-5 text-amber-600" />
                  </div>
                  <div className="min-w-0">
                    <h2 id="reset-password-modal-title" className="text-lg font-semibold text-slate-900">Reset Password</h2>
                    <p className="text-xs text-slate-500 truncate">{resetPasswordUser.displayName}</p>
                  </div>
                </div>
                <button 
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setResetPasswordUser(null)}
                  className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="flex p-1 bg-slate-100 border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    aria-pressed={resetPasswordMode === 'auto'}
                    onClick={() => setResetPasswordMode('auto')}
                    className={cn(
                      "flex-1 min-h-[40px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors",
                      resetPasswordMode === 'auto' ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Auto-Generate
                  </button>
                  <button
                    type="button"
                    aria-pressed={resetPasswordMode === 'manual'}
                    onClick={() => setResetPasswordMode('manual')}
                    className={cn(
                      "flex-1 min-h-[40px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors",
                      resetPasswordMode === 'manual' ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Manual Entry
                  </button>
                </div>

                {resetPasswordMode === 'manual' ? (
                  <div className="space-y-1.5">
                    <label htmlFor="manual-reset-password" className="text-sm font-medium text-slate-700">New Password</label>
                    <input
                      id="manual-reset-password"
                      type="text"
                      value={manualPassword}
                      onChange={(e) => setManualPassword(e.target.value)}
                      placeholder="Enter new password"
                      className="w-full h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none font-mono"
                    />
                  </div>
                ) : (
                  <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs leading-relaxed">
                    <p>A secure random password will be generated and sent to the user&apos;s email address automatically.</p>
                  </div>
                )}
              </div>

              <div className="flex gap-2.5 pt-2">
                <button 
                  type="button"
                  onClick={() => setResetPasswordUser(null)}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="button"
                  onClick={() => handleResetPassword(resetPasswordUser, resetPasswordMode === 'manual' ? manualPassword : undefined)}
                  disabled={resetPasswordMode === 'manual' && !manualPassword}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  Update Password
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
