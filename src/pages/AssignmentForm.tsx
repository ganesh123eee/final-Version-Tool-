import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { 
  Save, 
  ArrowLeft, 
  Users, 
  Building2, 
  Calendar, 
  Clock, 
  ShieldCheck,
  ChevronDown,
  ChevronRight,
  CheckSquare,
  Square,
  ListFilter,
  Info,
  Loader2,
  RotateCcw
} from 'lucide-react';
import { firestoreService } from '../services/firestoreService';
import { notificationService } from '../services/notificationService';
import { Template, User, Department, Assignment } from '../types';
import { cn, formatQuestionnaireVersion } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { sanitizeReportBrandName } from '../utils/pdfBranding';

export default function AssignmentForm() {
  const navigate = useNavigate();
  const { user: currentUser, hasPermission, branding } = useAuth();
  const canManageAssignments = hasPermission('manage_assignments');
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  const [formData, setFormData] = useState<any>({
    templateSelections: {}, // { [templateId]: string[] }
    type: 'individual',
    targetIds: [],
    reviewerId: '',
    startDate: new Date().toISOString().split('T')[0],
    dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    attemptLimit: 1,
    duration: 30,
    instructions: '',
    allowRetest: false,
    randomizeQuestions: false,
    autoSubmitOnTimeout: true,
    notificationEnabled: true,
    status: 'active'
  });

  const [expandedDepts, setExpandedDepts] = useState<string[]>([]);
  const [expandedTemplates, setExpandedTemplates] = useState<string[]>([]);

  const toggleDept = (deptId: string) => {
    setExpandedDepts(prev => 
      prev.includes(deptId) ? prev.filter(id => id !== deptId) : [...prev, deptId]
    );
  };

  const toggleTemplateQuestions = (templateId: string) => {
    setExpandedTemplates(prev => 
      prev.includes(templateId) ? prev.filter(id => id !== templateId) : [...prev, templateId]
    );
  };

  useEffect(() => {
    const loadData = async () => {
      const [t, u, d] = await Promise.all([
        firestoreService.getCollection<Template>('templates', []),
        firestoreService.getCollection<User>('users', []),
        firestoreService.getCollection<Department>('departments', [])
      ]);
      setTemplates(t.filter(item => item.status === 'active' || item.status === 'draft'));
      setUsers(u);
      setDepartments(d);
    };
    loadData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || submittingRef.current) return;
    if (!canManageAssignments) {
      toast.error('Access denied: You do not have permission to assign assessments.');
      return;
    }
    const selectedTemplateIds = Object.keys(formData.templateSelections);
    
    if (selectedTemplateIds.length === 0) {
      toast.error('Please select at least one assessment template');
      return;
    }
    
    if (formData.targetIds?.length === 0) {
      toast.error(formData.type === 'individual' ? 'Please select at least one employee' : 'Please select at least one department');
      return;
    }
    
    if (!formData.reviewerId) {
      toast.error('Please select an assigned reviewer');
      return;
    }

    if (!formData.dueDate) {
      toast.error('Please select a due date');
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    if (formData.dueDate < today) {
      toast.error('Due date cannot be in the past');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const createdAssignments = [];
      
      for (const templateId of selectedTemplateIds) {
        const template = templates.find(t => t.id === templateId);
        const selectedQuestionIds = formData.templateSelections[templateId];
        
        // Remove templateSelections from the data being saved to Firestore
        const { templateSelections, ...assignmentData } = formData;
        
        const newId = await firestoreService.createDocument('assignments', {
          ...assignmentData,
          templateId,
          selectedQuestionIds: selectedQuestionIds.length > 0 ? selectedQuestionIds : [],
          assignedBy: currentUser?.uid,
          linkExpiryDate: formData.dueDate,
          duration: selectedTemplateIds.length === 1 ? formData.duration : (template?.duration || 30)
        });
        
        createdAssignments.push({ id: newId, template });
      }

      const targetIds = formData.targetIds || [];
      const targetRecipients: User[] =
        formData.type === 'individual'
          ? users.filter(u => targetIds.includes(u.uid))
          : users.filter(u => u.departmentId && targetIds.includes(u.departmentId));
      const assignedReviewer = users.find(u => u.uid === formData.reviewerId);
      const notifiedList: string[] = [];

      if (formData.notificationEnabled && createdAssignments.length > 0) {
        const recipients = targetRecipients;
        const companyHeader = sanitizeReportBrandName(branding?.companyName) || 'Quality & Training Portal';

        for (const recipient of recipients) {
          // Create in-app notification for assigned employee
          for (const item of createdAssignments) {
            const verLabel = formatQuestionnaireVersion(item.template?.version);
            await notificationService.createNotificationIfNotExists({
              userId: recipient.uid,
              notificationType: 'assessment_assigned',
              relatedRecordId: item.id,
              title: 'New Assessment Assigned',
              message: `You have been assigned "${item.template?.name || 'Assessment'}"${verLabel ? ` (${verLabel})` : ''}. Due date: ${formData.dueDate}.`,
              type: 'info',
              link: `/portal/${item.id}`
            });
          }

          if (!recipient.email) {
            notifiedList.push(`Trainee: ${recipient.displayName} (In-App Notification)`);
            continue;
          }
          notifiedList.push(`Trainee: ${recipient.displayName} (${recipient.email}) — Email & In-App`);
          
          const assessmentListHtml = createdAssignments.map(item => {
            const assessmentLink = `${window.location.origin}/portal/${item.id}`;
            const verLabel = formatQuestionnaireVersion(item.template?.version);
            return `
              <div style="background-color: #f8fafc; padding: 15px; border-radius: 10px; margin-bottom: 15px; border: 1px solid #f1f5f9;">
                <p style="margin: 0; color: #0f172a; font-weight: bold;">${item.template?.name}${verLabel ? ` <span style="font-size: 12px; color: #2563eb;">(${verLabel})</span>` : ''}</p>
                <p style="margin: 5px 0; color: #64748b; font-size: 13px;">Duration: ${item.template?.duration || 30} minutes</p>
                <div style="margin-top: 10px;">
                  <a href="${assessmentLink}" style="display: inline-block; background-color: #2563eb; color: white; padding: 8px 16px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 14px;">Start Assessment</a>
                </div>
              </div>
            `;
          }).join('');

          const emailData = {
            to: recipient.email,
            subject: createdAssignments.length === 1 
              ? `New Assessment Assigned: ${createdAssignments[0].template?.name}`
              : `Multiple New Assessments Assigned (${createdAssignments.length})`,
            html: `
              <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
                <div style="text-align: center; margin-bottom: 20px;">
                  <h1 style="color: #2563eb; margin: 0;">${companyHeader}</h1>
                  <p style="color: #64748b; margin: 5px 0 0 0;">Training & Assessment Portal</p>
                </div>
                <h2 style="color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px;">
                  ${createdAssignments.length === 1 ? 'New Assessment Assigned' : 'New Assessments Assigned'}
                </h2>
                <p>Hello <strong>${recipient.displayName}</strong>,</p>
                <p>
                  ${createdAssignments.length === 1 
                    ? `A new assessment has been assigned to you.`
                    : `Multiple new assessments have been assigned to you.`}
                </p>
                
                <div style="margin: 25px 0;">
                  ${assessmentListHtml}
                </div>

                <div style="background-color: #f1f5f9; padding: 15px; border-radius: 10px; margin-top: 20px;">
                  <p style="margin: 0; color: #475569; font-size: 13px;"><strong>Due Date:</strong> ${formData.dueDate}</p>
                  <p style="margin: 5px 0 0 0; color: #475569; font-size: 13px;"><strong>Instructions:</strong> ${formData.instructions || 'Follow the on-screen guidelines.'}</p>
                </div>

                <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #e2e8f0; text-align: center;">
                  <p style="color: #94a3b8; font-size: 12px; margin: 0;">This is an automated notification from ${companyHeader}. Please do not reply to this email.</p>
                </div>
              </div>
            `
          };

          await firestoreService.createDocument('mail', {
            ...emailData,
            status: 'pending',
            sentAt: null
          });

          try {
            await fetch('/api/send-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...emailData, background: true }),
            });
          } catch (error) {
            console.error('Failed to trigger email sending:', error);
          }
        }

        // Notify assigned Assessor in-app
        if (formData.reviewerId) {
          await notificationService.createNotificationIfNotExists({
            userId: formData.reviewerId,
            notificationType: 'assessor_assigned',
            relatedRecordId: createdAssignments.map(a => a.id).join(','),
            title: 'Assigned as Assessor',
            message: `You have been assigned as the Assessor for ${createdAssignments.map(a => a.template?.name).join(', ')} (Due: ${formData.dueDate}).`,
            type: 'info',
            link: '/submissions'
          });
          if (assignedReviewer) {
            notifiedList.push(`Assessor: ${assignedReviewer.displayName} (${assignedReviewer.email}) — In-App Notification`);
          }
        }
      }

      const templateTitles = createdAssignments.map(a => a.template?.name).join(', ');
      const involvedUsers = [
        ...(currentUser ? [{
          name: currentUser.displayName,
          email: currentUser.email,
          employeeId: currentUser.employeeId,
          roleInActivity: 'Initiator / Assigner'
        }] : []),
        ...targetRecipients.map(r => ({
          name: r.displayName,
          email: r.email,
          employeeId: r.employeeId,
          roleInActivity: 'Assigned Trainee'
        })),
        ...(assignedReviewer ? [{
          name: assignedReviewer.displayName,
          email: assignedReviewer.email,
          employeeId: assignedReviewer.employeeId,
          roleInActivity: 'Assigned Assessor'
        }] : [])
      ];

      await firestoreService.logActivity(
        'Created Assessment Assignments',
        'Assignments',
        { 
          count: createdAssignments.length,
          assignmentIds: createdAssignments.map(a => a.id),
          templateNames: templateTitles,
          targetCount: formData.targetIds?.length,
          reviewerId: formData.reviewerId,
          assessorName: assignedReviewer?.displayName || formData.reviewerId,
          dueDate: formData.dueDate,
          type: formData.type,
          initiatedByUid: currentUser?.uid,
          initiatedByName: currentUser?.displayName,
          initiatedByEmail: currentUser?.email,
          initiatedByEmployeeId: currentUser?.employeeId,
          involvedUsers,
          notifiedRecipients: notifiedList,
          nextStepOwner: targetRecipients.map(r => `${r.displayName}${r.email ? ` (${r.email})` : ''}`).join(', ') || 'Assigned Trainees',
          nextStepAction: `Start and complete assessment(s) before Due Date (${formData.dueDate}), then submit to Assessor ${assignedReviewer?.displayName || ''}`
        },
        currentUser?.uid,
        currentUser?.email,
        {
          entityType: 'assignment',
          entityId: createdAssignments[0]?.id,
          entityTitle: templateTitles,
          why: `To assign competency assessment(s) due on ${formData.dueDate} to designated personnel and assign Assessor ${assignedReviewer?.displayName || ''}.`
        }
      );

      toast.success(`${createdAssignments.length} Assessment(s) assigned successfully!`);
      navigate('/assignments');
    } catch (error: any) {
      console.error('Error creating assignment:', error);
      toast.error(`Failed to create assignment: ${error.message || 'Unknown error'}`);
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const reviewers = users.filter(u => {
    const roles = u.roles || (u.role ? [u.role] : []);
    return roles.some(r => ['reviewer', 'hr_admin', 'super_admin', 'quality_management'].includes(r));
  });
  const employees = users;

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-20">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/assignments')}
            aria-label="Back to assignments"
            className="p-2 text-slate-600 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">New Assessment Assignment</h1>
            <p className="text-sm text-slate-600 mt-0.5">Assign assessments to individuals or departments.</p>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          {/* Main Config */}
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-6">
            <div className="space-y-5">
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">Select Assessment Templates &amp; Questions</label>
                <div className="space-y-2 max-h-[420px] overflow-y-auto p-3 bg-slate-50 rounded-xl border border-slate-200">
                  {departments.map(dept => {
                    const deptTemplates = templates.filter(t => t.departmentId === dept.id);
                    if (deptTemplates.length === 0) return null;

                    const isExpanded = expandedDepts.includes(dept.id);

                    return (
                      <div key={dept.id} className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleDept(dept.id)}
                          aria-expanded={isExpanded}
                          className="w-full flex items-center justify-between p-3 hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center gap-2.5">
                            <Building2 className="w-4 h-4 text-primary" />
                            <span className="font-semibold text-sm text-slate-900">{dept.name}</span>
                            <span className="text-[11px] font-medium bg-primary/10 text-primary border border-primary/15 px-2 py-0.5 rounded-full tabular-nums">
                              {deptTemplates.length} Templates
                            </span>
                          </div>
                          {isExpanded ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
                        </button>

                        {isExpanded && (
                          <div className="p-2.5 space-y-2 bg-slate-50/70 border-t border-slate-200">
                            {deptTemplates.map(t => {
                              const isSelected = !!formData.templateSelections[t.id];
                              const isTemplateExpanded = expandedTemplates.includes(t.id);
                              const selectedQuestions = formData.templateSelections[t.id] || [];

                              return (
                                <div key={t.id} className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                                  <div className="flex items-center gap-3 p-2.5">
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      aria-label={`Select template ${t.name}`}
                                      onChange={e => {
                                        const newSelections = { ...formData.templateSelections };
                                        if (e.target.checked) {
                                          newSelections[t.id] = []; // Default to all questions
                                        } else {
                                          delete newSelections[t.id];
                                        }

                                        const selectedIds = Object.keys(newSelections);
                                        const updates: any = { templateSelections: newSelections };
                                        if (selectedIds.length === 1) {
                                          const selected = templates.find(item => item.id === selectedIds[0]);
                                          updates.duration = selected?.duration || 30;
                                        } else {
                                          updates.duration = 0;
                                        }
                                        setFormData({ ...formData, ...updates });
                                      }}
                                      className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                                    />
                                    <div className="flex-1 flex items-center justify-between gap-2">
                                      <div className="flex flex-col">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-sm font-medium text-slate-900">{t.name}</span>
                                          {formatQuestionnaireVersion(t.version) && (
                                            <span className="px-1.5 py-0.5 bg-primary/10 text-primary border border-primary/20 rounded text-[10px] font-mono font-semibold">
                                              {formatQuestionnaireVersion(t.version)}
                                            </span>
                                          )}
                                          {t.documentCode && (
                                            <span className="text-[11px] font-mono text-slate-500">({t.documentCode})</span>
                                          )}
                                        </div>
                                        <span className="text-xs text-slate-500 tabular-nums">{t.skillCategory} • {t.duration}m</span>
                                      </div>
                                      {isSelected && (
                                        <button
                                          type="button"
                                          onClick={() => toggleTemplateQuestions(t.id)}
                                          className="text-xs font-medium flex items-center gap-1 text-primary hover:underline shrink-0"
                                        >
                                          <ListFilter className="w-3.5 h-3.5" />
                                          {selectedQuestions.length > 0
                                            ? `${selectedQuestions.length}/${t.questions.length} Questions`
                                            : "All Questions Selected"}
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {isSelected && isTemplateExpanded && (
                                    <div className="p-3 border-t border-slate-200 bg-slate-50/50 space-y-2">
                                      <div className="flex items-center justify-between mb-2">
                                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Select Specific Questions</span>
                                        <div className="flex gap-3">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const newSelections = { ...formData.templateSelections };
                                              newSelections[t.id] = [];
                                              setFormData({ ...formData, templateSelections: newSelections });
                                            }}
                                            className="text-xs font-medium text-primary hover:underline"
                                          >
                                            Select All
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const newSelections = { ...formData.templateSelections };
                                              newSelections[t.id] = t.questions.map(q => q.id);
                                              setFormData({ ...formData, templateSelections: newSelections });
                                            }}
                                            className="text-xs font-medium text-primary hover:underline"
                                          >
                                            Clear All
                                          </button>
                                        </div>
                                      </div>
                                      <div className="grid grid-cols-1 gap-1.5 max-h-44 overflow-y-auto pr-2">
                                        {t.questions.map((q, idx) => {
                                          const isQSelected = selectedQuestions.length === 0 || selectedQuestions.includes(q.id);
                                          return (
                                            <label key={q.id} className="flex items-start gap-2.5 p-2 hover:bg-white rounded-md border border-transparent hover:border-slate-200 transition-colors cursor-pointer group">
                                              <input
                                                type="checkbox"
                                                checked={isQSelected}
                                                onChange={e => {
                                                  const newSelections = { ...formData.templateSelections };
                                                  let currentSelected = [...selectedQuestions];

                                                  // If it was "all selected" (empty array), populate it first
                                                  if (currentSelected.length === 0) {
                                                    currentSelected = t.questions.map(item => item.id);
                                                  }

                                                  if (e.target.checked) {
                                                    currentSelected.push(q.id);
                                                  } else {
                                                    currentSelected = currentSelected.filter(id => id !== q.id);
                                                  }

                                                  // If all are selected, keep it empty for "all"
                                                  if (currentSelected.length === t.questions.length) {
                                                    newSelections[t.id] = [];
                                                  } else {
                                                    newSelections[t.id] = currentSelected;
                                                  }

                                                  setFormData({ ...formData, templateSelections: newSelections });
                                                }}
                                                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                                              />
                                              <div className="flex-1">
                                                <p className="text-xs font-medium text-slate-800 group-hover:text-primary transition-colors">
                                                  Q{idx + 1}: {q.text}
                                                </p>
                                                <div className="flex items-center gap-2 mt-1">
                                                  <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded uppercase font-semibold text-slate-600">
                                                    {q.type.replace('_', ' ')}
                                                  </span>
                                                  <span className="text-[11px] text-slate-500 tabular-nums">{q.marks}% Weightage</span>
                                                </div>
                                              </div>
                                            </label>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* General / Unassigned Templates */}
                  {(() => {
                    const activeDeptIds = new Set(departments.map(d => d.id));
                    const unassignedTemplates = templates.filter(t => !t.departmentId || !activeDeptIds.has(t.departmentId));
                    if (unassignedTemplates.length === 0) return null;
                    return (
                    <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleDept('uncategorized')}
                        aria-expanded={expandedDepts.includes('uncategorized')}
                        className="w-full flex items-center justify-between p-3 hover:bg-slate-50 transition-colors"
                      >
                        <div className="flex items-center gap-2.5">
                          <Info className="w-4 h-4 text-slate-400" />
                          <span className="font-semibold text-sm text-slate-900">General / Unassigned</span>
                          <span className="text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full tabular-nums">
                            {unassignedTemplates.length} {unassignedTemplates.length === 1 ? 'Template' : 'Templates'}
                          </span>
                        </div>
                        {expandedDepts.includes('uncategorized') ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
                      </button>
                      {expandedDepts.includes('uncategorized') && (
                        <div className="p-2.5 space-y-2 bg-slate-50/70 border-t border-slate-200">
                          {unassignedTemplates.map(t => {
                            const isSelected = !!formData.templateSelections[t.id];
                            const isTemplateExpanded = expandedTemplates.includes(t.id);
                            const selectedQuestions = formData.templateSelections[t.id] || [];

                            return (
                              <div key={t.id} className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                                <div className="flex items-center gap-3 p-2.5">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    aria-label={`Select template ${t.name}`}
                                    onChange={e => {
                                      const newSelections = { ...formData.templateSelections };
                                      if (e.target.checked) {
                                        newSelections[t.id] = [];
                                      } else {
                                        delete newSelections[t.id];
                                      }

                                      const selectedIds = Object.keys(newSelections);
                                      const updates: any = { templateSelections: newSelections };
                                      if (selectedIds.length === 1) {
                                        const selected = templates.find(item => item.id === selectedIds[0]);
                                        updates.duration = selected?.duration || 30;
                                      } else {
                                        updates.duration = 0;
                                      }
                                      setFormData({ ...formData, ...updates });
                                    }}
                                    className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                                  />
                                  <div className="flex-1 flex items-center justify-between gap-2">
                                    <div className="flex flex-col">
                                      <div className="flex items-center gap-2">
                                        <span className="text-sm font-medium text-slate-900">{t.name}</span>
                                        {formatQuestionnaireVersion(t.version) && (
                                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                                            {formatQuestionnaireVersion(t.version)}
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-xs text-slate-500">{t.skillCategory}</span>
                                    </div>
                                    {isSelected && (
                                      <button
                                        type="button"
                                        onClick={() => toggleTemplateQuestions(t.id)}
                                        className="text-xs font-medium flex items-center gap-1 text-primary hover:underline"
                                      >
                                        <ListFilter className="w-3.5 h-3.5" />
                                        {selectedQuestions.length > 0 ? `${selectedQuestions.length} Qs` : "All Qs"}
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {isSelected && isTemplateExpanded && (
                                  <div className="p-3 border-t border-slate-200 bg-slate-50/50 space-y-2">
                                    <div className="grid grid-cols-1 gap-1 max-h-40 overflow-y-auto pr-2">
                                      {t.questions.map((q, idx) => (
                                        <label key={q.id} className="flex items-start gap-2.5 p-1.5 hover:bg-white rounded transition-colors cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={selectedQuestions.length === 0 || selectedQuestions.includes(q.id)}
                                            onChange={e => {
                                              const newSelections = { ...formData.templateSelections };
                                              let currentSelected = [...selectedQuestions];
                                              if (currentSelected.length === 0) currentSelected = t.questions.map(item => item.id);
                                              if (e.target.checked) currentSelected.push(q.id);
                                              else currentSelected = currentSelected.filter(id => id !== q.id);
                                              newSelections[t.id] = currentSelected.length === t.questions.length ? [] : currentSelected;
                                              setFormData({ ...formData, templateSelections: newSelections });
                                            }}
                                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                                          />
                                          <span className="text-xs text-slate-800">Q{idx + 1}: {q.text}</span>
                                        </label>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    );
                  })()}
                </div>
                {templates.length === 0 && (
                  <p className="text-xs text-rose-600 mt-1.5 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5" />
                    No active or draft templates found. Please create a template first.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">Assignment Type</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, type: 'individual', targetIds: [] })}
                    aria-pressed={formData.type === 'individual'}
                    className={cn(
                      "flex items-center justify-center gap-2 p-3.5 rounded-xl border transition-colors",
                      formData.type === 'individual'
                        ? "border-primary bg-primary/5 text-primary ring-1 ring-primary/20"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    )}
                  >
                    <Users className="w-4 h-4" />
                    <span className="text-sm font-semibold">Individual</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, type: 'department', targetIds: [] })}
                    aria-pressed={formData.type === 'department'}
                    className={cn(
                      "flex items-center justify-center gap-2 p-3.5 rounded-xl border transition-colors",
                      formData.type === 'department'
                        ? "border-primary bg-primary/5 text-primary ring-1 ring-primary/20"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    )}
                  >
                    <Building2 className="w-4 h-4" />
                    <span className="text-sm font-semibold">Department</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {formData.type === 'individual' ? 'Select Employees' : 'Select Departments'}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto p-3 bg-slate-50 rounded-xl border border-slate-200">
                  {formData.type === 'individual' ? (
                    employees.map(emp => (
                      <label key={emp.uid} className="flex items-center gap-2.5 p-2 hover:bg-white rounded-lg border border-transparent hover:border-slate-200 cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={formData.targetIds?.includes(emp.uid)}
                          onChange={e => {
                            const ids = e.target.checked
                              ? [...(formData.targetIds || []), emp.uid]
                              : formData.targetIds?.filter((id: string) => id !== emp.uid);
                            setFormData({ ...formData, targetIds: ids });
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                        />
                        <span className="text-sm text-slate-800 truncate">{emp.displayName}</span>
                      </label>
                    ))
                  ) : (
                    departments.map(dept => (
                      <label key={dept.id} className="flex items-center gap-2.5 p-2 hover:bg-white rounded-lg border border-transparent hover:border-slate-200 cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={formData.targetIds?.includes(dept.id)}
                          onChange={e => {
                            const ids = e.target.checked
                              ? [...(formData.targetIds || []), dept.id]
                              : formData.targetIds?.filter((id: string) => id !== dept.id);
                            setFormData({ ...formData, targetIds: ids });
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                        />
                        <span className="text-sm text-slate-800 truncate">{dept.name}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <label htmlFor="assign-instructions" className="block text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              Instructions for Employees
            </label>
            <textarea
              id="assign-instructions"
              value={formData.instructions}
              onChange={e => setFormData({ ...formData, instructions: e.target.value })}
              placeholder="Enter special instructions or guidelines..."
              className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[110px] transition-all"
            />
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-5">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">Reviewer &amp; Rules</h3>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="assign-reviewer" className="block text-xs font-semibold text-slate-700">Assigned Reviewer</label>
                <select
                  id="assign-reviewer"
                  required
                  value={formData.reviewerId}
                  onChange={e => setFormData({ ...formData, reviewerId: e.target.value })}
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                >
                  <option value="">Select Reviewer...</option>
                  {reviewers.map(rev => (
                    <option key={rev.uid} value={rev.uid}>{rev.displayName}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="assign-due-date" className="block text-xs font-semibold text-slate-700">Due Date</label>
                <div className="relative">
                  <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                  <input
                    id="assign-due-date"
                    type="date"
                    min={new Date().toISOString().split('T')[0]}
                    value={formData.dueDate}
                    onChange={e => setFormData({ ...formData, dueDate: e.target.value })}
                    className="w-full h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="assign-time-limit" className="block text-xs font-semibold text-slate-700">Time Limit (Min)</label>
                <div className="relative">
                  <Clock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                  <input
                    id="assign-time-limit"
                    type="text"
                    readOnly
                    value={Object.keys(formData.templateSelections).length > 1 ? "Varies by template" : `${formData.duration} Minutes`}
                    className="w-full h-10 pl-9 pr-3 bg-slate-50 border border-slate-200 rounded-lg text-sm outline-none cursor-not-allowed text-slate-600 tabular-nums"
                  />
                </div>
                <p className="text-[11px] text-slate-500">Time limit is fixed based on the selected assessment template.</p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="assign-attempt-limit" className="block text-xs font-semibold text-slate-700">Attempt Limit</label>
                <div className="relative">
                  <RotateCcw className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                  <input
                    id="assign-attempt-limit"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="10"
                    value={formData.attemptLimit}
                    onChange={e => setFormData({ ...formData, attemptLimit: parseInt(e.target.value) })}
                    className="w-full h-11 sm:h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  />
                </div>
                <p className="text-[11px] text-slate-500">Number of times the employee can attempt this test.</p>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2 sm:space-y-3">
                <label className="flex items-center gap-2.5 min-h-[40px] sm:min-h-0 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={formData.allowRetest}
                    onChange={e => setFormData({ ...formData, allowRetest: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                  />
                  <span className="text-sm font-medium text-slate-700 group-hover:text-slate-900 transition-colors">Allow Re-assessment</span>
                </label>
                <label className="flex items-center gap-2.5 min-h-[40px] sm:min-h-0 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={formData.randomizeQuestions}
                    onChange={e => setFormData({ ...formData, randomizeQuestions: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                  />
                  <span className="text-sm font-medium text-slate-700 group-hover:text-slate-900 transition-colors">Shuffle questions</span>
                </label>
                <label className="flex items-center gap-2.5 min-h-[40px] sm:min-h-0 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={formData.notificationEnabled}
                    onChange={e => setFormData({ ...formData, notificationEnabled: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-primary focus:ring-primary accent-primary"
                  />
                  <span className="text-sm font-medium text-slate-700 group-hover:text-slate-900 transition-colors">Email Notifications</span>
                </label>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] sm:min-h-0 sm:h-11 bg-primary text-primary-foreground rounded-xl text-sm font-semibold shadow-xs hover:bg-primary/90 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>Confirm Assignment</span>
          </button>
        </div>
      </form>
    </div>
  );
}
