import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { 
  Save, 
  ArrowLeft, 
  Plus, 
  Trash2, 
  ChevronDown,
  ChevronUp,
  GripVertical,
  X,
  Loader2,
  FileUp,
  Sparkles,
  Eye,
  Clock,
  Award,
  FileText,
  History,
  Tag,
  ShieldAlert
} from 'lucide-react';
import { firestoreService } from '../services/firestoreService';
import { Template, Question, Department, TemplateVersionEntry } from '../types';
import { cn, formatDate, formatQuestionnaireVersion } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';

export default function TemplateEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const canManageTemplates = hasPermission('manage_templates');
  const [loading, setLoading] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isDeptModalOpen, setIsDeptModalOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [newDept, setNewDept] = useState({ name: '', description: '' });
  const [initialTemplate, setInitialTemplate] = useState<Partial<Template> | null>(null);
  
  const [template, setTemplate] = useState<Partial<Template>>({
    name: '',
    description: '',
    departmentId: '',
    skillCategory: '',
    difficulty: 'medium',
    duration: 30,
    passMark: 80,
    totalMarks: 100,
    instructions: '',
    questions: [],
    status: 'draft',
    version: '',
    effectiveDate: formatDate(new Date()),
    versionNotes: '',
    documentCode: '',
    versionHistory: []
  });

  const bumpVersionString = (current?: string): string => {
    const raw = formatQuestionnaireVersion(current);
    if (!raw) return 'V1.1';
    const match = raw.match(/^(V?)(\d+)\.(\d+)$/i);
    if (match) {
      const prefix = match[1] ? 'V' : 'V';
      const major = parseInt(match[2], 10);
      const minor = parseInt(match[3], 10) + 1;
      return `${prefix}${major}.${minor}`;
    }
    const numMatch = raw.match(/(\d+)/);
    if (numMatch) {
      return `V${numMatch[1]}.1`;
    }
    return 'V1.1';
  };

  useEffect(() => {
    const loadData = async () => {
      if (id) {
        setLoading(true);
        const data = await firestoreService.getDocument<Template>('templates', id);
        if (data) {
          const normalized: Partial<Template> = {
            ...data,
            version: formatQuestionnaireVersion(data.version),
            effectiveDate: data.effectiveDate || formatDate(data.updatedAt || data.createdAt || new Date()),
            versionNotes: data.versionNotes || '',
            documentCode: data.documentCode || '',
            versionHistory: data.versionHistory || []
          };
          setTemplate(normalized);
          setInitialTemplate(normalized);
        }
        setLoading(false);
      }
      const depts = await firestoreService.getCollection<Department>('departments');
      setDepartments(depts);
    };
    loadData();
  }, [id]);

  const handleAddDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTemplates) {
      toast.error('Access denied: You do not have permission to manage templates or departments.');
      return;
    }
    if (!newDept.name) return;
    try {
      const deptId = await firestoreService.createDocument('departments', newDept);
      const depts = await firestoreService.getCollection<Department>('departments');
      setDepartments(depts);
      setTemplate(prev => ({ ...prev, departmentId: deptId }));
      setIsDeptModalOpen(false);
      setNewDept({ name: '', description: '' });
    } catch (error) {
      console.error(error);
    }
  };

  const handleSave = async () => {
    if (!canManageTemplates) {
      toast.error('Access denied: You do not have permission to create or modify templates.');
      return;
    }
    // Validation
    if (!template.name) {
      toast.error('Template Name is required');
      return;
    }
    if (!template.departmentId) {
      toast.error('Department is required');
      return;
    }
    if (!template.skillCategory) {
      toast.error('Category / Skill is required');
      return;
    }
    if (!template.questions || template.questions.length === 0) {
      toast.error('At least one question is required');
      return;
    }
    
    // Validate each question
    for (let i = 0; i < template.questions.length; i++) {
      const q = template.questions[i];
      if (!q.text) {
        toast.error(`Question ${i + 1} text is required`);
        return;
      }
      if (q.type === 'mcq') {
        if (!q.options || q.options.some(opt => !opt)) {
          toast.error(`All options for Question ${i + 1} must be filled`);
          return;
        }
      }
    }

    setLoading(true);
    try {
      const { id: _, ...rest } = template;
      const nowIso = new Date().toISOString();
      const effectiveDate = (template.effectiveDate || formatDate(new Date())).trim();
      let finalVersion = formatQuestionnaireVersion(template.version);
      const existingHistory: TemplateVersionEntry[] = Array.isArray(template.versionHistory)
        ? [...template.versionHistory]
        : [];

      const contentChanged = Boolean(
        initialTemplate && (
          initialTemplate.name !== template.name ||
          initialTemplate.description !== template.description ||
          initialTemplate.instructions !== template.instructions ||
          initialTemplate.duration !== template.duration ||
          initialTemplate.status !== template.status ||
          JSON.stringify(initialTemplate.questions || []) !== JSON.stringify(template.questions || [])
        )
      );

      const initialVer = formatQuestionnaireVersion(initialTemplate?.version);
      if (id && initialTemplate && contentChanged && finalVersion === initialVer) {
        finalVersion = bumpVersionString(finalVersion);
      }

      const lastRecordedVersion = existingHistory[0]?.version;
      if (finalVersion && (existingHistory.length === 0 || lastRecordedVersion !== finalVersion || (id && contentChanged))) {
        existingHistory.unshift({
          version: finalVersion,
          updatedAt: nowIso,
          updatedBy: user?.email || user?.uid || 'System',
          effectiveDate,
          notes: (template.versionNotes || '').trim() || (id ? 'Updated questionnaire template' : 'Initial release')
        });
      }

      const data = {
        ...rest,
        version: finalVersion,
        effectiveDate,
        versionNotes: (template.versionNotes || '').trim(),
        documentCode: (template.documentCode || '').trim(),
        versionHistory: existingHistory,
        createdBy: template.createdBy || user?.uid,
        updatedAt: nowIso
      };
      
      if (id) {
        // Force 100/80 on updates too
        data.totalMarks = 100;
        data.passMark = 80;
        await firestoreService.updateDocument('templates', id, data);

        const changes: Array<{ field: string; from?: any; to?: any }> = [];
        if (initialTemplate) {
          if (initialVer !== finalVersion) {
            changes.push({ field: 'version', from: initialVer || '-', to: finalVersion || '-' });
          }
          if (initialTemplate.status !== data.status) {
            changes.push({ field: 'status', from: initialTemplate.status, to: data.status });
          }
          if (initialTemplate.name !== data.name) {
            changes.push({ field: 'name', from: initialTemplate.name, to: data.name });
          }
          if ((initialTemplate.questions?.length || 0) !== (data.questions?.length || 0)) {
            changes.push({
              field: 'questionCount',
              from: initialTemplate.questions?.length || 0,
              to: data.questions?.length || 0
            });
          }
          if ((initialTemplate.documentCode || '') !== data.documentCode) {
            changes.push({ field: 'documentCode', from: initialTemplate.documentCode || '-', to: data.documentCode || '-' });
          }
          if ((initialTemplate.effectiveDate || '') !== data.effectiveDate) {
            changes.push({ field: 'effectiveDate', from: initialTemplate.effectiveDate || '-', to: data.effectiveDate });
          }
        }

        await firestoreService.logActivity(
          'Updated Template',
          'Templates',
          { templateId: id, templateName: data.name, version: finalVersion, effectiveDate },
          user?.uid,
          user?.email,
          {
            entityType: 'template',
            entityId: id,
            entityTitle: finalVersion ? `${data.name} (${finalVersion})` : data.name,
            changes,
            why: 'To update questionnaire content, rules, or revision metadata while maintaining version control.'
          }
        );
        toast.success(finalVersion ? `Template updated (${finalVersion})` : 'Template updated');
      } else {
        // Force 100/80 on new templates just in case
        data.totalMarks = 100;
        data.passMark = 80;
        const newId = await firestoreService.createDocument('templates', data);
        await firestoreService.logActivity(
          'Created Template',
          'Templates',
          { templateId: newId, templateName: data.name, version: finalVersion, effectiveDate },
          user?.uid,
          user?.email,
          {
            entityType: 'template',
            entityId: newId,
            entityTitle: finalVersion ? `${data.name} (${finalVersion})` : data.name,
            changes: finalVersion ? [{ field: 'version', from: '-', to: finalVersion }] : [],
            why: 'To create a new standardized assessment questionnaire template.'
          }
        );
        toast.success(finalVersion ? `Template created (${finalVersion})` : 'Template created');
      }
      navigate('/templates');
    } catch (error) {
      console.error('Error saving template:', error);
      toast.error('Failed to save template. Check your permissions.');
    } finally {
      setLoading(false);
    }
  };

  const distributeMarks = (questions: Question[]) => {
    if (questions.length === 0) return [];
    const baseMark = Math.floor(100 / questions.length);
    const remainder = 100 % questions.length;
    
    return questions.map((q, i) => ({
      ...q,
      marks: i === questions.length - 1 ? baseMark + remainder : baseMark
    }));
  };

  const addQuestion = () => {
    const newQuestion: Question = {
      id: Math.random().toString(36).substr(2, 9),
      type: 'mcq',
      text: '',
      options: ['', '', '', ''],
      marks: 0
    };
    setTemplate(prev => {
      const newQuestions = distributeMarks([...(prev.questions || []), newQuestion]);
      return { ...prev, questions: newQuestions, totalMarks: 100 };
    });
  };

  const removeQuestion = (qId: string) => {
    setTemplate(prev => {
      const filtered = prev.questions?.filter(q => q.id !== qId) || [];
      const newQuestions = distributeMarks(filtered);
      return { ...prev, questions: newQuestions, totalMarks: 100 };
    });
  };

  const updateQuestion = (qId: string, updates: Partial<Question>) => {
    setTemplate(prev => {
      const newQuestions = prev.questions?.map(q => q.id === qId ? { ...q, ...updates } : q) || [];
      // If marks were manually updated, we might want to keep them, 
      // but the requirement says "total 100% only".
      // For now, let's allow manual adjustment but show a warning if total != 100
      return { ...prev, questions: newQuestions };
    });
  };

  if (loading && id) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[360px] gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-primary" />
        <p className="text-sm font-medium text-slate-600">Loading template...</p>
      </div>
    );
  }

  if (!canManageTemplates) {
    return (
      <div className="max-w-md mx-auto my-20 bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 bg-rose-50 text-rose-600 border border-rose-200 rounded-full flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          You do not have permission to create or edit questionnaire templates.
        </p>
        <button
          onClick={() => navigate('/templates')}
          className="px-4 h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          Back to Templates
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sticky top-0 bg-slate-50/95 backdrop-blur-xs py-4 z-10 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/templates')}
            aria-label="Back to templates"
            className="p-2 text-slate-600 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{id ? 'Edit Template' : 'New Assessment Template'}</h1>
              {formatQuestionnaireVersion(template.version) && (
                <span className="px-2 py-0.5 rounded-md text-xs font-mono font-semibold bg-primary/10 text-primary border border-primary/20">
                  {formatQuestionnaireVersion(template.version)}
                </span>
              )}
            </div>
            <p className="text-sm text-slate-600 mt-0.5">Configure your assessment structure, versioning details, and questions.</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 self-end sm:self-auto">
          <button
            onClick={() => setIsPreviewOpen(true)}
            className="inline-flex items-center gap-2 px-4 h-10 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors shadow-2xs"
          >
            <Eye className="w-4 h-4 text-slate-500" />
            <span>Preview</span>
          </button>
          <button
            onClick={handleSave}
            disabled={loading}
            className="inline-flex items-center gap-2 px-5 h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 shadow-2xs"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Save Template</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Basic Info */}
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">Basic Configuration</h3>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="tpl-name" className="block text-xs font-semibold text-slate-700">Template Name</label>
                <input
                  id="tpl-name"
                  type="text"
                  value={template.name}
                  onChange={e => setTemplate({ ...template, name: e.target.value })}
                  placeholder="e.g. Senior Frontend Engineer Test"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-desc" className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  id="tpl-desc"
                  value={template.description}
                  onChange={e => setTemplate({ ...template, description: e.target.value })}
                  placeholder="Brief description of the assessment..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[84px] transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-inst" className="block text-xs font-semibold text-slate-700">Instructions</label>
                <textarea
                  id="tpl-inst"
                  value={template.instructions}
                  onChange={e => setTemplate({ ...template, instructions: e.target.value })}
                  placeholder="Specific instructions for the candidate..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[84px] transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-dept" className="block text-xs font-semibold text-slate-700">Department</label>
                <div className="flex gap-2">
                  <select
                    id="tpl-dept"
                    value={template.departmentId}
                    onChange={e => setTemplate({ ...template, departmentId: e.target.value })}
                    className="flex-1 h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  >
                    <option value="">Select Department</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setIsDeptModalOpen(true)}
                    className="w-10 h-10 flex items-center justify-center border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
                    title="Add Department"
                    aria-label="Add Department"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-skill" className="block text-xs font-semibold text-slate-700">Category / Skill</label>
                <input
                  id="tpl-skill"
                  type="text"
                  value={template.skillCategory}
                  onChange={e => setTemplate({ ...template, skillCategory: e.target.value })}
                  placeholder="e.g. React, Management, Sales"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="tpl-duration" className="block text-xs font-semibold text-slate-700">Duration (Min)</label>
                  <input
                    id="tpl-duration"
                    type="number"
                    value={template.duration}
                    onChange={e => setTemplate({ ...template, duration: parseInt(e.target.value) })}
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="tpl-difficulty" className="block text-xs font-semibold text-slate-700">Difficulty</label>
                  <select
                    id="tpl-difficulty"
                    value={template.difficulty}
                    onChange={e => setTemplate({ ...template, difficulty: e.target.value as any })}
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="tpl-weight" className="block text-xs font-semibold text-slate-700">Total Weightage</label>
                  <input
                    id="tpl-weight"
                    type="number"
                    value={template.totalMarks}
                    readOnly
                    className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-lg outline-none cursor-not-allowed text-sm font-semibold text-primary tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500">Fixed at 100%</p>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="tpl-pass" className="block text-xs font-semibold text-slate-700">Pass Mark (%)</label>
                  <input
                    id="tpl-pass"
                    type="number"
                    value={template.passMark}
                    readOnly
                    className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-lg outline-none cursor-not-allowed text-sm font-semibold text-emerald-700 tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500">Fixed at 80%</p>
                </div>
                <div className="col-span-2 space-y-1.5">
                  <label htmlFor="tpl-status" className="block text-xs font-semibold text-slate-700">Status</label>
                  <select
                    id="tpl-status"
                    value={template.status}
                    onChange={e => setTemplate({ ...template, status: e.target.value as any })}
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  >
                    <option value="draft">Draft</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Questionnaire Version Details */}
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Tag className="w-4 h-4 text-primary" />
                <span>Version Details</span>
              </h3>
              <button
                type="button"
                onClick={() => setTemplate(prev => ({ ...prev, version: bumpVersionString(prev.version), effectiveDate: formatDate(new Date()) }))}
                className="text-xs font-medium text-primary hover:text-primary/80 hover:underline"
              >
                Bump Minor
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="tpl-version" className="block text-xs font-semibold text-slate-700">Version</label>
                <input
                  id="tpl-version"
                  type="text"
                  value={formatQuestionnaireVersion(template.version)}
                  onChange={e => setTemplate({ ...template, version: e.target.value })}
                  placeholder="Optional (e.g. V1.1)"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg font-mono text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-eff-date" className="block text-xs font-semibold text-slate-700">Effective Date</label>
                <input
                  id="tpl-eff-date"
                  type="text"
                  value={template.effectiveDate || ''}
                  onChange={e => setTemplate({ ...template, effectiveDate: e.target.value })}
                  placeholder="DD-MMM-YYYY"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg font-mono text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="tpl-doc-code" className="block text-xs font-semibold text-slate-700">Document / SOP Code</label>
              <input
                id="tpl-doc-code"
                type="text"
                value={template.documentCode || ''}
                onChange={e => setTemplate({ ...template, documentCode: e.target.value })}
                placeholder="e.g. QA-SOP-014"
                className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg font-mono text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="tpl-rev-notes" className="block text-xs font-semibold text-slate-700">Revision Notes</label>
              <textarea
                id="tpl-rev-notes"
                value={template.versionNotes || ''}
                onChange={e => setTemplate({ ...template, versionNotes: e.target.value })}
                placeholder="Describe changes in this version..."
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[72px] transition-all"
              />
            </div>

            {template.versionHistory && template.versionHistory.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowVersionHistory(prev => !prev)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900 py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    Version History ({template.versionHistory.length})
                  </span>
                  {showVersionHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showVersionHistory && (
                  <div className="mt-2.5 space-y-2 max-h-48 overflow-y-auto pr-1">
                    {template.versionHistory.map((entry, idx) => (
                      <div key={idx} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                        <div className="flex items-center justify-between font-semibold">
                          <span className="font-mono text-primary">{entry.version}</span>
                          <span className="text-[11px] text-slate-500 tabular-nums">{entry.effectiveDate || formatDate(entry.updatedAt)}</span>
                        </div>
                        {entry.notes && <p className="text-slate-700">{entry.notes}</p>}
                        {entry.updatedBy && <p className="text-[11px] text-slate-500">By: {entry.updatedBy}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Questions List */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Questions ({template.questions?.length || 0})</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Current Total:{' '}
                <span className={cn(
                  "font-semibold tabular-nums",
                  (template.questions?.reduce((sum, q) => sum + (q.marks || 0), 0) || 0) === 100 ? "text-emerald-700" : "text-rose-600"
                )}>
                  {template.questions?.reduce((sum, q) => sum + (q.marks || 0), 0) || 0} / 100
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setTemplate(prev => ({ ...prev, questions: distributeMarks(prev.questions || []) }))}
                className="inline-flex items-center gap-2 px-3.5 h-9 bg-primary/10 text-primary border border-primary/20 rounded-lg text-sm font-medium hover:bg-primary/15 transition-colors"
                title="Equally distribute 100 marks across all questions"
              >
                <Sparkles className="w-4 h-4" />
                <span>Auto-Balance</span>
              </button>
              <button
                onClick={addQuestion}
                className="inline-flex items-center gap-2 px-3.5 h-9 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add Question</span>
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {template.questions?.map((q, index) => (
              <div key={q.id} className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden group">
                <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <GripVertical className="w-4 h-4 text-slate-400 cursor-grab" />
                    <span className="text-xs font-semibold text-slate-700 tabular-nums">Q{index + 1}</span>
                    <select
                      value={q.type}
                      aria-label={`Question ${index + 1} type`}
                      onChange={e => updateQuestion(q.id, { type: e.target.value as any })}
                      className="h-8 bg-white border border-slate-200 rounded-md px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="mcq">Multiple Choice</option>
                      <option value="true_false">True / False</option>
                      <option value="short_answer">Short Answer</option>
                      <option value="descriptive">Descriptive</option>
                      <option value="rating">Rating Scale</option>
                      <option value="file_upload">File Upload</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-500">Weightage:</span>
                      <div className="min-w-12 bg-white border border-slate-200 rounded-md px-2 py-1 text-xs text-center font-semibold text-slate-800 tabular-nums">
                        {q.marks}%
                      </div>
                    </div>
                    <button
                      onClick={() => removeQuestion(q.id)}
                      aria-label={`Remove question ${index + 1}`}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="p-5 space-y-4">
                  <textarea
                    value={q.text}
                    onChange={e => updateQuestion(q.id, { text: e.target.value })}
                    placeholder="Enter question text here..."
                    className="w-full px-3 py-2 bg-slate-50/50 border border-slate-200 rounded-lg text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 resize-none outline-none focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                    rows={2}
                  />

                  {q.type === 'mcq' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {q.options?.map((opt, i) => (
                        <div key={i} className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-600 shrink-0">
                            {String.fromCharCode(65 + i)}
                          </div>
                          <input
                            type="text"
                            value={opt}
                            onChange={e => {
                              const newOpts = [...(q.options || [])];
                              newOpts[i] = e.target.value;
                              updateQuestion(q.id, { options: newOpts });
                            }}
                            placeholder={`Option ${i + 1}`}
                            className="flex-1 h-9 bg-white border border-slate-200 rounded-lg px-3 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {q.type === 'true_false' && (
                    <div className="flex gap-3">
                      {['True', 'False'].map(val => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => updateQuestion(q.id, { correctAnswer: val })}
                          className={cn(
                            "px-5 h-9 rounded-lg border text-sm font-medium transition-colors",
                            q.correctAnswer === val
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                          )}
                        >
                          {val}
                        </button>
                      ))}
                    </div>
                  )}

                  {q.type === 'file_upload' && (
                    <div className="p-4 bg-slate-50 rounded-lg border border-dashed border-slate-300 flex flex-col items-center gap-2">
                      <FileUp className="w-5 h-5 text-slate-500" />
                      <span className="text-sm font-medium text-slate-700">Candidate will be asked to upload a file (PDF, DOC, DOCX)</span>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-xs text-slate-500">Allowed formats:</span>
                        <div className="flex gap-1.5">
                          {['PDF', 'DOC', 'DOCX'].map(ext => (
                            <span key={ext} className="px-2 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-semibold uppercase text-slate-700">{ext}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {template.questions?.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 px-6 bg-white rounded-xl border-2 border-dashed border-slate-200 text-center">
                <div className="w-12 h-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-3">
                  <Sparkles className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-slate-900">Add your first question</h3>
                <p className="text-sm text-slate-500 mt-1">Click &ldquo;Add Question&rdquo; above to start building your questionnaire.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add Department Modal */}
      {isDeptModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-dept-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
        >
          <div className="bg-white w-full max-w-md rounded-xl border border-slate-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
              <h2 id="add-dept-title" className="text-base font-semibold text-slate-900">Add Department</h2>
              <button
                onClick={() => setIsDeptModalOpen(false)}
                aria-label="Close add department modal"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddDept} className="p-6 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="new-dept-name" className="block text-xs font-semibold text-slate-700">Department Name</label>
                <input
                  id="new-dept-name"
                  type="text"
                  required
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  value={newDept.name}
                  onChange={(e) => setNewDept({ ...newDept, name: e.target.value })}
                  placeholder="e.g. Engineering"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="new-dept-desc" className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  id="new-dept-desc"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[100px]"
                  value={newDept.description}
                  onChange={(e) => setNewDept({ ...newDept, description: e.target.value })}
                  placeholder="Brief description of the department..."
                />
              </div>
              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsDeptModalOpen(false)}
                  className="px-4 h-10 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
                >
                  <span>Create Department</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      {isPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tpl-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
        >
          <div className="bg-white w-full max-w-3xl max-h-[90vh] rounded-xl border border-slate-200 shadow-xl overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 id="tpl-preview-title" className="text-lg font-semibold text-slate-900">{template.name || 'Untitled Template'}</h2>
                  {formatQuestionnaireVersion(template.version) && (
                    <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 text-xs font-mono font-semibold">
                      {formatQuestionnaireVersion(template.version)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  {template.skillCategory || 'No Category'} • {template.difficulty} • {template.duration} mins
                  {template.documentCode ? ` • Code: ${template.documentCode}` : ''}
                  {template.effectiveDate ? ` • Effective: ${template.effectiveDate}` : ''}
                </p>
              </div>
              <button
                onClick={() => setIsPreviewOpen(false)}
                aria-label="Close template preview"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-5 text-sm">
                  <div className="flex items-center gap-2 text-slate-600">
                    <Clock className="w-4 h-4 text-slate-400" />
                    <span>Duration: <span className="text-slate-900 font-semibold tabular-nums">{template.duration} Minutes</span></span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Award className="w-4 h-4 text-slate-400" />
                    <span>Total Weightage: <span className="text-slate-900 font-semibold tabular-nums">{template.totalMarks.toFixed(1)}%</span></span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <FileText className="w-4 h-4 text-slate-400" />
                    <span>Questions: <span className="text-slate-900 font-semibold tabular-nums">{template.questions?.length || 0}</span></span>
                  </div>
                </div>

                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Instructions</h4>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">{template.instructions || 'No special instructions provided.'}</p>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="font-semibold text-base text-slate-900 border-b border-slate-200 pb-2">Assessment Content</h3>
                {template.questions?.map((q, idx) => (
                  <div key={q.id} className="space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/40">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex gap-3">
                        <span className="shrink-0 w-6 h-6 rounded-md bg-primary/10 text-primary border border-primary/20 flex items-center justify-center text-xs font-semibold tabular-nums">
                          {idx + 1}
                        </span>
                        <p className="font-medium text-slate-900 text-sm">{q.text || 'Empty question text'}</p>
                      </div>
                      <span className="text-[11px] font-semibold px-2 py-0.5 bg-white border border-slate-200 text-slate-700 rounded-md whitespace-nowrap tabular-nums">
                        {q.marks.toFixed(1)}% Weightage
                      </span>
                    </div>

                    {q.type === 'mcq' && q.options && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 ml-9">
                        {q.options.map((opt, i) => (
                          <div key={i} className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-800">
                            <span className="w-5 h-5 rounded-full border border-slate-200 bg-slate-50 flex items-center justify-center text-[10px] font-semibold text-slate-600 shrink-0">
                              {String.fromCharCode(65 + i)}
                            </span>
                            <span>{opt || `Option ${i + 1}`}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'true_false' && (
                      <div className="flex gap-3 ml-9">
                        {['True', 'False'].map(val => (
                          <div key={val} className="px-4 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-800">
                            {val}
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'short_answer' && (
                      <div className="ml-9 h-10 w-full max-w-md border-b-2 border-dashed border-slate-300" />
                    )}

                    {q.type === 'descriptive' && (
                      <div className="ml-9 space-y-2.5">
                        <div className="h-4 w-full border-b border-dashed border-slate-300" />
                        <div className="h-4 w-full border-b border-dashed border-slate-300" />
                        <div className="h-4 w-3/4 border-b border-dashed border-slate-300" />
                      </div>
                    )}

                    {q.type === 'file_upload' && (
                      <div className="ml-9 p-4 border border-dashed border-slate-300 bg-white rounded-lg flex flex-col items-center gap-2 text-slate-500">
                        <FileUp className="w-5 h-5" />
                        <span className="text-xs">File upload area</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/80 flex justify-end">
              <button
                onClick={() => setIsPreviewOpen(false)}
                className="px-5 h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
