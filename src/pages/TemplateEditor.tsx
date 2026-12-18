import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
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
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Lock
} from 'lucide-react';
import { firestoreService } from '../services/firestoreService';
import { Template, Question, Department, TemplateVersionEntry } from '../types';
import { cn, formatDate, formatQuestionnaireVersion } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import type { ExtractedTemplateDraft } from '../services/aiService';
import { startPerfTimer } from '../utils/perfMonitor';

interface UploadMetaState {
  fileName: string;
  fileSize?: number;
  departmentId?: string;
  departmentName?: string;
  extractedCount?: number;
  missingAnswerCount?: number;
}

function isQuestionMissingCorrectAnswer(q: Question): boolean {
  if (q.type === 'descriptive' || q.type === 'file_upload' || q.type === 'rating') {
    return false;
  }
  if (q.type === 'mcq') {
    if (typeof q.correctAnswer !== 'string' || !q.correctAnswer.trim()) return true;
    const opts = q.options || [];
    return !opts.some((opt) => opt.trim() !== '' && opt.trim() === String(q.correctAnswer).trim());
  }
  if (q.type === 'multi_select') {
    if (!Array.isArray(q.correctAnswer) || q.correctAnswer.length === 0) return true;
    const opts = new Set((q.options || []).map((o) => o.trim()).filter(Boolean));
    return !q.correctAnswer.some((ans) => opts.has(String(ans).trim()));
  }
  if (q.type === 'true_false') {
    return q.correctAnswer !== 'True' && q.correctAnswer !== 'False';
  }
  if (q.type === 'short_answer') {
    return typeof q.correctAnswer !== 'string' || !q.correctAnswer.trim();
  }
  return false;
}

export default function TemplateEditor() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const canManageTemplates = hasPermission('manage_templates');

  const routeState = (location.state || {}) as {
    importedTemplate?: ExtractedTemplateDraft;
    uploadMeta?: UploadMetaState;
    returnToDepartmentId?: string;
  };

  const preselectedDeptId = searchParams.get('departmentId') || '';
  const isDepartmentLocked = Boolean(!id && preselectedDeptId && preselectedDeptId !== 'unassigned');

  const [loading, setLoading] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isDeptModalOpen, setIsDeptModalOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [newDept, setNewDept] = useState({ name: '', description: '' });
  const [initialTemplate, setInitialTemplate] = useState<Partial<Template> | null>(null);
  const [uploadMeta] = useState<UploadMetaState | null>(routeState.uploadMeta || null);

  const [template, setTemplate] = useState<Partial<Template>>(() => {
    if (!id && routeState.importedTemplate) {
      const imp = routeState.importedTemplate;
      return {
        name: imp.name || '',
        description: imp.description || '',
        departmentId: preselectedDeptId && preselectedDeptId !== 'unassigned' ? preselectedDeptId : '',
        skillCategory: imp.skillCategory || '',
        difficulty: imp.difficulty || 'medium',
        duration: imp.duration || 30,
        passMark: 80,
        totalMarks: 100,
        instructions: imp.instructions || '',
        questions: (imp.questions || []).map((q) => ({
          id: q.id,
          type: q.type,
          text: q.text,
          options: q.options,
          correctAnswer: q.correctAnswer,
          marks: q.marks
        })),
        status: 'draft',
        version: '',
        effectiveDate: formatDate(new Date()),
        versionNotes: '',
        documentCode: '',
        versionHistory: []
      };
    }

    return {
      name: '',
      description: '',
      departmentId: preselectedDeptId && preselectedDeptId !== 'unassigned' ? preselectedDeptId : '',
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
    };
  });

  // Track pre-existing legacy questions on edits that were saved prior to answer-key enforcement
  const legacyMissingAnswerIds = useMemo(() => {
    const set = new Set<string>();
    if (id && initialTemplate?.questions) {
      for (const q of initialTemplate.questions) {
        if (isQuestionMissingCorrectAnswer(q)) {
          set.add(q.id);
        }
      }
    }
    return set;
  }, [id, initialTemplate]);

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
      const stopTimer = startPerfTimer('page', 'TemplateEditor');
      if (id) setLoading(true);
      try {
        const [data, depts] = await Promise.all([
          id ? firestoreService.getDocument<Template>('templates', id) : Promise.resolve(null),
          firestoreService.getCollection<Department>('departments')
        ]);
        setDepartments(depts);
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
      } finally {
        if (id) setLoading(false);
        stopTimer();
      }
    };
    loadData();
  }, [id]);

  // Pre-fill category from pre-selected department when creating inside a department if blank
  useEffect(() => {
    if (!id && isDepartmentLocked && departments.length > 0 && !template.skillCategory && !routeState.importedTemplate) {
      const matchedDept = departments.find((d) => d.id === preselectedDeptId);
      if (matchedDept?.name) {
        setTemplate((prev) => (prev.skillCategory ? prev : { ...prev, skillCategory: matchedDept.name }));
      }
    }
  }, [id, isDepartmentLocked, departments, preselectedDeptId]);

  const missingAnswerQuestionIds = useMemo(() => {
    const set = new Set<string>();
    for (const q of template.questions || []) {
      const isLegacyExempt = Boolean(id && legacyMissingAnswerIds.has(q.id));
      if (!isLegacyExempt && isQuestionMissingCorrectAnswer(q)) {
        set.add(q.id);
      }
    }
    return set;
  }, [template.questions, id, legacyMissingAnswerIds]);

  const backTargetUrl = useMemo(() => {
    const deptCtx = routeState.returnToDepartmentId || preselectedDeptId;
    if (deptCtx) return `/templates/department/${encodeURIComponent(deptCtx)}`;
    return '/templates';
  }, [routeState.returnToDepartmentId, preselectedDeptId]);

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
      setTemplate((prev) => ({ ...prev, departmentId: deptId }));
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
    if (!template.name?.trim()) {
      toast.error('Template Name is required');
      return;
    }
    if (!template.departmentId) {
      toast.error('Department is required');
      return;
    }
    if (!template.skillCategory?.trim()) {
      toast.error('Category / Skill is required');
      return;
    }
    if (!template.questions || template.questions.length === 0) {
      toast.error('At least one question is required');
      return;
    }

    for (let i = 0; i < template.questions.length; i++) {
      const q = template.questions[i];
      if (!q.text?.trim()) {
        toast.error(`Question ${i + 1} text is required`);
        document.getElementById(`question-card-${q.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (q.type === 'mcq' || q.type === 'multi_select') {
        if (!q.options || q.options.length < 2 || q.options.some((opt) => !opt?.trim())) {
          toast.error(`All options for Question ${i + 1} must be filled`);
          document.getElementById(`question-card-${q.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      const isLegacyExempt = Boolean(id && legacyMissingAnswerIds.has(q.id));
      if (!isLegacyExempt && isQuestionMissingCorrectAnswer(q)) {
        toast.error(`Question ${i + 1} requires a correct answer or must be marked as Descriptive.`);
        document.getElementById(`question-card-${q.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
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

      const cleanedQuestions: Question[] = (template.questions || []).map((q) => ({
        id: q.id,
        type: q.type,
        text: q.text.trim(),
        ...(q.options ? { options: q.options.map((o) => o.trim()) } : {}),
        ...(q.correctAnswer !== undefined && q.correctAnswer !== '' ? { correctAnswer: q.correctAnswer } : {}),
        marks: q.marks,
        ...(q.section ? { section: q.section } : {}),
        ...(q.difficulty ? { difficulty: q.difficulty } : {})
      }));

      const contentChanged = Boolean(
        initialTemplate && (
          initialTemplate.name !== template.name ||
          initialTemplate.description !== template.description ||
          initialTemplate.instructions !== template.instructions ||
          initialTemplate.duration !== template.duration ||
          initialTemplate.status !== template.status ||
          JSON.stringify(initialTemplate.questions || []) !== JSON.stringify(cleanedQuestions)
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
        name: template.name.trim(),
        skillCategory: template.skillCategory.trim(),
        questions: cleanedQuestions,
        version: finalVersion,
        effectiveDate,
        versionNotes: (template.versionNotes || '').trim(),
        documentCode: (template.documentCode || '').trim(),
        versionHistory: existingHistory,
        createdBy: template.createdBy || user?.uid,
        updatedAt: nowIso
      };

      const deptName = departments.find((d) => d.id === data.departmentId)?.name || data.departmentId;

      if (id) {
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
          if (initialTemplate.departmentId !== data.departmentId) {
            const oldDept = departments.find((d) => d.id === initialTemplate.departmentId)?.name || initialTemplate.departmentId || 'Unassigned';
            changes.push({ field: 'department', from: oldDept, to: deptName });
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
          { templateId: id, templateName: data.name, departmentId: data.departmentId, departmentName: deptName, version: finalVersion, effectiveDate },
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
        data.totalMarks = 100;
        data.passMark = 80;
        const newId = await firestoreService.createDocument('templates', data);

        if (uploadMeta) {
          await firestoreService.logActivity(
            'Uploaded Question Document',
            'Templates',
            {
              templateId: newId,
              templateName: data.name,
              departmentId: data.departmentId,
              departmentName: deptName,
              sourceFileName: uploadMeta.fileName,
              questionCount: cleanedQuestions.length
            },
            user?.uid,
            user?.email,
            {
              entityType: 'template',
              entityId: newId,
              entityTitle: finalVersion ? `${data.name} (${finalVersion})` : data.name,
              why: `To extract ${cleanedQuestions.length} question(s) from "${uploadMeta.fileName}" into ${deptName}.`,
              idempotencyKey: `upload-doc-${newId}`
            }
          );
        }

        await firestoreService.logActivity(
          'Created Template',
          'Templates',
          {
            templateId: newId,
            templateName: data.name,
            departmentId: data.departmentId,
            departmentName: deptName,
            questionCount: cleanedQuestions.length,
            ...(uploadMeta ? { sourceFileName: uploadMeta.fileName } : {}),
            version: finalVersion,
            effectiveDate
          },
          user?.uid,
          user?.email,
          {
            entityType: 'template',
            entityId: newId,
            entityTitle: finalVersion ? `${data.name} (${finalVersion})` : data.name,
            changes: finalVersion ? [{ field: 'version', from: '-', to: finalVersion }] : [],
            why: uploadMeta
              ? `To create a new standardized assessment questionnaire template from uploaded file "${uploadMeta.fileName}".`
              : 'To create a new standardized assessment questionnaire template.',
            idempotencyKey: `create-tpl-${newId}`
          }
        );
        toast.success(finalVersion ? `Template created (${finalVersion})` : 'Template created');
      }
      navigate(`/templates/department/${encodeURIComponent(data.departmentId)}`);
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
    setTemplate((prev) => {
      const newQuestions = distributeMarks([...(prev.questions || []), newQuestion]);
      return { ...prev, questions: newQuestions, totalMarks: 100 };
    });
  };

  const removeQuestion = (qId: string) => {
    setTemplate((prev) => {
      const filtered = prev.questions?.filter((q) => q.id !== qId) || [];
      const newQuestions = distributeMarks(filtered);
      return { ...prev, questions: newQuestions, totalMarks: 100 };
    });
  };

  const updateQuestion = (qId: string, updates: Partial<Question>) => {
    setTemplate((prev) => {
      const newQuestions =
        prev.questions?.map((q) => {
          if (q.id !== qId) return q;
          const merged = { ...q, ...updates };
          if (updates.type && updates.type !== q.type) {
            if (updates.type === 'mcq' || updates.type === 'multi_select') {
              merged.options = q.options && q.options.length >= 2 ? q.options : ['', '', '', ''];
              merged.correctAnswer = updates.type === 'multi_select' ? [] : '';
            } else if (updates.type === 'true_false') {
              merged.options = undefined;
              merged.correctAnswer = q.correctAnswer === 'True' || q.correctAnswer === 'False' ? q.correctAnswer : '';
            } else if (updates.type === 'short_answer') {
              merged.options = undefined;
              merged.correctAnswer = typeof q.correctAnswer === 'string' ? q.correctAnswer : '';
            } else {
              merged.options = undefined;
              merged.correctAnswer = undefined;
            }
          }
          return merged;
        }) || [];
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

  const totalMarksSum = template.questions?.reduce((sum, q) => sum + (q.marks || 0), 0) || 0;

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative sm:sticky sm:top-0 bg-slate-50/95 backdrop-blur-xs py-3 sm:py-4 z-10 border-b border-slate-200">
        <div className="flex items-start sm:items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(backTargetUrl)}
            aria-label="Back to templates"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-2 text-slate-600 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200 rounded-lg transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {id ? 'Edit Template' : uploadMeta ? 'Review Uploaded Questions' : 'New Assessment Template'}
              </h1>
              {formatQuestionnaireVersion(template.version) && (
                <span className="px-2 py-0.5 rounded-md text-xs font-mono font-semibold bg-primary/10 text-primary border border-primary/20">
                  {formatQuestionnaireVersion(template.version)}
                </span>
              )}
            </div>
            <p className="text-sm text-slate-600 mt-0.5">Configure your assessment structure, versioning details, and questions.</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 w-full sm:w-auto sm:self-auto">
          <button
            type="button"
            onClick={() => setIsPreviewOpen(true)}
            className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 h-11 sm:h-10 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors shadow-2xs"
          >
            <Eye className="w-4 h-4 text-slate-500" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={loading}
            className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-5 h-11 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 shadow-2xs"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{id ? 'Save Template' : 'Create Template'}</span>
          </button>
        </div>
      </div>

      {uploadMeta && (
        <div
          className={cn(
            'rounded-xl border p-4 flex items-start gap-3',
            missingAnswerQuestionIds.size > 0
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          )}
        >
          {missingAnswerQuestionIds.size > 0 ? (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          ) : (
            <Sparkles className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
          )}
          <div className="text-sm space-y-0.5">
            <p className="font-semibold">
              Imported {template.questions?.length || 0} question{(template.questions?.length || 0) === 1 ? '' : 's'} from &ldquo;{uploadMeta.fileName}&rdquo;
            </p>
            <p className="text-xs opacity-90">
              {missingAnswerQuestionIds.size > 0
                ? `${missingAnswerQuestionIds.size} highlighted question${missingAnswerQuestionIds.size === 1 ? ' is' : 's are'} missing a correct answer. Select the correct answer or mark as Descriptive before clicking Create Template.`
                : 'Review questions, options, correct answers, weightage, and template details below before clicking Create Template.'}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Basic Info */}
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">Basic Configuration</h3>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="tpl-name" className="block text-xs font-semibold text-slate-700">
                  Template Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="tpl-name"
                  type="text"
                  value={template.name}
                  onChange={(e) => setTemplate({ ...template, name: e.target.value })}
                  placeholder="e.g. Senior Frontend Engineer Test"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-desc" className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  id="tpl-desc"
                  value={template.description}
                  onChange={(e) => setTemplate({ ...template, description: e.target.value })}
                  placeholder="Brief description of the assessment..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[84px] transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-inst" className="block text-xs font-semibold text-slate-700">Instructions</label>
                <textarea
                  id="tpl-inst"
                  value={template.instructions}
                  onChange={(e) => setTemplate({ ...template, instructions: e.target.value })}
                  placeholder="Specific instructions for the candidate..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[84px] transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="tpl-dept" className="block text-xs font-semibold text-slate-700">
                    Department <span className="text-rose-500">*</span>
                  </label>
                  {isDepartmentLocked && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                      <Lock className="w-3 h-3" /> Pre-selected
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <select
                    id="tpl-dept"
                    value={template.departmentId}
                    disabled={isDepartmentLocked}
                    onChange={(e) => setTemplate({ ...template, departmentId: e.target.value })}
                    className={cn(
                      'flex-1 h-10 px-3 border border-slate-200 rounded-lg text-sm text-slate-900 outline-none transition-all',
                      isDepartmentLocked
                        ? 'bg-slate-50 text-slate-700 cursor-not-allowed'
                        : 'bg-white focus:border-primary focus:ring-2 focus:ring-primary/20'
                    )}
                  >
                    <option value="">Select Department</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                  {!isDepartmentLocked && (
                    <button
                      type="button"
                      onClick={() => setIsDeptModalOpen(true)}
                      className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 w-11 h-11 sm:w-10 sm:h-10 flex items-center justify-center border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors shrink-0"
                      title="Add Department"
                      aria-label="Add Department"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tpl-skill" className="block text-xs font-semibold text-slate-700">
                  Category / Skill <span className="text-rose-500">*</span>
                </label>
                <input
                  id="tpl-skill"
                  type="text"
                  value={template.skillCategory}
                  onChange={(e) => setTemplate({ ...template, skillCategory: e.target.value })}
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
                    inputMode="numeric"
                    value={template.duration}
                    onChange={(e) => setTemplate({ ...template, duration: parseInt(e.target.value, 10) || 0 })}
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="tpl-difficulty" className="block text-xs font-semibold text-slate-700">Difficulty</label>
                  <select
                    id="tpl-difficulty"
                    value={template.difficulty}
                    onChange={(e) => setTemplate({ ...template, difficulty: e.target.value as any })}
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
                    onChange={(e) => setTemplate({ ...template, status: e.target.value as any })}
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
                onClick={() => setTemplate((prev) => ({ ...prev, version: bumpVersionString(prev.version), effectiveDate: formatDate(new Date()) }))}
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
                  onChange={(e) => setTemplate({ ...template, version: e.target.value })}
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
                  onChange={(e) => setTemplate({ ...template, effectiveDate: e.target.value })}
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
                onChange={(e) => setTemplate({ ...template, documentCode: e.target.value })}
                placeholder="e.g. QA-SOP-014"
                className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg font-mono text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="tpl-rev-notes" className="block text-xs font-semibold text-slate-700">Revision Notes</label>
              <textarea
                id="tpl-rev-notes"
                value={template.versionNotes || ''}
                onChange={(e) => setTemplate({ ...template, versionNotes: e.target.value })}
                placeholder="Describe changes in this version..."
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[72px] transition-all"
              />
            </div>

            {template.versionHistory && template.versionHistory.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowVersionHistory((prev) => !prev)}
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
                <span
                  className={cn(
                    'font-semibold tabular-nums',
                    totalMarksSum === 100 ? 'text-emerald-700' : 'text-rose-600'
                  )}
                >
                  {totalMarksSum} / 100
                </span>
                {missingAnswerQuestionIds.size > 0 && (
                  <span className="ml-2 text-amber-700 font-semibold">
                    • {missingAnswerQuestionIds.size} missing answer key
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setTemplate((prev) => ({ ...prev, questions: distributeMarks(prev.questions || []) }))}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-3.5 h-11 sm:h-9 bg-primary/10 text-primary border border-primary/20 rounded-lg text-sm font-medium hover:bg-primary/15 transition-colors"
                title="Equally distribute 100 marks across all questions"
              >
                <Sparkles className="w-4 h-4" />
                <span>Auto-Balance</span>
              </button>
              <button
                type="button"
                onClick={addQuestion}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-3.5 h-11 sm:h-9 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add Question</span>
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {template.questions?.map((q, index) => {
              const needsAnswer = missingAnswerQuestionIds.has(q.id);
              return (
                <div
                  key={q.id}
                  id={`question-card-${q.id}`}
                  className={cn(
                    'bg-white rounded-xl border shadow-xs overflow-hidden group transition-colors',
                    needsAnswer ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200'
                  )}
                >
                  <div
                    className={cn(
                      'px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3',
                      needsAnswer ? 'bg-amber-50/70 border-amber-200' : 'bg-slate-50/80 border-slate-200'
                    )}
                  >
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <GripVertical className="w-4 h-4 text-slate-400 cursor-grab" />
                      <span className="text-xs font-semibold text-slate-700 tabular-nums">Q{index + 1}</span>
                      <select
                        value={q.type}
                        aria-label={`Question ${index + 1} type`}
                        onChange={(e) => updateQuestion(q.id, { type: e.target.value as any })}
                        className="h-10 sm:h-8 bg-white border border-slate-200 rounded-md px-2.5 text-sm sm:text-xs font-medium text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                      >
                        <option value="mcq">Multiple Choice</option>
                        <option value="multi_select">Multiple Select</option>
                        <option value="true_false">True / False</option>
                        <option value="short_answer">Short Answer</option>
                        <option value="descriptive">Descriptive</option>
                        <option value="rating">Rating Scale</option>
                        <option value="file_upload">File Upload</option>
                      </select>
                      {needsAnswer && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-300 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          Needs Correct Answer
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-slate-500">Weightage:</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={100}
                          aria-label={`Question ${index + 1} weightage`}
                          value={q.marks}
                          onChange={(e) => updateQuestion(q.id, { marks: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)) })}
                          className="w-16 h-9 sm:h-auto bg-white border border-slate-200 rounded-md px-2 py-1 text-sm sm:text-xs text-center font-semibold text-slate-800 tabular-nums outline-none focus:border-primary"
                        />
                        <span className="text-xs font-medium text-slate-500">%</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeQuestion(q.id)}
                        aria-label={`Remove question ${index + 1}`}
                        className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="p-5 space-y-4">
                    <textarea
                      value={q.text}
                      onChange={(e) => updateQuestion(q.id, { text: e.target.value })}
                      placeholder="Enter question text here..."
                      className="w-full px-3 py-2 bg-slate-50/50 border border-slate-200 rounded-lg text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 resize-none outline-none focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                      rows={2}
                    />

                    {(q.type === 'mcq' || q.type === 'multi_select') && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span>
                            {q.type === 'mcq'
                              ? 'Options (click the check circle to mark the correct answer):'
                              : 'Options (click checkboxes to mark all correct answers):'}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuestion(q.id, { options: [...(q.options || []), ''] })}
                            className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" /> Add Option
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {q.options?.map((opt, i) => {
                            const isSelectedCorrect =
                              q.type === 'multi_select'
                                ? Array.isArray(q.correctAnswer) && opt.trim() !== '' && q.correctAnswer.includes(opt)
                                : opt.trim() !== '' && q.correctAnswer === opt;

                            return (
                              <div key={i} className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={!opt.trim()}
                                  onClick={() => {
                                    if (!opt.trim()) return;
                                    if (q.type === 'multi_select') {
                                      const prevArr = Array.isArray(q.correctAnswer) ? [...q.correctAnswer] : [];
                                      const nextArr = prevArr.includes(opt)
                                        ? prevArr.filter((v) => v !== opt)
                                        : [...prevArr, opt];
                                      updateQuestion(q.id, { correctAnswer: nextArr });
                                    } else {
                                      updateQuestion(q.id, { correctAnswer: opt });
                                    }
                                  }}
                                  title={opt.trim() ? 'Mark as correct answer' : 'Enter option text first'}
                                  aria-label={`Mark option ${String.fromCharCode(65 + i)} as correct answer`}
                                  className={cn(
                                    'w-10 h-10 sm:w-7 sm:h-7 rounded-md border flex items-center justify-center text-xs font-semibold shrink-0 transition-colors',
                                    isSelectedCorrect
                                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50'
                                  )}
                                >
                                  {isSelectedCorrect ? <CheckCircle2 className="w-4 h-4" /> : String.fromCharCode(65 + i)}
                                </button>
                                <input
                                  type="text"
                                  value={opt}
                                  onChange={(e) => {
                                    const oldVal = opt;
                                    const nextVal = e.target.value;
                                    const newOpts = [...(q.options || [])];
                                    newOpts[i] = nextVal;
                                    const updates: Partial<Question> = { options: newOpts };
                                    if (q.type === 'mcq' && q.correctAnswer === oldVal) {
                                      updates.correctAnswer = nextVal;
                                    } else if (q.type === 'multi_select' && Array.isArray(q.correctAnswer) && q.correctAnswer.includes(oldVal)) {
                                      updates.correctAnswer = q.correctAnswer
                                        .map((ans) => (ans === oldVal ? nextVal : ans))
                                        .filter((ans) => ans.trim() !== '');
                                    }
                                    updateQuestion(q.id, updates);
                                  }}
                                  placeholder={`Option ${i + 1}`}
                                  className={cn(
                                    'flex-1 h-11 sm:h-9 bg-white border rounded-lg px-3 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all min-w-0',
                                    isSelectedCorrect ? 'border-emerald-300 bg-emerald-50/30' : 'border-slate-200'
                                  )}
                                />
                                {(q.options?.length || 0) > 2 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const newOpts = (q.options || []).filter((_, idx) => idx !== i);
                                      const updates: Partial<Question> = { options: newOpts };
                                      if (q.type === 'mcq' && q.correctAnswer === opt) {
                                        updates.correctAnswer = '';
                                      } else if (q.type === 'multi_select' && Array.isArray(q.correctAnswer)) {
                                        updates.correctAnswer = q.correctAnswer.filter((ans) => ans !== opt);
                                      }
                                      updateQuestion(q.id, updates);
                                    }}
                                    aria-label={`Remove option ${i + 1}`}
                                    className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1 text-slate-400 hover:text-rose-600 rounded shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {q.type === 'true_false' && (
                      <div className="space-y-1.5">
                        <span className="text-xs text-slate-500 block">Correct Answer:</span>
                        <div className="flex gap-3">
                          {['True', 'False'].map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => updateQuestion(q.id, { correctAnswer: val })}
                              className={cn(
                                'px-5 min-h-[44px] sm:min-h-0 h-11 sm:h-9 rounded-lg border text-sm font-medium transition-colors',
                                q.correctAnswer === val
                                  ? 'bg-primary text-primary-foreground border-primary'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              )}
                            >
                              {val}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {q.type === 'short_answer' && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-slate-600 block">
                          Expected / Correct Answer Key
                        </label>
                        <input
                          type="text"
                          value={typeof q.correctAnswer === 'string' ? q.correctAnswer : ''}
                          onChange={(e) => updateQuestion(q.id, { correctAnswer: e.target.value })}
                          placeholder="Enter expected answer key (or switch type to Descriptive)..."
                          className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                    )}

                    {q.type === 'descriptive' && (
                      <p className="text-xs text-slate-500 italic">
                        Descriptive question — no fixed answer key required; evaluated during review.
                      </p>
                    )}

                    {q.type === 'file_upload' && (
                      <div className="p-4 bg-slate-50 rounded-lg border border-dashed border-slate-300 flex flex-col items-center gap-2">
                        <FileUp className="w-5 h-5 text-slate-500" />
                        <span className="text-sm font-medium text-slate-700">Candidate will be asked to upload a file (PDF, DOC, DOCX)</span>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs text-slate-500">Allowed formats:</span>
                          <div className="flex gap-1.5">
                            {['PDF', 'DOC', 'DOCX'].map((ext) => (
                              <span key={ext} className="px-2 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-semibold uppercase text-slate-700">{ext}</span>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {needsAnswer && (
                      <div className="pt-2 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800">
                        <span>No correct answer set yet. Select the correct answer above or mark this question as Descriptive.</span>
                        <button
                          type="button"
                          onClick={() => updateQuestion(q.id, { type: 'descriptive' })}
                          className="px-2.5 py-1 bg-white border border-amber-300 text-amber-900 rounded-md font-semibold hover:bg-amber-100 transition-colors"
                        >
                          Mark as Descriptive
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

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
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden pb-safe max-h-[92dvh] flex flex-col">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 shrink-0">
              <h2 id="add-dept-title" className="text-base font-semibold text-slate-900">Add Department</h2>
              <button
                type="button"
                onClick={() => setIsDeptModalOpen(false)}
                aria-label="Close add department modal"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddDept} className="p-4 sm:p-6 space-y-4 overflow-y-auto">
              <div className="space-y-1.5">
                <label htmlFor="new-dept-name" className="block text-xs font-semibold text-slate-700">Department Name</label>
                <input
                  id="new-dept-name"
                  type="text"
                  required
                  className="w-full h-11 sm:h-10 px-3 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  value={newDept.name}
                  onChange={(e) => setNewDept({ ...newDept, name: e.target.value })}
                  placeholder="e.g. Engineering"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="new-dept-desc" className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  id="new-dept-desc"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[100px]"
                  value={newDept.description}
                  onChange={(e) => setNewDept({ ...newDept, description: e.target.value })}
                  placeholder="Brief description of the department..."
                />
              </div>
              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsDeptModalOpen(false)}
                  className="flex-1 sm:flex-none px-4 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 sm:flex-none px-5 min-h-[44px] sm:min-h-0 h-11 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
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
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="bg-white w-full max-w-3xl max-h-[92dvh] sm:max-h-[90vh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden flex flex-col">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/80 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 id="tpl-preview-title" className="text-base sm:text-lg font-semibold text-slate-900 break-words">{template.name || 'Untitled Template'}</h2>
                  {formatQuestionnaireVersion(template.version) && (
                    <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 text-xs font-mono font-semibold">
                      {formatQuestionnaireVersion(template.version)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-0.5 break-words">
                  {template.skillCategory || 'No Category'} • {template.difficulty} • {template.duration} mins
                  {template.documentCode ? ` • Code: ${template.documentCode}` : ''}
                  {template.effectiveDate ? ` • Effective: ${template.effectiveDate}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPreviewOpen(false)}
                aria-label="Close template preview"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-5 text-sm">
                  <div className="flex items-center gap-2 text-slate-600">
                    <Clock className="w-4 h-4 text-slate-400" />
                    <span>Duration: <span className="text-slate-900 font-semibold tabular-nums">{template.duration} Minutes</span></span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Award className="w-4 h-4 text-slate-400" />
                    <span>Total Weightage: <span className="text-slate-900 font-semibold tabular-nums">{(template.totalMarks || 100).toFixed(1)}%</span></span>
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

                    {(q.type === 'mcq' || q.type === 'multi_select') && q.options && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 ml-0 sm:ml-9">
                        {q.options.map((opt, i) => (
                          <div key={i} className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-800">
                            <span className="w-5 h-5 rounded-full border border-slate-200 bg-slate-50 flex items-center justify-center text-[10px] font-semibold text-slate-600 shrink-0">
                              {String.fromCharCode(65 + i)}
                            </span>
                            <span className="break-words">{opt || `Option ${i + 1}`}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'true_false' && (
                      <div className="flex gap-3 ml-0 sm:ml-9">
                        {['True', 'False'].map((val) => (
                          <div key={val} className="px-4 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-800">
                            {val}
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'short_answer' && (
                      <div className="ml-0 sm:ml-9 h-10 w-full max-w-md border-b-2 border-dashed border-slate-300" />
                    )}

                    {q.type === 'descriptive' && (
                      <div className="ml-0 sm:ml-9 space-y-2.5">
                        <div className="h-4 w-full border-b border-dashed border-slate-300" />
                        <div className="h-4 w-full border-b border-dashed border-slate-300" />
                        <div className="h-4 w-3/4 border-b border-dashed border-slate-300" />
                      </div>
                    )}

                    {q.type === 'file_upload' && (
                      <div className="ml-0 sm:ml-9 p-4 border border-dashed border-slate-300 bg-white rounded-lg flex flex-col items-center gap-2 text-slate-500">
                        <FileUp className="w-5 h-5" />
                        <span className="text-xs">File upload area</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="px-4 sm:px-6 py-4 border-t border-slate-200 bg-slate-50/80 flex justify-end pb-safe shrink-0">
              <button
                type="button"
                onClick={() => setIsPreviewOpen(false)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-5 h-11 sm:h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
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
