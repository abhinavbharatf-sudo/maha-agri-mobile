import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  CheckCircle2,
  Calendar,
  Clock,
  Monitor,
  MapPin,
  LayoutDashboard,
  MessageSquare,
  ShieldCheck,
  Info,
  Loader2,
  AlertCircle,
  Sparkles,
  ArrowRight,
  User,
  Copy,
  Check,
  PhoneCall,
  Mail,
  HelpCircle,
  X,
  Camera
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import { getInterviewBookingById, getMyApplications } from '../lib/api';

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
  if (!isoStr) return new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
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

function resolvePositionTitle(booking: any, state: any): string | null {
  if (!booking && !state) return null;

  // 1. From application.job_posting
  const appJob = booking?.application?.job_posting;
  const appJobTitle = Array.isArray(appJob) ? appJob[0]?.title : appJob?.title;
  if (appJobTitle && typeof appJobTitle === 'string' && appJobTitle.trim() && appJobTitle.trim() !== 'Applied Position') {
    return appJobTitle.trim();
  }

  // 2. From slot.job_posting
  const slotJob = booking?.slot?.job_posting;
  const slotJobTitle = Array.isArray(slotJob) ? slotJob[0]?.title : slotJob?.title;
  if (slotJobTitle && typeof slotJobTitle === 'string' && slotJobTitle.trim() && slotJobTitle.trim() !== 'Applied Position') {
    return slotJobTitle.trim();
  }

  // 3. From direct job_posting relation
  const directJob = booking?.job_posting;
  const directJobTitle = Array.isArray(directJob) ? directJob[0]?.title : directJob?.title;
  if (directJobTitle && typeof directJobTitle === 'string' && directJobTitle.trim() && directJobTitle.trim() !== 'Applied Position') {
    return directJobTitle.trim();
  }

  // 4. From state/location props
  const stateJob = state?.jobTitle || state?.positionTitle || state?.job?.title;
  if (stateJob && typeof stateJob === 'string' && stateJob.trim() && stateJob.trim() !== 'Applied Position') {
    return stateJob.trim();
  }

  return null;
}

function resolveApplicationNumber(booking: any, state: any): string | null {
  if (!booking && !state) return null;

  const candidates = [
    booking?.application?.application_number,
    Array.isArray(booking?.application) ? booking.application[0]?.application_number : null,
    booking?.application_number,
    state?.applicationNumber,
    state?.booking?.application?.application_number,
    state?.booking?.application_number,
  ];

  for (const raw of candidates) {
    if (
      raw &&
      typeof raw === 'string' &&
      raw.trim() !== '' &&
      raw.trim().toUpperCase() !== 'PENDING' &&
      !raw.toUpperCase().includes('PENDING') &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.trim())
    ) {
      return raw.trim();
    }
  }

  return null;
}

export default function InterviewBookingConfirmationPage() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, loading: authLoading } = useCandidateAuth();

  const [booking, setBooking] = useState<any>(() => {
    return (location.state as any)?.booking || null;
  });
  const [loading, setLoading] = useState<boolean>(!booking);
  const [error, setError] = useState<string | null>(null);
  const [showSupportModal, setShowSupportModal] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const loadBooking = useCallback(async () => {
    if (!bookingId) {
      setError('Booking reference ID is missing.');
      setLoading(false);
      return;
    }

    try {
      if (!booking) setLoading(true);
      setError(null);
      const res = await getInterviewBookingById(bookingId);

      if (res.error || !res.data) {
        setError(res.error?.message || 'Interview booking not found. Please verify your booking reference.');
        setLoading(false);
        return;
      }

      let bookingRecord = res.data;

      // Security check: Candidate can only view their own booking
      if (profile?.id && bookingRecord.application?.candidate_id) {
        if (bookingRecord.application.candidate_id !== profile.id) {
          setError('Access denied: You are not authorized to view this interview booking.');
          setLoading(false);
          return;
        }
      }

      // If application number or job posting is missing, supplement from candidate's applications
      if (profile?.id && (!bookingRecord.application?.application_number || !bookingRecord.application?.job_posting?.title)) {
        try {
          const { data: myApps } = await getMyApplications(profile.id);
          if (myApps && Array.isArray(myApps)) {
            const matchedApp = myApps.find((a: any) => a.id === bookingRecord.application_id);
            if (matchedApp) {
              bookingRecord = {
                ...bookingRecord,
                application: {
                  ...(bookingRecord.application || {}),
                  ...matchedApp,
                  job_posting: matchedApp.job_posting || bookingRecord.application?.job_posting,
                },
              };
            }
          }
        } catch (myAppsErr) {
          console.warn('[InterviewBookingConfirmationPage] Could not supplement from my applications:', myAppsErr);
        }
      }

      setBooking(bookingRecord);
    } catch (err: any) {
      console.error('[InterviewBookingConfirmationPage] Error loading booking:', err);
      setError('Failed to load interview booking details. Please check your connection.');
    } finally {
      setLoading(false);
    }
  }, [bookingId, profile?.id, booking]);

  // Always load the authoritative booking record with all relations on mount
  useEffect(() => {
    loadBooking();
  }, [loadBooking]);

  const handleRedirectToDashboard = useCallback(() => {
    navigate('/candidate/interviews', {
      state: {
        bookingId: booking?.id,
        applicationId: booking?.application?.id,
      },
      replace: true,
    });
  }, [navigate, booking?.id, booking?.application?.id]);

  const handleCopyApplicationNumber = async (appNum: string) => {
    if (!appNum) return;
    try {
      await navigator.clipboard.writeText(appNum);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (err) {
      console.error('Failed to copy application number:', err);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
        <Loader2 className="w-10 h-10 animate-spin text-emerald-600 mb-3" />
        <h2 className="text-base font-bold text-slate-800">Loading Interview Confirmation...</h2>
        <p className="text-xs text-slate-500 mt-1">Retrieving verified booking details from recruitment database</p>
      </div>
    );
  }

  if (error || !booking) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto">
        <div className="w-14 h-14 rounded-full bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mb-3">
          <AlertCircle className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Booking Notice</h2>
        <p className="text-xs text-slate-600 mt-2 leading-relaxed">{error || 'Unable to retrieve interview booking.'}</p>
        <div className="mt-6 w-full">
          <button
            type="button"
            onClick={() => navigate('/candidate/interviews')}
            className="w-full px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
          >
            Go to My Interview Dashboard
          </button>
        </div>
      </div>
    );
  }

  // Authoritative fields resolution
  const candidateName = profile?.full_name || booking.application?.candidate?.full_name || 'Candidate';
  const positionTitle = resolvePositionTitle(booking, location.state);
  const applicationNumber = resolveApplicationNumber(booking, location.state);

  const slotDate = booking.slot?.slot_date || booking.booked_at;
  const slotTime = booking.slot?.slot_time;
  const slotMode = booking.slot?.mode || 'online';

  const registeredMobile = profile?.mobile || booking.application?.candidate?.mobile || user?.phone || '';
  const confirmationTime = booking.created_at || booking.booked_at || new Date().toISOString();

  // Honest WhatsApp status evaluation
  const rawWhatsappStatus = (
    booking.whatsapp_status ||
    booking.notification_status ||
    (booking.confirmation_sent_at ? 'sent' : null) ||
    (booking.whatsapp_sent ? 'sent' : null)
  )?.toString().toLowerCase();

  let whatsappDisplayStatus: 'delivered' | 'sent' | 'pending' | 'failed' | 'unavailable' = 'unavailable';
  if (rawWhatsappStatus === 'delivered') {
    whatsappDisplayStatus = 'delivered';
  } else if (rawWhatsappStatus === 'sent') {
    whatsappDisplayStatus = 'sent';
  } else if (rawWhatsappStatus === 'pending' || rawWhatsappStatus === 'queued') {
    whatsappDisplayStatus = 'pending';
  } else if (rawWhatsappStatus === 'failed') {
    whatsappDisplayStatus = 'failed';
  }

  const cleanMobile = (registeredMobile || '').replace(/\D/g, '').slice(-10);
  const maskedMobile = cleanMobile.length === 10
    ? `+91 ******${cleanMobile.slice(-4)}`
    : registeredMobile ? `+91 ${registeredMobile}` : 'on file';

  return (
    <div className="min-h-screen bg-[#f0f4f8] py-5 sm:py-8 px-4 sm:px-6">
      <style>{`
        @keyframes interviewLinkPulse {
          0%, 100% {
            border-color: #93c5fd;
            background-color: #eff6ff;
            box-shadow: 0 0 0 0 rgba(37, 99, 235, 0);
            transform: scale(1);
          }
          50% {
            border-color: #2563eb;
            background-color: #dbeafe;
            box-shadow: 0 0 0 5px rgba(37, 99, 235, 0.25);
            transform: scale(1.006);
          }
        }
        .link-instruction-pulse {
          border: 2px solid #93c5fd;
          background-color: #eff6ff;
          animation: interviewLinkPulse 2s ease-in-out infinite;
          transform-origin: center center;
        }
        @media (prefers-reduced-motion: reduce) {
          .link-instruction-pulse {
            animation: none !important;
            transform: none !important;
            box-shadow: none !important;
          }
        }
      `}</style>

      <div className="max-w-[780px] mx-auto space-y-3 sm:space-y-3.5">

        {/* ── SECTION A: COMPACT SUCCESS HEADER ────────────────────────────── */}
        <div className="text-center pt-1">
          <div className="relative flex items-center justify-center w-13 h-13 mx-auto mb-2">
            <div className="absolute inset-0 rounded-full bg-emerald-500/20 blur-sm animate-pulse" />
            <div className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-300 flex items-center justify-center shadow-xs">
              <CheckCircle2 className="w-6 h-6 sm:w-7 sm:h-7 text-emerald-600" />
            </div>
          </div>
          
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-900 border border-emerald-300 shadow-2xs mb-1.5">
            <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
            <span>INTERVIEW BOOKING CONFIRMED</span>
          </div>

          <h1 className="text-2xl sm:text-[28px] font-extrabold text-[#0a1929] tracking-tight leading-tight mb-1">
            Interview Booked Successfully!
          </h1>
          <p className="text-xs sm:text-sm text-[#486581] max-w-md mx-auto">
            Your interview has been successfully scheduled.
          </p>
        </div>

        {/* ── SECTION B: CONSOLIDATED CANDIDATE & BOOKING SUMMARY CARD ────────── */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-xs border border-slate-200/90 space-y-3">
          
          {/* Header Row: Applied Position (Left) & Application Number with Copy (Right) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
            <div>
              <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                Applied Position
              </span>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0a1929] leading-snug">
                {positionTitle || <span className="text-slate-400 font-normal italic">Position title not available</span>}
              </h2>
            </div>

            {applicationNumber && (
              <div className="sm:text-right shrink-0">
                <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                  Official Application Number
                </span>
                <div className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200/90 rounded-lg px-2.5 py-1 shadow-2xs">
                  <span className="font-mono font-black text-[#0a1929] text-xs sm:text-sm tracking-wide">
                    {applicationNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyApplicationNumber(applicationNumber)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 hover:text-emerald-700 hover:bg-slate-100 px-1.5 py-0.5 rounded transition-colors cursor-pointer"
                    title="Copy Application Number"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Compact 2-Column Desktop Grid / 1-Column Mobile */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5 text-xs">
            
            {/* Candidate Name */}
            <div className="p-2.5 sm:p-3 bg-slate-50/70 rounded-xl border border-slate-100">
              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">
                Candidate Name
              </span>
              <span className="font-bold text-[#102a43] text-xs sm:text-sm flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                {candidateName}
              </span>
            </div>

            {/* Booking Status */}
            <div className="p-2.5 sm:p-3 bg-slate-50/70 rounded-xl border border-slate-100">
              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">
                Booking Status
              </span>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  Confirmed
                </span>
                <span className="text-[10px] text-slate-400 font-mono">
                  {formatTimestamp(confirmationTime)}
                </span>
              </div>
            </div>

            {/* Interview Date */}
            <div className="p-2.5 sm:p-3 bg-emerald-50/60 rounded-xl border border-emerald-200/80 shadow-2xs">
              <span className="text-[10px] font-bold uppercase text-emerald-800 block mb-0.5">
                Interview Date
              </span>
              <p className="font-bold text-emerald-950 flex items-center gap-1.5 text-xs sm:text-sm">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{formatDisplayDate(slotDate)}</span>
              </p>
            </div>

            {/* Interview Time */}
            <div className="p-2.5 sm:p-3 bg-emerald-50/60 rounded-xl border border-emerald-200/80 shadow-2xs">
              <span className="text-[10px] font-bold uppercase text-emerald-800 block mb-0.5">
                Interview Time
              </span>
              <p className="font-mono font-extrabold text-xs sm:text-sm text-emerald-950 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{formatSlotTime12h(slotTime) || slotTime || '10:00 AM'}</span>
              </p>
            </div>

            {/* Interview Mode */}
            <div className="p-2.5 sm:p-3 bg-slate-50/70 rounded-xl border border-slate-100 sm:col-span-2">
              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">
                Interview Mode
              </span>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-slate-800 flex items-center gap-1.5 text-xs sm:text-sm">
                  {slotMode === 'online' ? (
                    <Monitor className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  ) : (
                    <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  )}
                  <span>
                    {slotMode === 'online'
                      ? 'Online Video Interview'
                      : (booking.slot?.venue ? `Offline Interview (${booking.slot.venue})` : 'Offline Interview')}
                  </span>
                </p>
                {slotMode === 'online' && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
                    </span>
                    <span>LIVE VIDEO SESSION</span>
                  </span>
                )}
              </div>
            </div>

          </div>

        </div>

        {/* ── SECTION C: IMPORTANT – WHERE TO FIND YOUR INTERVIEW LINK ───── */}
        <div
          key={booking?.id || 'interview-link-section'}
          className="link-instruction-pulse rounded-2xl p-3.5 sm:p-4 space-y-2 text-xs text-blue-950 shadow-2xs border-l-4 border-l-blue-600"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-md bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                <Info className="w-3.5 h-3.5 text-white" />
              </div>
              <h3 className="font-extrabold text-blue-950 text-xs sm:text-sm uppercase tracking-wide">
                IMPORTANT – WHERE TO FIND YOUR INTERVIEW LINK
              </h3>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-100 text-blue-900 border border-blue-300 shadow-2xs shrink-0">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-500 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-600"></span>
              </span>
              <span>LIVE NOTICE</span>
            </span>
          </div>

          <div className="p-2 bg-white/95 rounded-lg border border-blue-200 inline-flex flex-wrap items-center gap-1.5 font-bold text-xs text-blue-900 shadow-2xs">
            <span className="text-slate-500 font-semibold text-[11px]">Location:</span>
            <span className="text-blue-950 bg-blue-100/80 px-2 py-0.5 rounded font-black">Application Dashboard</span>
            <span className="text-blue-500 font-black">→</span>
            <span className="text-emerald-900 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300 font-black">
              Interview Section
            </span>
          </div>

          <p className="text-[11px] sm:text-xs text-blue-900 leading-relaxed">
            On the day of your scheduled interview, log in to the Abhinav Bharat Foundation website using your registered mobile number. Open your <strong>Application Dashboard</strong> and go to the <strong>Interview Section</strong>. Your interview details and <strong>Join Interview</strong> link will be available there.
          </p>

          <div className="pt-1.5 border-t border-blue-200/70 space-y-0.5 text-[11px] text-blue-900">
            <p className="font-semibold text-blue-950">
              • The Application Dashboard is your authoritative official source for the interview link and schedule updates, even if a WhatsApp reminder is delayed or not received.
            </p>
            <p className="text-blue-800">
              • Please keep your registered mobile number active and check your Interview Section before the scheduled interview.
            </p>
          </div>
        </div>

        {/* ── SECTION D: WHATSAPP NOTIFICATION STATUS (Active Provider Status Only) ── */}
        {whatsappDisplayStatus !== 'unavailable' && (
          <div className="p-2.5 sm:p-3 bg-white border border-slate-200/90 rounded-xl flex items-start gap-2.5 text-xs text-slate-800">
            <MessageSquare className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            <div className="leading-tight">
              {whatsappDisplayStatus === 'delivered' && (
                <>
                  <p className="font-bold text-emerald-800 text-xs">WhatsApp Notification Delivered</p>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                    Confirmation has been delivered to your registered mobile number {maskedMobile}.
                  </p>
                </>
              )}
              {whatsappDisplayStatus === 'sent' && (
                <>
                  <p className="font-bold text-blue-800 text-xs">WhatsApp Notification Sent</p>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                    Confirmation has been sent to your registered mobile number {maskedMobile}. Delivery confirmation is pending.
                  </p>
                </>
              )}
              {whatsappDisplayStatus === 'pending' && (
                <>
                  <p className="font-bold text-amber-800 text-xs">WhatsApp Notification Pending</p>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                    Confirmation message is queued for delivery to your registered mobile number {maskedMobile}.
                  </p>
                </>
              )}
              {whatsappDisplayStatus === 'failed' && (
                <>
                  <p className="font-bold text-rose-800 text-xs">WhatsApp Notification Failed</p>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                    Could not send WhatsApp notification. Please check your Application Dashboard for interview updates.
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {/* ── SECTION E: CANDIDATE INSTRUCTIONS ───────────────────────────── */}
        <div className="p-3 sm:p-3.5 bg-white border border-slate-200/90 rounded-xl space-y-2 text-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Candidate Interview Instructions
          </span>
          <ul className="space-y-1.5 text-slate-600 text-[11px] sm:text-xs">
            <li className="flex items-start gap-2">
              <div className="w-4 h-4 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
                <Check className="w-2.5 h-2.5 text-emerald-700" strokeWidth={3} />
              </div>
              <span className="leading-snug">Join or report 10–15 minutes before the scheduled interview.</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="w-4 h-4 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
                <Check className="w-2.5 h-2.5 text-emerald-700" strokeWidth={3} />
              </div>
              <span className="leading-snug">Keep your identity proof and required educational documents ready.</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="w-4 h-4 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
                <Check className="w-2.5 h-2.5 text-emerald-700" strokeWidth={3} />
              </div>
              <span className="leading-snug">For online interviews, ensure a stable internet connection and a quiet environment.</span>
            </li>
          </ul>
        </div>

        {/* ── SECTION F: SCREENSHOT REMINDER ──────────────────────────────── */}
        <div className="p-2.5 sm:p-3 bg-gradient-to-r from-amber-50/90 to-amber-50/60 border border-amber-200/90 rounded-xl flex items-center gap-2.5 shadow-2xs">
          <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 shadow-2xs">
            <Camera className="w-3.5 h-3.5 text-amber-700" />
          </div>
          <div className="space-y-0.5 text-xs">
            <h4 className="font-bold text-amber-950 text-xs sm:text-[13px] leading-tight">
              Important Reminder – Save Your Confirmation
            </h4>
            <p className="text-amber-900 leading-snug text-[11px] sm:text-xs">
              Please take a screenshot of this Booking Confirmation page and keep it safely for future reference. It contains your interview date, time, and booking confirmation details.
            </p>
          </div>
        </div>

        {/* ── SECTION G: PRIMARY DASHBOARD BUTTON ──────────────────────────── */}
        <div className="space-y-2">
          {/* Primary Action Button */}
          <button
            type="button"
            onClick={handleRedirectToDashboard}
            className="w-full inline-flex items-center justify-center gap-2 h-11 sm:h-12 px-6 bg-gradient-to-r from-[#102a43] to-[#1e3a5f] hover:from-[#0a1929] hover:to-[#162e4a] text-white rounded-xl text-xs sm:text-sm font-bold transition-all shadow-sm active:scale-[0.99] cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4 text-emerald-400" />
            <span>Go to My Interview Dashboard</span>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </button>

          {/* Subtle Support Link */}
          <div className="text-center text-xs text-slate-500">
            <span>Need assistance? </span>
            <button
              type="button"
              onClick={() => setShowSupportModal(true)}
              className="text-emerald-700 hover:text-emerald-800 font-semibold underline underline-offset-2 cursor-pointer"
            >
              Contact Support
            </button>
          </div>
        </div>

        {/* ── Official Contact Support Modal ───────────────────────────────── */}
        {showSupportModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden my-auto p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 text-[#102a43]">
                  <HelpCircle className="w-5 h-5 text-emerald-600" />
                  <h3 className="font-bold text-sm sm:text-base">Official Recruitment Support</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSupportModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                If you have questions regarding your scheduled interview or need assistance, please reach out to the official recruitment helpline:
              </p>

              <div className="space-y-2.5 text-xs">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center gap-2.5">
                  <PhoneCall className="w-4 h-4 text-emerald-600" />
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Helpline Number</span>
                    <a href="tel:+919075510234" className="font-bold text-slate-900 hover:text-emerald-700">
                      +91 9075510234
                    </a>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center gap-2.5">
                  <Mail className="w-4 h-4 text-emerald-600" />
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Email Support</span>
                    <a href="mailto:info@abhinavbharatfoundation.org" className="font-bold text-slate-900 hover:text-emerald-700">
                      info@abhinavbharatfoundation.org
                    </a>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
