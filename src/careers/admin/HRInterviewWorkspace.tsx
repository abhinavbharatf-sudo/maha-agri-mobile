import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft, Clock, Video, User, Phone, Mail, Award,
  GraduationCap, Briefcase, FileText, ExternalLink, Play,
  Pause, Square, AlertTriangle, AlertCircle, CheckCircle2,
  Lock, Save, RefreshCw, ShieldAlert, Sparkles, WifiOff,
  ChevronRight, Info, Check, MessageSquare
} from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { getCandidateDocumentSignedUrl } from '../lib/api';
import { safeExternalHttpUrl } from '../../lib/utils/security';
import {
  startInterviewSession,
  endInterviewSession,
  pauseInterviewSession,
  resumeInterviewSession,
  reportTechnicalInterruption,
  markBookingNoShow,
  saveEvaluationDraft,
  submitFinalEvaluation,
  getEvaluationTemplateForJob,
  getBookingSession,
  type InterviewSession,
  type TechnicalInterruption,
  type EvaluationCriterion,
  type EvaluationTemplate
} from '../lib/interviewSessionsApi';

interface CandidateProfileDetails {
  id: string;
  candidate_id?: string;
  full_name: string;
  mobile: string;
  email?: string;
  dob?: string;
  category?: string;
  district?: string;
  state?: string;
  highest_qualification?: string;
  qualification?: string;
  qualification_details?: any[];
  total_experience_months?: number;
  experience_details?: any[];
  current_organization?: string;
  current_designation?: string;
}

interface ApplicationDetails {
  id: string;
  application_number: string;
  status: string;
  created_at: string;
  job_posting?: {
    id: string;
    title: string;
    department?: string;
    slug?: string;
  };
  candidate?: CandidateProfileDetails;
}

interface BookingDetails {
  id: string;
  application_id: string;
  slot_id: string;
  interviewer_id?: string | null;
  attendance_status: 'booked' | 'present' | 'absent' | 'rescheduled';
  google_meet_link?: string | null;
  reschedule_count: number;
  no_show_recorded_at?: string | null;
  booked_at: string;
  slot?: {
    id: string;
    slot_date: string;
    slot_time: string;
    mode: string;
    location_or_link?: string | null;
    interviewer_name?: string | null;
  };
  application?: ApplicationDetails;
}

const DEFAULT_CRITERIA: Array<{ id: string; name: string; max_marks: number; sort_order: number }> = [
  { id: 'comm', name: 'Communication & Articulation Skills', max_marks: 20, sort_order: 1 },
  { id: 'subj', name: 'Subject Matter & Domain Technical Knowledge', max_marks: 25, sort_order: 2 },
  { id: 'exp', name: 'Relevant Practical & Agricultural Experience', max_marks: 15, sort_order: 3 },
  { id: 'prob', name: 'Practical Problem Solving & Analytical Aptitude', max_marks: 25, sort_order: 4 },
  { id: 'fit', name: 'Personality, Ethics & Cultural Fit', max_marks: 15, sort_order: 5 },
];

export default function HRInterviewWorkspace() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const navigate = useNavigate();

  // Booking & Session Data
  const [booking, setBooking] = useState<BookingDetails | null>(null);
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [resumeStoragePath, setResumeStoragePath] = useState<string | null>(null);
  const [openingResume, setOpeningResume] = useState<boolean>(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Timer state
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const timerRef = useRef<any>(null);

  // Evaluation Form State
  const [template, setTemplate] = useState<EvaluationTemplate | null>(null);
  const [criteria, setCriteria] = useState<Array<EvaluationCriterion | typeof DEFAULT_CRITERIA[0]>>(DEFAULT_CRITERIA);
  const [scores, setScores] = useState<Record<string, number>>({
    comm: 16,
    subj: 20,
    exp: 12,
    prob: 20,
    fit: 12,
  });
  const [strengths, setStrengths] = useState<string>('');
  const [improvements, setImprovements] = useState<string>('');
  const [recommendation, setRecommendation] = useState<'selected' | 'wait_list' | 'rejected' | 'hold'>('selected');
  const [observations, setObservations] = useState<string>('');
  const [evaluationId, setEvaluationId] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState<boolean>(false);

  // Auto-save state
  const [savingDraft, setSavingDraft] = useState<boolean>(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState<boolean>(false);

  // Modals
  const [showInterruptionModal, setShowInterruptionModal] = useState<boolean>(false);
  const [interruptionType, setInterruptionType] = useState<string>('Candidate Disconnect');
  const [interruptionDuration, setInterruptionDuration] = useState<number>(2);
  const [interruptionNotes, setInterruptionNotes] = useState<string>('');
  const [submittingInterruption, setSubmittingInterruption] = useState<boolean>(false);

  const [showNoShowModal, setShowNoShowModal] = useState<boolean>(false);
  const [noShowNotes, setNoShowNotes] = useState<string>('');
  const [submittingNoShow, setSubmittingNoShow] = useState<boolean>(false);

  const [showLockModal, setShowLockModal] = useState<boolean>(false);
  const [submittingFinal, setSubmittingFinal] = useState<boolean>(false);

  // Calculate live total marks
  const totalScore = useMemo(() => {
    return Object.values(scores).reduce((sum, val) => sum + (Number(val) || 0), 0);
  }, [scores]);

  // Load Booking, Application, Session, and Existing Evaluation
  const loadWorkspaceData = useCallback(async () => {
    if (!bookingId) return;
    setLoading(true);
    setError(null);

    try {
      // 1. Fetch booking details
      const { data: bData, error: bErr } = await (supabase.from('rms_interview_bookings') as any)
        .select(`
          *,
          slot:rms_interview_slots(*),
          application:rms_applications(
            id,
            application_number,
            status,
            created_at,
            job_posting:rms_job_postings(id, title, department, slug),
            candidate:rms_candidate_profiles(*)
          )
        `)
        .eq('id', bookingId)
        .single();

      if (bErr || !bData) {
        throw new Error(bErr?.message || 'Interview booking not found.');
      }
      setBooking(bData as BookingDetails);

      // 2. Fetch or load session
      const sess = await getBookingSession(bookingId);
      setSession(sess);

      // 3. Fetch Candidate Resume
      if (bData.application?.id) {
        try {
          const { data: docData } = await (supabase.from('rms_candidate_documents') as any)
            .select('storage_path, file_name')
            .eq('application_id', bData.application.id)
            .ilike('document_type', '%resume%')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (docData?.storage_path) {
            setResumeStoragePath(docData.storage_path);
          }
        } catch {
          // Non-blocking resume fetch
        }
      }

      // 4. Load Evaluation Template & Rubric Criteria
      const jobPostingId = bData.application?.job_posting?.id;
      const { template: tpl, criteria: critList } = await getEvaluationTemplateForJob(jobPostingId);
      if (tpl && critList.length > 0) {
        setTemplate(tpl);
        setCriteria(critList);
        // Initialize scores for criteria
        const initialScores: Record<string, number> = {};
        critList.forEach((c) => {
          initialScores[c.id] = Math.round(c.max_marks * 0.75);
        });
        setScores(initialScores);
      }

      // 5. Load Existing Evaluation for Application
      if (bData.application?.id) {
        const { data: evData } = await (supabase.from('rms_interview_evaluations') as any)
          .select('*')
          .eq('application_id', bData.application.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (evData) {
          setEvaluationId(evData.id);
          setIsLocked(!!evData.is_locked);
          if (evData.criteria_scores && typeof evData.criteria_scores === 'object') {
            setScores((prev) => ({ ...prev, ...evData.criteria_scores }));
          }
          if (evData.strengths) setStrengths(evData.strengths);
          if (evData.improvements) setImprovements(evData.improvements);
          if (evData.recommendation) setRecommendation(evData.recommendation);
          if (evData.overall_observations) setObservations(evData.overall_observations);
          if (evData.draft_saved_at) {
            setLastSavedAt(new Date(evData.draft_saved_at).toLocaleTimeString());
          }
        }
      }
    } catch (err: any) {
      console.error('Error loading interview workspace:', err);
      setError(err?.message || 'Failed to load workspace.');
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Live Timer Computation
  useEffect(() => {
    if (!session || session.status !== 'in_progress') {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }

    const computeElapsed = () => {
      if (!session.actual_start) return;
      const startMs = new Date(session.actual_start).getTime();
      const nowMs = Date.now();
      const totalPauseMs = Number(session.total_pause_ms) || 0;
      const netSecs = Math.max(0, Math.floor((nowMs - startMs - totalPauseMs) / 1000));
      setElapsedSeconds(netSecs);
    };

    computeElapsed();
    timerRef.current = setInterval(computeElapsed, 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [session]);

  const formatTimer = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${hrs > 0 ? `${hrs.toString().padStart(2, '0')}:` : ''}${mins
      .toString()
      .padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // 1. Control Action: Start Interview
  const handleStartInterview = async () => {
    if (!bookingId) return;
    try {
      const res = await startInterviewSession(bookingId);
      if (res.success) {
        const updated = await getBookingSession(bookingId);
        setSession(updated);
      } else {
        alert(res.message || 'Failed to start interview session.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error starting interview session.');
    }
  };

  // 2. Control Action: Pause / Resume Interview
  const handleTogglePause = async () => {
    if (!session?.id) return;
    try {
      if (session.status === 'in_progress') {
        const res = await pauseInterviewSession(session.id, 'Interviewer paused session');
        if (res.success) {
          const updated = await getBookingSession(bookingId!);
          setSession(updated);
        }
      } else if (session.status === 'paused' || session.status === 'interrupted') {
        const res = await resumeInterviewSession(session.id);
        if (res.success) {
          const updated = await getBookingSession(bookingId!);
          setSession(updated);
        }
      }
    } catch (err: any) {
      alert(err?.message || 'Failed to toggle pause status.');
    }
  };

  // 3. Control Action: End Interview
  const handleEndInterview = async () => {
    if (!session?.id) {
      alert('No active session found to conclude.');
      return;
    }
    const confirmEnd = window.confirm(
      'Are you sure you want to end this interview session? This marks the candidate as present.'
    );
    if (!confirmEnd) return;

    try {
      const res = await endInterviewSession(session.id, observations);
      if (res.success) {
        const updated = await getBookingSession(bookingId!);
        setSession(updated);
        setBooking((prev) => prev ? { ...prev, attendance_status: 'present' } : null);
        // Automatically save current evaluation draft as well
        handleSaveDraft(false);
      } else {
        alert(res.message || 'Failed to end interview session.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error ending session.');
    }
  };

  // 4. Control Action: Report Technical Interruption
  const handleSubmitInterruption = async () => {
    if (!bookingId) return;
    setSubmittingInterruption(true);
    try {
      const startedAt = new Date().toISOString();
      const durationMs = (interruptionDuration || 1) * 60 * 1000;

      const res = await reportTechnicalInterruption({
        sessionId: session?.id || '',
        bookingId,
        interruptionType,
        startedAt,
        durationMs,
        notes: interruptionNotes,
      });

      if (res.success) {
        setShowInterruptionModal(false);
        setInterruptionNotes('');
        const updated = await getBookingSession(bookingId);
        setSession(updated);
      } else {
        alert(res.message || 'Failed to report technical interruption.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error recording interruption.');
    } finally {
      setSubmittingInterruption(false);
    }
  };

  // 5. Control Action: Mark No-Show (with 10-minute wait policy verification)
  const isEligibleForNoShow = useMemo(() => {
    if (!booking?.slot?.slot_date || !booking?.slot?.slot_time) return false;
    const scheduledDateTime = new Date(`${booking.slot.slot_date}T${booking.slot.slot_time}`);
    const now = new Date();
    const diffMinutes = (now.getTime() - scheduledDateTime.getTime()) / (1000 * 60);
    return diffMinutes >= 10;
  }, [booking?.slot?.slot_date, booking?.slot?.slot_time]);

  const handleConfirmNoShow = async () => {
    if (!bookingId) return;
    setSubmittingNoShow(true);
    try {
      const res = await markBookingNoShow(bookingId, noShowNotes);
      if (res.success) {
        setShowNoShowModal(false);
        alert('Candidate marked as No-Show. Notice recorded with a 3-day window for reattempt explanation.');
        navigate('/admin/rms/interviewer-dashboard');
      } else {
        alert(res.message || 'Failed to mark No-Show.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error submitting No-Show request.');
    } finally {
      setSubmittingNoShow(false);
    }
  };

  // 6. Live Evaluation: Auto-Save Draft
  const handleSaveDraft = async (manual = true) => {
    if (!bookingId || isLocked) return;
    if (manual) setSavingDraft(true);

    try {
      const res = await saveEvaluationDraft(
        bookingId,
        scores,
        strengths,
        improvements,
        recommendation,
        observations
      );

      if (res.success) {
        if (res.evaluation_id) setEvaluationId(res.evaluation_id);
        setLastSavedAt(new Date().toLocaleTimeString());
        setIsDirty(false);
      }
    } catch (err) {
      console.error('Error auto-saving draft evaluation:', err);
    } finally {
      if (manual) setSavingDraft(false);
    }
  };

  // Auto-save draft on changes every 25 seconds when dirty
  useEffect(() => {
    if (!isDirty || isLocked) return;
    const autoSaveTimer = setTimeout(() => {
      handleSaveDraft(false);
    }, 25000);
    return () => clearTimeout(autoSaveTimer);
  }, [isDirty, isLocked, scores, strengths, improvements, recommendation, observations]);

  // 7. Live Evaluation: Submit Final & Lock
  const handleFinalSubmit = async () => {
    // Attendance Requirement: Interview session must be ended and candidate marked present
    const isSessionEnded = session?.status === 'completed';
    const isCandidatePresent = booking?.attendance_status === 'present';
    if (!isSessionEnded && !isCandidatePresent) {
      alert('Cannot submit final evaluation: The interview session must be legitimately concluded and candidate attendance recorded as Present before submitting the evaluation.');
      return;
    }

    if (!evaluationId) {
      // First save draft to ensure evaluation row exists
      const saveRes = await saveEvaluationDraft(
        bookingId!,
        scores,
        strengths,
        improvements,
        recommendation,
        observations
      );
      if (!saveRes.success || !saveRes.evaluation_id) {
        alert('Please save the evaluation form before final submission.');
        return;
      }
      setEvaluationId(saveRes.evaluation_id);
    }

    setSubmittingFinal(true);
    try {
      const idToSubmit = evaluationId!;
      const res = await submitFinalEvaluation(idToSubmit);
      if (res.success) {
        setIsLocked(true);
        setShowLockModal(false);
        alert('Interview Evaluation successfully submitted and locked!');
      } else {
        alert(res.message || 'Failed to lock final evaluation.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error locking evaluation.');
    } finally {
      setSubmittingFinal(false);
    }
  };

  const handleScoreChange = (criterionId: string, value: number, max: number) => {
    if (isLocked) return;
    const clamped = Math.max(0, Math.min(max, value));
    setScores((prev) => ({ ...prev, [criterionId]: clamped }));
    setIsDirty(true);
  };

  const meetLink = booking?.google_meet_link || booking?.slot?.location_or_link;
  const cand = booking?.application?.candidate;

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3">
        <RefreshCw className="w-9 h-9 text-primary-600 animate-spin" />
        <p className="text-xs font-semibold text-primary-700">Loading interview cockpit...</p>
      </div>
    );
  }

  if (error || !booking) {
    return (
      <div className="p-8 max-w-lg mx-auto text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
        <h3 className="text-base font-bold text-red-900">Failed to Load Interview Session</h3>
        <p className="text-xs text-red-700">{error || 'Booking record could not be found.'}</p>
        <button
          onClick={() => navigate('/admin/rms/interviewer-dashboard')}
          className="px-4 py-2 text-xs font-semibold bg-primary-900 text-white rounded-xl hover:bg-primary-800"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12">
      {/* Top Breadcrumb & Header */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate('/admin/rms/interviewer-dashboard')}
          className="flex items-center gap-2 text-xs font-bold text-primary-700 hover:text-primary-950 bg-white px-3.5 py-2 rounded-xl border border-primary-200 shadow-sm transition-all hover:bg-primary-50"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Interviewer Dashboard</span>
        </button>

        <div className="flex items-center gap-2">
          {(() => {
            const safeMeetLink = safeExternalHttpUrl(meetLink);
            return safeMeetLink ? (
              <a
                href={safeMeetLink}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all shadow-sm"
              >
                <Video className="w-4 h-4" />
                <span>Join Google Meet Room</span>
                <ExternalLink className="w-3 h-3 ml-0.5 opacity-80" />
              </a>
            ) : null;
          })()}
        </div>
      </div>

      {/* Candidate Dossier Header Banner */}
      <div className="bg-white rounded-2xl border border-primary-200 p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Candidate Profile Highlights */}
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-primary-900 text-white font-black text-xl flex items-center justify-center shrink-0 shadow-md">
              {cand?.full_name ? cand.full_name.charAt(0).toUpperCase() : 'C'}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-black text-primary-950">{cand?.full_name || 'Candidate Name'}</h1>
                {cand?.candidate_id && (
                  <span className="font-mono text-xs font-bold bg-primary-100 text-primary-900 px-2 py-0.5 rounded-lg border border-primary-200">
                    {cand.candidate_id}
                  </span>
                )}
                <span className="text-xs font-semibold px-2 py-0.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200">
                  App: {booking.application?.application_number || 'N/A'}
                </span>
              </div>

              <div className="text-xs text-primary-600 font-medium mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold text-primary-900">
                  Applied Role: {booking.application?.job_posting?.title || 'Recruitment Post'}
                </span>
                {cand?.mobile && (
                  <span className="flex items-center gap-1">
                    <Phone className="w-3 h-3 text-primary-400" />
                    {cand.mobile}
                  </span>
                )}
                {cand?.email && (
                  <span className="flex items-center gap-1">
                    <Mail className="w-3 h-3 text-primary-400" />
                    {cand.email}
                  </span>
                )}
                {resumeStoragePath && (
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      disabled={openingResume}
                      onClick={async () => {
                        setResumeError(null);
                        setOpeningResume(true);
                        try {
                          const { url, error: signedErr } = await getCandidateDocumentSignedUrl(resumeStoragePath, 300, 'staff');
                          if (signedErr || !url) {
                            setResumeError(signedErr || 'Unable to generate temporary signed resume link.');
                            return;
                          }
                          const opened = window.open(url, '_blank', 'noopener,noreferrer');
                          if (!opened) {
                            setResumeError('Pop-up blocked by browser. Please allow pop-ups to open resume.');
                          }
                        } finally {
                          setOpeningResume(false);
                        }
                      }}
                      className="flex items-center gap-1 text-blue-700 hover:text-blue-900 font-semibold underline decoration-blue-300 disabled:opacity-60"
                    >
                      <FileText className="w-3 h-3" />
                      <span>{openingResume ? 'Opening Resume...' : 'View Submitted Resume'}</span>
                    </button>
                    {resumeError && (
                      <span className="text-[11px] font-medium text-red-600">({resumeError})</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Scheduled Slot Details */}
          <div className="bg-primary-50/70 p-3.5 rounded-xl border border-primary-200/80 flex items-center gap-4 text-xs">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-primary-500">Scheduled Slot</div>
              <div className="font-bold text-primary-950 mt-0.5">
                {booking.slot?.slot_date
                  ? new Date(booking.slot.slot_date + 'T00:00:00').toLocaleDateString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })
                  : 'Date TBD'}{' '}
                &bull; {booking.slot?.slot_time?.substring(0, 5) || '10:00'}
              </div>
            </div>
            <div className="border-l border-primary-200 pl-4">
              <div className="text-[10px] font-bold uppercase tracking-wider text-primary-500">Mode</div>
              <div className="font-semibold text-blue-700 mt-0.5 flex items-center gap-1">
                <Video className="w-3 h-3" />
                <span>Online Video</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split Layout: Cockpit & Candidate Side Panel (Left) vs Live Evaluation (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column (5 Cols): Live Cockpit + Candidate Dossier */}
        <div className="lg:col-span-5 space-y-5">
          {/* Real-time Interview Cockpit Card */}
          <div className="bg-white rounded-2xl border border-primary-200 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-primary-100">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-primary-700" />
                <h3 className="text-sm font-bold text-primary-950">Live Interview Cockpit</h3>
              </div>
              <div>
                {/* Status Badge */}
                {session?.status === 'in_progress' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                    In Progress
                  </span>
                ) : session?.status === 'paused' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-yellow-50 text-yellow-900 border border-yellow-300">
                    <span className="w-2 h-2 rounded-full bg-yellow-500" />
                    Paused
                  </span>
                ) : session?.status === 'interrupted' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-900 border border-rose-300">
                    <AlertTriangle className="w-3 h-3 text-rose-600" />
                    Interrupted
                  </span>
                ) : session?.status === 'completed' || booking.attendance_status === 'present' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-900 border border-emerald-300">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    Completed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-900 border border-blue-200">
                    <Clock className="w-3 h-3 text-blue-600" />
                    Scheduled
                  </span>
                )}
              </div>
            </div>

            {/* Live Stopwatch Timer */}
            <div className="bg-primary-950 text-white rounded-xl p-4 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-primary-300 mb-1">
                Interview Duration (Elapsed)
              </div>
              <div className="font-mono text-3xl font-black tracking-widest text-emerald-400">
                {session?.status === 'completed'
                  ? formatTimer(elapsedSeconds || 1200)
                  : formatTimer(elapsedSeconds)}
              </div>
              <div className="text-[11px] text-primary-400 mt-1">
                {session?.actual_start
                  ? `Started at ${new Date(session.actual_start).toLocaleTimeString()}`
                  : 'Interview not yet initiated'}
              </div>
            </div>

            {/* Cockpit Actions / Controls */}
            <div className="space-y-2.5">
              {!session || session.status === 'scheduled' ? (
                <button
                  onClick={handleStartInterview}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md transition-all active:scale-[0.99]"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Start Interview Session</span>
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {/* Pause / Resume */}
                  {session.status === 'in_progress' ? (
                    <button
                      onClick={handleTogglePause}
                      className="flex items-center justify-center gap-1.5 py-2.5 bg-yellow-500 hover:bg-yellow-600 text-yellow-950 font-bold text-xs rounded-xl shadow-sm transition-all"
                    >
                      <Pause className="w-3.5 h-3.5 fill-current" />
                      <span>Pause Session</span>
                    </button>
                  ) : session.status === 'paused' || session.status === 'interrupted' ? (
                    <button
                      onClick={handleTogglePause}
                      className="flex items-center justify-center gap-1.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all"
                    >
                      <Play className="w-3.5 h-3.5 fill-white" />
                      <span>Resume Interview</span>
                    </button>
                  ) : null}

                  {/* End Interview */}
                  {session.status !== 'completed' && (
                    <button
                      onClick={handleEndInterview}
                      className="flex items-center justify-center gap-1.5 py-2.5 bg-slate-900 hover:bg-black text-white font-bold text-xs rounded-xl shadow-sm transition-all"
                    >
                      <Square className="w-3.5 h-3.5 fill-white" />
                      <span>End Interview</span>
                    </button>
                  )}
                </div>
              )}

              {/* Technical Interruption & No-Show Buttons */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  onClick={() => setShowInterruptionModal(true)}
                  className="flex items-center justify-center gap-1.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-semibold text-xs rounded-xl transition-colors"
                >
                  <WifiOff className="w-3.5 h-3.5 text-rose-600" />
                  <span>Report Interruption</span>
                </button>

                <button
                  onClick={() => setShowNoShowModal(true)}
                  className="flex items-center justify-center gap-1.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-semibold text-xs rounded-xl transition-colors"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-slate-600" />
                  <span>Mark No-Show</span>
                </button>
              </div>
            </div>
          </div>

          {/* Candidate Dossier & Qualifications Side Panel */}
          <div className="bg-white rounded-2xl border border-primary-200 p-5 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-primary-950 flex items-center gap-2">
              <User className="w-4 h-4 text-primary-700" />
              <span>Candidate Dossier & Credentials</span>
            </h3>

            {/* Academic Qualification */}
            <div className="p-3 bg-primary-50/60 rounded-xl border border-primary-100 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-primary-900">
                <GraduationCap className="w-4 h-4 text-primary-700" />
                <span>Highest Academic Qualification</span>
              </div>
              <p className="text-xs text-primary-800 pl-5">
                {cand?.highest_qualification || cand?.qualification || 'Degree in Agricultural Sciences'}
              </p>
            </div>

            {/* Experience */}
            <div className="p-3 bg-primary-50/60 rounded-xl border border-primary-100 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-primary-900">
                <Briefcase className="w-4 h-4 text-primary-700" />
                <span>Professional Experience</span>
              </div>
              <p className="text-xs text-primary-800 pl-5">
                {cand?.total_experience_months
                  ? `${Math.floor(cand.total_experience_months / 12)} Yrs ${cand.total_experience_months % 12} Mos`
                  : 'Fresher / Entry Level'}
                {cand?.current_organization ? ` &bull; ${cand.current_organization}` : ''}
              </p>
            </div>

            {/* Demographic & Category */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 bg-primary-50/40 rounded-lg border border-primary-100">
                <span className="text-[10px] font-semibold text-primary-500 uppercase">Category</span>
                <p className="font-bold text-primary-900 mt-0.5">{cand?.category || 'General / Open'}</p>
              </div>
              <div className="p-2.5 bg-primary-50/40 rounded-lg border border-primary-100">
                <span className="text-[10px] font-semibold text-primary-500 uppercase">Domicile District</span>
                <p className="font-bold text-primary-900 mt-0.5">{cand?.district || 'Maharashtra'}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column (7 Cols): Real-time Live Evaluation Form */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white rounded-2xl border border-primary-200 p-6 shadow-sm space-y-6">
            {/* Evaluation Form Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-primary-100">
              <div>
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5 text-primary-900" />
                  <h2 className="text-base font-bold text-primary-950">
                    Standardized Candidate Evaluation Rubric
                  </h2>
                </div>
                <p className="text-xs text-primary-600 mt-0.5">
                  100-Mark Official Scoring Matrix &bull; Real-time confidential grading
                </p>
              </div>

              {/* Total Marks Banner */}
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-primary-500">
                    Total Marks
                  </div>
                  <div className="flex items-baseline gap-1 justify-end">
                    <span
                      className={`text-2xl font-black ${
                        totalScore >= 60
                          ? 'text-emerald-700'
                          : totalScore >= 40
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {totalScore}
                    </span>
                    <span className="text-xs font-bold text-primary-500">/ 100</span>
                  </div>
                </div>

                {isLocked ? (
                  <span className="flex items-center gap-1 px-3 py-1.5 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl text-xs font-bold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Locked</span>
                  </span>
                ) : (
                  <button
                    onClick={() => handleSaveDraft(true)}
                    disabled={savingDraft}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-primary-800 bg-primary-100 hover:bg-primary-200 rounded-xl transition-colors disabled:opacity-50"
                  >
                    <Save className={`w-3.5 h-3.5 ${savingDraft ? 'animate-spin' : ''}`} />
                    <span>{savingDraft ? 'Saving...' : 'Save Draft'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Auto-save Status Indicator */}
            <div className="flex items-center justify-between text-[11px] px-3 py-2 bg-primary-50/70 rounded-xl border border-primary-100">
              <span className="text-primary-700 font-medium">
                {isLocked ? (
                  <span className="text-emerald-800 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Evaluation locked and submitted to MAHA-AGRI Recruitment Board.
                  </span>
                ) : lastSavedAt ? (
                  <span className="flex items-center gap-1 text-primary-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Draft automatically saved at {lastSavedAt}
                  </span>
                ) : (
                  'Changes are saved automatically as you evaluate.'
                )}
              </span>

              {isDirty && !isLocked && (
                <span className="text-amber-800 font-bold flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  Unsaved changes
                </span>
              )}
            </div>

            {/* Evaluation Criteria Sliders & Score Inputs */}
            <div className="space-y-4">
              {criteria.map((c, idx) => {
                const currentVal = scores[c.id] ?? 0;
                return (
                  <div
                    key={c.id}
                    className="p-4 bg-primary-50/40 rounded-xl border border-primary-100/90 space-y-2 transition-all hover:bg-primary-50/70"
                  >
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-primary-900">
                        {idx + 1}. {c.name}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={c.max_marks}
                          value={currentVal}
                          disabled={isLocked}
                          onChange={(e) =>
                            handleScoreChange(c.id, Number(e.target.value), c.max_marks)
                          }
                          className="w-14 text-center text-xs font-bold bg-white border border-primary-300 rounded-lg py-1 px-1 text-primary-900 focus:outline-none focus:ring-1 focus:ring-primary-900 disabled:bg-primary-100 disabled:text-primary-500"
                        />
                        <span className="text-xs font-bold text-primary-500">/ {c.max_marks}</span>
                      </div>
                    </div>

                    <input
                      type="range"
                      min={0}
                      max={c.max_marks}
                      value={currentVal}
                      disabled={isLocked}
                      onChange={(e) =>
                        handleScoreChange(c.id, Number(e.target.value), c.max_marks)
                      }
                      className="w-full accent-primary-900 cursor-pointer disabled:cursor-not-allowed"
                    />
                  </div>
                );
              })}
            </div>

            {/* Strengths & Improvements Observations */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-primary-800">Key Strengths Demonstrated</label>
                <textarea
                  rows={2}
                  disabled={isLocked}
                  value={strengths}
                  onChange={(e) => {
                    setStrengths(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Specific technical knowledge, domain grasp, confident articulation..."
                  className="w-full text-xs p-2.5 bg-primary-50/30 border border-primary-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-900 disabled:bg-primary-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-primary-800">Areas for Improvement</label>
                <textarea
                  rows={2}
                  disabled={isLocked}
                  value={improvements}
                  onChange={(e) => {
                    setImprovements(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Practical exposure gaps, need for further training in agricultural machinery..."
                  className="w-full text-xs p-2.5 bg-primary-50/30 border border-primary-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-900 disabled:bg-primary-100"
                />
              </div>
            </div>

            {/* Overall Qualitative Observations */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-primary-800">
                Overall Qualitative Observations & Summary
              </label>
              <textarea
                rows={3}
                disabled={isLocked}
                value={observations}
                onChange={(e) => {
                  setObservations(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Detailed assessment notes regarding role suitability, behavioral competence, and final panel consensus..."
                className="w-full text-xs p-2.5 bg-primary-50/30 border border-primary-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-900 disabled:bg-primary-100"
              />
            </div>

            {/* Final Recommendation Pills */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-primary-800">
                Interviewer Recommendation
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { key: 'selected', label: 'Selected', color: 'border-emerald-500 bg-emerald-50 text-emerald-900' },
                  { key: 'wait_list', label: 'Wait List', color: 'border-yellow-500 bg-yellow-50 text-yellow-900' },
                  { key: 'rejected', label: 'Rejected', color: 'border-rose-500 bg-rose-50 text-rose-900' },
                  { key: 'hold', label: 'Hold / Review', color: 'border-blue-500 bg-blue-50 text-blue-900' },
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    disabled={isLocked}
                    onClick={() => {
                      setRecommendation(item.key as any);
                      setIsDirty(true);
                    }}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-center transition-all ${
                      recommendation === item.key
                        ? `${item.color} ring-2 ring-primary-900/30 shadow-sm`
                        : 'border-primary-200 bg-white text-primary-600 hover:bg-primary-50'
                    } disabled:opacity-60`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Final Submit & Lock Action Button */}
            {!isLocked && (
              <div className="pt-2">
                {booking?.attendance_status !== 'present' && session?.status !== 'completed' ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-center">
                    <p className="text-xs font-bold text-amber-800 flex items-center justify-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-600" />
                      Session Completion Required
                    </p>
                    <p className="text-[11px] text-amber-700 mt-1">
                      You must end the interview session and mark candidate attendance as Present before final evaluation can be submitted and locked.
                    </p>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowLockModal(true)}
                      className="w-full py-3.5 bg-primary-900 hover:bg-primary-950 text-white font-bold text-xs rounded-xl shadow-md transition-all active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Lock className="w-4 h-4 text-emerald-400" />
                      <span>Submit Final Evaluation & Lock Record</span>
                    </button>
                    <p className="text-[11px] text-center text-primary-500 mt-2">
                      Once finalized and locked, this evaluation cannot be edited as per MAHA-AGRI Recruitment Norms.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Technical Interruption Modal */}
      <AnimatePresence>
        {showInterruptionModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-primary-200 space-y-4"
            >
              <div className="flex items-center gap-2 pb-3 border-b border-primary-100">
                <WifiOff className="w-5 h-5 text-rose-600" />
                <h3 className="font-bold text-primary-950 text-sm">
                  Report Technical Interruption
                </h3>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-primary-800 mb-1">Interruption Type</label>
                  <select
                    value={interruptionType}
                    onChange={(e) => setInterruptionType(e.target.value)}
                    className="w-full p-2 bg-primary-50/50 border border-primary-200 rounded-xl text-primary-900 font-medium"
                  >
                    <option value="Candidate Disconnect">Candidate Disconnect (Power/Internet loss)</option>
                    <option value="Interviewer Disconnect">Interviewer Disconnect</option>
                    <option value="Both Disconnect">Both Disconnected</option>
                    <option value="Link Failure">Meeting Link / Audio-Video Glitch</option>
                    <option value="Platform Failure">Platform Technical Failure</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-primary-800 mb-1">
                    Estimated Interruption Duration (Minutes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={interruptionDuration}
                    onChange={(e) => setInterruptionDuration(Number(e.target.value))}
                    className="w-full p-2 bg-primary-50/50 border border-primary-200 rounded-xl text-primary-900 font-medium"
                  />
                </div>

                <div>
                  <label className="block font-bold text-primary-800 mb-1">Interruption Notes / Log</label>
                  <textarea
                    rows={3}
                    value={interruptionNotes}
                    onChange={(e) => setInterruptionNotes(e.target.value)}
                    placeholder="Candidate audio cut off at 10:14 AM, reconnect attempted..."
                    className="w-full p-2 bg-primary-50/50 border border-primary-200 rounded-xl text-primary-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-primary-100">
                <button
                  onClick={() => setShowInterruptionModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSubmitInterruption}
                  disabled={submittingInterruption}
                  className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl shadow-sm disabled:opacity-50"
                >
                  {submittingInterruption ? 'Saving...' : 'Log Interruption'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mark No-Show Modal */}
      <AnimatePresence>
        {showNoShowModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-primary-200 space-y-4"
            >
              <div className="flex items-center gap-2 pb-3 border-b border-primary-100">
                <AlertCircle className="w-5 h-5 text-red-600" />
                <h3 className="font-bold text-primary-950 text-sm">
                  Mark Candidate as No-Show
                </h3>
              </div>

              {/* 10-minute wait policy verification notice */}
              {!isEligibleForNoShow && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>10-Minute Waiting Protocol Notice</span>
                  </div>
                  <p className="text-[11px] text-amber-800">
                    MAHA-AGRI Recruitment standard operating procedure mandates that interviewers wait at least 10 minutes past the scheduled slot time before declaring a No-Show.
                  </p>
                </div>
              )}

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-primary-800 mb-1">Interviewer Observation & Remarks</label>
                  <textarea
                    rows={3}
                    value={noShowNotes}
                    onChange={(e) => setNoShowNotes(e.target.value)}
                    placeholder="Candidate did not join Google Meet room. Waited 10+ minutes. WhatsApp alert and phone call unanswered..."
                    className="w-full p-2.5 bg-primary-50/50 border border-primary-200 rounded-xl text-primary-900"
                  />
                </div>
                <p className="text-[11px] text-primary-500">
                  Candidate will be provided an official 15-calendar-day window to submit a valid medical/emergency reason for reattempt.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-primary-100">
                <button
                  onClick={() => setShowNoShowModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmNoShow}
                  disabled={submittingNoShow}
                  className="px-4 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-sm disabled:opacity-50"
                >
                  {submittingNoShow ? 'Marking...' : 'Confirm No-Show'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Lock Confirmation Modal */}
      <AnimatePresence>
        {showLockModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-primary-200 space-y-4"
            >
              <div className="flex items-center gap-2 pb-3 border-b border-primary-100">
                <Lock className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-primary-950 text-sm">
                  Confirm Final Evaluation Submission & Lock
                </h3>
              </div>

              <div className="space-y-3 text-xs">
                <p className="text-primary-800">
                  You are submitting the final evaluation score of{' '}
                  <strong className="text-emerald-800 font-black text-sm">{totalScore} / 100</strong>{' '}
                  with recommendation: <strong className="uppercase font-bold text-primary-950">{recommendation}</strong>.
                </p>
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-[11px]">
                  <strong>Strict Notice:</strong> Once locked, this evaluation record cannot be modified by any panel member and will directly influence final merit listing.
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-primary-100">
                <button
                  onClick={() => setShowLockModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  onClick={handleFinalSubmit}
                  disabled={submittingFinal}
                  className="px-4 py-2 text-xs font-bold bg-primary-900 hover:bg-black text-white rounded-xl shadow-sm disabled:opacity-50"
                >
                  {submittingFinal ? 'Submitting...' : 'Yes, Lock & Submit'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
