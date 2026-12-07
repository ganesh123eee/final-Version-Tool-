import React, { useState, useEffect } from 'react';
import { Building2, Plus, Trash2, Edit2, X, Search, Loader2, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { firestoreService } from '../services/firestoreService';
import { Department } from '../types';
import { useAuth } from '../contexts/AuthContext';

export default function DepartmentManagement() {
  const { user, hasPermission } = useAuth();
  const canManageDepts = hasPermission('manage_departments');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [formData, setFormData] = useState({ name: '', description: '' });
  const [searchQuery, setSearchQuery] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const data = await firestoreService.getCollection<Department>('departments');
      setDepartments(data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageDepts) {
      toast.error('Access Denied: You do not have permission to manage departments.');
      return;
    }
    if (!formData.name) return;

    try {
      if (editingDept) {
        await firestoreService.updateDocument('departments', editingDept.id, formData);
        await firestoreService.logActivity('Updated Department', 'Department Management', { departmentName: formData.name }, user?.uid, user?.email, {
          entityType: 'system',
          entityId: editingDept.id,
          entityTitle: formData.name
        });
        toast.success('Department updated');
      } else {
        const createdId = await firestoreService.createDocument('departments', formData);
        await firestoreService.logActivity('Created Department', 'Department Management', { departmentName: formData.name }, user?.uid, user?.email, {
          entityType: 'system',
          entityId: createdId,
          entityTitle: formData.name
        });
        toast.success('Department created');
      }
      setIsModalOpen(false);
      setEditingDept(null);
      setFormData({ name: '', description: '' });
      loadData();
    } catch (error) {
      console.error(error);
      toast.error('Failed to save department');
    }
  };

  const handleDelete = async (id: string) => {
    if (!canManageDepts) {
      toast.error('Access Denied: You do not have permission to delete departments.');
      return;
    }
    const dept = departments.find(d => d.id === id);
    try {
      await firestoreService.deleteDocument('departments', id);
      await firestoreService.logActivity('Deleted Department', 'Department Management', { departmentName: dept?.name }, user?.uid, user?.email, {
        entityType: 'system',
        entityId: id,
        entityTitle: dept?.name || id
      });
      setDeleteConfirmId(null);
      toast.success('Department deleted');
      loadData();
    } catch (error) {
      console.error(error);
      toast.error('Failed to delete department');
    }
  };

  const filteredDepts = departments.filter(d => 
    d.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    d.description?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (!canManageDepts) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-4 bg-white border border-slate-200 rounded-xl p-8 shadow-xs mt-8">
        <div className="w-12 h-12 bg-rose-50 text-rose-600 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
          <Shield className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
        <p className="text-sm text-slate-500">
          You do not have permission to manage organizational departments.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Department Management</h1>
          <p className="text-sm text-slate-500 mt-1">Manage organizational departments and structures.</p>
        </div>
        {canManageDepts && (
          <button 
            onClick={() => {
              setEditingDept(null);
              setFormData({ name: '', description: '' });
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 h-10 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Add Department</span>
          </button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/60 flex items-center gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input 
              type="text" 
              placeholder="Search departments..."
              aria-label="Search departments"
              className="w-full h-10 pl-10 pr-4 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="overflow-x-auto max-h-[68vh]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200">
              <tr className="text-xs font-semibold uppercase text-slate-500 tracking-wider">
                <th className="px-6 py-3.5 w-20">S.No</th>
                <th className="px-6 py-3.5">Department Name</th>
                <th className="px-6 py-3.5">Description</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-6 py-12 text-center">
                    <Loader2 className="w-7 h-7 animate-spin mx-auto text-primary" />
                  </td>
                </tr>
              ) : filteredDepts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-14 text-center text-sm text-slate-500">
                    No departments found.
                  </td>
                </tr>
              ) : (
                filteredDepts.map((dept, index) => (
                  <tr key={dept.id} className="hover:bg-slate-50/80 transition-colors group">
                    <td className="px-6 py-3.5 text-sm font-mono tabular-nums text-slate-500 font-medium">
                      {index + 1}
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 bg-primary/10 border border-primary/20 rounded-lg flex items-center justify-center shrink-0">
                          <Building2 className="w-4 h-4 text-primary" />
                        </div>
                        <span className="font-semibold text-sm text-slate-900">{dept.name}</span>
                      </div>
                    </td>
                    <td className="px-6 py-3.5">
                      <p className="text-sm text-slate-600 line-clamp-1">{dept.description || 'No description'}</p>
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button 
                          onClick={() => {
                            setEditingDept(dept);
                            setFormData({ name: dept.name, description: dept.description || '' });
                            setIsModalOpen(true);
                          }}
                          className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-primary transition-colors"
                          title="Edit Department"
                          aria-label={`Edit ${dept.name}`}
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button 
                          onClick={() => setDeleteConfirmId(dept.id)}
                          className="p-2 hover:bg-rose-50 rounded-lg text-slate-500 hover:text-rose-600 transition-colors"
                          title="Delete Department"
                          aria-label={`Delete ${dept.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Delete Department Confirmation Modal */}
      {deleteConfirmId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dept-title"
        >
          <div className="bg-white w-full max-w-md rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-6 text-center space-y-4">
              <div className="w-12 h-12 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6 text-rose-600" />
              </div>
              <div>
                <h2 id="delete-dept-title" className="text-lg font-semibold text-slate-900">Delete Department</h2>
                <p className="text-sm text-slate-500 mt-1">Are you sure you want to delete this department? This action cannot be undone.</p>
              </div>
              <div className="flex gap-3 pt-2">
                <button 
                  onClick={() => setDeleteConfirmId(null)}
                  className="flex-1 h-10 border border-slate-200 bg-white rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => handleDelete(deleteConfirmId)}
                  className="flex-1 h-10 bg-rose-600 text-white rounded-lg text-sm font-medium hover:bg-rose-700 transition-colors"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-modal-title"
        >
          <div className="bg-white w-full max-w-md rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <h2 id="dept-modal-title" className="text-base font-semibold text-slate-900">{editingDept ? 'Edit Department' : 'Add Department'}</h2>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-2 hover:bg-slate-200/60 rounded-lg text-slate-500 hover:text-slate-900 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="dept-name-input" className="text-sm font-medium text-slate-700 block">Department Name</label>
                <input 
                  id="dept-name-input"
                  type="text" 
                  required
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  value={formData.name}
                  onChange={(e) => setFormData({...formData, name: e.target.value})}
                  placeholder="e.g. Engineering"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="dept-desc-input" className="text-sm font-medium text-slate-700 block">Description</label>
                <textarea 
                  id="dept-desc-input"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[100px] transition-all"
                  value={formData.description}
                  onChange={(e) => setFormData({...formData, description: e.target.value})}
                  placeholder="Brief description of the department..."
                />
              </div>
              <div className="pt-2 flex gap-3">
                <button 
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 h-10 border border-slate-200 bg-white rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  className="flex-1 h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
                >
                  <span>{editingDept ? 'Update Department' : 'Create Department'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
