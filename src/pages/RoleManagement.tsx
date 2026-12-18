import React, { useState, useEffect } from 'react';
import { Shield, Plus, Edit2, Trash2, Check, X, AlertCircle, Info, Save, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { firestoreService } from '../services/firestoreService';
import { RoleDefinition, Permission } from '../types';
import { cn } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';

const PERMISSIONS: { id: Permission; label: string; description: string }[] = [
  { id: 'view_dashboard', label: 'View Dashboard', description: 'Access to the main dashboard and statistics' },
  { id: 'manage_templates', label: 'Manage Templates', description: 'Create, edit, and delete assessment templates' },
  { id: 'manage_assignments', label: 'Manage Assignments', description: 'Assign assessments to employees or departments' },
  { id: 'evaluate_submissions', label: 'Evaluate Submissions', description: 'Review and score employee assessment submissions' },
  { id: 'manage_users', label: 'Manage Users', description: 'Create and manage user accounts and roles' },
  { id: 'manage_departments', label: 'Manage Departments', description: 'Create and manage organizational departments' },
  { id: 'view_reports', label: 'View Reports', description: 'Access to detailed assessment and performance reports' },
  { id: 'view_audit_logs', label: 'View Audit Logs', description: 'Monitor system activities and changes' },
  { id: 'manage_branding', label: 'Manage Branding', description: 'Customize application name, logo, and colors' },
  { id: 'view_my_assessments', label: 'View My Assessments', description: 'Access to take assigned assessments' },
  { id: 'manage_training_registers', label: 'Manage Training Registers', description: 'Create and oversee SOP training registers and digital signature workflows' }
];

export default function RoleManagement() {
  const { user: currentUser, hasPermission, isAdmin } = useAuth();
  const canManageRoles = hasPermission('manage_users');
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleDefinition | null>(null);
  const [deleteConfirmRole, setDeleteConfirmRole] = useState<RoleDefinition | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newRole, setNewRole] = useState<Partial<RoleDefinition>>({
    name: '',
    description: '',
    permissions: []
  });

  const loadRoles = async () => {
    setLoading(true);
    try {
      const data = await firestoreService.getCollection<RoleDefinition>('roles');
      setRoles(data);
    } catch (err) {
      console.error('Error loading roles:', err);
      toast.error('Failed to load roles');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRoles();
  }, []);

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRoles) {
      toast.error('Access Denied: You do not have permission to manage roles.');
      return;
    }
    if (editingRole?.id === 'super_admin' && !isAdmin) {
      toast.error('Access Denied: Only a Super Admin can modify the Super Admin role.');
      return;
    }
    if (!newRole.name || !newRole.permissions || newRole.permissions.length === 0) {
      toast.error('Please provide a name and at least one permission');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const roleId = editingRole ? editingRole.id : newRole.name.toLowerCase().replace(/\s+/g, '_');
      const roleData = {
        ...newRole,
        id: roleId,
        updatedAt: new Date().toISOString()
      };

      if (editingRole) {
        await firestoreService.updateDocument('roles', editingRole.id, roleData);
        await firestoreService.logActivity('Updated Role', 'Role Management', {
          roleId: editingRole.id,
          roleName: newRole.name,
          permissionsCount: newRole.permissions.length
        }, currentUser?.uid, currentUser?.email, {
          entityType: 'system',
          entityId: editingRole.id,
          entityTitle: newRole.name || editingRole.name
        });
        toast.success('Role updated successfully');
      } else {
        await firestoreService.createDocument('roles', {
          ...roleData,
          createdAt: new Date().toISOString()
        }, roleId);
        await firestoreService.logActivity('Created Role', 'Role Management', {
          roleId,
          roleName: newRole.name,
          permissionsCount: newRole.permissions.length
        }, currentUser?.uid, currentUser?.email, {
          entityType: 'system',
          entityId: roleId,
          entityTitle: newRole.name || roleId
        });
        toast.success('Role created successfully');
      }

      setIsModalOpen(false);
      setEditingRole(null);
      setNewRole({ name: '', description: '', permissions: [] });
      loadRoles();
    } catch (err: any) {
      console.error('Error saving role:', err);
      setError(err.message || 'Failed to save role');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteRole = async (role: RoleDefinition) => {
    if (!canManageRoles) {
      toast.error('Access Denied: You do not have permission to delete roles.');
      return;
    }
    if (role.isSystem) {
      toast.error('System roles are protected and cannot be deleted.');
      return;
    }
    setDeleteConfirmRole(role);
  };

  const confirmDeleteRole = async () => {
    if (!deleteConfirmRole) return;
    if (!canManageRoles) {
      toast.error('Access Denied: You do not have permission to delete roles.');
      return;
    }
    if (deleteConfirmRole.isSystem) {
      toast.error('System roles cannot be deleted.');
      setDeleteConfirmRole(null);
      return;
    }

    try {
      await firestoreService.deleteDocument('roles', deleteConfirmRole.id);
      await firestoreService.logActivity('Deleted Role', 'Role Management', {
        roleId: deleteConfirmRole.id,
        roleName: deleteConfirmRole.name
      }, currentUser?.uid, currentUser?.email, {
        entityType: 'system',
        entityId: deleteConfirmRole.id,
        entityTitle: deleteConfirmRole.name
      });
      toast.success('Role deleted successfully');
      setDeleteConfirmRole(null);
      loadRoles();
    } catch (err) {
      console.error('Error deleting role:', err);
      toast.error('Failed to delete role');
    }
  };

  const togglePermission = (permissionId: Permission) => {
    const currentPermissions = newRole.permissions || [];
    if (currentPermissions.includes(permissionId)) {
      setNewRole({ ...newRole, permissions: currentPermissions.filter(p => p !== permissionId) });
    } else {
      setNewRole({ ...newRole, permissions: [...currentPermissions, permissionId] });
    }
  };

  if (!canManageRoles) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-4 bg-white border border-slate-200 rounded-xl p-8 shadow-xs mt-8">
        <div className="w-12 h-12 bg-rose-50 text-rose-600 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
          <Shield className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
        <p className="text-sm text-slate-500">
          You do not have permission to view or manage role definitions. Contact your administrator for access.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-primary border-t-transparent"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Role Definitions</h1>
          <p className="text-sm text-slate-500 mt-1">Define roles and assign specific permissions.</p>
        </div>
        <button 
          onClick={() => {
            setEditingRole(null);
            setNewRole({ name: '', description: '', permissions: [] });
            setIsModalOpen(true);
          }}
          className="w-full sm:w-auto min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 h-11 sm:h-10 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>Create New Role</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
        {roles.map((role) => (
          <div key={role.id} className="bg-white p-5 sm:p-6 rounded-xl border border-slate-200 shadow-xs flex flex-col h-full">
            <div className="flex items-start justify-between mb-4">
              <div className="p-2.5 bg-primary/10 border border-primary/20 rounded-lg text-primary">
                <Shield className="w-5 h-5" />
              </div>
              <div className="flex items-center gap-1.5">
                {canManageRoles && (role.id !== 'super_admin' || isAdmin) && (
                  <button 
                    onClick={() => {
                      setEditingRole(role);
                      setNewRole({ ...role });
                      setIsModalOpen(true);
                    }}
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-2 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-primary transition-colors"
                    title="Edit Role"
                    aria-label={`Edit ${role.name}`}
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                )}
                {canManageRoles && !role.isSystem && (
                  <button 
                    onClick={() => handleDeleteRole(role)}
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-2 hover:bg-rose-50 rounded-lg text-slate-500 hover:text-rose-600 transition-colors"
                    title="Delete Role"
                    aria-label={`Delete ${role.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                {role.isSystem && (
                  <span className="px-2.5 py-0.5 bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-medium rounded-full">System</span>
                )}
              </div>
            </div>
            
            <h3 className="text-base font-semibold text-slate-900">{role.name}</h3>
            <p className="text-sm text-slate-500 mt-1 mb-4 flex-1 leading-relaxed">{role.description}</p>
            
            <div className="space-y-2 pt-3 border-t border-slate-100">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 tabular-nums">Permissions ({role.permissions.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {role.permissions.slice(0, 4).map((p) => (
                  <span key={p} className="px-2 py-0.5 bg-slate-50 text-slate-700 text-[11px] font-medium rounded-md border border-slate-200">
                    {PERMISSIONS.find(perm => perm.id === p)?.label || p}
                  </span>
                ))}
                {role.permissions.length > 4 && (
                  <span className="px-2 py-0.5 bg-slate-100 text-slate-600 text-[11px] font-medium rounded-md border border-slate-200 tabular-nums">
                    +{role.permissions.length - 4} more
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {isModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="role-modal-title"
        >
          <div className="bg-white w-full max-w-2xl max-h-[92dvh] sm:max-h-[90vh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-primary/10 border border-primary/20 rounded-lg text-primary">
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="role-modal-title" className="text-base font-semibold text-slate-900">{editingRole ? 'Edit Role' : 'Create New Role'}</h2>
                  <p className="text-xs text-slate-500">Define permissions for this role</p>
                </div>
              </div>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 hover:bg-slate-200/60 rounded-lg text-slate-500 hover:text-slate-900 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRole} className="flex flex-col flex-1 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
                {error && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg flex items-center gap-2.5 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <p>{error}</p>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5">
                  <div className="space-y-1.5">
                    <label htmlFor="role-name-input" className="text-sm font-medium text-slate-700 block">Role Name</label>
                    <input 
                      id="role-name-input"
                      type="text" 
                      required
                      className="w-full h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                      value={newRole.name}
                      onChange={(e) => setNewRole({...newRole, name: e.target.value})}
                      placeholder="e.g. Content Manager"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="role-desc-input" className="text-sm font-medium text-slate-700 block">Description</label>
                    <textarea 
                      id="role-desc-input"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[80px] transition-all"
                      value={newRole.description}
                      onChange={(e) => setNewRole({...newRole, description: e.target.value})}
                      placeholder="Briefly describe the purpose of this role..."
                    />
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-slate-700">Permissions</span>
                      <span className="text-xs text-slate-500 tabular-nums">{newRole.permissions?.length || 0} selected</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 p-3 sm:p-3.5 bg-slate-50 rounded-xl border border-slate-200 max-h-64 overflow-y-auto">
                      {PERMISSIONS.map((perm) => (
                        <label 
                          key={perm.id} 
                          className={cn(
                            "flex items-start gap-3 p-3 min-h-[44px] rounded-lg border transition-colors cursor-pointer",
                            newRole.permissions?.includes(perm.id) 
                              ? "bg-primary/5 border-primary/30" 
                              : "bg-white border-slate-200 hover:border-slate-300"
                          )}
                        >
                          <div className="mt-0.5">
                            <input 
                              type="checkbox"
                              className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary"
                              checked={newRole.permissions?.includes(perm.id)}
                              onChange={() => togglePermission(perm.id)}
                            />
                          </div>
                          <div className="flex-1">
                            <p className="text-xs font-semibold text-slate-900 leading-none">{perm.label}</p>
                            <p className="text-[11px] text-slate-500 mt-1 leading-tight">{perm.description}</p>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 px-4 sm:px-6 py-4 border-t border-slate-200 bg-slate-50/70 pb-safe shrink-0">
                <button 
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 h-11 sm:h-10 px-4 text-sm font-medium text-slate-700 border border-slate-200 bg-white hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 h-11 sm:h-10 px-5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-2 border-white/30 border-t-white"></div>
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>{editingRole ? 'Update Role' : 'Create Role'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteConfirmRole && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-role-title"
        >
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl overflow-hidden pb-safe">
            <div className="p-5 sm:p-6 text-center space-y-4">
              <div className="w-12 h-12 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6 text-rose-600" />
              </div>
              <div>
                <h2 id="delete-role-title" className="text-lg font-semibold text-slate-900">Delete Role</h2>
                <p className="text-sm text-slate-500 mt-1">
                  {deleteConfirmRole.isSystem 
                    ? `WARNING: "${deleteConfirmRole.name}" is a System Role. Deleting it may cause access issues for users. Are you sure?`
                    : `Are you sure you want to delete the role "${deleteConfirmRole.name}"? This action cannot be undone.`}
                </p>
              </div>
              <div className="flex gap-3 pt-2">
                <button 
                  onClick={() => setDeleteConfirmRole(null)}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 border border-slate-200 bg-white rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={confirmDeleteRole}
                  className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-rose-600 text-white rounded-lg text-sm font-medium hover:bg-rose-700 transition-colors"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
