import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Plus,
  Search,
  Filter,
  Edit2,
  Trash2,
  FileUp,
  FileText,
  AlertCircle,
  X,
  Eye,
  Clock,
  Award,
  BookOpen,
  Settings,
  Mail,
  Building2,
  FolderOpen,
  ChevronRight,
  Loader2,
  ArrowLeft
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { firestoreService } from '../services/firestoreService';
import { where } from 'firebase/firestore';
import { toast } from 'sonner';
import { Template, Department, TrainingRegisterTemplateConfig } from '../types';
import { formatDate, cn, formatQuestionnaireVersion } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { trainingRegisterService, DEFAULT_TEMPLATE_CONFIG } from '../services/trainingRegisterService';
import { TrainingRegisterTemplateEditorModal } from '../components/TrainingRegisterTemplateEditorModal';
import { BrandLogo } from '../components/BrandLogo';
import { extractQuestionsFromDocument, validateQuestionDocumentFile } from '../services/aiService';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { startPerfTimer } from '../utils/perfMonitor';

export default function TemplateList() {
  const { departmentId } = useParams<{ departmentId?: string }>();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const canManageTemplates = hasPermission('manage_templates');
  const [activeTab, setActiveTab] = useState<'assessments' | 'training_register'>('assessments');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'draft' | 'inactive'>('all');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<Template | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Document upload extraction state (non-blocking)
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isMountedRef = useRef(true);
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null);

  // Training Register template state
  const [trainingConfig, setTrainingConfig] = useState<TrainingRegisterTemplateConfig>(DEFAULT_TEMPLATE_CONFIG);
  const [isRegisterEditorOpen, setIsRegisterEditorOpen] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (departmentId) {
      setActiveTab('assessments');
    }
  }, [departmentId]);

  useEffect(() => {
    let active = true;
    const stopTimer = startPerfTimer('page', 'TemplateList');
    const loadData = async () => {
      try {
        const [depts, regConfig, tplData] = await Promise.all([
          firestoreService.getCollection<Department>('departments'),
          trainingRegisterService.getTemplateConfig(),
          firestoreService.getCollection<Template>('templates')
        ]);
        if (!active) return;
        setDepartments(depts);
        setTrainingConfig(regConfig);
        setTemplates([...tplData].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
      } catch (err) {
        console.error('Failed to load data:', err);
      } finally {
        if (active) setLoading(false);
        stopTimer();
      }
    };
    loadData();

    const handleCacheUpdate = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.collectionName === 'templates') {
        if (Array.isArray(detail?.data)) {
          setTemplates([...detail.data].sort((a: Template, b: Template) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
        } else {
          firestoreService.getCollection<Template>('templates')
            .then((tplData) => {
              if (active) {
                setTemplates([...tplData].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
              }
            })
            .catch(() => {});
        }
      }
    };

    window.addEventListener('assesspro:cache-updated', handleCacheUpdate);
    window.addEventListener('assesspro:cache-invalidated', handleCacheUpdate);
    return () => {
      active = false;
      window.removeEventListener('assesspro:cache-updated', handleCacheUpdate);
      window.removeEventListener('assesspro:cache-invalidated', handleCacheUpdate);
    };
  }, [user]);

  const activeDeptIds = useMemo(() => new Set(departments.map((d) => d.id)), [departments]);

  const isUnassignedTemplate = (t: Template) => !t.departmentId || !activeDeptIds.has(t.departmentId);

  const currentDepartment = useMemo(() => {
    if (!departmentId) return null;
    if (departmentId === 'unassigned') {
      return {
        id: 'unassigned',
        name: 'General / Unassigned',
        description: 'Templates not yet linked to a specific department.'
      } as Department;
    }
    return departments.find((d) => d.id === departmentId) || null;
  }, [departmentId, departments]);

  const departmentTemplates = useMemo(() => {
    if (!departmentId) return templates;
    if (departmentId === 'unassigned') {
      return templates.filter((t) => isUnassignedTemplate(t));
    }
    return templates.filter((t) => t.departmentId === departmentId);
  }, [templates, departmentId, activeDeptIds]);

  const matchesTemplateQuery = (t: Template, queryText: string) => {
    const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
    if (!matchesStatus) return false;
    if (!queryText) return true;
    return (
      t.name.toLowerCase().includes(queryText) ||
      (t.skillCategory || '').toLowerCase().includes(queryText) ||
      (t.documentCode || '').toLowerCase().includes(queryText)
    );
  };

  const debouncedSearchTerm = useDebouncedValue(searchTerm, 300);
  const normalizedQuery = debouncedSearchTerm.trim().toLowerCase();

  const filteredTemplates = useMemo(
    () => departmentTemplates.filter((t) => matchesTemplateQuery(t, normalizedQuery)),
    [departmentTemplates, normalizedQuery, statusFilter]
  );

  const departmentCards = useMemo(() => {
    const cards: Array<{
      id: string;
      name: string;
      description?: string;
      isUnassigned?: boolean;
      allTemplates: Template[];
      matchedTemplates: Template[];
      deptMatchesQuery: boolean;
    }> = departments.map((dept) => {
      const deptTemplates = templates.filter((t) => t.departmentId === dept.id);
      const deptMatchesQuery =
        !normalizedQuery ||
        dept.name.toLowerCase().includes(normalizedQuery) ||
        (dept.description || '').toLowerCase().includes(normalizedQuery);
      const matchedTemplates = deptTemplates.filter((t) => matchesTemplateQuery(t, normalizedQuery));

      return {
        id: dept.id,
        name: dept.name,
        description: dept.description,
        allTemplates: deptTemplates,
        matchedTemplates,
        deptMatchesQuery
      };
    });

    const unassigned = templates.filter((t) => isUnassignedTemplate(t));
    if (unassigned.length > 0) {
      const deptMatchesQuery =
        !normalizedQuery || 'general / unassigned'.includes(normalizedQuery);
      const matchedTemplates = unassigned.filter((t) => matchesTemplateQuery(t, normalizedQuery));
      cards.push({
        id: 'unassigned',
        name: 'General / Unassigned',
        description: 'Questionnaires without an assigned department',
        isUnassigned: true,
        allTemplates: unassigned,
        matchedTemplates,
        deptMatchesQuery
      });
    }

    return cards.filter((card) => {
      if (statusFilter !== 'all') {
        return card.matchedTemplates.length > 0;
      }
      if (!normalizedQuery) return true;
      return card.deptMatchesQuery || card.matchedTemplates.length > 0;
    });
  }, [departments, templates, activeDeptIds, normalizedQuery, statusFilter]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !departmentId) return;

    const validationError = validateQuestionDocumentFile(file);
    if (validationError) {
      setError(validationError);
      toast.error(validationError);
      return;
    }

    setError(null);
    setUploadingFileName(file.name);
    try {
      const extracted = await extractQuestionsFromDocument(file);
      if (!isMountedRef.current) return;
      const missingCount = extracted.questions.filter((q) => q.missingAnswer).length;
      toast.success(
        missingCount > 0
          ? `Extracted ${extracted.questions.length} questions. ${missingCount} need a correct answer.`
          : `Extracted ${extracted.questions.length} questions successfully.`
      );
      navigate(`/templates/new?departmentId=${encodeURIComponent(departmentId)}`, {
        state: {
          importedTemplate: extracted,
          uploadMeta: {
            fileName: file.name,
            fileSize: file.size,
            departmentId,
            departmentName: currentDepartment?.name || '',
            extractedCount: extracted.questions.length,
            missingAnswerCount: missingCount
          }
        }
      });
    } catch (err: any) {
      console.error('Question upload parsing failed:', err);
      const msg = err?.message || 'Failed to extract questions from the uploaded document.';
      if (isMountedRef.current) {
        setError(msg);
      }
      toast.error(msg);
    } finally {
      if (isMountedRef.current) {
        setUploadingFileName(null);
      }
    }
  };

  const handleDelete = async (id: string) => {
    if (!canManageTemplates) {
      toast.error('Access denied: You do not have permission to delete templates.');
      setDeleteConfirmId(null);
      return;
    }
    const template = templates.find((t) => t.id === id);
    try {
      setError(null);

      // Delete related assignments and their submissions
      const assignments = await firestoreService.getCollection<any>('assignments', [
        where('templateId', '==', id)
      ]);

      const submissionLists = await Promise.all(
        assignments.map((assign) =>
          firestoreService.getCollection<any>('submissions', [where('assignmentId', '==', assign.id)])
        )
      );
      const submissionIds = submissionLists.flat().map((sub) => sub.id).filter(Boolean);
      const assignmentIds = assignments.map((a) => a.id).filter(Boolean);

      await Promise.all([
        firestoreService.deleteDocumentsBatch('submissions', submissionIds),
        firestoreService.deleteDocumentsBatch('assignments', assignmentIds)
      ]);

      await firestoreService.deleteDocument('templates', id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      await firestoreService.logActivity(
        'Deleted Template',
        'Templates',
        {
          templateId: id,
          templateName: template?.name,
          version: formatQuestionnaireVersion(template?.version) || undefined,
          deletedAssignmentsCount: assignments.length
        },
        user?.uid,
        user?.email,
        {
          entityType: 'template',
          entityId: id,
          entityTitle: template?.name,
          why: 'To remove an obsolete questionnaire template and its linked assignments.'
        }
      );
      setDeleteConfirmId(null);
      toast.success(`Template and ${assignments.length} related assignments deleted successfully`);
    } catch (error: any) {
      console.error('Error deleting template:', error);
      setError('Failed to delete template. You might not have permission.');
      setDeleteConfirmId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Templates Management</h1>
          <p className="text-sm text-slate-500 mt-1">Design assessment questionnaires and configure standard SOP training register specifications.</p>
        </div>
        {activeTab === 'assessments' && canManageTemplates && !departmentId && (
          <div className="flex w-full sm:w-auto gap-3">
            <Link
              to="/templates/new"
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors shadow-xs whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create Template</span>
            </Link>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto pb-px">
        <button
          type="button"
          onClick={() => setActiveTab('assessments')}
          className={cn(
            'flex items-center gap-2 px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0',
            activeTab === 'assessments'
              ? 'border-primary text-primary font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          )}
        >
          <FileText className="w-4 h-4" />
          <span>Assessment Questionnaires ({templates.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('training_register');
            if (departmentId) navigate('/templates');
          }}
          className={cn(
            'flex items-center gap-2 px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0',
            activeTab === 'training_register'
              ? 'border-primary text-primary font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          )}
        >
          <BookOpen className="w-4 h-4" />
          <span>Training Register Template ({trainingConfig.documentCode})</span>
        </button>
      </div>

      {activeTab === 'training_register' ? (
        <div className="space-y-6">
          {/* Training Register Template Specification Card */}
          <div className="bg-card border border-slate-200 rounded-xl p-6 sm:p-8 shadow-xs space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2.5">
                  <span className="px-2.5 py-0.5 bg-primary/10 border border-primary/15 text-primary font-semibold text-xs rounded-full">
                    SOP Compliance Template
                  </span>
                  <span className="text-xs font-mono font-semibold text-slate-500">
                    Ref: {trainingConfig.documentCode} {trainingConfig.version}
                  </span>
                </div>
                <h2 className="text-xl font-semibold text-slate-900">Standard Training Register Template</h2>
                <p className="text-sm text-slate-500">
                  Controls the master header, logo, default metadata, dropdown training modes, footer versioning, and post-completion notification routing.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                {canManageTemplates && (
                  <button
                    type="button"
                    onClick={() => setIsRegisterEditorOpen(true)}
                    className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors shadow-xs whitespace-nowrap"
                  >
                    <Settings className="w-4 h-4" /> Edit Template Settings
                  </button>
                )}
                <Link
                  to="/training-registers"
                  className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <BookOpen className="w-4 h-4 text-slate-500" /> View Registers
                </Link>
              </div>
            </div>

            {/* Template Properties Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 sm:p-4 bg-slate-50/80 rounded-lg border border-slate-200/80 min-w-0">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 block font-semibold">Document Code</span>
                <span className="text-sm sm:text-base font-semibold text-slate-900 font-mono mt-1 block truncate">{trainingConfig.documentCode}</span>
              </div>
              <div className="p-3.5 sm:p-4 bg-slate-50/80 rounded-lg border border-slate-200/80 min-w-0">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 block font-semibold">Template Version</span>
                <span className="text-sm sm:text-base font-semibold text-slate-900 font-mono mt-1 block truncate">{trainingConfig.version}</span>
              </div>
              <div className="p-3.5 sm:p-4 bg-slate-50/80 rounded-lg border border-slate-200/80 min-w-0">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 block font-semibold">Effective Date</span>
                <span className="text-sm sm:text-base font-semibold text-slate-900 font-mono tabular-nums mt-1 block truncate">{trainingConfig.effectiveDate}</span>
              </div>
              <div className="p-3.5 sm:p-4 bg-slate-50/80 rounded-lg border border-slate-200/80 min-w-0">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 block font-semibold">Confidentiality</span>
                <span className="text-sm sm:text-base font-semibold text-slate-900 mt-1 block truncate">{trainingConfig.confidentialText}</span>
              </div>
            </div>

            {/* Training Modes Config */}
            <div className="space-y-2.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Configured Modes of Training (Dropdown Options)
              </h3>
              <div className="flex flex-wrap gap-2">
                {trainingConfig.availableModes.map((mode) => (
                  <span
                    key={mode}
                    className="px-3 py-1 bg-slate-100 rounded-full text-xs font-medium border border-slate-200 text-slate-700"
                  >
                    {mode}
                  </span>
                ))}
              </div>
            </div>

            {/* Notification routing */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
              <div className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-emerald-600" /> Quality Team Notification List
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {trainingConfig.qualityTeamEmails.map((e) => (
                    <span key={e} className="px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs font-medium rounded-full border border-emerald-200 break-all">
                      {e}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-sky-600" /> IT Team Notification List
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {trainingConfig.itTeamEmails.map((e) => (
                    <span key={e} className="px-2.5 py-1 bg-sky-50 text-sky-700 text-xs font-medium rounded-full border border-sky-200 break-all">
                      {e}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Live Document Preview Mock */}
            <div className="space-y-2 pt-4 border-t border-slate-200">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Standard Register Header &amp; Footer Layout
              </span>
              <div className="p-4 bg-slate-50/70 border border-dashed border-slate-300 rounded-xl space-y-3 text-xs">
                <div className="flex flex-wrap justify-between items-center gap-1 text-slate-500">
                  <span className="font-semibold text-slate-800">[Company Logo - Top Left]</span>
                  <span className="text-xs">Training Register Template</span>
                </div>
                <div className="text-center font-semibold text-sm text-slate-900 underline">
                  Training Register
                </div>
                <div className="border border-slate-200 bg-white p-2.5 text-center text-slate-500 italic rounded-lg">
                  Training Title | Date (DD-MMM-YYYY) | Mode of Training | Start &amp; End Time | Trainer Signature &amp; Date | Assessment Conducted
                </div>
                <div className="border border-slate-200 bg-white p-2.5 text-center text-slate-500 italic rounded-lg">
                  Attendees List (S.No, Trainee Name, Date and Digital Signature)
                </div>
                <div className="flex flex-wrap justify-between items-center gap-1.5 text-[11px] text-slate-500 font-mono pt-2 border-t border-slate-200">
                  <span>{trainingConfig.documentCode} {trainingConfig.version} | Date: {trainingConfig.effectiveDate}</span>
                  <span className="font-semibold text-slate-700">{trainingConfig.confidentialText}</span>
                  <span>Page 1 of 1</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Department Breadcrumb & Header when inside Level 2 */}
          {departmentId && (
            <div className="bg-card p-4 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Link to="/templates" className="hover:text-primary transition-colors inline-flex items-center gap-1">
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Templates</span>
                  </Link>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  <span className="text-slate-900 font-semibold truncate">{currentDepartment?.name || 'Department'}</span>
                </nav>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-lg font-semibold text-slate-900">{currentDepartment?.name || 'Department Not Found'}</h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-primary/10 border border-primary/15 text-primary text-xs font-semibold tabular-nums">
                    {departmentTemplates.length} {departmentTemplates.length === 1 ? 'Template' : 'Templates'}
                  </span>
                </div>
                {currentDepartment?.description && (
                  <p className="text-xs text-slate-500">{currentDepartment.description}</p>
                )}
              </div>

              {canManageTemplates && currentDepartment && (
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
                    onChange={handleFileSelected}
                    className="hidden"
                    aria-label="Upload Word or PDF question document"
                  />
                  <button
                    type="button"
                    disabled={Boolean(uploadingFileName)}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors shadow-2xs disabled:opacity-60 whitespace-nowrap"
                  >
                    {uploadingFileName ? (
                      <Loader2 className="w-4 h-4 animate-spin text-primary" />
                    ) : (
                      <FileUp className="w-4 h-4 text-primary" />
                    )}
                    <span>{uploadingFileName ? 'Extracting...' : 'Upload Questions'}</span>
                  </button>
                  <Link
                    to={`/templates/new?departmentId=${encodeURIComponent(departmentId)}`}
                    className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors shadow-xs whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Template</span>
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Non-blocking upload progress banner */}
          {uploadingFileName && (
            <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 flex items-center gap-3">
              <Loader2 className="w-5 h-5 text-sky-600 animate-spin shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-sky-900 truncate">
                  Parsing &ldquo;{uploadingFileName}&rdquo;...
                </p>
                <p className="text-xs text-sky-700 mt-0.5">
                  Extracting questions, options, and answer keys. You will review everything in the editor before saving.
                </p>
              </div>
            </div>
          )}

          {/* Search & Filter Bar */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 bg-card p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  aria-label={departmentId ? 'Search templates by name or category' : 'Search departments or templates'}
                  placeholder={
                    departmentId
                      ? 'Search templates by name or category...'
                      : 'Search departments or questionnaire templates...'
                  }
                  className="w-full h-11 sm:h-10 pl-9 pr-4 bg-white border border-slate-300 rounded-lg text-base sm:text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                aria-expanded={showFilters}
                className={cn(
                  'min-h-[44px] sm:min-h-0 h-11 sm:h-10 flex items-center justify-center gap-2 px-3.5 border rounded-lg text-sm font-medium transition-colors shrink-0',
                  showFilters || statusFilter !== 'all'
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                )}
              >
                <Filter className="w-4 h-4" />
                <span>Filters{statusFilter !== 'all' ? `: ${statusFilter}` : ''}</span>
              </button>
            </div>

            {showFilters && (
              <div className="bg-card px-4 py-3 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Status:</span>
                  {(['all', 'active', 'draft', 'inactive'] as const).map((statusOpt) => (
                    <button
                      key={statusOpt}
                      type="button"
                      onClick={() => setStatusFilter(statusOpt)}
                      className={cn(
                        'min-h-[36px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-lg text-xs font-medium border transition-colors capitalize',
                        statusFilter === statusOpt
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      )}
                    >
                      {statusOpt === 'all' ? 'All Statuses' : statusOpt}
                    </button>
                  ))}
                </div>
                {(statusFilter !== 'all' || searchTerm) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setSearchTerm('');
                    }}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="bg-rose-50 text-rose-700 p-4 rounded-xl border border-rose-200 flex items-center gap-3">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-medium">{error}</p>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setError(null)}
                className="ml-auto p-1 hover:bg-rose-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-44 bg-card border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex justify-between">
                    <div className="h-5 w-16 bg-slate-200 rounded-full" />
                    <div className="h-5 w-16 bg-slate-100 rounded" />
                  </div>
                  <div className="h-5 w-3/4 bg-slate-200 rounded" />
                  <div className="h-4 w-full bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : !departmentId ? (
            /* Level 1: Department Cards View */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {departmentCards.map((card) => {
                const displayTemplates =
                  normalizedQuery || statusFilter !== 'all' ? card.matchedTemplates : card.allTemplates;
                const activeCount = card.allTemplates.filter((t) => t.status === 'active').length;
                const draftCount = card.allTemplates.filter((t) => t.status === 'draft').length;

                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => navigate(`/templates/department/${encodeURIComponent(card.id)}`)}
                    className="text-left bg-card p-5 rounded-xl border border-slate-200 shadow-xs hover:border-primary/40 hover:shadow-sm transition-all group flex flex-col"
                  >
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-xl border flex items-center justify-center shrink-0',
                          card.isUnassigned
                            ? 'bg-slate-100 text-slate-600 border-slate-200'
                            : 'bg-primary/10 text-primary border-primary/15'
                        )}
                      >
                        {card.isUnassigned ? (
                          <FolderOpen className="w-5 h-5" />
                        ) : (
                          <Building2 className="w-5 h-5" />
                        )}
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 border border-slate-200 text-slate-700 tabular-nums whitespace-nowrap">
                        {card.allTemplates.length} {card.allTemplates.length === 1 ? 'Template' : 'Templates'}
                      </span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-900 group-hover:text-primary transition-colors">
                      {card.name}
                    </h3>
                    <p className="text-sm text-slate-500 mt-1 line-clamp-2 flex-1">
                      {card.description || 'Assessment questionnaires assigned to this department.'}
                    </p>

                    {(normalizedQuery || statusFilter !== 'all') && displayTemplates.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {displayTemplates.slice(0, 3).map((t) => (
                          <span
                            key={t.id}
                            className="px-2 py-0.5 rounded-md bg-primary/5 border border-primary/15 text-[11px] font-medium text-primary truncate max-w-[180px]"
                          >
                            {t.name}
                          </span>
                        ))}
                        {displayTemplates.length > 3 && (
                          <span className="text-[11px] font-medium text-slate-500 self-center">
                            +{displayTemplates.length - 3} more
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-5 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500 w-full">
                      <div className="flex items-center gap-2.5 tabular-nums">
                        <span className="text-emerald-700 font-medium">{activeCount} Active</span>
                        {draftCount > 0 && (
                          <>
                            <span className="text-slate-300">•</span>
                            <span className="text-slate-600 font-medium">{draftCount} Draft</span>
                          </>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 font-semibold text-primary group-hover:translate-x-0.5 transition-transform">
                        <span>Open</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })}

              {departmentCards.length === 0 && (
                <div className="col-span-full flex flex-col items-center justify-center py-16 bg-card rounded-xl border border-dashed border-slate-300">
                  <Building2 className="w-10 h-10 text-slate-300 mb-3" />
                  <h3 className="text-base font-semibold text-slate-900">
                    {normalizedQuery || statusFilter !== 'all'
                      ? 'No matching departments or templates'
                      : 'No departments found'}
                  </h3>
                  <p className="text-sm text-slate-500 mt-0.5">
                    {normalizedQuery || statusFilter !== 'all'
                      ? 'Try adjusting your search or filter criteria.'
                      : 'Create a department in Admin > Departments or create a template directly.'}
                  </p>
                </div>
              )}
            </div>
          ) : !currentDepartment ? (
            <div className="flex flex-col items-center justify-center py-16 bg-card rounded-xl border border-dashed border-slate-300">
              <Building2 className="w-10 h-10 text-slate-300 mb-3" />
              <h3 className="text-base font-semibold text-slate-900">Department not found</h3>
              <p className="text-sm text-slate-500 mt-0.5">This department may have been removed.</p>
              <Link to="/templates" className="mt-3 text-sm text-primary font-semibold hover:underline">
                Back to Departments
              </Link>
            </div>
          ) : (
            /* Level 2: Templates inside Selected Department */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTemplates.map((template) => (
                <div key={template.id} className="bg-card p-5 rounded-xl border border-slate-200 shadow-xs hover:border-slate-300 hover:shadow-sm transition-all group relative flex flex-col">
                  <div className="flex items-start justify-between gap-2 mb-3.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <div
                        className={cn(
                          'px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border',
                          template.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        )}
                      >
                        {template.status}
                      </div>
                      {formatQuestionnaireVersion(template.version) && (
                        <span className="px-2 py-0.5 rounded-full bg-primary/10 border border-primary/15 text-primary text-[11px] font-mono font-semibold">
                          {formatQuestionnaireVersion(template.version)}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewTemplate(template)}
                        aria-label={`Preview ${template.name}`}
                        className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-primary transition-colors"
                        title="Preview Template"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {canManageTemplates && (
                        <>
                          <Link
                            to={`/templates/edit/${template.id}`}
                            state={{ returnToDepartmentId: departmentId }}
                            aria-label={`Edit ${template.name}`}
                            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors"
                            title="Edit Template"
                          >
                            <Edit2 className="w-4 h-4" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(template.id)}
                            aria-label={`Delete ${template.name}`}
                            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-1.5 hover:bg-rose-50 rounded-lg text-slate-500 hover:text-rose-600 transition-colors"
                            title="Delete Template"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <h3 className="text-base font-semibold text-slate-900 group-hover:text-primary transition-colors">{template.name}</h3>
                  <p className="text-sm text-slate-500 mt-1 line-clamp-2 flex-1">{template.description}</p>

                  <div className="mt-5 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="flex items-center gap-1 tabular-nums">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        {template.questions?.length || 0} Qs
                      </span>
                      <span className="flex items-center gap-1 text-emerald-700 font-semibold tabular-nums">
                        <Award className="w-3.5 h-3.5" />
                        100% (80% Pass)
                      </span>
                      <span className="bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full text-slate-600">{template.skillCategory}</span>
                    </div>
                    <span className="tabular-nums shrink-0">{template.effectiveDate || formatDate(template.updatedAt || template.createdAt)}</span>
                  </div>
                </div>
              ))}

              {filteredTemplates.length === 0 && (
                <div className="col-span-full flex flex-col items-center justify-center py-16 px-4 text-center bg-card rounded-xl border border-dashed border-slate-300">
                  <FileText className="w-10 h-10 text-slate-300 mb-3" />
                  <h3 className="text-base font-semibold text-slate-900">
                    {departmentTemplates.length === 0
                      ? 'No questionnaires yet. Create one or upload a document.'
                      : 'No matching templates found'}
                  </h3>
                  <p className="text-sm text-slate-500 mt-1">
                    {departmentTemplates.length === 0
                      ? `Add a new assessment questionnaire to ${currentDepartment.name} or import questions from a .docx or .pdf document.`
                      : 'Try adjusting your search query or status filter.'}
                  </p>
                  {canManageTemplates && departmentTemplates.length === 0 && (
                    <div className="mt-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-2.5 w-full sm:w-auto">
                      <button
                        type="button"
                        disabled={Boolean(uploadingFileName)}
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                      >
                        <FileUp className="w-4 h-4 text-primary" />
                        <span>Upload Questions</span>
                      </button>
                      <Link
                        to={`/templates/new?departmentId=${encodeURIComponent(departmentId)}`}
                        className="min-h-[44px] sm:min-h-0 h-11 sm:h-9 inline-flex items-center justify-center gap-2 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Create Template</span>
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Delete Confirmation Modal */}
          {deleteConfirmId && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-template-title"
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 backdrop-blur-xs p-0 sm:p-4"
            >
              <div className="bg-card w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden pb-safe">
                <div className="p-5 sm:p-6 text-center space-y-4">
                  <div className="w-12 h-12 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
                    <Trash2 className="w-5 h-5 text-rose-600" />
                  </div>
                  <div className="space-y-1">
                    <h2 id="delete-template-title" className="text-lg font-semibold text-slate-900">Delete Template</h2>
                    <p className="text-sm text-slate-500">Are you sure you want to delete this template? This action cannot be undone.</p>
                  </div>
                  <div className="flex gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmId(null)}
                      className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-9 border border-slate-200 bg-white rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(deleteConfirmId)}
                      className="flex-1 min-h-[44px] sm:min-h-0 h-11 sm:h-9 bg-destructive text-destructive-foreground rounded-lg text-sm font-semibold hover:bg-destructive/90 transition-colors"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Preview Modal */}
          {previewTemplate && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="preview-template-title"
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 backdrop-blur-xs p-0 sm:p-4"
            >
              <div className="bg-card w-full max-w-3xl max-h-[92dvh] sm:max-h-[90vh] rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden flex flex-col">
                <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/80 shrink-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 id="preview-template-title" className="text-base sm:text-lg font-semibold text-slate-900 break-words">{previewTemplate.name}</h2>
                      {formatQuestionnaireVersion(previewTemplate.version) && (
                        <span className="px-2 py-0.5 rounded-full bg-primary/10 border border-primary/15 text-primary text-xs font-mono font-semibold">
                          {formatQuestionnaireVersion(previewTemplate.version)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 break-words">
                      {previewTemplate.skillCategory} • {previewTemplate.difficulty} • {previewTemplate.duration} mins
                      {previewTemplate.documentCode ? ` • Code: ${previewTemplate.documentCode}` : ''}
                      {previewTemplate.effectiveDate ? ` • Effective: ${previewTemplate.effectiveDate}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Close preview"
                    onClick={() => setPreviewTemplate(null)}
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-4 sm:p-6 md:p-8 overflow-y-auto space-y-6">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                    <BrandLogo
                      size="md"
                      showAppName
                      appNameClassName="text-base font-semibold tracking-tight text-slate-900 leading-tight"
                    />
                  </div>

                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-5 text-sm">
                      <div className="flex items-center gap-2 text-slate-500">
                        <Clock className="w-4 h-4 text-slate-400" />
                        <span>Duration: <span className="text-slate-900 font-medium tabular-nums">{previewTemplate.duration} Minutes</span></span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-500">
                        <Award className="w-4 h-4 text-slate-400" />
                        <span>Total Weightage: <span className="text-slate-900 font-medium tabular-nums">100.0%</span></span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-500">
                        <FileText className="w-4 h-4 text-slate-400" />
                        <span>Questions: <span className="text-slate-900 font-medium tabular-nums">{previewTemplate.questions.length}</span></span>
                      </div>
                    </div>

                    <div className="p-4 bg-slate-50/80 rounded-xl border border-slate-200">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Instructions</h4>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{previewTemplate.instructions || 'No special instructions provided.'}</p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <h3 className="font-semibold text-base text-slate-900 border-b border-slate-200 pb-2">Assessment Content</h3>
                    {previewTemplate.questions.map((q, idx) => (
                      <div key={q.id} className="space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex gap-3">
                            <span className="flex-shrink-0 w-6 h-6 rounded-md bg-primary/10 text-primary flex items-center justify-center text-xs font-semibold tabular-nums">
                              {idx + 1}
                            </span>
                            <p className="font-medium text-slate-900 text-sm">{q.text}</p>
                          </div>
                          <span className="text-[11px] font-semibold px-2 py-0.5 bg-white border border-slate-200 rounded-full text-slate-600 tabular-nums whitespace-nowrap">
                            {q.marks.toFixed(1)}% Weightage
                          </span>
                        </div>

                        {(q.type === 'mcq' || q.type === 'multi_select') && q.options && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 ml-0 sm:ml-9">
                            {q.options.map((opt, i) => (
                              <div key={i} className="flex items-center gap-2 p-2.5 sm:p-2 rounded-lg border border-slate-200 bg-white text-sm text-slate-700">
                                <span className="w-5 h-5 rounded-full border border-slate-200 flex items-center justify-center text-[10px] font-semibold text-slate-500 shrink-0">
                                  {String.fromCharCode(65 + i)}
                                </span>
                                <span className="break-words">{opt}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === 'true_false' && (
                          <div className="flex gap-3 ml-0 sm:ml-9">
                            {['True', 'False'].map((val) => (
                              <div key={val} className="px-4 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700">
                                {val}
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === 'short_answer' && (
                          <div className="ml-0 sm:ml-9 h-9 w-full max-w-md border-b border-dashed border-slate-300" />
                        )}

                        {q.type === 'descriptive' && (
                          <div className="ml-0 sm:ml-9 space-y-2">
                            <div className="h-4 w-full border-b border-dashed border-slate-200" />
                            <div className="h-4 w-full border-b border-dashed border-slate-200" />
                            <div className="h-4 w-3/4 border-b border-dashed border-slate-200" />
                          </div>
                        )}

                        {q.type === 'file_upload' && (
                          <div className="ml-0 sm:ml-9 p-4 border border-dashed border-slate-300 rounded-xl bg-white flex flex-col items-center gap-1.5 text-slate-500">
                            <FileUp className="w-5 h-5 text-slate-400" />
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
                    onClick={() => setPreviewTemplate(null)}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
                  >
                    Close Preview
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Training Register Template Specification Editor Modal */}
      {isRegisterEditorOpen && (
        <TrainingRegisterTemplateEditorModal
          isOpen={isRegisterEditorOpen}
          onClose={() => setIsRegisterEditorOpen(false)}
          config={trainingConfig}
          onSaved={(updated) => setTrainingConfig(updated)}
          userId={user?.uid}
        />
      )}
    </div>
  );
}
