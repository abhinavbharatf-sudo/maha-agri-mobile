import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Monitor,
  MapPin,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  RefreshCw,
  X,
  ExternalLink,
  ShieldAlert,
  Copy,
  Check,
  Video,
  FileText,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import {
  getMyInterviewBookings,
  getMyApplications,
  listAvailableSlots,
  bookApplicationToSlot,
  requestCandidateReschedule,
  submitNoShowReattemptRequest,
  getMyRescheduleRequests,
  getMyNoShowRequests,
} from '../lib/api';
import {
  evaluateInterviewLifecycle,
  getCurrentISTDateAndMinutes,
  isSlotExpiredIST,
  isSlotPastGracePeriod,
  resolveConfiguredInterviewDuration,
  formatChipDate,
} from '../lib/interviewLifecycle';
import {
  filterEligibleInterviewSlotsForApplication,
  getEarliestEligibleInterviewDateIST,
} from '../lib/interviewBookingEligibility';
import { isInterviewBookingUnlockedForApplication } from '../lib/recruitmentLifecycle';
import type {
  RmsInterviewBooking,
  RmsInterviewSlot,
  RmsApplicationWithDetails,
  RmsJobPosting,
} from '../lib/types';

type BookingWithRelations = RmsInterviewBooking & {
  slot?: RmsInterviewSlot & { job_posting?: Pick<RmsJobPosting, 'id' | 'title'> };
  application?: RmsApplicationWithDetails;
};

function formatDisplayDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const parts = dateStr.split('T')[0].split('-');
  const d = parts.length === 3
    ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
    : new Date(dateStr);

  return d.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatSlotTime12h(timeStr?: string | null): string {
  if (!timeStr) return '';
  const clean = timeStr.trim().slice(0, 5);
  const [hStr, mStr] = clean.split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';
  if (isNaN(h)) return clean;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 || 12;
  return `${displayH}:${m} ${ampm}`;
}

function formatTimestamp(isoStr?: string | null): string {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function getHoursUntilSlot(slotDate?: string | null, slotTime?: string | null): number {
  if (!slotDate) return 999;
  try {
    const timeClean = (slotTime || '10:00').slice(0, 5);
    const dateClean = slotDate.split('T')[0];
    const slotDateTime = new Date(`${dateClean}T${timeClean}:00+05:30`);
    const diffMs = slotDateTime.getTime() - Date.now();
    return diffMs / (1000 * 60 * 60);
  } catch {
    return 999;
  }
}

/**
 * Validates that an interview link is genuine and ready to join,
 * rejecting bare domains (e.g. https://meet.google.com/ without room code)
 */
function isValidMeetingUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    // For Google Meet: must have a meeting code path (e.g. /abc-defg-hij), not just meet.google.com or meet.google.com/
    if (host.includes('meet.google.com')) {
      const path = parsed.pathname.replace(/^\/+|\/+$/g, '');
      return path.length >= 3;
    }
    // For Zoom / Teams / Webex: must have a meeting or room path
    if (host.includes('zoom.us') || host.includes('teams.microsoft.com') || host.includes('webex.com')) {
      const path = parsed.pathname.replace(/^\/+|\/+$/g, '');
      return path.length >= 3;
    }
    // For other valid URLs: must have a non-root path or search query
    return parsed.pathname.replace(/^\/+|\/+$/g, '').length > 0 || parsed.search.length > 1;
  } catch {
    return false;
  }
}

export default function InterviewSchedule() {
  const navigate = useNavigate();
  const { profile } = useCandidateAuth();

  const [bookings, setBookings] = useState<BookingWithRelations[]>([]);
  const [applications, setApplications] = useState<RmsApplicationWithDetails[]>([]);
  const [rescheduleRequests, setRescheduleRequests] = useState<any[]>([]);
  const [noShowRequests, setNoShowRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<{
    type: 'success' | 'pending_approval';
    heading: string;
    message: string;
  } | null>(null);

  const setSuccessMessage = (msg: string | null) => {
    if (!msg) {
      setScheduleNotice(null);
    } else {
      setScheduleNotice({
        type: 'success',
        heading: 'Operation Successful',
        message: msg,
      });
    }
  };

  // Available slots for applications eligible for booking (free job / no booking yet)
  const [slotsByApp, setSlotsByApp] = useState<Record<string, RmsInterviewSlot[]>>({});
  const [bookingSlotId, setBookingSlotId] = useState<string | null>(null);

  // Reschedule Modal
  const [rescheduleBooking, setRescheduleBooking] = useState<BookingWithRelations | null>(null);
  const [availableRescheduleSlots, setAvailableRescheduleSlots] = useState<RmsInterviewSlot[]>([]);
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [selectedRescheduleDate, setSelectedRescheduleDate] = useState<string>('');
  const [selectedRescheduleSlotId, setSelectedRescheduleSlotId] = useState<string>('');
  const [loadingRescheduleSlots, setLoadingRescheduleSlots] = useState(false);
  const [rescheduleReason, setRescheduleReason] = useState<string>('');
  const [submittingReschedule, setSubmittingReschedule] = useState<boolean>(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  // No-Show Appeal / Reattempt Modal
  const [noShowBooking, setNoShowBooking] = useState<BookingWithRelations | null>(null);
  const [noShowReason, setNoShowReason] = useState<string>('');
  const [submittingNoShowAppeal, setSubmittingNoShowAppeal] = useState<boolean>(false);
  const [noShowAppealError, setNoShowAppealError] = useState<string | null>(null);

  // Copied Application Number tracker
  const [copiedAppId, setCopiedAppId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    setError(null);

    try {
      const [bRes, aRes, rRes, nsRes] = await Promise.all([
        getMyInterviewBookings(profile.id),
        getMyApplications(profile.id),
        getMyRescheduleRequests(profile.id),
        getMyNoShowRequests(profile.id),
      ]);

      const currentBookings = (bRes.data ?? []) as BookingWithRelations[];
      const currentApps = (aRes.data ?? []) as RmsApplicationWithDetails[];
      setBookings(currentBookings);
      setApplications(currentApps);
      setRescheduleRequests(rRes.data ?? []);
      setNoShowRequests(nsRes.data ?? []);

      // Check applications that need slot booking
      const bookedAppIds = new Set(
        currentBookings.filter(b => b.attendance_status !== 'rescheduled').map(b => b.application_id)
      );

      const eligibleApps = currentApps.filter(app => {
        if (bookedAppIds.has(app.id)) return false;
        if (!['submitted', 'payment_successful', 'interview_slot_pending'].includes(app.status)) return false;
        const gate = isInterviewBookingUnlockedForApplication(app, app.job_posting, 'hr_screening');
        return gate.unlocked;
      });

      if (eligibleApps.length > 0) {
        const slotsMap: Record<string, RmsInterviewSlot[]> = {};
        await Promise.all(
          eligibleApps.map(async app => {
            if (app.job_posting_id) {
              const res = await listAvailableSlots(app.job_posting_id, {
                applicationId: app.id,
                submittedAt: app.submitted_at,
              });
              const submissionRef = (res as any).submissionDateIST || app.submitted_at;
              slotsMap[app.id] = filterEligibleInterviewSlotsForApplication(res.data ?? [], {
                submittedAt: submissionRef,
                jobPostingId: app.job_posting_id,
              });
            }
          })
        );
        setSlotsByApp(slotsMap);
      } else {
        setSlotsByApp({});
      }
    } catch (err: any) {
      console.error('[InterviewSchedule] Error loading schedule data:', err);
      setError('Unable to retrieve interview schedule details. Please check your connection and refresh.');
    } finally {
      setLoading(false);
    }
  }, [profile?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle direct slot booking for unbooked applications
  const handleBookSlot = async (applicationId: string, slotId: string) => {
    const targetApp = applications.find(a => a.id === applicationId);
    if (targetApp) {
      const gate = isInterviewBookingUnlockedForApplication(targetApp, targetApp.job_posting, 'hr_screening');
      if (!gate.unlocked) {
        setError(gate.reason || 'Interview slot booking is locked until HR screening and official invitation delivery complete.');
        return;
      }
    }
    setBookingSlotId(slotId);
    setError(null);
    setSuccessMessage(null);
    try {
      const { data, error: bookErr } = await bookApplicationToSlot(applicationId, slotId);
      if (bookErr || !data) {
        setError((bookErr as any)?.message || 'Failed to reserve selected slot. It may be at capacity.');
        return;
      }
      if (data?.id) {
        navigate(`/careers/interview/confirmation/${data.id}`, { state: { booking: data } });
      } else {
        await loadData();
      }
    } catch (err: any) {
      setError(err?.message || 'Unexpected error while booking interview slot.');
    } finally {
      setBookingSlotId(null);
    }
  };

  // Open Reschedule Modal
  const openRescheduleModal = async (booking: BookingWithRelations) => {
    setRescheduleBooking(booking);
    setRescheduleError(null);
    setRescheduleReason('');
    setSelectedRescheduleSlotId('');
    setSelectedRescheduleDate('');
    setAvailableRescheduleSlots([]);
    setAvailableDates([]);
    setLoadingRescheduleSlots(true);

    const matchedApp = applications.find(a => a.id === booking.application_id);
    const jobId = (
      booking.application?.job_posting_id ||
      booking.application?.job_posting?.id ||
      matchedApp?.job_posting_id ||
      matchedApp?.job_posting?.id ||
      booking.slot?.job_posting_id ||
      booking.slot?.job_posting?.id ||
      (booking as any).job_posting_id
    );

    if (jobId) {
      try {
        const appSubmittedAt = matchedApp?.submitted_at || booking.application?.submitted_at || null;
        const res = await listAvailableSlots(jobId, {
          applicationId: booking.application_id,
          submittedAt: appSubmittedAt,
        });
        const submissionRef = (res as any).submissionDateIST || appSubmittedAt;

        // Strict Position-Specific, IST Future, and Next-Day-After-Submission Validation
        const validSlots = filterEligibleInterviewSlotsForApplication(res.data ?? [], {
          submittedAt: submissionRef,
          excludeSlotId: booking.slot_id,
          jobPostingId: jobId,
        }).filter(s => {
          if (s.id === booking.slot_id) return false;
          if (isSlotExpiredIST(s.slot_date, s.slot_time)) return false;
          if (s.job_posting_id && s.job_posting_id !== jobId) return false;
          if (s.status !== 'open' || s.booked_count >= s.capacity) return false;
          return true;
        });

        setAvailableRescheduleSlots(validSlots);

        // Unique future dates
        const uniqueDates = Array.from(new Set(validSlots.map(s => s.slot_date))).sort();
        setAvailableDates(uniqueDates);

        // Pre-select the earliest available future date
        if (uniqueDates.length > 0) {
          setSelectedRescheduleDate(uniqueDates[0]);
        }
      } catch (err) {
        console.error('Failed to load reschedule slots:', err);
        setRescheduleError('Unable to load available slots. Please try again.');
      } finally {
        setLoadingRescheduleSlots(false);
      }
    } else {
      setLoadingRescheduleSlots(false);
      setRescheduleError('Could not resolve job position details for this booking.');
    }
  };

  const handleDateChange = (newDate: string) => {
    setSelectedRescheduleDate(newDate);
    setSelectedRescheduleSlotId('');
  };

  // Confirm Reschedule Action
  const handleConfirmReschedule = async () => {
    if (!rescheduleBooking || !selectedRescheduleSlotId) return;

    const isReattempt = Boolean(rescheduleBooking.is_reattempt);
    const count = isReattempt
      ? (rescheduleBooking.reattempt_reschedule_count || 0)
      : (rescheduleBooking.reschedule_count || 0);
    const hoursRemaining = getHoursUntilSlot(rescheduleBooking.slot?.slot_date, rescheduleBooking.slot?.slot_time);

    const requiresAdminApproval = (isReattempt && count >= 1) || (!isReattempt && count >= 2) || (hoursRemaining < 24);

    if (requiresAdminApproval && !rescheduleReason.trim()) {
      setRescheduleError('Please enter a clear reason for the Committee Approval request.');
      return;
    }

    setSubmittingReschedule(true);
    setRescheduleError(null);

    // Live verification of slot before executing
    const matchedApp = applications.find(a => a.id === rescheduleBooking.application_id);
    const jobId = (
      rescheduleBooking.application?.job_posting_id ||
      rescheduleBooking.application?.job_posting?.id ||
      matchedApp?.job_posting_id ||
      matchedApp?.job_posting?.id ||
      rescheduleBooking.slot?.job_posting_id ||
      rescheduleBooking.slot?.job_posting?.id
    );

    if (jobId) {
      try {
        const appSubmittedAt = matchedApp?.submitted_at || rescheduleBooking.application?.submitted_at || null;
        const freshRes = await listAvailableSlots(jobId, {
          applicationId: rescheduleBooking.application_id,
          submittedAt: appSubmittedAt,
        });
        const submissionRef = (freshRes as any).submissionDateIST || appSubmittedAt;
        const validFreshSlots = filterEligibleInterviewSlotsForApplication(freshRes.data ?? [], {
          submittedAt: submissionRef,
          jobPostingId: jobId,
        });
        const slotStillValid = validFreshSlots.find(
          s => s.id === selectedRescheduleSlotId && s.status === 'open' && s.booked_count < s.capacity
        );
        if (!slotStillValid) {
          setRescheduleError('The selected slot was just filled by another candidate. Please select another slot.');
          setSubmittingReschedule(false);
          return;
        }
      } catch (checkErr) {
        console.warn('[handleConfirmReschedule] Slot pre-check warning:', checkErr);
      }
    }

    try {
      const res = await requestCandidateReschedule(
        rescheduleBooking.id,
        rescheduleBooking.application_id,
        selectedRescheduleSlotId,
        rescheduleReason.trim()
      );

      if (res.error) {
        setRescheduleError(res.error);
        return;
      }

      setRescheduleBooking(null);
      if (res.data?.auto_approved === true) {
        setScheduleNotice({
          type: 'success',
          heading: 'Interview Slot Successfully Rescheduled',
          message: 'Your interview booking has been updated with the replacement slot details below.',
        });
      } else {
        setScheduleNotice({
          type: 'pending_approval',
          heading: 'Reschedule Request Submitted',
          message: 'Awaiting HR/Admin Approval. Your existing confirmed interview remains active until the replacement request is approved.',
        });
      }
      await loadData();
    } catch (err: any) {
      setRescheduleError(err?.message || 'Failed to submit reschedule request.');
    } finally {
      setSubmittingReschedule(false);
    }
  };

  // Open No-Show Appeal Modal
  const openNoShowModal = (booking: BookingWithRelations) => {
    setNoShowBooking(booking);
    setNoShowReason('');
    setNoShowAppealError(null);
  };

  // Submit No-Show Appeal
  const handleSubmitNoShowAppeal = async () => {
    if (!noShowBooking || !noShowReason.trim()) {
      setNoShowAppealError('Please provide a legitimate explanation for your absence (e.g. medical emergency, technical outage).');
      return;
    }

    setSubmittingNoShowAppeal(true);
    setNoShowAppealError(null);

    try {
      const res = await submitNoShowReattemptRequest(noShowBooking.id, noShowReason.trim());

      if (res.error) {
        setNoShowAppealError(res.error);
        return;
      }

      setNoShowBooking(null);
      setSuccessMessage('No-show reattempt appeal submitted successfully for Committee review. Your application is protected while under review.');
      await loadData();
    } catch (err: any) {
      setNoShowAppealError(err?.message || 'Failed to submit no-show appeal.');
    } finally {
      setSubmittingNoShowAppeal(false);
    }
  };

  const handleCopyApplicationNumber = async (appNum: string) => {
    if (!appNum) return;
    try {
      await navigator.clipboard.writeText(appNum);
      setCopiedAppId(appNum);
      setTimeout(() => setCopiedAppId(null), 2500);
    } catch (err) {
      console.error('Failed to copy application number:', err);
    }
  };

  // Real Supported Metrics Computation
  const metrics = useMemo(() => {
    let upcomingCount = 0;
    let confirmedCount = 0;
    let completedCount = 0;

    for (const b of bookings) {
      const lifecycle = evaluateInterviewLifecycle({
        attendance_status: b.attendance_status,
        application_status: b.application?.status,
        session_status: (b as any).session?.status,
        no_show_recorded_at: (b as any).no_show_recorded_at,
        evaluation: (b as any).evaluation,
      });

      if (lifecycle.isCompleted) {
        completedCount++;
      } else if (b.attendance_status === 'booked') {
        confirmedCount++;
        const isFuture = b.slot?.slot_date && new Date(b.slot.slot_date) >= new Date(new Date().setHours(0, 0, 0, 0));
        if (isFuture) upcomingCount++;
      }
    }

    const pendingRescheduleCount = rescheduleRequests.filter(r => r.status === 'pending').length;

    return {
      upcomingCount,
      confirmedCount,
      pendingRescheduleCount,
      completedCount,
    };
  }, [bookings, rescheduleRequests]);

  if (loading) {
    return (
      <div className="space-y-4 max-w-5xl mx-auto">
        <div className="h-16 bg-white animate-pulse rounded-2xl border border-slate-200" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-20 bg-white animate-pulse rounded-xl border border-slate-200" />
          ))}
        </div>
        <div className="h-64 bg-white animate-pulse rounded-2xl border border-slate-200" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto font-sans text-slate-900 pb-12">

      {/* ── 1. PAGE HEADER & TITLE ────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <Link
              to="/candidate/dashboard"
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
            >
              ← Back to Dashboard
            </Link>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-50 text-blue-800 border border-blue-200 mb-1.5">
            <Sparkles className="w-3 h-3 text-blue-600" />
            <span>MAHA-AGRI CANDIDATE RECRUITMENT</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#102a43] tracking-tight">
            Interview Schedule
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            View and manage your scheduled interviews.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* ── 2. NOTICES & ALERTS ───────────────────────────────────────────── */}
      {scheduleNotice && scheduleNotice.type === 'pending_approval' && (
        <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl flex items-start gap-2.5 text-amber-950 text-xs shadow-2xs animate-in fade-in">
          <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-extrabold text-xs sm:text-sm text-amber-950">{scheduleNotice.heading}</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-300">
                Awaiting HR/Admin Approval
              </span>
            </div>
            <p className="text-xs text-amber-900 leading-relaxed font-medium">{scheduleNotice.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setScheduleNotice(null)}
            className="text-amber-700 hover:text-amber-900 p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {scheduleNotice && scheduleNotice.type === 'success' && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-emerald-950 text-xs shadow-2xs animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-0.5">
            <span className="font-extrabold text-xs sm:text-sm text-emerald-950 block">{scheduleNotice.heading}</span>
            <p className="text-xs text-emerald-900 leading-relaxed font-medium">{scheduleNotice.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setScheduleNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-900 text-xs shadow-2xs animate-in fade-in">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 font-medium leading-relaxed">{error}</div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-700 hover:text-rose-900 p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── 2B. HR APPLICATION SCREENING / INVITATION LOCK NOTICES ────────── */}
      {(() => {
        const bookedIds = new Set(bookings.filter(b => b.attendance_status !== 'rescheduled').map(b => b.application_id));
        const lockedApps = applications
          .map(app => ({
            app,
            gate: isInterviewBookingUnlockedForApplication(app, app.job_posting, 'hr_screening'),
          }))
          .filter(({ app, gate }) =>
            !bookedIds.has(app.id) &&
            app.status !== 'draft' &&
            app.status !== 'rejected' &&
            app.status !== 'withdrawn' &&
            gate.mode === 'hr_screening' &&
            !gate.unlocked
          );

        if (lockedApps.length === 0) return null;
        return (
          <div className="space-y-2">
            {lockedApps.map(({ app, gate }) => (
              <div
                key={app.id}
                className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-start justify-between gap-3 flex-wrap text-xs text-amber-950"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {app.job_posting?.title || 'Job Position'} ({app.application_number}) — HR Screening Gate Active
                    </p>
                    <p className="text-amber-800 mt-0.5">{gate.reason}</p>
                  </div>
                </div>
                {gate.screeningStatus === 'more_info_requested' && (
                  <Link
                    to="/candidate/dashboard#more-info"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0"
                  >
                    <span>Respond to HR Request</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        );
      })()}

      {/* ── 3. COMPACT REAL-DATA SUMMARY METRICS ──────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Upcoming */}
        <div className="bg-white rounded-xl p-3 sm:p-3.5 border border-slate-200/90 shadow-2xs flex flex-col justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Upcoming
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl sm:text-2xl font-black text-[#102a43]">
              {metrics.upcomingCount}
            </span>
            <span className="text-[11px] text-slate-500 font-medium">
              {metrics.upcomingCount === 1 ? 'Interview' : 'Interviews'}
            </span>
          </div>
        </div>

        {/* Confirmed */}
        <div className="bg-white rounded-xl p-3 sm:p-3.5 border border-emerald-200/80 bg-emerald-50/20 shadow-2xs flex flex-col justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
            Confirmed
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl sm:text-2xl font-black text-emerald-950">
              {metrics.confirmedCount}
            </span>
            <span className="text-[11px] text-emerald-700 font-medium">
              {metrics.confirmedCount === 1 ? 'Booking' : 'Bookings'}
            </span>
          </div>
        </div>

        {/* Pending Reschedule */}
        <div className="bg-white rounded-xl p-3 sm:p-3.5 border border-amber-200/80 bg-amber-50/20 shadow-2xs flex flex-col justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
            Pending Reschedules
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl sm:text-2xl font-black text-amber-950">
              {metrics.pendingRescheduleCount}
            </span>
            <span className="text-[11px] text-amber-700 font-medium">Requests</span>
          </div>
        </div>

        {/* Completed */}
        <div className="bg-white rounded-xl p-3 sm:p-3.5 border border-slate-200/90 shadow-2xs flex flex-col justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Completed
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl sm:text-2xl font-black text-slate-800">
              {metrics.completedCount}
            </span>
            <span className="text-[11px] text-slate-500 font-medium">Sessions</span>
          </div>
        </div>
      </div>

      {/* ── 4. CONFIRMED INTERVIEW CARDS SECTION ─────────────────────────── */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-slate-700 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-600" />
            <span>Scheduled Interviews ({bookings.length})</span>
          </h2>
        </div>

        {bookings.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200/90 p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <Calendar className="w-6 h-6 text-blue-600" />
            </div>
            <h3 className="font-bold text-slate-800 text-sm sm:text-base">No Scheduled Interviews Found</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              You do not have any confirmed interview bookings at this time. When you apply for a position and reserve an interview slot, your schedule and video link will appear here.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => navigate('/candidate/applications')}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102a43] hover:bg-[#1e3a5f] text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                <span>View My Applications</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          bookings.map((booking) => {
            const slot = booking.slot;
            const application = booking.application;

            // Canonical Lifecycle Status
            const lifecycle = evaluateInterviewLifecycle({
              attendance_status: booking.attendance_status,
              application_status: application?.status,
              session_status: (booking as any).session?.status,
              no_show_recorded_at: (booking as any).no_show_recorded_at,
              evaluation: (booking as any).evaluation,
            });

            // Position Name, Candidate Name & Application Number
            const positionTitle = application?.job_posting?.title || slot?.job_posting?.title || 'Applied Position';
            const candidateName = profile?.full_name?.trim() || 'Candidate';
            const applicationNumber = application?.application_number || null;

            // Slot details in IST
            const slotDate = slot?.slot_date || booking.booked_at;
            const slotTime = slot?.slot_time;
            const slotMode = slot?.mode || 'online';
            const configuredDuration = resolveConfiguredInterviewDuration(slot, application);
            const isPastGrace = isSlotPastGracePeriod(slotDate, slotTime, configuredDuration);

            // Authorized Meeting Link (Strictly validated for genuine room code)
            const rawMeetLink = (
              booking.google_meet_link ||
              (booking as any).meeting_url ||
              (slot?.location_or_link && slot.location_or_link.startsWith('http') ? slot.location_or_link : null)
            );
            const authorizedMeetLink = isValidMeetingUrl(rawMeetLink) ? rawMeetLink.trim() : null;

            // Reschedule Request status for this application
            const pendingReschedule = rescheduleRequests.find(
              r => r.application_id === booking.application_id && r.status === 'pending'
            );
            const latestReschedule = rescheduleRequests.find(
              r => r.application_id === booking.application_id
            );

            // No-Show Request status for this booking
            const pendingNoShowReq = noShowRequests.find(
              ns => ns.booking_id === booking.id && ns.status === 'pending'
            );
            const approvedNoShowReq = noShowRequests.find(
              ns => ns.booking_id === booking.id && ns.status === 'approved'
            );
            const rejectedNoShowReq = noShowRequests.find(
              ns => ns.booking_id === booking.id && ns.status === 'rejected'
            );
            const matchingNoShowReq = pendingNoShowReq || approvedNoShowReq || rejectedNoShowReq || noShowRequests.find(ns => ns.booking_id === booking.id);

            // 15-calendar-day no-show countdown (prefer server expiry_date if available)
            const noShowDateStr = (booking as any).no_show_recorded_at || slot?.slot_date;
            const noShowDate = noShowDateStr ? new Date(noShowDateStr) : new Date();
            const daysSinceNoShow = Math.floor((Date.now() - noShowDate.getTime()) / (1000 * 60 * 60 * 24));
            const daysRemainingNoShow = matchingNoShowReq?.expiry_date
              ? Math.max(0, Math.ceil((new Date(matchingNoShowReq.expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
              : Math.max(0, 15 - daysSinceNoShow);
            const isNoShowExpired =
              (matchingNoShowReq?.status === 'expired' || daysRemainingNoShow === 0) &&
              !approvedNoShowReq &&
              !pendingNoShowReq;

            return (
              <div
                key={booking.id}
                className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-4 transition-all"
              >
                {/* ── CARD HEADER ── */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                      Applied Position
                    </span>
                    <h3 className="text-base sm:text-lg font-extrabold text-[#102a43] leading-snug">
                      {positionTitle}
                    </h3>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Candidate: <span className="text-slate-700 font-semibold">{candidateName}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {applicationNumber && (
                      <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-xs">
                        <span className="text-slate-400 font-semibold text-[10px] uppercase">App No:</span>
                        <span className="font-mono font-bold text-slate-800">{applicationNumber}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyApplicationNumber(applicationNumber)}
                          className="text-slate-500 hover:text-slate-800 p-0.5 cursor-pointer"
                          title="Copy Application Number"
                        >
                          {copiedAppId === applicationNumber ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    )}

                    {/* Canonical Harmonized Interview Status Badge */}
                    {(() => {
                      const isSelected = application?.final_selection_status === 'selected' || application?.status === 'selected';
                      const isRejected = application?.final_selection_status === 'rejected' || application?.status === 'rejected';
                      const isOnHold = application?.final_selection_status === 'on_hold' || application?.status === 'under_review' || application?.status === 'wait_list';

                      let displayStatusLabel = lifecycle.displayLabel;
                      let badgeClass = lifecycle.statusBadgeClass;
                      let StatusIcon = Calendar;
                      let iconColor = 'text-blue-600';

                      if (isSelected) {
                        displayStatusLabel = 'Interview Selected';
                        badgeClass = { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' };
                        StatusIcon = CheckCircle2;
                        iconColor = 'text-emerald-600';
                      } else if (isRejected) {
                        displayStatusLabel = 'Interview Rejected';
                        badgeClass = { bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200' };
                        StatusIcon = ShieldAlert;
                        iconColor = 'text-rose-600';
                      } else if (isOnHold) {
                        displayStatusLabel = 'Interview On Hold';
                        badgeClass = { bg: 'bg-amber-50', text: 'text-amber-800', border: 'border-amber-200' };
                        StatusIcon = Clock;
                        iconColor = 'text-amber-600';
                      } else if (lifecycle.isCompleted || lifecycle.isPresentAwaiting || booking.attendance_status === 'present') {
                        displayStatusLabel = 'Interview Review in Progress';
                        badgeClass = { bg: 'bg-teal-50', text: 'text-teal-800', border: 'border-teal-200' };
                        StatusIcon = CheckCircle2;
                        iconColor = 'text-teal-600';
                      } else if (isPastGrace && booking.attendance_status === 'booked') {
                        displayStatusLabel = 'Attendance Verification Pending';
                        badgeClass = { bg: 'bg-amber-50', text: 'text-amber-800', border: 'border-amber-300' };
                        StatusIcon = Clock;
                        iconColor = 'text-amber-600';
                      } else if (booking.attendance_status === 'booked') {
                        displayStatusLabel = 'Interview Scheduled';
                        badgeClass = { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200' };
                        StatusIcon = Calendar;
                        iconColor = 'text-blue-600';
                      }

                      return (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${badgeClass.bg} ${badgeClass.text} ${badgeClass.border}`}
                        >
                          <StatusIcon className={`w-3 h-3 ${iconColor}`} />
                          <span>{displayStatusLabel}</span>
                        </span>
                      );
                    })()}
                  </div>
                </div>

                {/* ── CARD DETAILS GRID (IN IST) ── */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  {/* Interview Date */}
                  <div className="p-2.5 bg-emerald-50/50 rounded-xl border border-emerald-100/80">
                    <span className="text-[10px] font-bold uppercase text-emerald-800 block mb-0.5">
                      Interview Date (IST)
                    </span>
                    <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{formatDisplayDate(slotDate)}</span>
                    </span>
                  </div>

                  {/* Interview Time */}
                  <div className="p-2.5 bg-emerald-50/50 rounded-xl border border-emerald-100/80">
                    <span className="text-[10px] font-bold uppercase text-emerald-800 block mb-0.5">
                      Interview Time (IST)
                    </span>
                    <span className="font-mono font-extrabold text-emerald-950 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{`${formatSlotTime12h(slotTime) || slotTime || '10:00 AM'} IST`}</span>
                    </span>
                  </div>

                  {/* Interview Mode */}
                  <div className="p-2.5 bg-slate-50/70 rounded-xl border border-slate-100">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">
                      Interview Mode
                    </span>
                    <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                      {slotMode === 'online' ? (
                        <>
                          <Monitor className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>Online Video</span>
                        </>
                      ) : (
                        <>
                          <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="truncate">{slot?.venue || 'Offline Venue'}</span>
                        </>
                      )}
                    </span>
                  </div>

                  {/* Attendance Status (Separate Field) */}
                  <div className="p-2.5 bg-slate-50/70 rounded-xl border border-slate-100">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">
                      Attendance Status
                    </span>
                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                      <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${
                        booking.attendance_status === 'present' ? 'text-emerald-600' :
                        booking.attendance_status === 'absent' ? 'text-rose-600' : 'text-amber-600'
                      }`} />
                      <span className="truncate">
                        {booking.attendance_status === 'present'
                          ? 'Present'
                          : booking.attendance_status === 'absent'
                          ? 'Absent'
                          : 'Pending Verification'}
                      </span>
                    </span>
                  </div>
                </div>

                {/* ── 6. DEDICATED JOIN INTERVIEW LINK SECTION ── */}
                <div className="rounded-xl border border-blue-200/90 bg-blue-50/40 p-3 sm:p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-md bg-blue-600 text-white flex items-center justify-center shrink-0">
                        <Video className="w-3.5 h-3.5" />
                      </div>
                      <h4 className="font-extrabold text-[#102a43] text-xs uppercase tracking-wide">
                        Video Interview Access
                      </h4>
                    </div>

                    {authorizedMeetLink ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>Link Published &amp; Active</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        <Clock className="w-3 h-3 text-amber-600" />
                        <span>Meeting Link Pending / Not Published</span>
                      </span>
                    )}
                  </div>

                  {authorizedMeetLink ? (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <div className="text-xs text-slate-700 min-w-0">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Authorized URL</span>
                        <span className="font-mono text-blue-900 font-semibold break-all text-[11px] sm:text-xs">
                          {authorizedMeetLink}
                        </span>
                      </div>
                      <a
                        href={authorizedMeetLink}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors shrink-0 cursor-pointer"
                      >
                        <Video className="w-3.5 h-3.5" />
                        <span>Join Video Interview</span>
                        <ExternalLink className="w-3 h-3 text-emerald-200" />
                      </a>
                    </div>
                  ) : (
                    <div className="space-y-1 text-xs">
                      <p className="font-semibold text-slate-800">
                        Your interview link will be available here once it is published by the recruitment team.
                      </p>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Please log in using your registered mobile number and check this section on your scheduled interview day. The Candidate Dashboard is your authoritative official source for interview information even if a WhatsApp reminder is not received.
                      </p>
                    </div>
                  )}
                </div>

                {/* ── 9. ADMIN APPROVAL & PENDING RESCHEDULE NOTICE ── */}
                {pendingReschedule && (
                  <div className="p-3 bg-amber-50/80 border border-amber-300/80 rounded-xl space-y-2 text-xs text-amber-950">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="font-extrabold uppercase tracking-wide">
                        Reschedule Request Pending Admin Approval
                      </span>
                    </div>
                    <p className="leading-relaxed">
                      Your reschedule request has been submitted and is awaiting Admin approval. Your existing interview booking remains unchanged until approval and successful replacement booking.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                      <div className="p-2 bg-white/80 rounded-lg border border-amber-200">
                        <span className="text-slate-400 font-bold uppercase block text-[9px]">Requested Slot:</span>
                        <span className="font-semibold text-slate-800">
                          {formatDisplayDate(pendingReschedule.requested_slot?.slot_date)} at{' '}
                          {formatSlotTime12h(pendingReschedule.requested_slot?.slot_time)} IST
                        </span>
                      </div>
                      <div className="p-2 bg-white/80 rounded-lg border border-amber-200">
                        <span className="text-slate-400 font-bold uppercase block text-[9px]">Request Submitted:</span>
                        <span className="font-semibold text-slate-800">
                          {formatTimestamp(pendingReschedule.created_at)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* If latest request was rejected */}
                {latestReschedule && latestReschedule.status === 'rejected' && !pendingReschedule && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-xs text-rose-950">
                    <div className="flex items-center gap-1.5 font-bold text-rose-900">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>Previous Reschedule Request Not Approved</span>
                    </div>
                    <p className="text-[11px] text-rose-800">
                      {latestReschedule.admin_remarks
                        ? `Admin Remarks: "${latestReschedule.admin_remarks}"`
                        : 'Your previous reschedule request could not be accommodated. Your existing interview slot remains active.'}
                    </p>
                  </div>
                )}

                {/* ── 8. NO-SHOW & REATTEMPT APPEAL NOTICE ── */}
                {lifecycle.isNoShow && (
                  <div className="p-3.5 bg-rose-50/80 border border-rose-300 rounded-xl space-y-2.5 text-xs text-rose-950">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                        <span className="font-extrabold uppercase tracking-wide">
                          Missed Interview — Attendance Recorded as Absent
                        </span>
                      </div>
                      {!isNoShowExpired && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-100 text-rose-800 border border-rose-300">
                          15-Day Appeal Window ({daysRemainingNoShow} Days Left)
                        </span>
                      )}
                    </div>

                    {pendingNoShowReq ? (
                      <div className="p-2.5 bg-white/90 rounded-lg border border-rose-200 space-y-1">
                        <p className="font-bold text-rose-900 text-xs flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                          <span>Reattempt Appeal Submitted — Pending Committee Review</span>
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Your explanation has been submitted for review. Your application is protected from expiration while the Committee evaluates your case.
                        </p>
                      </div>
                    ) : approvedNoShowReq ? (
                      <div className="p-2.5 bg-emerald-50 rounded-lg border border-emerald-200 space-y-1.5 text-emerald-950">
                        <p className="font-bold text-emerald-900 text-xs flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Reattempt Approved by Committee</span>
                        </p>
                        <p className="text-[11px] text-emerald-800">
                          The recruitment committee has approved your reattempt appeal. Select a new LIVE slot in &ldquo;Applications Awaiting Slot Reservation&rdquo; below (1 self-reschedule allowance applies to the reattempt booking).
                        </p>
                      </div>
                    ) : rejectedNoShowReq ? (
                      <div className="p-2.5 bg-rose-100/70 rounded-lg border border-rose-300 space-y-1 text-rose-950">
                        <p className="font-bold text-rose-900 text-xs">Committee Rejected Reattempt Appeal</p>
                        {rejectedNoShowReq.review_notes && (
                          <p className="text-[11px] text-rose-800">Committee Remarks: {rejectedNoShowReq.review_notes}</p>
                        )}
                      </div>
                    ) : isNoShowExpired ? (
                      <p className="text-[11px] text-rose-800 font-medium">
                        The 15-calendar-day appeal window has elapsed. As per institutional recruitment rules, this application is now closed.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-[11px] text-rose-900 leading-relaxed">
                          Under MAHA-AGRI fair recruitment policy, you have a 15-calendar-day window to submit a reattempt appeal explaining legitimate reasons for your absence (e.g. medical emergency, severe connectivity outage).
                        </p>
                        <button
                          type="button"
                          onClick={() => openNoShowModal(booking)}
                          className="px-3.5 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs rounded-xl shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Submit Reattempt Appeal</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* ── 8B. PAST INTERVIEW GRACE NOTICE (WHEN NOT YET RECORDED ABSENT) ── */}
                {isPastGrace && !lifecycle.isCompleted && !lifecycle.isNoShow && (
                  <div className="p-3 bg-amber-50/80 border border-amber-300 rounded-xl space-y-1 text-xs text-amber-950">
                    <div className="flex items-center gap-1.5 font-bold text-amber-900">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Interview Time Passed — Attendance Verification in Progress</span>
                    </div>
                    <p className="text-[11px] text-amber-900 leading-relaxed font-medium">
                      The scheduled end time for this interview has passed (including the 10-minute grace period). Attendance is being verified by the recruitment administration. Normal self-service rescheduling is closed. If your interview was disrupted by a platform or technical issue, it will be reviewed for an authorized rescheduling without penalty.
                    </p>
                  </div>
                )}

                {/* ── CARD FOOTER ACTIONS ── */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-medium">
                    {booking.is_reattempt ? (
                      <span>
                        Reattempt Self-Reschedules: <strong>{booking.reattempt_reschedule_count || 0}/1</strong>
                      </span>
                    ) : (
                      <span>
                        Self-Reschedules Used: <strong>{booking.reschedule_count || 0}/2</strong>
                      </span>
                    )}
                    {(booking.no_show_count || 0) > 0 && (
                      <span className="text-rose-700 font-semibold">
                        No-Show Count: {booking.no_show_count}
                      </span>
                    )}
                  </div>

                  {/* Reschedule Button (Only on active booked slot; no candidate Cancel button) */}
                  {!isPastGrace && booking.attendance_status === 'booked' && !pendingReschedule && (
                    <button
                      type="button"
                      onClick={() => openRescheduleModal(booking)}
                      className="px-3.5 py-1.5 border border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3 text-slate-500" />
                      <span>Reschedule Interview</span>
                    </button>
                  )}

                  {approvedNoShowReq && slotsByApp[booking.application_id] && (
                    <button
                      type="button"
                      onClick={() => document.getElementById('awaiting-slot-reservation')?.scrollIntoView({ behavior: 'smooth' })}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Book Reattempt LIVE Slot Below</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ── 5. AVAILABLE SLOTS FOR UNBOOKED APPLICATIONS ─────────────────── */}
      {Object.keys(slotsByApp).length > 0 && (
        <div id="awaiting-slot-reservation" className="space-y-4 pt-4 border-t border-slate-200 scroll-mt-6">
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-slate-700 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600" />
            <span>Applications Awaiting Slot Reservation</span>
          </h2>

          {Object.entries(slotsByApp).map(([appId, slots]) => {
            const app = applications.find(a => a.id === appId);
            return (
              <div key={appId} className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Position Eligible for Interview
                    </span>
                    <h3 className="font-extrabold text-[#102a43] text-sm sm:text-base">
                      {app?.job_posting?.title || 'Job Position'}
                    </h3>
                  </div>
                  {app?.application_number && (
                    <span className="font-mono text-xs font-bold text-slate-600 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200 self-start sm:self-auto">
                      #{app.application_number}
                    </span>
                  )}
                </div>

                {slots.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 px-4 text-center bg-slate-50 rounded-xl">
                    No eligible open interview slots are currently available. Interviews can be booked from the calendar day after your application submission date, subject to availability.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 pt-1">
                    {slots.map(s => {
                      const isFull = s.booked_count >= s.capacity;
                      return (
                        <div
                          key={s.id}
                          className="p-3 bg-slate-50/70 rounded-xl border border-slate-200 flex flex-col justify-between space-y-2.5"
                        >
                          <div className="text-xs space-y-0.5">
                            <span className="font-bold text-[#102a43] block">{formatDisplayDate(s.slot_date)}</span>
                            <span className="font-mono font-semibold text-emerald-800 block">
                              {formatSlotTime12h(s.slot_time)} IST
                            </span>
                            <span className="text-[10px] text-slate-500 block uppercase font-medium">
                              Mode: {s.mode} ({s.capacity - s.booked_count} slot left)
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleBookSlot(appId, s.id)}
                            disabled={bookingSlotId === s.id || isFull}
                            className="w-full py-1.5 bg-[#102a43] hover:bg-[#1e3a5f] disabled:opacity-50 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                          >
                            {bookingSlotId === s.id ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Reserving...</span>
                              </>
                            ) : (
                              <span>Select &amp; Book</span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── 7. RESCHEDULE MODAL (COMPACT, RESPONSIVE, POSITION-AWARE) ─────── */}
      {rescheduleBooking && (() => {
        const isReattempt = Boolean(rescheduleBooking.is_reattempt);
        const count = isReattempt
          ? (rescheduleBooking.reattempt_reschedule_count || 0)
          : (rescheduleBooking.reschedule_count || 0);
        const hoursRemaining = getHoursUntilSlot(rescheduleBooking.slot?.slot_date, rescheduleBooking.slot?.slot_time);

        const requiresAdminApproval = (isReattempt && count >= 1) || (!isReattempt && count >= 2) || (hoursRemaining < 24);
        const remainingSelfAllowance = isReattempt
          ? Math.max(0, 1 - count)
          : Math.max(0, 2 - count);

        // Current Slot details resolution (never incomplete "at IST")
        const currentSlotDate = rescheduleBooking.slot?.slot_date || rescheduleBooking.booked_at;
        const currentSlotTime = rescheduleBooking.slot?.slot_time;
        const currentDateDisplay = currentSlotDate ? formatDisplayDate(currentSlotDate) : 'Date on record';
        const currentTimeDisplay = currentSlotTime ? `${formatSlotTime12h(currentSlotTime)} IST` : '10:00 AM IST';
        const positionTitle = (
          rescheduleBooking.application?.job_posting?.title ||
          rescheduleBooking.slot?.job_posting?.title ||
          applications.find(a => a.id === rescheduleBooking.application_id)?.job_posting?.title ||
          'Applied Position'
        );

        // Slots filtered strictly for selected date
        const slotsForDate = availableRescheduleSlots.filter(s => s.slot_date === selectedRescheduleDate);
        const selectedSlotObj = availableRescheduleSlots.find(s => s.id === selectedRescheduleSlotId);
        const { dateStr: istTodayStr } = getCurrentISTDateAndMinutes();
        const rescheduleAppSubmittedAt =
          applications.find(a => a.id === rescheduleBooking.application_id)?.submitted_at ||
          rescheduleBooking.application?.submitted_at ||
          null;
        const earliestEligibleStr = getEarliestEligibleInterviewDateIST(rescheduleAppSubmittedAt);
        const todayStr =
          earliestEligibleStr && earliestEligibleStr > istTodayStr ? earliestEligibleStr : istTodayStr;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white rounded-2xl max-w-md sm:max-w-lg w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
              
              {/* Sticky Modal Header */}
              <div className="flex items-center justify-between p-4 sm:p-5 pb-3 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2 text-[#102a43]">
                  <RefreshCw className="w-5 h-5 text-blue-600" />
                  <h3 className="font-extrabold text-sm sm:text-base">Reschedule Interview Slot</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setRescheduleBooking(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Modal Content */}
              <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
                {rescheduleError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{rescheduleError}</span>
                  </div>
                )}

                {/* Current Booking Summary */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Current Confirmed Slot</span>
                  <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-[#102a43] text-xs sm:text-sm">
                    <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>{currentDateDisplay}</span>
                    <span className="text-slate-300 font-normal">|</span>
                    <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>{currentTimeDisplay}</span>
                  </div>
                  <div className="pt-0.5 text-[11px] text-slate-600">
                    <span>Position: </span>
                    <strong className="text-slate-800">{positionTitle}</strong>
                  </div>
                  <p className="text-[10px] text-emerald-800 font-medium pt-0.5">
                    Existing Booking Protected: Your current slot remains active until replacement confirmation.
                  </p>
                </div>

                {/* Policy Explanation Notice */}
                <div
                  className={`p-3 rounded-xl border text-xs space-y-1 ${
                    requiresAdminApproval
                      ? 'bg-amber-50/80 border-amber-300 text-amber-950'
                      : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    {requiresAdminApproval ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                        <span>Admin Committee Approval Mandatory</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Self-Service Reschedule (No Admin Approval Required)</span>
                      </>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    {hoursRemaining < 24 ? (
                      <span>
                        <strong>24-Hour Rule:</strong> Less than 24 hours remain before your scheduled interview. All requests within 24 hours require Admin review.
                      </span>
                    ) : requiresAdminApproval ? (
                      <span>
                        You have utilized your self-service reschedule allowance ({count} prior reschedules). This request will be submitted for Committee review.
                      </span>
                    ) : (
                      <span>
                        You have <strong>{remainingSelfAllowance}</strong> self-service reschedule allowance remaining. Your slot will be swapped immediately upon confirmation.
                      </span>
                    )}
                  </p>
                </div>

                {/* Future Date Picker */}
                <div className="space-y-1.5 text-xs">
                  <label className="block font-bold text-slate-700">
                    Select Future Interview Date *
                  </label>
                  
                  {loadingRescheduleSlots ? (
                    <div className="p-3 text-center text-slate-500 bg-slate-50 rounded-xl">
                      <Loader2 className="w-4 h-4 animate-spin mx-auto mb-1 text-blue-600" />
                      <span>Checking position-specific slot availability...</span>
                    </div>
                  ) : availableDates.length === 0 ? (
                    <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs">
                      No alternative interview slots are currently available. Please check again later or contact support.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* Date Input with min=todayStr (enforcing >= earliest eligible IST date) */}
                      <input
                        type="date"
                        min={todayStr}
                        value={selectedRescheduleDate}
                        onChange={e => handleDateChange(e.target.value)}
                        className="w-full text-xs border border-slate-300 rounded-xl p-2.5 focus:ring-2 focus:ring-blue-500 font-medium bg-white"
                      />

                      {/* Quick Available Date Chips in Mon, 23 Nov format */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[10px] text-slate-400 font-semibold uppercase">Available Dates:</span>
                        {availableDates.slice(0, 7).map(dateStr => (
                          <button
                            key={dateStr}
                            type="button"
                            onClick={() => handleDateChange(dateStr)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                              selectedRescheduleDate === dateStr
                                ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {formatChipDate(dateStr)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Available Slot List for Selected Date */}
                {selectedRescheduleDate && (
                  <div className="space-y-1.5 text-xs pt-1">
                    <label className="block font-bold text-slate-700">
                      Select Available Slot on {formatChipDate(selectedRescheduleDate)} *
                    </label>

                    {slotsForDate.length === 0 ? (
                      <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs">
                        No available interview slots for this date. Please select another date.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {slotsForDate.map(slot => {
                          const isFull = slot.booked_count >= slot.capacity;
                          const isSelected = selectedRescheduleSlotId === slot.id;

                          return (
                            <button
                              key={slot.id}
                              type="button"
                              disabled={isFull}
                              onClick={() => setSelectedRescheduleSlotId(slot.id)}
                              className={`p-2.5 rounded-xl border text-xs text-center font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                                isSelected
                                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs ring-2 ring-blue-300'
                                  : isFull
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                                  : 'bg-white hover:bg-blue-50/60 text-slate-800 border-slate-200 hover:border-blue-300'
                              }`}
                            >
                              <span className="font-mono text-xs">{formatSlotTime12h(slot.slot_time)}</span>
                              <span className={`text-[9px] uppercase font-semibold ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                                {isFull ? 'Full' : `${slot.capacity - slot.booked_count} left`}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ── 7. SELECTED SLOT REVIEW ── */}
                {selectedSlotObj && (
                  <div className="p-3 bg-blue-50/80 rounded-xl border border-blue-200 text-xs space-y-2">
                    <div className="flex items-center gap-1.5 font-bold text-blue-950">
                      <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>Verify Replacement Slot</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2 bg-white rounded-lg border border-slate-200">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Current Confirmed Slot</span>
                        <span className="font-semibold text-slate-700 block">{currentDateDisplay}</span>
                        <span className="font-mono text-slate-500">{currentTimeDisplay}</span>
                      </div>
                      <div className="p-2 bg-white rounded-lg border border-blue-300 ring-1 ring-blue-100">
                        <span className="text-[9px] font-bold uppercase text-blue-700 block">Replacement Slot</span>
                        <span className="font-bold text-blue-950 block">{formatChipDate(selectedSlotObj.slot_date)}</span>
                        <span className="font-mono font-bold text-emerald-700">{formatSlotTime12h(selectedSlotObj.slot_time)} IST</span>
                      </div>
                    </div>
                    <p className="text-[10px] text-blue-800 leading-relaxed font-medium">
                      {requiresAdminApproval
                        ? 'Your current booking remains protected while this replacement request is submitted for Admin review.'
                        : 'Your current booking will be released and swapped immediately upon confirming.'}
                    </p>
                  </div>
                )}

                {/* Reason Field */}
                <div className="space-y-1 text-xs pt-1">
                  <label className="block font-bold text-slate-700">
                    Reason for Reschedule {requiresAdminApproval ? <span className="text-rose-600">* (Mandatory for Committee Approval)</span> : <span className="text-slate-400 font-normal">(Optional)</span>}
                  </label>
                  <textarea
                    rows={2}
                    value={rescheduleReason}
                    onChange={e => setRescheduleReason(e.target.value)}
                    placeholder={
                      requiresAdminApproval
                        ? 'Please explain your reason for Committee review (required)...'
                        : 'Optional reason for rescheduling...'
                    }
                    className="w-full text-xs border border-slate-300 rounded-xl p-2.5 focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Sticky Modal Footer */}
              <div className="p-4 sm:p-5 pt-3 border-t border-slate-100 shrink-0 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setRescheduleBooking(null)}
                  className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmReschedule}
                  disabled={
                    submittingReschedule ||
                    !selectedRescheduleSlotId ||
                    (requiresAdminApproval && !rescheduleReason.trim())
                  }
                  className="px-5 py-2 bg-[#102a43] hover:bg-[#1e3a5f] disabled:opacity-50 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  {submittingReschedule ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Verifying &amp; Rescheduling...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>{requiresAdminApproval ? 'Submit for Approval' : 'Confirm Reschedule'}</span>
                    </>
                  )}
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* ── 8. NO-SHOW REATTEMPT APPEAL MODAL ─────────────────────────────── */}
      {noShowBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden my-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 text-rose-950">
                <FileText className="w-5 h-5 text-rose-600" />
                <h3 className="font-extrabold text-sm sm:text-base">Submit No-Show Reattempt Appeal</h3>
              </div>
              <button
                type="button"
                onClick={() => setNoShowBooking(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {noShowAppealError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{noShowAppealError}</span>
              </div>
            )}

            <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl space-y-1 text-xs text-rose-900">
              <span className="font-bold block">15-Day Appeal Safeguard</span>
              <p className="text-[11px] leading-relaxed">
                Legitimate reasons such as medical emergencies, bereavement, or verifiable connectivity/power outages will be evaluated by the recruitment committee. Approved candidates are authorized to book 1 replacement interview slot.
              </p>
            </div>

            <div className="space-y-1 text-xs">
              <label className="block font-bold text-slate-700">
                Detailed Reason for Absence * <span className="text-rose-600">(Mandatory)</span>
              </label>
              <textarea
                rows={4}
                value={noShowReason}
                onChange={e => setNoShowReason(e.target.value)}
                placeholder="Explain the circumstances that prevented your attendance in detail..."
                className="w-full text-xs border border-slate-300 rounded-xl p-2.5 focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNoShowBooking(null)}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitNoShowAppeal}
                disabled={submittingNoShowAppeal || !noShowReason.trim()}
                className="px-5 py-2 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
              >
                {submittingNoShowAppeal ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Submitting Appeal...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Submit Appeal</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}