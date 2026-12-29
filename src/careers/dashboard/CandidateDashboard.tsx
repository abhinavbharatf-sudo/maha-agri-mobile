import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Calendar, FolderOpen, ArrowRight,
  CheckCircle2, Clock, AlertCircle, FileText,
  Award, Lock, X,
  Check, AlertTriangle, ChevronRight,
  Layers, User,
  FileCheck, Headphones, Send, Info,
  Briefcase, Activity, Megaphone, Copy, Video
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import {
  getMyApplications,
  getMyPayments,
  getMyInterviewBookings,
  getMyDocuments,
  getMyAllAppointmentLetters,
  getMyTraining,
  submitMoreInfoResponse,
} from '../lib/api';
import type {
  RmsApplicationWithDetails,
  RmsPayment,
  RmsInterviewBooking,
  RmsCandidateDocument,
  RmsAppointmentLetter,
  RmsTrainingAllocation,
  RmsTrainingBatch,
  RmsInterviewSlot,
} from '../lib/types';
import {
  evaluateApplicationRecruitmentJourney,
  type ApplicationRecruitmentJourney,
  type RecruitmentStageInfo,
  PREREQUISITE_LOCK_MESSAGES,
  formatRecruitmentDate,
  formatRecruitmentTime12h,
  formatRecruitmentMode,
} from '../lib/recruitmentLifecycle';

export default function CandidateDashboard() {
  const { profile } = useCandidateAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [applications, setApplications] = useState<RmsApplicationWithDetails[]>([]);
  const [payments, setPayments] = useState<RmsPayment[]>([]);
  const [bookings, setBookings] = useState<(RmsInterviewBooking & { slot?: RmsInterviewSlot })[]>([]);
  const [documents, setDocuments] = useState<RmsCandidateDocument[]>([]);
  const [letters, setLetters] = useState<RmsAppointmentLetter[]>([]);
  const [trainingsByApp, setTrainingsByApp] = useState<Record<string, (RmsTrainingAllocation & { batch?: RmsTrainingBatch }) | null>>({});

  const [selectedAppId, setSelectedAppId] = useState<string>('');
  const [inspectedStageId, setInspectedStageId] = useState<string | null>(null);
  const [showAllApplications, setShowAllApplications] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [, setRefreshing] = useState(false);

  // Copy Candidate ID state
  const [copiedCandidateId, setCopiedCandidateId] = useState(false);
  const handleCopyCandidateId = () => {
    const idToCopy = profile?.candidate_id || `+91 ${profile?.mobile || ''}`;
    if (idToCopy) {
      navigator.clipboard?.writeText(idToCopy).catch(() => {});
      setCopiedCandidateId(true);
      setTimeout(() => setCopiedCandidateId(false), 2000);
    }
  };

  // Support / Grievance modal state
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportSubmitted, setSupportSubmitted] = useState<string | null>(null);
  const [supportCategory, setSupportCategory] = useState('interview');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');

  // HR Screening clarification / more-info response state
  const [moreInfoText, setMoreInfoText] = useState('');
  const [moreInfoSubmitting, setMoreInfoSubmitting] = useState(false);
  const [moreInfoFeedback, setMoreInfoFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleSubmitMoreInfo = async (applicationId: string) => {
    if (!moreInfoText.trim()) {
      setMoreInfoFeedback({ type: 'error', text: 'Please enter your clarification response for HR.' });
      return;
    }
    setMoreInfoSubmitting(true);
    setMoreInfoFeedback(null);
    const res = await submitMoreInfoResponse(applicationId, moreInfoText.trim());
    setMoreInfoSubmitting(false);
    if (res.error) {
      setMoreInfoFeedback({ type: 'error', text: res.error });
      return;
    }
    setMoreInfoText('');
    setMoreInfoFeedback({ type: 'success', text: 'Clarification submitted successfully. HR will resume screening your profile.' });
    await loadDashboardData();
  };

  useEffect(() => {
    if (!profile) return;
    loadDashboardData();
  }, [profile]);

  const loadDashboardData = async () => {
    if (!profile) return;
    try {
      setRefreshing(true);
      const [appsRes, paymentsRes, bookingsRes, docsRes, lettersRes] = await Promise.all([
        getMyApplications(profile.id),
        getMyPayments(profile.id),
        getMyInterviewBookings(profile.id),
        getMyDocuments(profile.id),
        getMyAllAppointmentLetters(profile.id),
      ]);

      const appsList = appsRes.data ?? [];
      setApplications(appsList);
      setPayments(paymentsRes.data ?? []);
      setBookings((bookingsRes.data ?? []) as (RmsInterviewBooking & { slot?: RmsInterviewSlot })[]);
      setDocuments(docsRes.data ?? []);
      setLetters(lettersRes.data ?? []);

      // Initial application selection: Honor url query param, prefer most recent submitted, or fallback to draft
      const urlAppId = searchParams.get('appId');
      if (urlAppId && appsList.some(a => a.id === urlAppId)) {
        setSelectedAppId(urlAppId);
      } else if (appsList.length > 0 && !selectedAppId) {
        const getInitAuthTimestamp = (a: RmsApplicationWithDetails): number => {
          const raw = a.status === 'draft' ? a.created_at : a.submitted_at;
          if (!raw) return 0;
          const t = new Date(raw).getTime();
          return Number.isNaN(t) ? 0 : t;
        };
        const sorted = [...appsList].sort((a, b) => getInitAuthTimestamp(b) - getInitAuthTimestamp(a));
        const firstSubmitted = sorted.find(a => a.status !== 'draft');
        setSelectedAppId(firstSubmitted ? firstSubmitted.id : sorted[0].id);
      }

      // Fetch training allocations for active applications
      const trainingMap: Record<string, (RmsTrainingAllocation & { batch?: RmsTrainingBatch }) | null> = {};
      await Promise.all(
        appsList.map(async (app) => {
          try {
            const tr = await getMyTraining(app.id);
            trainingMap[app.id] = tr.data ?? null;
          } catch {
            trainingMap[app.id] = null;
          }
        })
      );
      setTrainingsByApp(trainingMap);
    } catch (err) {
      console.error('Failed to load candidate dashboard data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Synchronize selected application from URL query parameter ?appId=...
  useEffect(() => {
    const urlAppId = searchParams.get('appId');
    if (urlAppId && applications.some(a => a.id === urlAppId)) {
      setSelectedAppId(urlAppId);
      setInspectedStageId(null);
      setTimeout(() => {
        document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    }
  }, [searchParams, applications]);

  // Synchronize selected application from Global Search custom event
  useEffect(() => {
    const handleSelectApp = (e: Event) => {
      const customEvent = e as CustomEvent<{ appId: string }>;
      if (customEvent.detail?.appId) {
        setSelectedAppId(customEvent.detail.appId);
        setInspectedStageId(null);
        setTimeout(() => {
          document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
        }, 100);
      }
    };
    window.addEventListener('candidate:select-app', handleSelectApp);
    return () => window.removeEventListener('candidate:select-app', handleSelectApp);
  }, []);

  // Compute journeys for all applications
  const journeysByAppId: Record<string, ApplicationRecruitmentJourney> = {};
  applications.forEach((app) => {
    const booking = bookings.find(b => b.application_id === app.id) || null;
    const training = trainingsByApp[app.id] || null;
    journeysByAppId[app.id] = evaluateApplicationRecruitmentJourney({
      application: app,
      payments,
      interviewBooking: booking,
      documents,
      appointmentLetters: letters,
      trainingAllocation: training,
    });
  });

  const activeApp = applications.find(a => a.id === selectedAppId) || applications[0];
  const activeJourney = activeApp ? journeysByAppId[activeApp.id] : null;

  // Selected application specific data
  const activeBooking = activeApp ? bookings.find(b => b.application_id === activeApp.id) : null;

  // Stage 4 selection decision specifics
  const isWaitlisted =
    activeApp?.status === 'wait_list' ||
    activeApp?.final_selection_status === 'wait_list' ||
    activeApp?.final_selection_status === 'waitlisted' ||
    ((activeApp?.final_selection_status === 'on_hold' || activeApp?.status === 'under_review') &&
      Boolean((activeApp as any)?.final_selection_remarks?.includes('[Waitlisted]')));
  const isOnHold = !isWaitlisted && (activeApp?.status === 'under_review' || activeApp?.final_selection_status === 'on_hold');
  const isFurtherEvaluation = activeApp?.final_selection_status === 'further_evaluation';
  const isRejected = activeApp?.status === 'rejected' || activeApp?.final_selection_status === 'rejected';

  // Strict Authoritative Active Applications Classification (White-list & Terminal Logic)
  const isAuthoritativeActive = (app: RmsApplicationWithDetails, journey?: ApplicationRecruitmentJourney) => {
    if (app.status === 'draft' || app.status === 'withdrawn' || Boolean(app.is_archived)) return false;
    if (app.status === 'rejected' || app.final_selection_status === 'rejected') return false;
    if (app.status === 'completed' || journey?.overallStatus === 'completed') return false;

    const activeStatuses = [
      'submitted', 'payment_pending', 'payment_successful',
      'interview_slot_pending', 'interview_scheduled', 'interview_completed',
      'under_review', 'wait_list', 'selected',
      'documents_pending', 'documents_uploaded', 'documents_verified',
      'onboarding_pending', 'training_pending', 'training_completed',
      'appointment_issued'
    ];

    const appIsWaitlisted = app.final_selection_status === 'wait_list' || app.final_selection_status === 'waitlisted' || app.status === 'wait_list';
    const appIsOnHold = !appIsWaitlisted && (app.final_selection_status === 'on_hold' || app.status === 'under_review');
    const appIsSelected = app.final_selection_status === 'selected' || app.status === 'selected';

    if (appIsWaitlisted || appIsOnHold || appIsSelected) return true;
    if (activeStatuses.includes(app.status)) return true;

    return false;
  };

  // Count distinct valid applications by unique id (including both Submitted and Draft applications)
  const distinctApplications = Array.from(
    new Map(applications.filter(a => a && a.id && !a.is_archived && a.status !== 'withdrawn').map(a => [a.id, a])).values()
  );
  const submittedAppsCount = distinctApplications.filter(a => a.status !== 'draft').length;
  const draftAppsCount = distinctApplications.filter(a => a.status === 'draft').length;
  const totalAppsCount = distinctApplications.length;
  const activeAppsCount = applications.filter(a => isAuthoritativeActive(a, journeysByAppId[a.id])).length;

  const totalAppsSubtitle = draftAppsCount > 0
    ? `${submittedAppsCount} Submitted • ${draftAppsCount} Draft${draftAppsCount === 1 ? '' : 's'}`
    : `${submittedAppsCount} Submitted Applications`;

  const submittedActionCount = applications.filter(app => {
    if (app.status === 'draft') return false;
    const journey = journeysByAppId[app.id];
    if (journey && journey.overallStatus === 'action_required' && journey.nextAction) {
      const act = journey.nextAction;
      return Boolean(
        act.buttonLabel &&
        act.targetUrl &&
        act.targetUrl !== '/candidate/dashboard' &&
        act.priority !== 'normal'
      );
    }
    return false;
  }).length;

  // Strict Applications Requiring Action Calculation
  const applicationsRequiringActionCount = applications.filter(app => {
    if (app.status === 'draft') {
      return Boolean(app.job_posting_id || (app as any).position_id);
    }
    const journey = journeysByAppId[app.id];
    if (journey && journey.overallStatus === 'action_required' && journey.nextAction) {
      const act = journey.nextAction;
      return Boolean(
        act.buttonLabel &&
        act.targetUrl &&
        act.targetUrl !== '/candidate/dashboard' &&
        act.priority !== 'normal'
      );
    }
    return false;
  }).length;

  // Accurate dynamic subtitle for Action Required KPI
  const actionRequiredSubtitle = submittedActionCount > 0 && draftAppsCount > 0
    ? `${submittedActionCount} Action${submittedActionCount > 1 ? 's' : ''} • ${draftAppsCount} Draft${draftAppsCount > 1 ? 's' : ''}`
    : submittedActionCount > 0
    ? `${submittedActionCount} Pending action${submittedActionCount > 1 ? 's' : ''}`
    : draftAppsCount > 0
    ? `${draftAppsCount} Draft${draftAppsCount > 1 ? 's' : ''} pending submission`
    : 'No pending candidate action';

  // Single Chronological Ordering across both Draft and Submitted applications (Newest First)
  // - Submitted applications must be sorted using submitted_at only.
  // - Draft applications must be sorted using created_at only.
  // - Never substitute created_at for a missing submitted_at.
  // - Never substitute last_saved_at for a missing draft created_at.
  // - Applications with missing authoritative sorting timestamps appear at the bottom (sentinel 0).
  // - Do NOT prioritize Interview Scheduled, Active, Selected or any other status.
  // - Preserve terminal application visibility in View All.
  // - Maximum 3 latest applications on Dashboard.
  const getAppAuthoritativeTimestamp = (app: RmsApplicationWithDetails): number => {
    const rawDate = app.status === 'draft' ? app.created_at : app.submitted_at;
    if (!rawDate) return 0;
    const time = new Date(rawDate).getTime();
    return Number.isNaN(time) ? 0 : time;
  };

  const sortedDashboardApplications = [...applications].sort((a, b) => {
    return getAppAuthoritativeTimestamp(b) - getAppAuthoritativeTimestamp(a);
  });

  // Maximum 3 latest applications on Dashboard (by default), with all preserved in View All
  const displayedApplications = showAllApplications
    ? sortedDashboardApplications
    : sortedDashboardApplications.slice(0, 3);

  // Compact Smart Stage Details Helper (Resolves Lifecycle Mapping & Contradictions)
  const getCompactStageDetails = (stage: RecruitmentStageInfo, journey: ApplicationRecruitmentJourney) => {
    const isCompleted = stage.state === 'completed';
    const isNotApplicable = stage.state === 'not_applicable';
    const isActionRequired = stage.state === 'action_required';
    const isCurrent = stage.state === 'in_progress' || (stage.id === journey.currentStageId && stage.state !== 'completed');
    const isLocked = stage.isLocked;

    let statusText = 'Locked';
    let statusTone: 'completed' | 'current' | 'action' | 'locked' | 'special' = 'locked';

    if (isCompleted) {
      statusTone = 'completed';
      switch (stage.id) {
        case 'application_submitted': statusText = 'Submitted ✓'; break;
        case 'application_payment':
          statusText = stage.statusBadge === 'Application Fee Waived' ? 'Fee Waived ✓' : 'Paid ✓';
          break;
        case 'interview_process': statusText = 'Completed ✓'; break;
        case 'selection_result': statusText = 'Selected ✓'; break;
        case 'document_verification': statusText = 'Verified ✓'; break;
        case 'provisional_call_letter': statusText = 'Signed ✓'; break;
        case 'onboarding_process': statusText = 'Completed ✓'; break;
        case 'training': statusText = 'Certified ✓'; break;
        case 'final_joining_letter': statusText = 'Joined ✓'; break;
        default: statusText = 'Completed ✓';
      }
    } else if (isNotApplicable) {
      statusTone = 'completed';
      if (stage.id === 'application_payment') {
        statusText = 'No Fee ✓';
      } else if (stage.id === 'onboarding_process') {
        statusText = 'Fee Waived ✓';
      } else {
        statusText = 'Exempt ✓';
      }
    } else if (stage.state === 'rejected') {
      statusTone = 'special';
      statusText = stage.statusBadge || 'Not Selected';
    } else if (stage.state === 'on_hold') {
      statusTone = 'special';
      statusText = stage.statusBadge || 'On Hold';
    } else if (stage.id === 'selection_result') {
      if (isWaitlisted) {
        statusTone = 'special';
        statusText = 'Waitlisted';
      } else if (isOnHold) {
        statusTone = 'special';
        statusText = 'Committee Review';
      } else if (isFurtherEvaluation || stage.statusBadge === 'Further Evaluation Required') {
        statusTone = 'current';
        statusText = 'Further Evaluation Required';
      } else if (isRejected) {
        statusTone = 'special';
        statusText = 'Not Selected';
      } else if (isCurrent || stage.state === 'in_progress') {
        statusTone = 'current';
        statusText = 'Awaiting';
      } else {
        statusTone = 'locked';
        statusText = 'Locked';
      }
    } else if (isActionRequired) {
      statusTone = 'action';
      switch (stage.id) {
        case 'application_submitted': statusText = 'Form Incomplete !'; break;
        case 'application_payment': statusText = 'Payment Required !'; break;
        case 'interview_process':
          statusText = stage.statusBadge === 'Info Requested' ? 'Info Requested !' : 'Slot Required !';
          break;
        case 'document_verification': statusText = 'Upload Pending !'; break;
        case 'provisional_call_letter': statusText = 'Sign Pending !'; break;
        case 'onboarding_process': statusText = 'Fee Pending !'; break;
        case 'final_joining_letter': statusText = 'Sign Pending !'; break;
        default: statusText = 'Action Required !';
      }
    } else if (isCurrent) {
      statusTone = 'current';
      switch (stage.id) {
        case 'interview_process':
          if (activeBooking) {
            statusText = 'Scheduled';
          } else if (stage.statusBadge && stage.statusBadge !== 'Slot Required') {
            statusText = stage.statusBadge;
          } else {
            statusText = 'Slot Required !';
            statusTone = 'action';
          }
          break;
        case 'document_verification': statusText = 'Under Review'; break;
        case 'provisional_call_letter': statusText = 'Awaiting Issue'; break;
        case 'training': statusText = 'In Training'; break;
        default: statusText = 'In Progress';
      }
    } else if (isLocked) {
      statusTone = 'locked';
      statusText = 'Locked';
    }

    let displayTitle = stage.title;
    switch (stage.id) {
      case 'application_submitted': displayTitle = 'Application Submitted'; break;
      case 'application_payment': displayTitle = 'Application Fee Payment'; break;
      case 'interview_process': displayTitle = 'Interview Process'; break;
      case 'selection_result': displayTitle = 'Final Evaluation & Selection'; break;
      case 'document_verification': displayTitle = 'Document Verification'; break;
      case 'provisional_call_letter': displayTitle = 'Provisional Call Letter'; break;
      case 'onboarding_process': displayTitle = 'Onboarding Process'; break;
      case 'training': displayTitle = 'Training & Induction'; break;
      case 'final_joining_letter': displayTitle = 'Final Joining Letter'; break;
    }

    return {
      statusText,
      statusTone,
      displayTitle,
      orderStr: String(stage.order).padStart(2, '0'),
      isSatisfied: isCompleted || isNotApplicable,
    };
  };

  // Dynamic Greeting based on Local Time
  const currentHour = new Date().getHours();
  const greeting = currentHour < 12 ? 'Good Morning' : currentHour < 17 ? 'Good Afternoon' : 'Good Evening';
  const candidateFirstName = profile?.full_name?.trim().split(' ')[0] || 'Candidate';

  // Section 2: Priority Alerts Derivation (Max 3, Official Deadlines & Confirmed Dates Only)
  const priorityAlerts: {
    id: string;
    appId: string;
    jobTitle: string;
    title: string;
    description: string;
    urgency: 'critical' | 'high' | 'warning';
    deadline?: string | null;
    actionLabel?: string;
    actionUrl?: string;
  }[] = [];

  applications.forEach(app => {
    const j = journeysByAppId[app.id];
    const l = letters.find(item => item.application_id === app.id && item.letter_type === 'provisional');

    // Provisional Call Letter signature
    if (l && l.signature_status !== 'signed') {
      priorityAlerts.push({
        id: `letter-${app.id}`,
        appId: app.id,
        jobTitle: app.job_posting?.title || 'Position',
        title: 'Provisional Call Letter Awaiting Signature',
        description: `Provisional Appointment Letter #${l.letter_number} issued. Review and digitally sign.`,
        urgency: 'critical',
        deadline: l.signing_deadline_at,
        actionLabel: 'Sign Call Letter',
        actionUrl: '/candidate/letters',
      });
    }

    // Document correction required
    const appDocs = documents.filter(d => d.application_id === app.id);
    const needsCorrection = appDocs.some(d => d.status === 'correction_required');
    if (needsCorrection) {
      priorityAlerts.push({
        id: `docs-${app.id}`,
        appId: app.id,
        jobTitle: app.job_posting?.title || 'Position',
        title: 'Document Correction Required',
        description: 'One or more uploaded certificates require your immediate re-upload.',
        urgency: 'warning',
        actionLabel: 'Upload Documents',
        actionUrl: '/candidate/documents',
      });
    }

    // Application fee pending
    if (j?.currentStageId === 'application_payment' && j?.stages.find(s => s.id === 'application_payment')?.state === 'action_required') {
      priorityAlerts.push({
        id: `payment-${app.id}`,
        appId: app.id,
        jobTitle: app.job_posting?.title || 'Position',
        title: 'Application Fee Payment Pending',
        description: `Payment of ₹${app.job_posting?.application_fee_amount ?? 0} is required to unlock interview booking.`,
        urgency: 'warning',
        actionLabel: 'Pay Fee',
        actionUrl: '/candidate/payments',
      });
    }
  });

  const displayPriorityAlerts = priorityAlerts.slice(0, 3);

  // Section 3: Upcoming Scheduled Interviews (Max 3, Scheduled only, slot booking excluded)
  const upcomingInterviews = bookings.filter(b => {
    const sDate = b.slot?.slot_date || (b as any).slot_date;
    if (!sDate) return false;
    if (b.status === 'cancelled' || b.attendance_status === 'absent' || b.attendance_status === 'present') return false;
    return true;
  }).map(b => {
    const app = applications.find(a => a.id === b.application_id);
    return {
      id: b.id,
      applicationId: b.application_id,
      jobTitle: app?.job_posting?.title || 'Position',
      appNumber: app?.application_number || b.application_id.slice(0, 8),
      date: b.slot?.slot_date || (b as any).slot_date,
      time: b.slot?.slot_time || (b as any).slot_time,
      mode: b.slot?.mode || 'Online',
      link: (b as any).meeting_link || null,
      status: 'Confirmed',
    };
  }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()).slice(0, 3);

  // Section 4: Actions Required (Max 5, Earliest deadline first, then oldest pending action)
  const actionsRequiredList = applications.filter(app => {
    if (app.status === 'draft') return Boolean(app.job_posting_id || (app as any).position_id);
    const j = journeysByAppId[app.id];
    return j && j.overallStatus === 'action_required' && j.nextAction;
  }).map(app => {
    const j = journeysByAppId[app.id];
    const isDraft = app.status === 'draft';
    const l = letters.find(item => item.application_id === app.id && item.letter_type === 'provisional');
    const deadline = l?.signing_deadline_at || (app as any).deadline || null;
    const act = isDraft ? {
      title: 'Resume & Submit Application Form',
      description: 'Finish remaining details and submit before the recruitment window closes.',
      buttonLabel: 'Resume Application',
      targetUrl: `/careers/portal/apply/${app.job_posting_id || (app as any).position_id}`,
    } : {
      title: j?.nextAction?.title || 'Action Required',
      description: j?.nextAction?.description || 'Action required to proceed to the next stage.',
      buttonLabel: j?.nextAction?.buttonLabel || 'Take Action',
      targetUrl: j?.nextAction?.targetUrl || '/candidate/dashboard',
    };
    return {
      id: app.id,
      app,
      jobTitle: app.job_posting?.title || 'Position',
      appNumber: app.application_number || app.id.slice(0, 8),
      action: act,
      deadline,
      createdDate: app.status === 'draft' ? app.created_at : app.submitted_at,
    };
  }).sort((a, b) => {
    if (a.deadline && !b.deadline) return -1;
    if (!a.deadline && b.deadline) return 1;
    return new Date(a.createdDate || 0).getTime() - new Date(b.createdDate || 0).getTime();
  }).slice(0, 5);

  // Section 5: Recent Updates (Max 5 official recruitment events across all candidate applications)
  const recentUpdates: {
    id: string;
    appId: string;
    eventTitle: string;
    jobTitle: string;
    appNumber: string;
    date: string;
    read: boolean;
  }[] = [];

  applications.forEach(app => {
    const jobTitle = app.job_posting?.title || 'Position';
    const appNumber = app.application_number || app.id.slice(0, 8);
    const b = bookings.find(item => item.application_id === app.id);
    const l = letters.find(item => item.application_id === app.id && item.letter_type === 'provisional');
    const fl = letters.find(item => item.application_id === app.id && item.letter_type === 'final');
    const tr = trainingsByApp[app.id];

    if (app.submitted_at) {
      recentUpdates.push({
        id: `ev-sub-${app.id}`,
        appId: app.id,
        eventTitle: 'Application Form Submitted Successfully',
        jobTitle,
        appNumber,
        date: app.submitted_at,
        read: true,
      });
    }
    if (b && (b.created_at || (b as any).slot_date)) {
      recentUpdates.push({
        id: `ev-intv-${app.id}`,
        appId: app.id,
        eventTitle: 'Online Interview Scheduled & Confirmed',
        jobTitle,
        appNumber,
        date: b.created_at || (b as any).slot_date,
        read: true,
      });
    }
    if (l && l.issued_at) {
      recentUpdates.push({
        id: `ev-prov-${app.id}`,
        appId: app.id,
        eventTitle: 'Provisional Call Letter Issued',
        jobTitle,
        appNumber,
        date: l.issued_at,
        read: false,
      });
    }
    if (tr && (tr as any).created_at) {
      recentUpdates.push({
        id: `ev-train-${app.id}`,
        appId: app.id,
        eventTitle: 'Allocated to Training & Induction Batch',
        jobTitle,
        appNumber,
        date: (tr as any).created_at,
        read: true,
      });
    }
    if (fl && fl.issued_at) {
      recentUpdates.push({
        id: `ev-final-${app.id}`,
        appId: app.id,
        eventTitle: 'Final Appointment & Joining Letter Issued',
        jobTitle,
        appNumber,
        date: fl.issued_at,
        read: false,
      });
    }
  });

  const displayRecentUpdates = recentUpdates.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  ).slice(0, 5);

  const hasAlerts = displayPriorityAlerts.length > 0;
  const hasInterviews = upcomingInterviews.length > 0;
  const hasActions = actionsRequiredList.length > 0;
  const visibleInfoCardsCount = (hasAlerts ? 1 : 0) + (hasInterviews ? 1 : 0) + (hasActions ? 1 : 0);
  const hasRecentUpdates = displayRecentUpdates.length > 0;

  const curInspectedStage = activeJourney?.stages.find(
    s => s.id === (inspectedStageId || activeJourney.currentStageId)
  ) || activeJourney?.stages[0];

  return (
    <div className="space-y-5 sm:space-y-6 max-w-7xl mx-auto pb-12 font-sans text-slate-900">
      {/* ─────────────────────────────────────────────────────────────────────────────
          SECTION 01: HERO SECTION & EXACTLY 4 KPI CARDS
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5 relative overflow-hidden">
        {/* Top: Dynamic Local Greeting, Candidate ID & Registration Status + Side-by-Side CTAs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5 min-w-0 flex-1">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-slate-900 leading-tight">
              {greeting}, {candidateFirstName}!
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              Track your applications, check progress and complete pending actions.
            </p>
            <div className="flex items-center gap-2 pt-0.5 flex-wrap">
              <div className="inline-flex items-center gap-1.5 text-xs bg-slate-100/90 text-slate-700 px-2.5 py-0.5 rounded-md border border-slate-200 font-mono whitespace-nowrap shrink-0">
                <span>Candidate ID: {profile?.candidate_id || `+91 ${profile?.mobile || ''}`}</span>
                <button
                  type="button"
                  onClick={handleCopyCandidateId}
                  title="Copy Candidate ID"
                  className="text-slate-400 hover:text-slate-700 transition-colors p-0.5 rounded cursor-pointer"
                >
                  {copiedCandidateId ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <span className="text-xs bg-emerald-50 text-emerald-800 px-2.5 py-0.5 rounded-md border border-emerald-200 flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Registration Status: Registered
              </span>
              {!profile?.profile_complete && (
                <Link
                  to="/candidate/profile"
                  className="inline-flex items-center gap-1.5 bg-amber-50 text-amber-900 text-xs font-semibold px-2.5 py-0.5 rounded-md border border-amber-200 hover:bg-amber-100 transition-colors"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Complete Your Profile</span>
                  <ArrowRight className="w-3 h-3 text-amber-600" />
                </Link>
              )}
            </div>
          </div>

          {/* Exactly TWO Side-by-Side Hero CTAs */}
          <div className="flex items-center gap-2.5 shrink-0 flex-nowrap relative z-10 self-start md:self-center">
            <Link
              to="/candidate/applications"
              className="group inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 active:scale-[0.98] text-white font-bold text-xs sm:text-sm rounded-xl transition-all duration-200 shadow-sm"
            >
              <FolderOpen className="w-4 h-4" />
              <span>My Applications</span>
              <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
            </Link>
            <Link
              to="/careers"
              className="group inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-800 font-bold text-xs sm:text-sm rounded-xl transition-all duration-200 border border-slate-200 hover:border-slate-300 shadow-2xs"
            >
              <Briefcase className="w-4 h-4 text-slate-500" />
              <span>Browse Jobs</span>
              <ArrowRight className="w-4 h-4 text-slate-400 transition-transform duration-200 group-hover:translate-x-1" />
            </Link>
          </div>
        </div>

        {/* Dedicated 4 KPI Cards Row (Row of 4: Mandatory Order: Total -> Active -> Action Required -> Profile Completion) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 pt-4 border-t border-slate-100 relative z-10">
          {/* Card 1: Total Applications (Draft + Submitted) */}
          <Link
            to="/candidate/applications"
            className="group bg-white hover:bg-blue-50/40 rounded-2xl border border-slate-200/90 hover:border-blue-300 p-4 flex flex-col justify-between gap-3 transition-all duration-200 hover:shadow-xs cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Layers className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-600">Total Applications</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all" />
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900">{totalAppsCount}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {totalAppsSubtitle}
              </div>
            </div>
          </Link>

          {/* Card 2: Active Applications */}
          <Link
            to="/candidate/applications?filter=active"
            className="group bg-white hover:bg-emerald-50/40 rounded-2xl border border-slate-200/90 hover:border-emerald-300 p-4 flex flex-col justify-between gap-3 transition-all duration-200 hover:shadow-xs cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Activity className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-600">Active Applications</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 group-hover:translate-x-0.5 transition-all" />
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold text-emerald-600">{activeAppsCount}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">In Recruitment Process</div>
            </div>
          </Link>

          {/* Card 3: Applications Requiring Action (Mandatory 3rd Position) */}
          <a
            href="#actions-required"
            className="group bg-white hover:bg-amber-50/40 rounded-2xl border border-slate-200/90 hover:border-amber-300 p-4 flex flex-col justify-between gap-3 transition-all duration-200 hover:shadow-xs cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-600">Applications Requiring Action</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 group-hover:translate-x-0.5 transition-all" />
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold text-amber-600">
                {applicationsRequiringActionCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                {actionRequiredSubtitle}
              </div>
            </div>
          </a>

          {/* Card 4: Profile Completion (Mandatory 4th Position with 100% Circular Progress Ring) */}
          <Link
            to="/candidate/profile"
            className="group bg-white hover:bg-purple-50/40 rounded-2xl border border-slate-200/90 hover:border-purple-300 p-4 flex flex-col justify-between gap-3 transition-all duration-200 hover:shadow-xs cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-600">Profile Completion</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-purple-600 group-hover:translate-x-0.5 transition-all" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-sm sm:text-base font-extrabold text-emerald-600">
                    {profile?.profile_complete ? 'Profile Complete' : 'Incomplete'}
                  </span>
                  {profile?.profile_complete ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {profile?.profile_complete ? 'Your profile is complete' : 'Action needed: Complete Your Profile'}
                </div>
              </div>

              {/* Clean Circular Progress Ring */}
              <div className="relative w-11 h-11 sm:w-12 sm:h-12 flex items-center justify-center shrink-0">
                <svg className="w-11 h-11 sm:w-12 sm:h-12 -rotate-90" viewBox="0 0 36 36">
                  <path
                    className="text-slate-100"
                    strokeWidth="3.5"
                    stroke="currentColor"
                    fill="none"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  />
                  <path
                    className={profile?.profile_complete ? "text-emerald-500" : "text-amber-500"}
                    strokeDasharray={profile?.profile_complete ? "100, 100" : "50, 100"}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    stroke="currentColor"
                    fill="none"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  />
                </svg>
                <span className="absolute text-[10px] sm:text-[11px] font-extrabold text-slate-800">
                  {profile?.profile_complete ? '100%' : '50%'}
                </span>
              </div>
            </div>
          </Link>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          SECTION 02: THREE-COLUMN INFO PANELS (Priority Alerts, Upcoming Interviews, Actions Required)
          Only displayed if at least one panel has active items. Empty panels are hidden.
         ───────────────────────────────────────────────────────────────────────────── */}
      {visibleInfoCardsCount > 0 && (
        <div className={`grid grid-cols-1 ${visibleInfoCardsCount === 3 ? 'lg:grid-cols-3' : visibleInfoCardsCount === 2 ? 'md:grid-cols-2' : ''} gap-4`}>
          {/* Panel 1: Priority Alerts */}
          {hasAlerts && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Priority Alerts ({displayPriorityAlerts.length})
                  </h2>
                </div>
                <Link
                  to="/candidate/notifications"
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 transition-colors"
                >
                  View All <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="space-y-2.5 flex-1">
                {displayPriorityAlerts.map(alert => (
                  <div
                    key={alert.id}
                    onClick={() => {
                      setSelectedAppId(alert.appId);
                      document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="bg-rose-50/50 hover:bg-rose-50 border border-rose-200/80 hover:border-rose-300 p-3 rounded-xl transition-all cursor-pointer flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <h3 className="font-bold text-slate-900 text-xs leading-snug truncate">
                            {alert.title}
                          </h3>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {alert.jobTitle}
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold uppercase tracking-wider bg-rose-100 text-rose-800 border border-rose-200 px-2 py-0.5 rounded-full shrink-0">
                        {alert.deadline ? 'Due Soon' : 'Action'}
                      </span>
                    </div>
                    {alert.actionUrl && (
                      <div className="text-right pt-0.5">
                        <Link
                          to={alert.actionUrl}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 hover:text-rose-900"
                        >
                          <span>{alert.actionLabel || 'Take Action'}</span>
                          <ArrowRight className="w-3 h-3" />
                        </Link>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Panel 2: Upcoming Interviews */}
          {hasInterviews && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Upcoming Interviews ({upcomingInterviews.length})
                  </h2>
                </div>
                <Link
                  to="/candidate/interviews"
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 transition-colors"
                >
                  View All <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="space-y-2.5 flex-1">
                {upcomingInterviews.map(intv => (
                  <div
                    key={intv.id}
                    onClick={() => {
                      setSelectedAppId(intv.applicationId);
                      document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="bg-sky-50/50 hover:bg-sky-50 border border-sky-200/80 hover:border-sky-300 p-3 rounded-xl transition-all cursor-pointer flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
                          <h3 className="font-bold text-slate-900 text-xs truncate">
                            {intv.jobTitle}
                          </h3>
                        </div>
                        <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                          Scheduled
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 mt-0.5 pl-6">
                        App #{intv.appNumber}
                      </div>

                      <div className="mt-2 space-y-1 text-[11px] text-slate-600 pl-1">
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <span>{formatRecruitmentDate(intv.date)}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <span>{formatRecruitmentTime12h(intv.time)} (IST)</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Video className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <span>{formatRecruitmentMode(intv.mode)}</span>
                        </div>
                      </div>
                    </div>

                    <Link
                      to="/candidate/interviews"
                      onClick={(e) => e.stopPropagation()}
                      className="w-full py-1.5 bg-white hover:bg-sky-100 text-sky-700 border border-sky-300 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-colors"
                    >
                      <span>View Details</span>
                      <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Panel 3: Actions Required */}
          {hasActions && (
            <div id="actions-required" className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-3 scroll-mt-6">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                    <FileCheck className="w-4 h-4" />
                  </div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Actions Required ({actionsRequiredList.length})
                  </h2>
                </div>
                <Link
                  to="/candidate/applications?status=action_required"
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 transition-colors"
                >
                  View All <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="space-y-2.5 flex-1">
                {actionsRequiredList.map(item => (
                  <div
                    key={item.id}
                    onClick={() => {
                      setSelectedAppId(item.app.id);
                      document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="bg-amber-50/50 hover:bg-amber-50 border border-amber-200/80 hover:border-amber-300 p-3 rounded-xl transition-all cursor-pointer flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <h3 className="font-bold text-slate-900 text-xs leading-snug truncate">
                            {item.action.title}
                          </h3>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {item.jobTitle} ({item.appNumber})
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="pt-0.5 flex justify-end">
                      <Link
                        to={item.action.targetUrl}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition-colors shadow-2xs"
                      >
                        <span>{item.action.buttonLabel}</span>
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────────
          SECTION 03: MID ROW (Recent Updates & My Applications)
          If Recent Updates is empty, it is hidden and My Applications expands to full-width.
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className={hasRecentUpdates ? "grid grid-cols-1 lg:grid-cols-12 gap-4" : "w-full"}>
        {/* Column 1 (5 cols): Recent Updates */}
        {hasRecentUpdates && (
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
                  <Megaphone className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold text-slate-900">
                  Recent Updates ({displayRecentUpdates.length})
                </h2>
              </div>
              <Link
                to="/candidate/notifications"
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 transition-colors"
              >
                View All <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="divide-y divide-slate-100 flex-1">
              {displayRecentUpdates.map(ev => {
                const isInterview = ev.eventTitle.toLowerCase().includes('interview');
                const isDoc = ev.eventTitle.toLowerCase().includes('document');
                const isDecision = ev.eventTitle.toLowerCase().includes('decision') || ev.eventTitle.toLowerCase().includes('provisional') || ev.eventTitle.toLowerCase().includes('final');

                return (
                  <div
                    key={ev.id}
                    onClick={() => {
                      setSelectedAppId(ev.appId);
                      document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="py-3 hover:bg-slate-50/80 transition-colors flex items-center justify-between gap-3 cursor-pointer rounded-lg px-1.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                        isInterview
                          ? 'bg-blue-100 text-blue-700'
                          : isDoc
                          ? 'bg-purple-100 text-purple-700'
                          : isDecision
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-700'
                      }`}>
                        {isInterview ? (
                          <Calendar className="w-3.5 h-3.5" />
                        ) : isDoc ? (
                          <FileText className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-bold text-slate-900 truncate">
                          {ev.eventTitle}
                        </h4>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {ev.jobTitle} ({ev.appNumber})
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0 text-[11px] text-slate-500 whitespace-nowrap">
                      {formatRecruitmentDate(ev.date)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Column 2 (7 cols or full-width): My Applications (3 Cards in Row) */}
        <div className={`${hasRecentUpdates ? 'lg:col-span-7' : 'w-full'} bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-3`}>
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <FolderOpen className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-slate-900">
                My Applications
              </h2>
            </div>
            <Link
              to="/candidate/applications"
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 transition-colors"
            >
              View All <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* 3 Horizontal Cards in Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            {displayedApplications.map(app => {
              const j = journeysByAppId[app.id];
              const isSelectedCard = app.id === selectedAppId;
              const isDraft = app.status === 'draft';
              const jobTitle = app.job_posting?.title || 'Job Application';
              const isTech = /technical|engineer|developer|specialist|manager/i.test(jobTitle);

              const completedStages = j?.stages.filter(s => s.state === 'completed' || s.state === 'not_applicable').length || 0;
              const progressPct = Math.round((completedStages / 9) * 100);

              return (
                <div
                  key={app.id}
                  onClick={() => {
                    if (isDraft) {
                      navigate(`/careers/portal/apply/${app.job_posting_id || (app as any).position_id}`);
                      return;
                    }
                    setSelectedAppId(app.id);
                    document.getElementById('application-progress')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`rounded-xl p-3 flex flex-col justify-between gap-2.5 border transition-all duration-200 cursor-pointer ${
                    isSelectedCard
                      ? 'border-emerald-500 bg-emerald-50/20 shadow-xs'
                      : isDraft
                      ? 'border-slate-200 hover:border-slate-300 bg-white hover:shadow-xs'
                      : 'border-slate-200 hover:border-slate-300 bg-white hover:shadow-xs'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isDraft
                          ? 'bg-amber-50 text-amber-600'
                          : isTech
                          ? 'bg-blue-50 text-blue-600'
                          : 'bg-emerald-50 text-emerald-600'
                      }`}>
                        {isDraft ? (
                          <FileText className="w-4 h-4" />
                        ) : isTech ? (
                          <Award className="w-4 h-4" />
                        ) : (
                          <Briefcase className="w-4 h-4" />
                        )}
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 border ${
                        isDraft
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}>
                        {isDraft ? 'Draft' : 'In Progress'}
                      </span>
                    </div>

                    <div>
                      <h3 className="font-bold text-slate-900 text-xs truncate" title={jobTitle}>
                        {jobTitle}
                      </h3>
                      <p className="font-mono text-[10px] text-slate-500 truncate mt-0.5">
                        {app.application_number ? (app.application_number.startsWith('ABF-APP-') ? app.application_number : `ABF-APP-${app.application_number}`) : `App #${app.id.slice(0, 8)}`}
                      </p>
                    </div>

                    <div className="text-[10px] text-slate-400">
                      {isDraft ? 'Created: ' : 'Applied: '}
                      {isDraft
                        ? (app.created_at
                          ? new Date(app.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
                          : 'Date Pending')
                        : (app.submitted_at
                          ? new Date(app.submitted_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
                          : 'Date Pending')}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    {isDraft ? (
                      <Link
                        to={`/careers/portal/apply/${app.job_posting_id || (app as any).position_id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900"
                      >
                        <span>Resume Application</span>
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-semibold text-slate-600">
                          <span>Stage {j?.currentStageOrder || 1} of 9 • {progressPct}%</span>
                          <ChevronRight className="w-3 h-3 text-slate-400" />
                        </div>
                        <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 rounded-full"
                            style={{ width: `${Math.max(progressPct, 11)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Expand helper when more than 3 applications exist */}
          {!loading && sortedDashboardApplications.length > 3 && (
            <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
              <span className="text-[11px]">
                {showAllApplications
                  ? `Showing all ${sortedDashboardApplications.length} application${sortedDashboardApplications.length === 1 ? '' : 's'}`
                  : `Showing latest 3 of ${sortedDashboardApplications.length} applications`}
              </span>
              <button
                type="button"
                onClick={() => setShowAllApplications(!showAllApplications)}
                className="font-bold text-emerald-700 hover:text-emerald-900 transition-colors text-[11px]"
              >
                {showAllApplications ? 'Collapse list ↑' : `Show all ${sortedDashboardApplications.length} applications ↓`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          SECTION 04: APPLICATION PROGRESS (Full Width)
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className="w-full space-y-4">
        {activeApp && (activeApp.screening_status === 'more_info_requested' || activeApp.screening_status === 'info_submitted' || (activeApp.effective_workflow_mode === 'hr_screening' && activeApp.status !== 'draft')) && (
          <div
            id="more-info"
            className={`rounded-2xl border p-4 sm:p-5 shadow-2xs space-y-3 scroll-mt-6 ${
              activeApp.screening_status === 'more_info_requested'
                ? 'bg-amber-50/90 border-amber-300'
                : activeApp.screening_status === 'rejected'
                ? 'bg-rose-50/80 border-rose-200'
                : activeApp.interview_invitation_status === 'sent'
                ? 'bg-emerald-50/80 border-emerald-200'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-2.5 min-w-0">
                <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                    HR Screening &amp; Interview Invitation Status
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {activeApp.screening_status === 'more_info_requested'
                      ? (activeApp.more_info_request_note || 'HR has requested additional information before shortlisting your application for interview.')
                      : activeApp.screening_status === 'info_submitted'
                      ? 'Clarification submitted. HR is reviewing your response before issuing the interview invitation.'
                      : activeApp.screening_status === 'rejected'
                      ? 'Following HR screening, this application was not shortlisted.'
                      : activeApp.interview_invitation_status === 'sent'
                      ? `Official WhatsApp Interview Invitation active${activeApp.interview_invitation_expires_at ? ` until ${new Date(activeApp.interview_invitation_expires_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}.`
                      : activeApp.interview_invitation_status === 'expired'
                      ? 'Your 5-day interview invitation window has expired. Contact HR for re-invitation.'
                      : activeApp.screening_status === 'shortlisted'
                      ? 'Your application is shortlisted by HR. Official WhatsApp interview invitation delivery is in progress.'
                      : 'Your application is under HR Application Screening. Interview booking unlocks after shortlisting and official WhatsApp invitation delivery.'}
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 shrink-0">
                {(activeApp.screening_status || 'pending_review').replace(/_/g, ' ')}
              </span>
            </div>

            {activeApp.screening_status === 'more_info_requested' && (
              <div className="space-y-2 pt-2 border-t border-amber-200/80">
                {moreInfoFeedback && (
                  <p className={`text-xs font-semibold ${moreInfoFeedback.type === 'success' ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {moreInfoFeedback.text}
                  </p>
                )}
                <textarea
                  rows={2}
                  value={moreInfoText}
                  onChange={e => setMoreInfoText(e.target.value)}
                  placeholder="Enter clarification or supporting details requested by HR..."
                  className="w-full text-xs border border-amber-300 rounded-xl px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-amber-500"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={moreInfoSubmitting}
                    onClick={() => handleSubmitMoreInfo(activeApp.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{moreInfoSubmitting ? 'Submitting...' : 'Submit Response to HR'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {activeApp?.status === 'draft' ? (
            /* Dedicated Draft Application Notice */
            <div id="application-progress" className="bg-white rounded-2xl border-2 border-amber-300 p-5 sm:p-6 shadow-2xs space-y-4 scroll-mt-6">
              {applications.length > 1 && (
                <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 mb-1">
                  <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">Switch Application:</span>
                  <select
                    value={activeApp?.id || ''}
                    onChange={(e) => {
                      setSelectedAppId(e.target.value);
                      setInspectedStageId(null);
                    }}
                    className="text-xs font-bold bg-transparent text-emerald-800 focus:outline-none cursor-pointer flex-1 min-w-[200px]"
                    title="Select application to view its recruitment progress"
                  >
                    {applications.map((app) => {
                      const j = journeysByAppId[app.id];
                      const stageLabel = app.status === 'draft' ? 'Draft Form' : `Stage ${j?.currentStageOrder || 1} of 9 (${j?.currentStageTitle || 'In Progress'})`;
                      return (
                        <option key={app.id} value={app.id}>
                          {app.job_posting?.title || 'Application'} • {stageLabel}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
              <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 border border-amber-200">
              <FileText className="w-5 h-5 text-amber-700" />
            </div>
            <div className="space-y-1 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-900 px-2.5 py-0.5 rounded border border-amber-200">
                Draft Form — Not Submitted
              </span>
              <h3 className="text-base font-bold text-slate-900">
                Application Not Yet Submitted
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                The 9-stage recruitment lifecycle and screening milestones will automatically unlock once you complete and officially submit your application form.
              </p>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
            <span className="text-xs text-slate-400">
              Last saved: {new Date(activeApp.updated_at || activeApp.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
            <Link
              to={`/careers/portal/apply/${activeApp.job_posting_id || (activeApp as any).position_id || ''}`}
              className="group inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-bold text-xs rounded-xl shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200"
            >
              <span>Resume &amp; Submit Application</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-1" />
            </Link>
          </div>
        </div>
      ) : activeApp && activeJourney ? (
        <div id="application-progress" className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4 scroll-mt-6">
          {/* Header */}
          <div className="space-y-2.5 border-b border-slate-100 pb-3">
            {/* Row 1: Application Title, App ID, Stage Badge, and Back to My Applications */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                  <Briefcase className="w-4 h-4 text-emerald-700" />
                </div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {activeJourney.jobTitle} — Application Progress
                  <span className="font-mono text-xs font-normal text-slate-500 ml-1.5">
                    (App #{activeJourney.applicationNumber})
                  </span>
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full whitespace-nowrap">
                  Stage {activeJourney.currentStageOrder || 1} of 9 • {activeJourney.stages.filter(s => s.state === 'completed' || s.state === 'not_applicable').length} of 9 Completed
                </span>
              </div>
              <Link
                to="/candidate/applications"
                className="group text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3.5 py-1.5 rounded-xl transition-all duration-200 hover:-translate-x-0.5 flex items-center gap-1.5 shadow-2xs shrink-0 self-start sm:self-auto whitespace-nowrap"
              >
                <span className="transition-transform duration-200 group-hover:-translate-x-1">←</span> Back to My Applications
              </Link>
            </div>

            {/* Row 2: Switch Application (Full Width Bar) */}
            {applications.length > 1 && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">Switch Application:</span>
                <select
                  value={activeApp?.id || ''}
                  onChange={(e) => {
                    setSelectedAppId(e.target.value);
                    setInspectedStageId(null);
                  }}
                  className="text-xs font-bold bg-transparent text-emerald-800 focus:outline-none cursor-pointer flex-1 min-w-[200px]"
                  title="Select application to view its recruitment progress"
                >
                  {applications.map((app) => {
                    const j = journeysByAppId[app.id];
                    const stageLabel = app.status === 'draft' ? 'Draft Form' : `Stage ${j?.currentStageOrder || 1} of 9 (${j?.currentStageTitle || 'In Progress'})`;
                    return (
                      <option key={app.id} value={app.id}>
                        {app.job_posting?.title || 'Application'} • {stageLabel}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Horizontal 9-Stage Linear Stepper Track */}
          <div className="overflow-x-auto lg:overflow-x-visible pb-4 pt-2 scrollbar-thin scrollbar-thumb-slate-200">
            <div className="min-w-[700px] lg:min-w-0 lg:w-full relative px-2 sm:px-3">
              {/* Background Gray Track */}
              <div className="absolute left-6 right-6 lg:left-8 lg:right-8 top-4 sm:top-4.5 h-[3px] bg-slate-200 z-0" />

              {/* Active Green Connecting Track */}
              <div
                className="absolute left-6 lg:left-8 top-4 sm:top-4.5 h-[3px] bg-emerald-500 transition-all duration-500 z-0"
                style={{
                  width: `calc((100% - 48px) * ${Math.min(Math.max(activeJourney.stages.findIndex(s => s.id === activeJourney.currentStageId), 0), 8) / 8})`
                }}
              />

              {/* 9 Stage Nodes */}
              <div className="flex items-start justify-between relative z-10">
                {activeJourney.stages.map((stage) => {
                  const details = getCompactStageDetails(stage, activeJourney);
                  const isSatisfied = details.isSatisfied;
                  const isInspected = stage.id === (curInspectedStage?.id || activeJourney.currentStageId);
                  const isCurrent = stage.id === activeJourney.currentStageId;

                  return (
                    <div
                      key={stage.id}
                      onClick={() => setInspectedStageId(stage.id)}
                      className={`flex flex-col items-center group cursor-pointer text-center w-20 sm:w-22 lg:w-auto lg:flex-1 shrink-0 lg:shrink min-w-0 px-0.5 transition-transform duration-200 hover:-translate-y-0.5 ${
                        isInspected ? 'scale-105' : ''
                      }`}
                    >
                      {/* Node Circle */}
                      {stage.state === 'rejected' ? (
                        <div className={`w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center font-bold shadow-xs ${
                          isInspected ? 'ring-4 ring-rose-200' : ''
                        }`}>
                          <X className="w-4 h-4 stroke-[2.5]" />
                        </div>
                      ) : stage.state === 'on_hold' ? (
                        <div className={`w-8 h-8 rounded-full bg-amber-500 text-white flex items-center justify-center font-bold shadow-xs ${
                          isInspected ? 'ring-4 ring-amber-200' : ''
                        }`}>
                          <Clock className="w-4 h-4 stroke-[2.5]" />
                        </div>
                      ) : isSatisfied ? (
                        <div className={`w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold shadow-xs transition-transform duration-200 group-hover:scale-110 ${
                          isInspected ? 'ring-4 ring-emerald-200' : ''
                        }`}>
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </div>
                      ) : isCurrent ? (
                        <div className={`w-9 h-9 -my-0.5 rounded-full bg-emerald-600 text-white ring-4 ring-emerald-100 flex items-center justify-center font-bold text-xs shadow-sm transition-transform duration-200 group-hover:scale-110 ${
                          isInspected ? 'ring-emerald-300' : ''
                        }`}>
                          <span>{stage.order}</span>
                        </div>
                      ) : (
                        <div className={`w-8 h-8 rounded-full bg-slate-100 border-2 border-slate-300 text-slate-400 flex items-center justify-center transition-colors duration-200 group-hover:border-slate-400 ${
                          isInspected ? 'ring-4 ring-slate-200 border-slate-400' : ''
                        }`}>
                          <Lock className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                      )}

                      {/* Stage Title */}
                      <div className={`text-[10px] lg:text-[11px] font-bold mt-2 leading-tight px-0.5 ${
                        isInspected ? 'text-emerald-900 font-extrabold underline underline-offset-2' : isCurrent ? 'text-slate-900 font-extrabold' : isSatisfied ? 'text-slate-800' : 'text-slate-500 font-semibold'
                      }`}>
                        {stage.order}. {details.displayTitle}
                      </div>

                      {/* Stage Status / Pill */}
                      {stage.state === 'rejected' ? (
                        <span className="inline-block px-1.5 py-0.5 text-[9px] lg:text-[10px] font-bold rounded-full mt-1 bg-rose-100 text-rose-800 border border-rose-200">
                          {details.statusText}
                        </span>
                      ) : stage.state === 'on_hold' ? (
                        <span className="inline-block px-1.5 py-0.5 text-[9px] lg:text-[10px] font-bold rounded-full mt-1 bg-amber-100 text-amber-900 border border-amber-300">
                          {details.statusText}
                        </span>
                      ) : isSatisfied ? (
                        <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                          {details.statusText}
                        </div>
                      ) : isCurrent ? (
                        <span className={`inline-block px-1.5 py-0.5 text-[9px] lg:text-[10px] font-bold rounded-full mt-1 ${
                          details.statusTone === 'action'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300 animate-pulse'
                            : details.statusTone === 'special'
                            ? 'bg-amber-500 text-white border border-amber-600'
                            : 'bg-blue-100 text-blue-900 border border-blue-300'
                        }`}>
                          {details.statusText === 'Action Required !' ? 'Action Required' : details.statusText}
                        </span>
                      ) : (
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          Locked
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Inline Detail Panel (Opens immediately below stepper on stage click, No popup!) */}
          {curInspectedStage && (
            <div className="mt-4 pt-4 border-t border-slate-100 animate-in fade-in duration-150">
              <div className={`rounded-2xl p-4 sm:p-5 border ${
                curInspectedStage.isLocked
                  ? 'bg-slate-50 border-slate-200'
                  : curInspectedStage.state === 'rejected'
                  ? 'bg-rose-50/70 border-rose-200'
                  : curInspectedStage.state === 'on_hold'
                  ? 'bg-amber-50/70 border-amber-300'
                  : curInspectedStage.state === 'completed' || curInspectedStage.state === 'not_applicable'
                  ? 'bg-emerald-50/50 border-emerald-200'
                  : curInspectedStage.state === 'action_required'
                  ? 'bg-amber-50/60 border-amber-300'
                  : 'bg-blue-50/50 border-blue-200'
              }`}>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      curInspectedStage.isLocked
                        ? 'bg-slate-200 border-slate-300 text-slate-600'
                        : curInspectedStage.state === 'rejected'
                        ? 'bg-rose-600 border-rose-700 text-white'
                        : curInspectedStage.state === 'on_hold'
                        ? 'bg-amber-500 border-amber-600 text-white'
                        : curInspectedStage.state === 'completed'
                        ? 'bg-emerald-600 border-emerald-700 text-white'
                        : curInspectedStage.state === 'action_required'
                        ? 'bg-amber-500 border-amber-600 text-white'
                        : 'bg-blue-600 border-blue-700 text-white'
                    }`}>
                      {curInspectedStage.isLocked ? (
                        <Lock className="w-5 h-5" />
                      ) : curInspectedStage.state === 'rejected' ? (
                        <X className="w-5 h-5 stroke-[2.5]" />
                      ) : curInspectedStage.state === 'on_hold' ? (
                        <Clock className="w-5 h-5" />
                      ) : curInspectedStage.state === 'completed' ? (
                        <Check className="w-5 h-5 stroke-[2.5]" />
                      ) : curInspectedStage.state === 'action_required' ? (
                        <AlertCircle className="w-5 h-5" />
                      ) : (
                        <Briefcase className="w-5 h-5" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-500">
                          Stage {curInspectedStage.order} of 9
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          curInspectedStage.isLocked
                            ? 'bg-slate-200 text-slate-700 border-slate-300'
                            : curInspectedStage.state === 'completed'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : curInspectedStage.state === 'action_required'
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-blue-100 text-blue-900 border-blue-200'
                        }`}>
                          {curInspectedStage.isLocked ? 'Locked' : curInspectedStage.statusBadge}
                        </span>
                        {curInspectedStage.relevantDate && (
                          <span className="text-xs text-slate-500 flex items-center gap-1">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {formatRecruitmentDate(curInspectedStage.relevantDate)}
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-slate-900">
                        {curInspectedStage.id === 'selection_result' ? 'Final Evaluation & Selection' : curInspectedStage.title}
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed max-w-3xl pt-0.5">
                        {curInspectedStage.isLocked
                          ? (curInspectedStage.lockReason || PREREQUISITE_LOCK_MESSAGES[curInspectedStage.id] || 'This stage is locked until previous prerequisite stages are fulfilled.')
                          : curInspectedStage.description}
                      </p>
                      {curInspectedStage.id === 'application_payment' && curInspectedStage.details && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-700">
                          {Boolean(curInspectedStage.details.transactionRef) && (
                            <span className="font-mono bg-white border border-slate-200 px-2 py-0.5 rounded">
                              Transaction Ref: {String(curInspectedStage.details.transactionRef)}
                            </span>
                          )}
                          {Boolean(curInspectedStage.details.paymentDate) && (
                            <span className="bg-white border border-slate-200 px-2 py-0.5 rounded">
                              Date: {formatRecruitmentDate(String(curInspectedStage.details.paymentDate))}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Contextual Action Button */}
                  {!curInspectedStage.isLocked && curInspectedStage.actionUrl && (
                    <Link
                      to={curInspectedStage.actionUrl}
                      className="group shrink-0 self-start sm:self-center inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs"
                    >
                      <span>{curInspectedStage.actionLabel || 'Take Action'}</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-1" />
                    </Link>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : null}
      </div>


      {/* ─────────────────────────────────────────────────────────────────────────────
          SUPPORT / GRIEVANCE MODAL
         ───────────────────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {supportModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-dialog-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl p-5 sm:p-6 max-w-md w-full border border-slate-200 shadow-xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 border border-emerald-200">
                    <Headphones className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 id="support-dialog-title" className="font-bold text-slate-900 text-base">
                      Raise a Support / Grievance Request
                    </h3>
                    <p className="text-[11px] text-slate-500">Candidate assistance &amp; grievance desk</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSupportModalOpen(false); setSupportSubmitted(null); }}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {supportSubmitted ? (
                <div className="bg-emerald-50 rounded-xl p-4 border border-emerald-200 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <h4 className="font-bold text-emerald-900 text-sm">Request Submitted Successfully</h4>
                  <p className="text-xs text-emerald-800">
                    Your reference ticket ID is <strong className="font-mono text-emerald-950 font-bold">{supportSubmitted}</strong>.
                  </p>
                  <p className="text-[11px] text-emerald-700">
                    Our candidate helpdesk team will review your query within 24 working hours.
                  </p>
                  <button
                    type="button"
                    onClick={() => { setSupportModalOpen(false); setSupportSubmitted(null); }}
                    className="mt-2 px-4 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-bold hover:bg-emerald-800"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const ticketId = `TKT-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
                    setSupportSubmitted(ticketId);
                    setSupportSubject('');
                    setSupportMessage('');
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Select Application</label>
                    <select
                      value={selectedAppId}
                      onChange={(e) => setSelectedAppId(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    >
                      {applications.map(app => (
                        <option key={app.id} value={app.id}>
                          {app.job_posting?.title || 'Job Application'} (#{app.application_number})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Issue Category</label>
                    <select
                      value={supportCategory}
                      onChange={(e) => setSupportCategory(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    >
                      <option value="interview">Interview Schedule / Slot Query</option>
                      <option value="documents">Document Verification Query</option>
                      <option value="payment">Application / Onboarding Fee Payment</option>
                      <option value="profile">Profile / Eligibility Correction</option>
                      <option value="general">General Support / Other Grievance</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Subject</label>
                    <input
                      type="text"
                      required
                      placeholder="Brief description of your issue"
                      value={supportSubject}
                      onChange={(e) => setSupportSubject(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Detailed Message</label>
                    <textarea
                      required
                      rows={3}
                      placeholder="Please provide details..."
                      value={supportMessage}
                      onChange={(e) => setSupportMessage(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSupportModalOpen(false)}
                      className="flex-1 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-2xs"
                    >
                      <Send className="w-3.5 h-3.5" /> Submit Request
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
