import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { 
  Save, 
  ArrowLeft, 
  CheckCircle2, 
  XCircle, 
  RotateCcw, 
  MessageSquare, 
  Award,
  Loader2,
  ChevronRight,
  Info,
  Download,
  FileText,
  ShieldAlert
} from 'lucide-react';
import { where, limit } from 'firebase/firestore';
import { firestoreService } from '../services/firestoreService';
import { notificationService } from '../services/notificationService';
import { trainingRegisterService } from '../services/trainingRegisterService';
import { Submission, Template, Evaluation, User, Question, Assignment, Department } from '../types';
import { cn, formatDate, formatDateTime, formatId, formatQuestionnaireVersion } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { sanitizeReportBrandName } from '../utils/pdfBranding';
import { startPerfTimer } from '../utils/perfMonitor';

export default function EvaluationForm() {
  const { submissionId } = useParams();
  const navigate = useNavigate();
  const { user: reviewer, isAdmin, isHR, isQM, branding, hasPermission } = useAuth();
  
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [employee, setEmployee] = useState<User | null>(null);
  const [assignedReviewerUser, setAssignedReviewerUser] = useState<User | null>(null);
  const [allUsersList, setAllUsersList] = useState<User[]>([]);
  const [assignedReviewerName, setAssignedReviewerName] = useState<string>('');
  const [canEvaluate, setCanEvaluate] = useState<boolean>(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isReadOnly, setIsReadOnly] = useState(false);
  
  const [evaluation, setEvaluation] = useState<Partial<Evaluation>>({
    questionScores: {},
    questionComments: {},
    overallComments: '',
    result: 'pass',
    retestRequired: false
  });

  const reviewerRoles = reviewer?.roles && reviewer.roles.length > 0
    ? reviewer.roles
    : (reviewer?.role ? [reviewer.role] : []);

  const hasAdminOrQualityRole = 
    isAdmin || 
    isHR || 
    isQM || 
    reviewerRoles.some(r => ['super_admin', 'hr_admin', 'quality_management'].includes(r as any));

  useEffect(() => {
    const loadData = async () => {
      if (!submissionId || !reviewer) {
        setLoading(false);
        return;
      }

      const endPerf = startPerfTimer('page', 'EvaluationForm', { submissionId });
      try {
        const sub = await firestoreService.getDocument<Submission>('submissions', submissionId);
        if (sub) {
          setSubmission(sub);

          const assign = await firestoreService.getDocument<Assignment>('assignments', sub.assignmentId);
          if (!assign) {
            setAccessDenied(true);
            setLoading(false);
            endPerf({ accessDenied: true });
            return;
          }
          setAssignment(assign);

          const [temp, emp, existingEval, depts, allUsers] = await Promise.all([
            firestoreService.getDocument<Template>('templates', assign.templateId),
            firestoreService.getDocument<User>('users', sub.employeeId),
            firestoreService.getCollection<Evaluation>('reviews', [where('submissionId', '==', submissionId), limit(1)]),
            firestoreService.getCollection<Department>('departments'),
            firestoreService.getCollection<User>('users', [])
          ]);

          setAllUsersList(allUsers);
          const revUser = allUsers.find(u => u.uid === assign.reviewerId || u.email === assign.reviewerId || u.id === assign.reviewerId) || null;
          setAssignedReviewerUser(revUser);
          const revDisplayName = revUser?.displayName || assign.reviewerId || 'Not specified';
          setAssignedReviewerName(revDisplayName);

          // Strictly ONLY the assigned Assessor can perform & submit this evaluation
          const isAssigned = Boolean(
            reviewer &&
            assign.reviewerId &&
            (
              assign.reviewerId === reviewer.uid ||
              assign.reviewerId === reviewer.email ||
              assign.reviewerId === reviewer.id
            )
          );

          const canViewSubmission = isAssigned || hasAdminOrQualityRole || hasPermission('evaluate_submissions') || hasPermission('view_reports');
          if (!canViewSubmission) {
            setAccessDenied(true);
            setLoading(false);
            endPerf({ accessDenied: true });
            return;
          }

          const myEval = existingEval.find(e => e.submissionId === submissionId);
          if (myEval) setEvaluation(myEval);

          const alreadyEvaluated = sub.status === 'completed' || Boolean(myEval);
          setCanEvaluate(isAssigned && !alreadyEvaluated);

          if (alreadyEvaluated || !isAssigned) {
            setIsReadOnly(true);
          }
          
          setDepartments(depts);
          
          if (temp && assign.selectedQuestionIds && assign.selectedQuestionIds.length > 0) {
            temp.questions = temp.questions.filter(q => assign.selectedQuestionIds?.includes(q.id));
          }
          
          setTemplate(temp);
          setEmployee(emp);
        }
        endPerf();
      } catch (err) {
        console.error('Failed to load evaluation data:', err);
        endPerf({ error: true });
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, [submissionId, reviewer]);

  const handleScoreChange = (qId: string, isCorrect: boolean) => {
    if (isReadOnly || !canEvaluate) return;
    setEvaluation(prev => {
      const newScores = { ...prev.questionScores, [qId]: isCorrect ? 1 : 0 };
      const correctCount = Object.values(newScores).filter(v => v === 1).length;
      const totalQuestions = template?.questions.length || 1;
      const percentage = (correctCount / totalQuestions) * 100;
      
      const passThreshold = 80;
      // Force one decimal place for the comparison as well
      const fixedPercentage = parseFloat(percentage.toFixed(1));
      const result = fixedPercentage >= passThreshold ? 'pass' : 'fail';
      
      return {
        ...prev,
        questionScores: newScores,
        result,
        retestRequired: result === 'fail' // Automatically set retest if failed
      };
    });
  };

  const calculateCorrectCount = () => {
    const scores = evaluation.questionScores || {};
    return Object.values(scores).filter(v => v === 1).length;
  };

  const calculatePercentage = () => {
    const correctCount = calculateCorrectCount();
    const totalQuestions = template?.questions.length || 1;
    return (correctCount / totalQuestions) * 100;
  };

  const handleSubmit = async () => {
    if (submitting || submittingRef.current) return;
    const isStrictlyAssigned = Boolean(
      reviewer &&
      assignment?.reviewerId &&
      (
        assignment.reviewerId === reviewer.uid ||
        assignment.reviewerId === reviewer.email ||
        assignment.reviewerId === reviewer.id
      )
    );

    if (!canEvaluate || !isStrictlyAssigned) {
      toast.error(`Unauthorized: Only the assigned Assessor (${assignedReviewerName}) can perform and submit this evaluation.`);
      return;
    }

    if (submission?.status === 'completed' || Boolean(evaluation.id) || isReadOnly) {
      toast.info('This evaluation has already been submitted and is locked in View Only mode.');
      setIsReadOnly(true);
      setCanEvaluate(false);
      return;
    }

    const submitStart = performance.now();
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const finalScore = calculatePercentage();
      const reviewedAt = new Date().toISOString();
      const data = {
        ...evaluation,
        submissionId,
        reviewerId: reviewer?.uid,
        finalScore,
        reviewedAt
      };

      const targetEmpUid = employee?.uid || submission?.employeeId || '';
      const targetEmpEmail = employee?.email || '';
      const isAlreadyReassessment = Boolean(assignment?.isReassessment || assignment?.parentAssignmentId);
      const shouldEvaluateRetest = Boolean(
        (evaluation.result === 'fail' || evaluation.retestRequired) &&
        assignment &&
        !isAlreadyReassessment &&
        targetEmpUid
      );

      // Run ONLY critical persistence writes + targeted re-assessment lookup in parallel
      const [, , retestCandidatesBySub, retestCandidatesByParent] = await Promise.all([
        firestoreService.createDocument('reviews', data),
        firestoreService.updateDocument('submissions', submissionId!, { status: 'completed' }),
        shouldEvaluateRetest
          ? firestoreService.getCollection<Assignment>('assignments', [
              where('retestForSubmissionId', '==', submissionId),
              limit(5)
            ])
          : Promise.resolve([] as Assignment[]),
        shouldEvaluateRetest && assignment?.id
          ? firestoreService.getCollection<Assignment>('assignments', [
              where('parentAssignmentId', '==', assignment.id)
            ])
          : Promise.resolve([] as Assignment[])
      ]);

      let autoReassessmentTriggered = false;
      let retestAssignmentId = '';
      let retestDates: { startDateStr: string; effectiveDueDate: string } | null = null;

      if (shouldEvaluateRetest && assignment) {
        const existingMatches = [...retestCandidatesBySub, ...retestCandidatesByParent];
        const alreadyCreated = existingMatches.some(
          (a) =>
            (a.retestForSubmissionId === submissionId || a.parentAssignmentId === assignment.id) &&
            (a.targetIds?.includes(targetEmpUid) || (targetEmpEmail ? a.targetIds?.includes(targetEmpEmail) : false))
        );

        if (!alreadyCreated) {
          const now = new Date();
          const startDateStr = now.toISOString().split('T')[0];
          const plus7 = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
          const effectiveDueDate =
            assignment.dueDate && assignment.dueDate > startDateStr && assignment.dueDate >= plus7
              ? assignment.dueDate
              : plus7;
          const effectiveExpiryDate =
            assignment.linkExpiryDate && assignment.linkExpiryDate >= effectiveDueDate
              ? assignment.linkExpiryDate
              : effectiveDueDate;

          const retestAssignmentPayload = {
            templateId: assignment.templateId,
            type: 'individual' as const,
            targetIds: [targetEmpUid],
            reviewerId: assignment.reviewerId,
            assignedBy: reviewer?.uid || assignment.assignedBy || 'system',
            startDate: startDateStr,
            dueDate: effectiveDueDate,
            attemptLimit: 1,
            duration: assignment.duration || template?.duration || 30,
            instructions: assignment.instructions || '',
            allowRetest: false,
            randomizeQuestions: Boolean(assignment.randomizeQuestions),
            autoSubmitOnTimeout: assignment.autoSubmitOnTimeout ?? true,
            linkExpiryDate: effectiveExpiryDate,
            notificationEnabled: true,
            selectedQuestionIds: assignment.selectedQuestionIds || [],
            status: 'active' as const,
            isReassessment: true,
            parentAssignmentId: assignment.id,
            retestForSubmissionId: submissionId,
            reassessmentAttempt: 1
          };

          retestAssignmentId = await firestoreService.createDocument('assignments', retestAssignmentPayload);
          autoReassessmentTriggered = Boolean(retestAssignmentId);
          retestDates = { startDateStr, effectiveDueDate };
        }
      }

      console.info(`[Perf] EvaluationForm.handleSubmit critical writes completed in ${(performance.now() - submitStart).toFixed(1)}ms`);

      setSubmission(prev => (prev ? { ...prev, status: 'completed' } : prev));
      setIsReadOnly(true);
      setCanEvaluate(false);

      toast.success(
        autoReassessmentTriggered
          ? 'Evaluation submitted! One-time auto re-assessment triggered and Trainee notified.'
          : 'Evaluation completed! Notifications sent to QA, Assessor, and Trainee.'
      );
      navigate('/submissions');

      // Non-blocking background execution: emails, notifications, resolutions, and audit logs
      const submissionStatusBefore = submission?.status || 'submitted';
      const evalResultSnapshot = evaluation.result || 'fail';
      const evalRetestRequired = Boolean(evaluation.retestRequired);
      const evalCommentsSnapshot = evaluation.overallComments || 'No overall comments provided.';
      const originSnapshot = window.location.origin;

      void (async () => {
        const bgStart = performance.now();
        try {
          const initiatorUser = allUsersList.find(
            u => u.uid === assignment?.assignedBy || u.email === assignment?.assignedBy
          );
          const qaUsers = allUsersList.filter(u => {
            if (u.status === 'inactive') return false;
            const uRoles = u.roles && u.roles.length > 0 ? u.roles : (u.role ? [u.role] : []);
            return uRoles.includes('quality_management');
          });

          let configuredQaEmails: string[] = [];
          try {
            const regConfig = await trainingRegisterService.getTemplateConfig();
            configuredQaEmails = regConfig.qualityTeamEmails || [];
          } catch (cfgErr) {
            console.warn('Could not load QA team emails config:', cfgErr);
          }

          const uniqueQaEmails = Array.from(
            new Set([
              ...qaUsers.map(u => u.email).filter(Boolean),
              ...configuredQaEmails.filter(Boolean)
            ].map(e => e.trim().toLowerCase()))
          );

          const notifiedRecipientsList: string[] = [];
          if (employee) {
            notifiedRecipientsList.push(
              `Trainee: ${employee.displayName || employee.email}${employee.email ? ` (${employee.email})` : ''} — Email & In-App`
            );
          }
          const assessorEmail = assignedReviewerUser?.email || reviewer?.email;
          notifiedRecipientsList.push(
            `Assessor: ${assignedReviewerName}${assessorEmail ? ` (${assessorEmail})` : ''} — Email & In-App`
          );
          for (const qaEmail of uniqueQaEmails) {
            const matchedQa = qaUsers.find(u => u.email?.toLowerCase() === qaEmail);
            notifiedRecipientsList.push(
              `QA: ${matchedQa?.displayName || 'Quality Assurance'} (${qaEmail}) — Email${matchedQa?.uid ? ' & In-App' : ''}`
            );
          }

          const involvedUsers = [
            ...(initiatorUser ? [{
              name: initiatorUser.displayName,
              email: initiatorUser.email,
              employeeId: initiatorUser.employeeId,
              roleInActivity: 'Initiator / Assigner'
            }] : []),
            ...(employee ? [{
              name: employee.displayName,
              email: employee.email,
              employeeId: employee.employeeId,
              roleInActivity: 'Trainee / Candidate'
            }] : []),
            ...(reviewer ? [{
              name: reviewer.displayName,
              email: reviewer.email,
              employeeId: reviewer.employeeId,
              roleInActivity: 'Assigned Assessor (Closed)'
            }] : []),
            ...uniqueQaEmails.map(qaEmail => {
              const matchedQa = qaUsers.find(u => u.email?.toLowerCase() === qaEmail);
              return {
                name: matchedQa?.displayName || 'Quality Assurance',
                email: qaEmail,
                employeeId: matchedQa?.employeeId,
                roleInActivity: 'QA (Completion Notified)'
              };
            })
          ];

          const nextStepOwnerStr = evalRetestRequired
            ? `Trainee: ${employee?.displayName || 'Candidate'}${employee?.email ? ` (${employee.email})` : ''} — One-Time Auto Re-Assessment`
            : `Quality Assurance (QA) & Trainee (${employee?.displayName || 'Candidate'})`;

          const orgName = sanitizeReportBrandName(branding?.companyName) || 'Quality & Training Management';
          const resultLabel = evalResultSnapshot.toUpperCase();
          const resultBadgeBg = evalResultSnapshot === 'pass' ? '#f0fdf4' : '#fef2f2';
          const resultBadgeBorder = evalResultSnapshot === 'pass' ? '#bbf7d0' : '#fecaca';
          const resultColor = evalResultSnapshot === 'pass' ? '#16a34a' : '#dc2626';

          const dispatchEmail = async (to: string, subject: string, html: string) => {
            const emailData = { to, subject, html };
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              await Promise.allSettled([
                firestoreService.createDocument('mail', {
                  ...emailData,
                  status: 'pending',
                  sentAt: null
                }),
                fetch('/api/send-email', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ ...emailData, background: true }),
                  signal: controller.signal
                })
              ]);
            } catch (err) {
              console.error(`Failed to trigger email notification to ${to}:`, err);
            } finally {
              clearTimeout(timeoutId);
            }
          };

          const dispatchInAppNotification = async (
            userId: string,
            title: string,
            message: string,
            type: 'success' | 'warning' | 'info',
            link: string,
            notificationType: string,
            relatedRecordId: string
          ) => {
            if (!userId) return;
            try {
              await notificationService.createNotificationIfNotExists({
                userId,
                notificationType,
                relatedRecordId,
                title,
                message,
                type,
                link
              });
            } catch (err) {
              console.error(`Failed to create notification for ${userId}:`, err);
            }
          };

          const buildCompletionEmailHtml = (recipientName: string, introText: string, ctaLabel: string, ctaPath: string) => `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
              <div style="text-align: center; margin-bottom: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 14px;">
                <h1 style="color: #0f172a; margin: 0; font-size: 20px;">${orgName}</h1>
                <p style="color: #64748b; margin: 5px 0 0 0; font-size: 13px;">Training &amp; Assessment Completion Notification</p>
              </div>
              <h2 style="color: #0f172a; margin-top: 0; font-size: 18px;">Assessment Evaluation Completed</h2>
              <p>Hello <strong>${recipientName}</strong>,</p>
              <p>${introText}</p>
              <div style="background-color: ${resultBadgeBg}; padding: 18px; border-radius: 12px; margin: 20px 0; border: 1px solid ${resultBadgeBorder};">
                <p style="margin: 0; color: #334155;"><strong>Trainee:</strong> ${employee?.displayName || employee?.email || 'N/A'} ${employee?.employeeId ? `(${employee.employeeId})` : ''}</p>
                <p style="margin: 8px 0 0 0; color: #334155;"><strong>Assessor:</strong> ${assignedReviewerName}</p>
                <p style="margin: 8px 0 0 0; color: #334155;"><strong>Assessment:</strong> ${template?.name || 'N/A'}${formatQuestionnaireVersion(template?.version) ? ` (${formatQuestionnaireVersion(template?.version)})` : ''}</p>
                <p style="margin: 8px 0 0 0; color: #334155;"><strong>Result:</strong> <span style="color: ${resultColor}; font-weight: bold;">${resultLabel}</span></p>
                <p style="margin: 8px 0 0 0; color: #334155;"><strong>Score:</strong> ${finalScore.toFixed(1)}%</p>
                <p style="margin: 8px 0 0 0; color: #334155;"><strong>Re-assessment Required:</strong> ${evalRetestRequired ? 'Yes' : 'No'}</p>
              </div>
              <div style="background-color: #f8fafc; padding: 16px; border-radius: 12px; margin: 20px 0; border: 1px solid #f1f5f9;">
                <h3 style="margin: 0 0 8px 0; font-size: 14px; color: #0f172a;">Assessor Comments:</h3>
                <p style="margin: 0; color: #475569; font-style: italic;">"${evalCommentsSnapshot}"</p>
              </div>
              <div style="text-align: center; margin: 28px 0;">
                <a href="${originSnapshot}${ctaPath}" style="display: inline-block; background-color: #0f172a; color: white; padding: 12px 28px; text-decoration: none; border-radius: 10px; font-weight: bold; font-size: 14px;">${ctaLabel}</a>
              </div>
              <div style="margin-top: 30px; padding-top: 16px; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="color: #94a3b8; font-size: 12px; margin: 0;">Automated notification from ${orgName}. Please do not reply to this email.</p>
              </div>
            </div>
          `;

          const bgTasks: Promise<unknown>[] = [
            firestoreService.logActivity(
              'Completed Evaluation',
              'Reviews',
              {
                submissionId,
                assignmentId: assignment?.id,
                employeeName: employee?.displayName,
                templateName: template?.name,
                templateVersion: formatQuestionnaireVersion(template?.version) || undefined,
                retestRequired: evalRetestRequired,
                assessor: reviewer?.displayName || reviewer?.email,
                initiatedByUid: initiatorUser?.uid || assignment?.assignedBy,
                initiatedByName: initiatorUser?.displayName,
                initiatedByEmail: initiatorUser?.email,
                initiatedByEmployeeId: initiatorUser?.employeeId,
                involvedUsers,
                notifiedRecipients: notifiedRecipientsList,
                nextStepOwner: nextStepOwnerStr,
                nextStepAction: evalRetestRequired
                  ? 'One-time automatic re-assessment triggered for Trainee; completion details delivered to Trainee, Assessor & QA'
                  : 'Evaluation closed & completion details delivered to Trainee, Assessor & QA'
              },
              reviewer?.uid,
              reviewer?.email,
              {
                entityType: 'assessment_report',
                entityId: submissionId,
                entityTitle: `${template?.name || 'Assessment'} — ${employee?.displayName || 'Trainee'}`,
                why: 'To finalize Assessor evaluation and dispatch completion details to Trainee, Assessor & QA.',
                idempotencyKey: `completed_evaluation:${submissionId}`,
                changes: [
                  { field: 'status', from: submissionStatusBefore, to: 'completed' },
                  ...(evalRetestRequired
                    ? [{ field: '2nd Party Follow-up', from: 'Pending Evaluation', to: 'One-Time Auto Re-Assessment Triggered' }]
                    : [{ field: 'Closure Status', from: 'Under Review', to: 'Evaluation Completed (Closed)' }])
                ]
              }
            ),
            notificationService.resolveForUserAndRecord({
              userIds: [reviewer?.uid, assignedReviewerUser?.uid],
              relatedRecordId: submissionId,
              linkPrefix: `/evaluate/${submissionId}`,
              notificationTypes: ['evaluation_required'],
              resolvedBy: reviewer?.uid
            })
          ];

          if (assignment?.id) {
            bgTasks.push(
              notificationService.resolveForUserAndRecord({
                userIds: [reviewer?.uid, assignedReviewerUser?.uid],
                relatedRecordId: assignment.id,
                notificationTypes: ['assessor_assigned'],
                resolvedBy: reviewer?.uid
              })
            );
          }

          if (employee?.uid) {
            bgTasks.push(
              dispatchInAppNotification(
                employee.uid,
                `Evaluation Completed: ${template?.name}`,
                `Your assessment was evaluated by ${assignedReviewerName}. Result: ${resultLabel} (${finalScore.toFixed(1)}%).`,
                evalResultSnapshot === 'pass' ? 'success' : 'warning',
                '/my-assessments',
                'evaluation_completed_trainee',
                submissionId || ''
              )
            );
          }
          if (employee?.email) {
            bgTasks.push(
              dispatchEmail(
                employee.email,
                `Assessment Result: ${template?.name} (${resultLabel})`,
                buildCompletionEmailHtml(
                  employee.displayName || employee.email,
                  `Your assessment <strong>${template?.name}</strong> has been evaluated by <strong>${assignedReviewerName}</strong>.`,
                  'View My Result',
                  '/my-assessments'
                )
              )
            );
          }

          const assessorUid = assignedReviewerUser?.uid || reviewer?.uid;
          if (assessorUid) {
            bgTasks.push(
              dispatchInAppNotification(
                assessorUid,
                `Evaluation Submitted: ${employee?.displayName || 'Trainee'}`,
                `You completed the evaluation for ${template?.name}. Result: ${resultLabel} (${finalScore.toFixed(1)}%).`,
                'info',
                `/evaluate/${submissionId}`,
                'evaluation_completed_assessor',
                submissionId || ''
              )
            );
          }
          if (assessorEmail) {
            bgTasks.push(
              dispatchEmail(
                assessorEmail,
                `Evaluation Recorded: ${template?.name} - ${employee?.displayName || 'Trainee'}`,
                buildCompletionEmailHtml(
                  assignedReviewerName,
                  `Your evaluation for <strong>${employee?.displayName || 'the trainee'}</strong> on <strong>${template?.name}</strong> has been finalized and shared with QA and the trainee.`,
                  'View Evaluation',
                  `/evaluate/${submissionId}`
                )
              )
            );
          }

          const notifiedQaUids = new Set<string>();
          for (const qaUser of qaUsers) {
            if (qaUser.uid && !notifiedQaUids.has(qaUser.uid)) {
              notifiedQaUids.add(qaUser.uid);
              bgTasks.push(
                dispatchInAppNotification(
                  qaUser.uid,
                  `QA Notice — Evaluation Completed: ${template?.name}`,
                  `${employee?.displayName || 'Trainee'} evaluated by ${assignedReviewerName}. Result: ${resultLabel} (${finalScore.toFixed(1)}%).`,
                  evalResultSnapshot === 'pass' ? 'success' : 'warning',
                  '/reports',
                  'evaluation_completed_qa',
                  submissionId || ''
                )
              );
            }
          }

          for (const qaEmail of uniqueQaEmails) {
            const matchedQaUser = qaUsers.find(u => u.email?.toLowerCase() === qaEmail);
            bgTasks.push(
              dispatchEmail(
                qaEmail,
                `QA Notification — Assessment Completed: ${template?.name} (${employee?.displayName || 'Trainee'})`,
                buildCompletionEmailHtml(
                  matchedQaUser?.displayName || 'Quality Assurance Team',
                  `An assessment evaluation has been completed by Assessor <strong>${assignedReviewerName}</strong> for <strong>${employee?.displayName || 'the trainee'}</strong>.`,
                  'Open Assessment Reports',
                  '/reports'
                )
              )
            );
          }

          if (autoReassessmentTriggered && retestAssignmentId && retestDates && assignment) {
            const portalUrl = `${originSnapshot}/portal/${retestAssignmentId}`;
            const formattedStartDate = formatDate(retestDates.startDateStr);
            const formattedDueDate = formatDate(retestDates.effectiveDueDate);

            if (employee?.uid) {
              bgTasks.push(
                dispatchInAppNotification(
                  employee.uid,
                  `One-Time Re-Assessment Assigned: ${template?.name || 'Assessment'}`,
                  `A one-time re-assessment has been automatically triggered for ${template?.name || 'your SOP assessment'}. Please complete it by ${formattedDueDate}.`,
                  'warning',
                  `/portal/${retestAssignmentId}`,
                  'auto_reassessment_assigned',
                  retestAssignmentId
                )
              );
            }
            if (employee?.email) {
              bgTasks.push(
                dispatchEmail(
                  employee.email,
                  `Action Required: One-Time Re-Assessment Assigned - ${template?.name || 'Assessment'}`,
                  `
                    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
                      <div style="text-align: center; margin-bottom: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 14px;">
                        <h1 style="color: #0f172a; margin: 0; font-size: 20px;">${orgName}</h1>
                        <p style="color: #64748b; margin: 5px 0 0 0; font-size: 13px;">Automatic One-Time Re-Assessment Notice</p>
                      </div>
                      <p>Hello <strong>${employee.displayName || employee.email}</strong>,</p>
                      <p>Following completion of the evaluation by <strong>${assignedReviewerName}</strong>, a <strong>one-time automatic re-assessment</strong> has been assigned to you.</p>
                      <div style="background-color: #fffbeb; padding: 16px; border-radius: 10px; margin: 18px 0; border: 1px solid #fde68a;">
                        <p style="margin: 0; color: #334155;"><strong>Assessment:</strong> ${template?.name || 'N/A'}</p>
                        <p style="margin: 6px 0 0 0; color: #334155;"><strong>Start Date:</strong> ${formattedStartDate}</p>
                        <p style="margin: 6px 0 0 0; color: #334155;"><strong>Due Date:</strong> ${formattedDueDate}</p>
                        <p style="margin: 6px 0 0 0; color: #334155;"><strong>Attempt Allowance:</strong> 1 (One-Time Auto Re-Assessment)</p>
                      </div>
                      <div style="text-align: center; margin: 24px 0;">
                        <a href="${portalUrl}" style="display: inline-block; background-color: #0f172a; color: white; padding: 12px 28px; text-decoration: none; border-radius: 10px; font-weight: bold; font-size: 14px;">Start Re-Assessment Now</a>
                      </div>
                    </div>
                  `
                )
              );
            }

            bgTasks.push(
              firestoreService.logActivity(
                'Triggered One-Time Auto Re-Assessment',
                'Assignments',
                {
                  submissionId,
                  assignmentId: retestAssignmentId,
                  parentAssignmentId: assignment.id,
                  templateName: template?.name,
                  employeeName: employee?.displayName || employee?.email,
                  reassessmentAttempt: 1,
                  initiatedByUid: reviewer?.uid,
                  initiatedByName: reviewer?.displayName || assignedReviewerName,
                  initiatedByEmail: reviewer?.email,
                  initiatedByEmployeeId: reviewer?.employeeId,
                  involvedUsers: [
                    ...(reviewer ? [{
                      name: reviewer.displayName,
                      email: reviewer.email,
                      employeeId: reviewer.employeeId,
                      roleInActivity: 'Assessor (Triggered 2nd Party Re-Assessment)'
                    }] : []),
                    ...(employee ? [{
                      name: employee.displayName,
                      email: employee.email,
                      employeeId: employee.employeeId,
                      roleInActivity: 'Trainee (Re-Assessment Recipient)'
                    }] : [])
                  ],
                  notifiedRecipients: [
                    `Trainee: ${employee?.displayName || employee?.email || targetEmpUid}${employee?.email ? ` (${employee.email})` : ''} — One-Time Auto Re-Assessment Email & In-App`
                  ],
                  nextStepOwner: `Trainee: ${employee?.displayName || employee?.email || targetEmpUid}${employee?.email ? ` (${employee.email})` : ''}`,
                  nextStepAction: 'Complete the one-time automatic re-assessment assignment'
                },
                reviewer?.uid,
                reviewer?.email,
                {
                  entityType: 'assessment_report',
                  entityId: submissionId,
                  entityTitle: `${template?.name || 'Assessment'} — ${employee?.displayName || 'Trainee'}`,
                  when: 'Again Trigger 2nd Party (Immediate Auto Re-Assessment)',
                  why: 'Immediately trigger a one-time automatic re-assessment assignment for the failed candidate.',
                  idempotencyKey: `auto_reassessment:${submissionId}`,
                  changes: [
                    { field: 'Re-Assessment Trigger', from: 'Initial Evaluation', to: 'One-Time Auto Re-Assessment Assigned' }
                  ]
                }
              )
            );
          }

          await Promise.allSettled(bgTasks);
          console.info(`[Perf] EvaluationForm.handleSubmit background dispatch completed in ${(performance.now() - bgStart).toFixed(1)}ms`);
        } catch (bgErr) {
          console.error('Background evaluation notification dispatch failed:', bgErr);
        }
      })();
    } catch (error) {
      console.error(error);
      toast.error('Failed to submit evaluation.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[360px] gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-primary" />
        <p className="text-sm font-medium text-slate-600">Loading evaluation...</p>
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="max-w-md mx-auto mt-16 p-8 bg-white border border-slate-200 rounded-xl shadow-xs text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">Unauthorized Access</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          You do not have permission to view or evaluate this submission.
        </p>
        <button
          onClick={() => navigate('/submissions')}
          className="px-5 h-10 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          Back to Submissions
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-28 sm:pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative sm:sticky sm:top-0 bg-slate-50/95 backdrop-blur-xs py-3 sm:py-4 z-10 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => navigate('/submissions')}
            aria-label="Back to submissions"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 text-slate-600 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200 rounded-lg transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 break-words">Evaluation: {employee?.displayName}</h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 mt-0.5">
              <span className="font-medium text-slate-900 break-words">{template?.name}</span>
              <span>•</span>
              <span className="tabular-nums">Submitted {formatDateTime(submission?.submittedAt || '')}</span>
            </div>
          </div>
        </div>
        <div className="hidden sm:flex items-center justify-end gap-5 shrink-0">
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Current Score</p>
            <p className="text-2xl font-semibold text-primary tabular-nums">{calculatePercentage().toFixed(1)}%</p>
            <p className="text-[11px] text-slate-500 tabular-nums">({calculateCorrectCount()} / {template?.questions.length} Questions Correct)</p>
          </div>
          <button
            onClick={handleSubmit}
            disabled={submitting || isReadOnly || !canEvaluate}
            className="inline-flex items-center gap-2 px-6 h-11 bg-primary text-primary-foreground rounded-xl text-sm font-semibold shadow-xs hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>
              {(submission?.status === 'completed' || Boolean(evaluation.id))
                ? 'View Only'
                : !canEvaluate
                  ? 'Evaluation Restricted'
                  : 'Submit Review'}
            </span>
          </button>
        </div>
      </div>

      {(submission?.status === 'completed' || Boolean(evaluation.id)) ? (
        <div className="p-4 bg-emerald-50/80 border border-emerald-200 rounded-xl flex items-start sm:items-center gap-3 text-emerald-900">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
          <div className="text-sm">
            <p className="font-semibold">Evaluation Submitted — View Only</p>
            <p className="text-xs text-emerald-800 mt-0.5">
              This evaluation has been submitted and finalized by <strong>{assignedReviewerName}</strong>. All scoring and comment fields are locked in View Only mode.
            </p>
          </div>
        </div>
      ) : !canEvaluate && (
        <div className="p-4 bg-amber-50/80 border border-amber-200 rounded-xl flex items-start sm:items-center gap-3 text-amber-900">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
          <div className="text-sm">
            <p className="font-semibold">Evaluation Restricted — Assigned Assessor Only</p>
            <p className="text-xs text-amber-800 mt-0.5">
              This assessment is assigned to Assessor <strong>{assignedReviewerName}</strong>. Only the assigned Assessor is permitted to score and submit this evaluation. You are currently in read-only view mode.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Questions & Answers */}
        <div className="lg:col-span-2 space-y-5">
          {template?.questions.map((q, i) => (
            <div key={q.id} className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 tabular-nums">Question {i + 1}</span>
                <span className="text-[11px] font-medium bg-white border border-slate-200 text-slate-600 px-2.5 py-0.5 rounded-full capitalize">{q.type.replace('_', ' ')}</span>
              </div>
              <div className="p-5 space-y-5">
                <div className="space-y-3">
                  <h4 className="text-base font-semibold text-slate-900 leading-snug">{q.text}</h4>
                  <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Employee Answer</p>
                    {q.type === 'file_upload' ? (
                      submission?.answers[q.id] ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-white border border-slate-200 rounded-lg">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 bg-primary/10 border border-primary/15 rounded-lg flex items-center justify-center text-primary shrink-0">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">{submission.answers[q.id].name}</p>
                              <p className="text-[11px] text-slate-500 uppercase font-medium">Uploaded File</p>
                            </div>
                          </div>
                          <a
                            href={submission.answers[q.id].data}
                            download={submission.answers[q.id].name}
                            className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 h-10 sm:h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition-colors shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </a>
                        </div>
                      ) : (
                        <span className="text-sm text-rose-500 italic">No file uploaded</span>
                      )
                    ) : (
                      <p className="text-sm font-medium text-slate-800">{submission?.answers[q.id] || <span className="text-rose-500 italic">No answer provided</span>}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end gap-4 pt-4 border-t border-slate-100">
                  <div className="flex-1 space-y-1.5">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Evaluation</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => !isReadOnly && handleScoreChange(q.id, true)}
                        disabled={isReadOnly}
                        aria-pressed={evaluation.questionScores?.[q.id] === 1}
                        className={cn(
                          "flex-1 min-h-[44px] h-11 sm:h-10 rounded-lg border font-semibold transition-colors flex items-center justify-center gap-2 text-sm",
                          evaluation.questionScores?.[q.id] === 1
                            ? "border-emerald-500 bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500/20"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100",
                          isReadOnly && "cursor-not-allowed"
                        )}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Right
                      </button>
                      <button
                        type="button"
                        onClick={() => !isReadOnly && handleScoreChange(q.id, false)}
                        disabled={isReadOnly}
                        aria-pressed={evaluation.questionScores?.[q.id] === 0 && evaluation.questionScores?.hasOwnProperty(q.id)}
                        className={cn(
                          "flex-1 min-h-[44px] h-11 sm:h-10 rounded-lg border font-semibold transition-colors flex items-center justify-center gap-2 text-sm",
                          evaluation.questionScores?.[q.id] === 0 && evaluation.questionScores?.hasOwnProperty(q.id)
                            ? "border-rose-500 bg-rose-50 text-rose-700 ring-1 ring-rose-500/20"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100",
                          isReadOnly && "cursor-not-allowed"
                        )}
                      >
                        <XCircle className="w-4 h-4" />
                        Wrong
                      </button>
                    </div>
                  </div>
                  <div className="flex-[2] space-y-1.5">
                    <label htmlFor={`q-comment-${q.id}`} className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Question Comments</label>
                    <input
                      id={`q-comment-${q.id}`}
                      type="text"
                      value={evaluation.questionComments?.[q.id] || ''}
                      readOnly={isReadOnly}
                      onChange={(e) => setEvaluation(prev => ({
                        ...prev,
                        questionComments: { ...prev.questionComments, [q.id]: e.target.value }
                      }))}
                      placeholder={isReadOnly ? "No comments" : "Add specific feedback..."}
                      className={cn(
                        "w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all",
                        isReadOnly && "bg-slate-50 text-slate-600 cursor-not-allowed"
                      )}
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Summary & Result */}
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-5 sticky top-24">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3 flex items-center gap-2">
              <Award className="w-4 h-4 text-primary" />
              Final Evaluation
            </h3>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 flex justify-between items-center">
                  <span>Overall Result</span>
                  <span className="text-[11px] font-normal text-primary">(Auto-calculated)</span>
                </label>
                <div className="flex gap-2">
                  <div
                    className={cn(
                      "flex-1 h-11 rounded-lg border font-semibold transition-all flex items-center justify-center gap-2 text-sm",
                      evaluation.result === 'pass'
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-slate-50 text-slate-400 opacity-50"
                    )}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Pass
                  </div>
                  <div
                    className={cn(
                      "flex-1 h-11 rounded-lg border font-semibold transition-all flex items-center justify-center gap-2 text-sm",
                      evaluation.result === 'fail'
                        ? "border-rose-500 bg-rose-50 text-rose-700"
                        : "border-slate-200 bg-slate-50 text-slate-400 opacity-50"
                    )}
                  >
                    <XCircle className="w-4 h-4" />
                    Fail
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 flex justify-between items-center">
                  <span>Re-assessment Required?</span>
                  <span className="text-[11px] font-normal text-primary">(Auto-calculated)</span>
                </label>
                <div
                  className={cn(
                    "w-full h-11 rounded-lg border font-semibold flex items-center justify-center gap-2 text-sm transition-all",
                    evaluation.retestRequired
                      ? "border-amber-300 bg-amber-50 text-amber-800"
                      : "border-emerald-300 bg-emerald-50 text-emerald-800"
                  )}
                >
                  {evaluation.retestRequired ? <RotateCcw className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                  {evaluation.retestRequired ? 'Re-assessment Required' : 'No Re-assessment Needed'}
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
                  <p className="flex items-center gap-1.5 mb-1 font-semibold text-primary">
                    <Info className="w-3.5 h-3.5" />
                    <span>Evaluation Rule:</span>
                  </p>
                  <p>• Pass (≥80.0%): Re-assessment is automatically disabled.</p>
                  <p>• Fail (&lt;80.0%): Re-assessment is automatically enabled.</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="eval-overall-comments" className="block text-xs font-semibold text-slate-700">Overall Comments</label>
                <textarea
                  id="eval-overall-comments"
                  value={evaluation.overallComments}
                  readOnly={isReadOnly}
                  onChange={e => setEvaluation({ ...evaluation, overallComments: e.target.value })}
                  className={cn(
                    "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 min-h-[104px] text-sm text-slate-900 placeholder:text-slate-400 transition-all",
                    isReadOnly && "bg-slate-50 text-slate-600 cursor-not-allowed"
                  )}
                  placeholder={isReadOnly ? "" : "Final feedback for the employee..."}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Bottom Submit Review Bar on Phones (< sm) */}
      <div className="sm:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur-xs border-t border-slate-200 px-3.5 py-2.5 pb-safe flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Score ({calculateCorrectCount()}/{template?.questions.length})</p>
          <p className="text-lg font-semibold text-primary tabular-nums">{calculatePercentage().toFixed(1)}%</p>
        </div>
        <button
          onClick={handleSubmit}
          disabled={submitting || isReadOnly || !canEvaluate}
          className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] h-11 bg-primary text-primary-foreground rounded-xl text-sm font-semibold shadow-xs hover:bg-primary/90 transition-colors disabled:opacity-50 shrink-0"
        >
          {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
          <span>
            {(submission?.status === 'completed' || Boolean(evaluation.id))
              ? 'View Only'
              : !canEvaluate
                ? 'Restricted'
                : 'Submit Review'}
          </span>
        </button>
      </div>
    </div>
  );
}
