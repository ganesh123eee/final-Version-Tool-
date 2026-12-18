import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { 
  Clock, 
  CheckCircle2, 
  AlertCircle, 
  ChevronRight, 
  ChevronLeft, 
  Send,
  ShieldCheck,
  Loader2,
  Info,
  FileUp,
  FileText as FileIcon,
  X
} from 'lucide-react';
import { firestoreService, where, limit } from '../services/firestoreService';
import { notificationService } from '../services/notificationService';
import { Assignment, Template, Submission, Question, User, Department } from '../types';
import { cn, formatDateTime, formatId, formatQuestionnaireVersion } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { sanitizeReportBrandName } from '../utils/pdfBranding';
import { startPerfTimer } from '../utils/perfMonitor';

export default function AssessmentPortal() {
  const { assignmentId } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading, branding } = useAuth();
  
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [showWarning, setShowWarning] = useState(false);
  const [nextAssignmentId, setNextAssignmentId] = useState<string | null>(null);
  const [attemptsMade, setAttemptsMade] = useState(0);
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [starting, setStarting] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  const timerRef = useRef<any>(null);
  const startingRef = useRef(false);
  const submittingRef = useRef(false);
  const allowBackNavigationRef = useRef(false);
  const isQuestionAnswered = (qId: string) => {
    const ans = answers[qId];
    if (ans === undefined || ans === null) return false;
    if (typeof ans === 'string') return ans.trim() !== '';
    if (Array.isArray(ans)) return ans.length > 0;
    if (typeof ans === 'object') {
      // For file upload, check if it has data
      if (ans.hasOwnProperty('data')) return !!ans.data;
      return Object.keys(ans).length > 0;
    }
    return true;
  };

  const answeredCount = template?.questions?.filter(q => isQuestionAnswered(q.id)).length || 0;
  const totalQuestions = template?.questions?.length || 0;
  const progress = totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0;

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (started && !submitted && document.visibilityState === 'hidden') {
        setTabSwitchCount(prev => {
          const next = prev + 1;
          toast.error(`Security Warning: Tab switching is strictly prohibited! (${next} violation${next > 1 ? 's' : ''} recorded)`);
          return next;
        });
        setShowWarning(true);
      }
    };

    const handleBlur = () => {
      if (started && !submitted) {
        setTabSwitchCount(prev => {
          const next = prev + 1;
          toast.error(`Security Warning: Assessment window lost focus! (${next} violation${next > 1 ? 's' : ''} recorded)`);
          return next;
        });
        setShowWarning(true);
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (started && !submitted) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handleCopy = (e: ClipboardEvent) => {
      if (started && !submitted) {
        e.preventDefault();
        toast.error('Security Restriction: Copying text is strictly prohibited during the assessment.');
      }
    };

    const handleCut = (e: ClipboardEvent) => {
      if (started && !submitted) {
        e.preventDefault();
        toast.error('Security Restriction: Cutting text is strictly prohibited during the assessment.');
      }
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (started && !submitted) {
        e.preventDefault();
        toast.error('Security Restriction: Pasting text is strictly prohibited. Please type your answers manually.');
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (started && !submitted) {
        e.preventDefault();
        toast.error('Security Restriction: Right-click context menu is disabled during the assessment.');
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (started && !submitted) {
        const isModifier = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        if (isModifier && (key === 'c' || key === 'v' || key === 'x')) {
          e.preventDefault();
          toast.error('Keyboard shortcuts for Copy, Paste, and Cut are disabled during this assessment.');
        }
        if ((e.shiftKey && e.key === 'Insert') || (e.ctrlKey && e.key === 'Insert')) {
          e.preventDefault();
          toast.error('Pasting or copying via keyboard is prohibited.');
        }
      }
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('copy', handleCopy);
    window.addEventListener('cut', handleCut);
    window.addEventListener('paste', handlePaste);
    window.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('copy', handleCopy);
      window.removeEventListener('cut', handleCut);
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [started, submitted]);

  // Guard against accidental mobile back-swipe / browser back button during active attempt
  useEffect(() => {
    if (!started || submitted) return;
    allowBackNavigationRef.current = false;
    window.history.pushState({ portalGuard: true }, '', window.location.href);

    const handlePopState = () => {
      if (allowBackNavigationRef.current) return;
      window.history.pushState({ portalGuard: true }, '', window.location.href);
      setShowLeaveConfirm(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [started, submitted]);

  useEffect(() => {
    const loadData = async () => {
      if (!assignmentId) return;
      const endPerf = startPerfTimer('page', 'AssessmentPortal', { assignmentId });

      try {
        // Fast targeted queries - DO NOT download entire collections!
        const [assign, mySubs, allDepts] = await Promise.all([
          firestoreService.getDocument<Assignment>('assignments', assignmentId),
          user?.uid 
            ? firestoreService.getCollection<Submission>('submissions', [
                where('assignmentId', '==', assignmentId),
                where('employeeId', '==', user.uid)
              ])
            : Promise.resolve([]),
          firestoreService.getCollection<Department>('departments')
        ]);

        setDepartments(allDepts);

        if (!assign) {
          setAccessError('Assessment assignment not found.');
          setLoading(false);
          return;
        }

        // Verify current user is an authorized target of this assignment
        const isIndividualTarget =
          assign.type === 'individual' &&
          Boolean(
            user &&
            (assign.targetIds?.includes(user.uid) || assign.targetIds?.includes(user.email))
          );
        const isDeptTarget =
          assign.type === 'department' &&
          Boolean(user?.departmentId && assign.targetIds?.includes(user.departmentId));

        if (!isIndividualTarget && !isDeptTarget) {
          setAccessError('You are not assigned to this assessment. Access is restricted to designated trainees.');
          setLoading(false);
          return;
        }

        setAssignment(assign);

        // Check for expiration
        const now = new Date();
        const isExpired =
          assign.status === 'expired' ||
          (assign.dueDate && new Date(assign.dueDate) < now) ||
          (assign.linkExpiryDate && new Date(assign.linkExpiryDate) < now);

        if (isExpired) {
          const hasFinished = mySubs.some(s => s.status === 'submitted' || s.status === 'completed' || s.status === 'under_review');
          if (!hasFinished) {
            setAccessError('This assessment has expired and is no longer available.');
            setLoading(false);
            return;
          }
        }

          const temp = await firestoreService.getDocument<Template>('templates', assign.templateId);
          if (temp) {
            // Filter questions if selectedQuestionIds is provided
            if (assign.selectedQuestionIds && assign.selectedQuestionIds.length > 0) {
              temp.questions = temp.questions.filter(q => assign.selectedQuestionIds?.includes(q.id));
            }
            setTemplate(temp);
          }

          // Check attempts
          setAttemptsMade(mySubs.length);

          // Check for in-progress submission
          const inProgressSub = mySubs.find(s => s.status === 'in_progress');
          if (inProgressSub) {
            setSubmissionId(inProgressSub.id);
            setAnswers(inProgressSub.answers || {});
            setCurrentQuestionIndex(inProgressSub.currentQuestionIndex || 0);
            setTimeLeft(inProgressSub.timeLeft || (temp?.duration || 0) * 60);
            setTabSwitchCount(inProgressSub.tabSwitchCount || 0);
            setStarted(true);
          }

          // Fetch active assignments for sequential assessment flow (limited)
          firestoreService.getCollection<Assignment>('assignments', [
            where('status', '==', 'active'),
            limit(20)
          ]).then(activeAssigns => {
            const myPending = activeAssigns
              .filter(a => {
                const isTarget = a.type === 'individual' ? a.targetIds.includes(user?.uid || '') : a.targetIds.includes(user?.departmentId || '');
                return isTarget && a.id !== assignmentId;
              })
              .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
            
            if (myPending.length > 0) {
              setNextAssignmentId(myPending[0].id);
            }
          }).catch(console.error);
      } catch (err) {
        console.error('Error loading assessment:', err);
        toast.error('Failed to load assessment data.');
        endPerf({ error: true });
      } finally {
        endPerf();
        setLoading(false);
      }
    };
    loadData();
  }, [assignmentId, user]);

  useEffect(() => {
    if (started && timeLeft > 0) {
      timerRef.current = setInterval(() => {
        setTimeLeft(prev => {
          if (prev <= 1) {
            clearInterval(timerRef.current);
            handleSubmit(true);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => clearInterval(timerRef.current);
  }, [started, timeLeft]);

  useEffect(() => {
    if (started && !submitted && submissionId) {
      const updateDraft = async () => {
        try {
          await firestoreService.updateDocument('submissions', submissionId, {
            answers,
            currentQuestionIndex,
            timeLeft,
            tabSwitchCount,
            lastUpdatedAt: new Date().toISOString()
          });
        } catch (error) {
          console.error('Failed to update draft:', error);
        }
      };

      const timeout = setTimeout(updateDraft, 5000); // Update every 5 seconds
      return () => clearTimeout(timeout);
    }
  }, [started, submitted, submissionId, answers, currentQuestionIndex, timeLeft, tabSwitchCount]);

  const handleStart = async () => {
    if (!template || !assignmentId || !user || !assignment) return;
    if (starting || startingRef.current) return;

    if (assignment.attemptLimit && attemptsMade >= assignment.attemptLimit && !submissionId) {
      toast.error('Maximum attempt limit reached for this assessment.');
      return;
    }
    
    startingRef.current = true;
    setStarting(true);
    setLoading(true);
    try {
      // Create in-progress submission if it doesn't exist
      if (!submissionId) {
        const duration = template.duration || 30;
        const newSubmission: Partial<Submission> = {
          assignmentId,
          templateId: template.id,
          employeeId: user.uid,
          answers: {},
          status: 'in_progress',
          submittedAt: new Date().toISOString(),
          durationTaken: 0,
          tabSwitchCount: 0,
          currentQuestionIndex: 0,
          timeLeft: duration * 60,
          lastUpdatedAt: new Date().toISOString()
        };
        
        // Clean up any undefined fields just in case
        Object.keys(newSubmission).forEach(key => {
          if ((newSubmission as any)[key] === undefined) {
            delete (newSubmission as any)[key];
          }
        });

        const id = await firestoreService.createDocument('submissions', newSubmission);
        setSubmissionId(id);

        firestoreService.logActivity(
          'Started Assessment',
          'Assessments',
          {
            submissionId: id,
            assignmentId,
            templateId: template.id,
            templateName: template.name,
            templateVersion: formatQuestionnaireVersion(template.version) || undefined,
            employeeId: user.uid,
            reviewerId: assignment.reviewerId,
            initiatedByUid: assignment.assignedBy,
            involvedUsers: [
              {
                name: user.displayName,
                email: user.email,
                employeeId: user.employeeId,
                roleInActivity: 'Trainee / Candidate'
              }
            ],
            nextStepOwner: `${user.displayName} (${user.email})`,
            nextStepAction: 'Complete all assessment questions and submit for evaluation'
          },
          user.uid,
          user.email,
          {
            entityType: 'assessment_report',
            entityId: id,
            entityTitle: `${template.name} — ${user.displayName}`,
            why: 'To begin the assigned competency assessment attempt within the allowed schedule.',
            idempotencyKey: `started_assessment:${id}`
          }
        ).catch(console.error);
      }
      
      const duration = template.duration || 30;
      if (timeLeft === 0) {
        setTimeLeft(duration * 60);
      }
      setStarted(true);
    } catch (error) {
      console.error('Error starting assessment:', error);
      toast.error('Failed to start assessment');
    } finally {
      startingRef.current = false;
      setStarting(false);
      setLoading(false);
    }
  };

  const handleSubmit = async (isAutoSubmit: boolean = false) => {
    if (submitting || submittingRef.current || submitted || !submissionId) return;

    if (!isAutoSubmit && answeredCount < totalQuestions) {
      toast.error(`Please answer all questions before submitting. (${answeredCount}/${totalQuestions} answered)`);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const finalSubmission: Partial<Submission> = {
        answers,
        status: 'submitted',
        submittedAt: new Date().toISOString(),
        durationTaken: (template?.duration || 0) * 60 - timeLeft,
        tabSwitchCount,
        lastUpdatedAt: new Date().toISOString()
      };

      // 1. Commit the submission immediately
      await firestoreService.updateDocument('submissions', submissionId, finalSubmission);
      
      // 2. Mark submitted right away so user sees instant completion (<300ms)
      setSubmitted(true);
      if (timerRef.current) clearInterval(timerRef.current);
      toast.success('Assessment submitted successfully!');

      // 3. Process email notifications and activity logging asynchronously in background
      (async () => {
        try {
          const [reviewerUser, assignerUser] = await Promise.all([
            assignment?.reviewerId ? firestoreService.getDocument<User>('users', assignment.reviewerId).catch(() => null) : Promise.resolve(null),
            assignment?.assignedBy ? firestoreService.getDocument<User>('users', assignment.assignedBy).catch(() => null) : Promise.resolve(null)
          ]);

          const submitNotified: string[] = [
            reviewerUser
              ? `Assigned Assessor: ${reviewerUser.displayName} (${reviewerUser.email}) — ${reviewerUser.email ? 'Email & ' : ''}In-App Notification`
              : `Assigned Assessor (${assignment?.reviewerId || 'Reviewer'}) — Evaluation Notification`
          ];

          const portalOrgName = sanitizeReportBrandName(branding?.companyName || branding?.appName) || 'Enterprise Assessment Portal';

          firestoreService.logActivity(
            'Submitted Assessment',
            'Assessments',
            { 
              submissionId,
              assignmentId, 
              templateName: template?.name,
              templateVersion: formatQuestionnaireVersion(template?.version) || undefined,
              employeeId: user?.uid,
              reviewerId: assignment?.reviewerId,
              tabSwitchCount,
              initiatedByUid: assignerUser?.uid || assignment?.assignedBy,
              initiatedByName: assignerUser?.displayName,
              initiatedByEmail: assignerUser?.email,
              initiatedByEmployeeId: assignerUser?.employeeId,
              involvedUsers: [
                ...(assignerUser ? [{
                  name: assignerUser.displayName,
                  email: assignerUser.email,
                  employeeId: assignerUser.employeeId,
                  roleInActivity: 'Initiator / Assigner'
                }] : []),
                ...(user ? [{
                  name: user.displayName,
                  email: user.email,
                  employeeId: user.employeeId,
                  roleInActivity: 'Trainee / Submitter'
                }] : []),
                ...(reviewerUser ? [{
                  name: reviewerUser.displayName,
                  email: reviewerUser.email,
                  employeeId: reviewerUser.employeeId,
                  roleInActivity: 'Next Owner (Assessor)'
                }] : [])
              ],
              notifiedRecipients: submitNotified,
              nextStepOwner: reviewerUser
                ? `${reviewerUser.displayName} (${reviewerUser.email})`
                : (assignment?.reviewerId || 'Assigned Assessor'),
              nextStepAction: 'Perform Assessor evaluation, score answers, and finalize report'
            },
            user?.uid,
            user?.email,
            {
              entityType: 'assessment_report',
              entityId: submissionId,
              entityTitle: `${template?.name || 'Assessment'} — ${user?.displayName || user?.email}`,
              why: isAutoSubmit
                ? 'Assessment automatically submitted upon timer expiry to preserve completed answers for evaluation.'
                : 'Candidate submitted completed assessment responses for grading and Assessor sign-off.',
              idempotencyKey: `submitted_assessment:${submissionId}`
            }
          ).catch(console.error);

          // Auto-resolve the trainee's pending assignment notification
          if (user?.uid && assignmentId) {
            notificationService.resolveForUserAndRecord({
              userIds: [user.uid, user.email],
              relatedRecordId: assignmentId,
              linkPrefix: `/portal/${assignmentId}`,
              notificationTypes: ['assessment_assigned', 'auto_reassessment_assigned'],
              resolvedBy: user.uid
            }).catch(console.error);
          }

          // Notify Assigned Assessor of completion (standard)
          if (assignment?.reviewerId) {
            const reviewer = reviewerUser || await firestoreService.getDocument<User>('users', assignment.reviewerId);
            if (reviewer?.uid) {
              notificationService.createNotificationIfNotExists({
                userId: reviewer.uid,
                notificationType: 'evaluation_required',
                relatedRecordId: submissionId,
                title: `Evaluation Required: ${template?.name}`,
                message: `${user?.displayName || user?.email} submitted ${template?.name}. Click to evaluate.`,
                type: 'info',
                link: `/evaluate/${submissionId}`
              }).catch(console.error);
            }
            if (reviewer?.email) {
              const reviewLink = `${window.location.origin}/evaluate/${submissionId}`;
              const verText = formatQuestionnaireVersion(template?.version);
              const emailData = {
                to: reviewer.email,
                subject: `Assessment Completed: ${template?.name} - Evaluation Required`,
                html: `
                  <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
                    <div style="text-align: center; margin-bottom: 20px;">
                      <h1 style="color: #0f172a; margin: 0;">${portalOrgName}</h1>
                      <p style="color: #64748b; margin: 5px 0 0 0;">Training &amp; Assessment Portal</p>
                    </div>
                    <h2 style="color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px;">Assessment Completed</h2>
                    <p>Hello <strong>${reviewer.displayName}</strong>,</p>
                    <p>An employee has completed the assessment <strong>${template?.name}</strong>${verText ? ` (${verText})` : ''}.</p>
                    <div style="background-color: #f8fafc; padding: 20px; border-radius: 12px; margin: 25px 0; border: 1px solid #f1f5f9;">
                      <p style="margin: 0; color: #475569;"><strong>Employee:</strong> ${user?.displayName || user?.email}</p>
                      <p style="margin: 10px 0 0 0; color: #475569;"><strong>Submitted At:</strong> ${formatDateTime(new Date())}</p>
                      <p style="margin: 10px 0 0 0; color: #475569;"><strong>Assessment:</strong> ${template?.name}</p>
                    </div>
                    <p>Please evaluate the answers as the assigned Assessor.</p>
                    <div style="text-align: center; margin: 30px 0;">
                      <a href="${reviewLink}" style="display: inline-block; background-color: #2563eb; color: white; padding: 14px 32px; text-decoration: none; border-radius: 10px; font-weight: bold; font-size: 16px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.2);">Evaluate Now</a>
                    </div>
                    <p style="color: #64748b; font-size: 14px; text-align: center; margin-top: 20px;">
                      If the button doesn't work, copy and paste this link into your browser:<br>
                      <a href="${reviewLink}" style="color: #2563eb; word-break: break-all;">${reviewLink}</a>
                    </p>
                  </div>
                `
              };

              firestoreService.createDocument('mail', {
                ...emailData,
                status: 'pending',
                sentAt: null
              }).catch(console.error);

              fetch('/api/send-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...emailData, background: true }),
              }).catch(console.error);
            }
          }
        } catch (bgError) {
          console.warn('Background notification error:', bgError);
        }
      })();
      
      // Auto-redirect if it was a timeout and there's a next assessment
      if (timeLeft === 0 && nextAssignmentId) {
        toast.info('Time is up! Redirecting to the next assessment...');
        setTimeout(() => {
          window.location.href = `/portal/${nextAssignmentId}`;
        }, 2000);
      }
    } catch (error) {
      console.error('Submission error:', error);
      toast.error('Failed to submit assessment. Please try again.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-slate-200 border-t-primary rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-500">Loading assessment...</p>
        </div>
      </div>
    );
  }

  if (accessError) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 p-4 pt-safe pb-safe">
        <div className="max-w-md w-full bg-card border border-slate-200 rounded-xl shadow-sm p-6 sm:p-8 text-center space-y-4">
          <div className="w-11 h-11 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">Assessment Unavailable</h2>
            <p className="text-sm text-slate-500">{accessError}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/my-assessments')}
            className="min-h-[44px] h-10 px-5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            Back to My Assessments
          </button>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="flex flex-col items-center justify-center min-h-dvh pt-safe pb-safe gap-6 bg-slate-50 p-4 overflow-y-auto">
        <div className="p-8 bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col items-center gap-5 max-w-md w-full text-center">
          <div className="flex flex-col items-center gap-2">
            <BrandLogo area="portal" size="lg" />
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{branding.appName}</span>
          </div>
          
          <div className="w-14 h-14 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7 text-emerald-600" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Assessment Submitted</h1>
            <p className="text-sm text-slate-500 mt-1.5">Your answers have been securely recorded. The assigned reviewer will evaluate your submission shortly.</p>
          </div>
          <div className="w-full p-3.5 bg-slate-50 border border-slate-200/80 rounded-lg text-sm text-left">
            <div className="flex justify-between items-center">
              <span className="text-slate-500 text-xs uppercase font-semibold tracking-wider">Status</span>
              <span className="font-semibold text-amber-700 uppercase text-[11px] px-2.5 py-0.5 bg-amber-50 border border-amber-200 rounded-full">Under Review</span>
            </div>
          </div>
          
          <div className="w-full space-y-2.5">
            {nextAssignmentId ? (
              <button 
                type="button"
                onClick={() => {
                  window.location.href = `/portal/${nextAssignmentId}`;
                }}
                className="w-full h-10 bg-primary text-primary-foreground rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
              >
                <span>Continue to Next Assessment</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button 
                type="button"
                onClick={() => navigate('/')}
                className="w-full h-10 bg-primary text-primary-foreground rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors"
              >
                Go to Dashboard
              </button>
            )}
            
            {nextAssignmentId && (
              <button 
                type="button"
                onClick={() => navigate('/')}
                className="w-full h-10 border border-slate-200 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                Back to Dashboard
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!started) {
    return (
      <div className="min-h-dvh pt-safe pb-safe bg-slate-50 py-6 sm:py-12 px-4 sm:px-6">
        {/* Tab Switch Warning Modal */}
        {showWarning && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="security-warning-title-pre"
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-[100] flex items-center justify-center p-4"
          >
            <div className="bg-card max-w-md w-full rounded-xl border border-rose-200 shadow-xl p-6 sm:p-8 text-center space-y-5">
              <div className="w-14 h-14 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
                <AlertCircle className="w-7 h-7 text-rose-600" />
              </div>
              <div className="space-y-1.5">
                <h2 id="security-warning-title-pre" className="text-lg font-semibold text-rose-700">Security Violation</h2>
                <p className="text-sm text-slate-600">
                  Switching tabs or minimizing the window is strictly prohibited during the assessment.
                </p>
                <p className="text-xs font-semibold text-rose-600 pt-1">
                  Please remain on this assessment window until your test is submitted.
                </p>
              </div>
              <button 
                type="button"
                onClick={() => setShowWarning(false)}
                className="w-full h-10 bg-rose-600 text-white rounded-lg text-sm font-semibold hover:bg-rose-700 transition-colors"
              >
                I Understand, Continue Test
              </button>
            </div>
          </div>
        )}
        <div className="max-w-3xl mx-auto bg-card p-6 sm:p-8 rounded-xl border border-slate-200 shadow-xs space-y-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-5">
            <BrandLogo 
              area="portal"
              size="md" 
              showAppName 
              appNameClassName="text-base sm:text-lg font-semibold tracking-tight text-slate-900"
              companyNameClassName="text-xs text-slate-500"
            />
          </div>

          <div className="flex items-start gap-4">
            <div className="w-11 h-11 bg-primary/10 border border-primary/15 rounded-xl flex items-center justify-center text-primary shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">{template?.name}</h1>
                {formatQuestionnaireVersion(template?.version) && (
                  <span className="px-2 py-0.5 bg-primary/10 border border-primary/15 text-primary rounded-md text-xs font-mono font-semibold shrink-0">
                    {formatQuestionnaireVersion(template?.version)}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-500 mt-0.5">{template?.skillCategory} Assessment</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 bg-slate-50/80 border border-slate-200/80 rounded-lg space-y-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Duration</p>
              <p className="text-base font-semibold text-slate-900 tabular-nums">{template?.duration} Min</p>
            </div>
            <div className="p-3.5 bg-slate-50/80 border border-slate-200/80 rounded-lg space-y-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Questions</p>
              <p className="text-base font-semibold text-slate-900 tabular-nums">{template?.questions?.length} Items</p>
            </div>
            <div className="p-3.5 bg-slate-50/80 border border-slate-200/80 rounded-lg space-y-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Weightage</p>
              <p className="text-base font-semibold text-slate-900 tabular-nums">100%</p>
            </div>
            <div className="p-3.5 bg-slate-50/80 border border-slate-200/80 rounded-lg space-y-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Pass Mark</p>
              <p className="text-base font-semibold text-emerald-700 tabular-nums">80%</p>
            </div>
          </div>

          <div className="space-y-2.5">
            <h3 className="font-semibold flex items-center gap-2 text-sm text-slate-900">
              <Info className="w-4 h-4 text-primary" />
              <span>Instructions</span>
            </h3>
            <div className="text-slate-600 bg-slate-50/70 p-4 sm:p-5 rounded-lg border border-slate-200 text-sm leading-relaxed">
              {template?.instructions || "No specific instructions provided."}
              <ul className="mt-3 space-y-1.5 list-disc list-inside text-xs sm:text-sm text-slate-600">
                <li>Ensure you have a stable internet connection.</li>
                <li>The assessment will auto-submit once the timer expires.</li>
                <li>Do not refresh or switch tabs during the assessment.</li>
              </ul>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <button 
              type="button"
              onClick={handleStart}
              disabled={starting || loading || (assignment?.attemptLimit ? attemptsMade >= assignment.attemptLimit : false)}
              className="w-full h-11 bg-primary text-primary-foreground rounded-lg font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm shadow-xs"
            >
              {assignment?.attemptLimit && attemptsMade >= assignment.attemptLimit 
                ? `Attempt Limit Reached (${attemptsMade}/${assignment.attemptLimit})` 
                : starting ? 'Starting...' : 'Start Assessment Now'}
            </button>
            {assignment?.attemptLimit && (
              <p className="text-center text-xs text-slate-500 tabular-nums">
                Attempts: {attemptsMade} of {assignment.attemptLimit} allowed
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  const safeQuestionIdx = Math.min(Math.max(0, currentQuestionIndex), Math.max(0, totalQuestions - 1));
  const currentQuestion = template?.questions?.[safeQuestionIdx];

  const renderQuestionInputs = (question: Question, idx: number) => (
    <div key={question.id} className="bg-white p-4 sm:p-7 rounded-xl shadow-xs border border-slate-200 flex flex-col space-y-5">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/15 text-primary flex items-center justify-center text-xs font-semibold tabular-nums">
              {idx + 1}
            </span>
            <span className="px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-600 rounded-full text-[11px] font-semibold uppercase tracking-wide">
              {question.type.replace('_', ' ')}
            </span>
            {!isQuestionAnswered(question.id) && (
              <span className="px-2.5 py-0.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-full text-[11px] font-semibold flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                Required
              </span>
            )}
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">{question.marks}% Weightage</span>
        </div>
        <h3 className="text-base sm:text-xl font-semibold text-slate-900 leading-snug break-words">{question.text}</h3>
      </div>

      <div className="space-y-3">
        {question.type === 'mcq' && (
          <div className="grid grid-cols-1 gap-2.5">
            {question.options?.map((opt, i) => (
              <button
                type="button"
                key={i}
                aria-pressed={answers[question.id] === opt}
                onClick={() => setAnswers({...answers, [question.id]: opt})}
                className={cn(
                  "min-h-[48px] flex items-center gap-3.5 p-3.5 sm:p-4 rounded-xl border text-left transition-colors group",
                  answers[question.id] === opt 
                    ? "border-primary bg-primary/5 ring-2 ring-primary/15" 
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                )}
              >
                <div className={cn(
                  "w-7 h-7 rounded-full border flex items-center justify-center text-xs font-semibold shrink-0 transition-colors",
                  answers[question.id] === opt
                    ? "border-primary bg-primary text-white"
                    : "border-slate-300 text-slate-500 group-hover:border-slate-400"
                )}>
                  {String.fromCharCode(65 + i)}
                </div>
                <span className="text-sm sm:text-base font-medium text-slate-800 break-words">{opt}</span>
              </button>
            ))}
          </div>
        )}

        {(question.type === 'short_answer' || question.type === 'descriptive') && (
          <div className="space-y-2">
            <textarea
              aria-label={`Answer for question ${idx + 1}`}
              value={answers[question.id] || ''}
              onChange={(e) => setAnswers({...answers, [question.id]: e.target.value})}
              placeholder="Type your answer here..."
              spellCheck={true}
              autoCorrect="on"
              autoCapitalize="sentences"
              autoComplete="on"
              onCopy={(e) => {
                e.preventDefault();
                toast.error('Copying text is restricted during this assessment.');
              }}
              onCut={(e) => {
                e.preventDefault();
                toast.error('Cutting text is restricted during this assessment.');
              }}
              onPaste={(e) => {
                e.preventDefault();
                toast.error('Pasting text is restricted. Please type your response manually.');
              }}
              className="w-full p-3.5 sm:p-4 bg-white border border-slate-300 rounded-xl outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors min-h-[140px] sm:min-h-[160px] text-base sm:text-base text-slate-900 placeholder:text-slate-400"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 px-1">
              <span className="flex items-center gap-1 text-emerald-700 font-medium">
                Sentence auto-correct &amp; spellcheck enabled
              </span>
              <span className="text-rose-600 font-medium">
                Copy / Paste restricted
              </span>
            </div>
          </div>
        )}

        {question.type === 'true_false' && (
          <div className="flex gap-3">
            {['True', 'False'].map(val => (
              <button
                type="button"
                key={val}
                aria-pressed={answers[question.id] === val}
                onClick={() => setAnswers({...answers, [question.id]: val})}
                className={cn(
                  "flex-1 min-h-[48px] py-3.5 sm:py-4 rounded-xl border font-semibold text-base transition-colors",
                  answers[question.id] === val 
                    ? "border-primary bg-primary/5 text-primary ring-2 ring-primary/15" 
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                )}
              >
                {val}
              </button>
            ))}
          </div>
        )}

        {question.type === 'file_upload' && (
          <div className="space-y-3">
            <label className="flex flex-col items-center justify-center w-full min-h-[140px] h-40 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer bg-slate-50/50 hover:bg-slate-50 hover:border-primary/40 transition-colors group p-4 text-center">
              <div className="flex flex-col items-center gap-2.5">
                <div className="w-10 h-10 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center text-primary">
                  <FileUp className="w-5 h-5" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-semibold text-slate-800">Tap to upload your file</p>
                  <p className="text-xs text-slate-500 mt-0.5">Supported formats: PDF, DOC, DOCX (Max 1MB)</p>
                </div>
              </div>
              <input 
                type="file" 
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden" 
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    if (file.size > 1024 * 1024) {
                      toast.error("File size exceeds 1MB limit. Please upload a smaller file.");
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      setAnswers({
                        ...answers, 
                        [question.id]: {
                          name: file.name,
                          type: file.type,
                          data: ev.target?.result as string
                        }
                      });
                    };
                    reader.readAsDataURL(file);
                  }
                }} 
              />
            </label>
            {answers[question.id] && (
              <div className="flex items-center gap-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                <FileIcon className="w-5 h-5 text-emerald-600 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{answers[question.id].name}</p>
                  <p className="text-[11px] text-emerald-700 font-semibold">File Attached Successfully</p>
                </div>
                <button 
                  type="button"
                  aria-label="Remove attached file"
                  onClick={() => {
                    const newAnswers = { ...answers };
                    delete newAnswers[question.id];
                    setAnswers(newAnswers);
                  }}
                  className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 hover:bg-emerald-100 rounded-lg transition-colors text-emerald-700 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-slate-50 flex flex-col">
      {/* Accidental Leave / Back-Swipe Confirmation Modal */}
      {showLeaveConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-assessment-title"
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-[110] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-card w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl p-5 sm:p-6 pb-safe space-y-4">
            <div className="space-y-1.5">
              <h2 id="leave-assessment-title" className="text-lg font-semibold text-slate-900">Leave Assessment?</h2>
              <p className="text-sm text-slate-600">
                Your assessment timer is still running. Leaving this page may submit or interrupt your current session.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowLeaveConfirm(false)}
                className="flex-1 min-h-[44px] h-10 bg-primary text-primary-foreground rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors"
              >
                Stay in Assessment
              </button>
              <button
                type="button"
                onClick={() => {
                  allowBackNavigationRef.current = true;
                  setShowLeaveConfirm(false);
                  navigate('/my-assessments');
                }}
                className="flex-1 min-h-[44px] h-10 bg-white border border-slate-200 text-rose-600 rounded-lg text-sm font-semibold hover:bg-rose-50 transition-colors"
              >
                Leave Page
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab Switch Warning Modal */}
      {showWarning && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="security-warning-title"
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-[100] flex items-center justify-center p-4"
        >
          <div className="bg-card max-w-md w-full rounded-xl border border-rose-200 shadow-xl p-6 sm:p-8 text-center space-y-5">
            <div className="w-14 h-14 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto">
              <AlertCircle className="w-7 h-7 text-rose-600" />
            </div>
            <div className="space-y-1.5">
              <h2 id="security-warning-title" className="text-lg font-semibold text-rose-700">Security Violation</h2>
              <p className="text-sm text-slate-600">
                Switching tabs or minimizing the window is strictly prohibited during the assessment.
              </p>
              <p className="text-xs font-semibold text-rose-600 pt-1">
                Please remain on this assessment window until your test is submitted.
              </p>
            </div>
            <button 
              type="button"
              onClick={() => setShowWarning(false)}
              className="w-full min-h-[44px] h-10 bg-rose-600 text-white rounded-lg text-sm font-semibold hover:bg-rose-700 transition-colors"
            >
              I Understand, Continue Test
            </button>
          </div>
        </div>
      )}
      {/* Assessment Header */}
      <header className="min-h-16 pt-safe bg-white/95 backdrop-blur-xs border-b border-slate-200 px-3 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setShowLeaveConfirm(true)}
            aria-label="Leave assessment"
            title="Leave assessment"
            className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0 md:hidden"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <BrandLogo area="portal" size="sm" className="hidden sm:flex shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="hidden sm:inline text-[11px] font-semibold uppercase text-slate-400 tracking-wider shrink-0">{branding.appName}</span>
              <span className="hidden sm:inline text-slate-300 text-xs shrink-0">/</span>
              <h2 className="font-semibold text-slate-900 truncate text-xs sm:text-sm">{template?.name}</h2>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <div className="w-20 sm:w-40 h-1.5 bg-slate-200 rounded-full overflow-hidden shrink-0" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
                <div 
                  className="h-full bg-primary transition-all duration-300" 
                  style={{ width: `${progress}%` }}
                />
              </div>
              <span className={cn(
                "text-[11px] font-semibold tabular-nums shrink-0",
                answeredCount < totalQuestions ? "text-amber-700" : "text-emerald-700"
              )}>
                {answeredCount}/{totalQuestions} Answered
              </span>
            </div>
          </div>
        </div>

        <div className={cn(
          "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-1.5 rounded-lg font-mono font-semibold text-xs sm:text-sm border tabular-nums transition-colors shrink-0",
          timeLeft < 300 ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-slate-50 text-slate-800 border-slate-200"
        )}>
          <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span>{formatTime(timeLeft)}</span>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto p-3.5 sm:p-6 md:p-8 pb-28 md:pb-8 space-y-5 sm:space-y-6">
        {/* Mobile Question-by-Question Navigator Dots (< md) */}
        {totalQuestions > 1 && (
          <div className="md:hidden bg-white p-3 rounded-xl border border-slate-200 shadow-xs space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="font-semibold text-slate-800 tabular-nums">
                Question {safeQuestionIdx + 1} of {totalQuestions}
              </span>
              <span className="text-[11px] text-slate-500">Tap a number to jump</span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 touch-scroll">
              {template?.questions?.map((q, idx) => {
                const answered = isQuestionAnswered(q.id);
                const isCurrent = idx === safeQuestionIdx;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentQuestionIndex(idx)}
                    aria-label={`Go to question ${idx + 1}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={cn(
                      "min-w-[36px] h-9 px-2 rounded-lg text-xs font-semibold tabular-nums border transition-colors shrink-0",
                      isCurrent
                        ? "bg-primary text-primary-foreground border-primary"
                        : answered
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-600 border-slate-200"
                    )}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Mobile Single-Question Card (< md) */}
        {currentQuestion && (
          <div className="md:hidden">
            {renderQuestionInputs(currentQuestion, safeQuestionIdx)}
          </div>
        )}

        {/* Desktop & Tablet Landscape Full Question List (>= md) */}
        <div className="hidden md:block space-y-6">
          {template?.questions?.map((question, idx) => renderQuestionInputs(question, idx))}
          <div className="flex items-center justify-center py-4 sm:py-8">
            <button
              type="button"
              onClick={() => handleSubmit(false)}
              disabled={submitting}
              className={cn(
                "flex items-center justify-center gap-2 w-full sm:w-auto px-8 h-11 rounded-lg font-semibold shadow-xs transition-colors disabled:opacity-50 text-sm",
                answeredCount < totalQuestions 
                  ? "bg-slate-300 text-slate-700 cursor-not-allowed" 
                  : "bg-emerald-600 text-white hover:bg-emerald-700"
              )}
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{answeredCount < totalQuestions ? `Answer All Questions (${answeredCount}/${totalQuestions})` : 'Submit Assessment'}</span>
            </button>
          </div>
        </div>
      </main>

      {/* Mobile Sticky Bottom Bar (< md) */}
      <div className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur-xs border-t border-slate-200 px-3.5 py-2.5 pb-safe">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safeQuestionIdx === 0}
            onClick={() => {
              setCurrentQuestionIndex((i) => Math.max(0, i - 1));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="min-h-[44px] px-3.5 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 disabled:opacity-40 inline-flex items-center justify-center gap-1 shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Prev</span>
          </button>

          {safeQuestionIdx < totalQuestions - 1 ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setCurrentQuestionIndex((i) => Math.min(totalQuestions - 1, i + 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="flex-1 min-h-[44px] px-4 bg-primary text-primary-foreground rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <span>Next Question</span>
                <ChevronRight className="w-4 h-4" />
              </button>
              {answeredCount === totalQuestions && (
                <button
                  type="button"
                  onClick={() => handleSubmit(false)}
                  disabled={submitting}
                  className="min-h-[44px] px-3.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Submit</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => handleSubmit(false)}
              disabled={submitting}
              className={cn(
                "flex-1 min-h-[44px] px-4 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50",
                answeredCount < totalQuestions
                  ? "bg-slate-200 text-slate-700"
                  : "bg-emerald-600 text-white hover:bg-emerald-700"
              )}
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{answeredCount < totalQuestions ? `Answer All (${answeredCount}/${totalQuestions})` : 'Submit Assessment'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function FileText(props: any) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 9H8" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
    </svg>
  )
}
