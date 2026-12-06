import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  AlertCircle,
  Clock,
  Loader2,
  Monitor,
  MapPin,
  X,
  Sun,
  Sunrise,
  Sunset,
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Sparkles,
  CalendarDays,
  Grid,
  CheckCircle2,
} from 'lucide-react';
import type { RmsJobPosting, RmsInterviewSlot, RmsInterviewBooking, RmsApplication } from '../../lib/types';
import { useCandidateAuth } from '../../lib/CandidateAuthContext';
import {
  getMyInterviewBooking,
  listAvailableSlots,
  listAvailableSlotsForApplication,
  bookApplicationToSlot,
  getMyPayments,
  resolveCandidateApplication,
  getCandidatePaymentAuthHeaders,
} from '../../lib/api';
import {
  filterEligibleInterviewSlotsForApplication,
  formatISTCalendarDateLabel,
  getEarliestEligibleInterviewDateIST,
  toISTCalendarDateString,
} from '../../lib/interviewBookingEligibility';
import { isInterviewBookingUnlockedForApplication } from '../../lib/recruitmentLifecycle';
import { buildCandidateConfirmationJourney } from '../../lib/confirmationJourney';
import ConfirmationJourneySection from '../../components/ConfirmationJourneySection';
import ConfirmedInterviewCard from '../../components/ConfirmedInterviewCard';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';

function formatSlotTime12h(timeStr: string): string {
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

function formatDatePillParts(dateStr: string): { weekday: string; dayNum: string; monthStr: string; fullDateDisplay: string } {
  if (!dateStr) return { weekday: '', dayNum: '', monthStr: '', fullDateDisplay: '' };
  const parts = dateStr.split('T')[0].split('-');
  const d = parts.length === 3
    ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
    : new Date(dateStr);

  return {
    weekday: d.toLocaleDateString('en-IN', { weekday: 'short' }),
    dayNum: String(d.getDate()),
    monthStr: d.toLocaleDateString('en-IN', { month: 'short' }),
    fullDateDisplay: d.toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }),
  };
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && (window as any).Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export interface Step4ConfirmationProps {
  applicationNumber: string;
  applicationId: string;
  submittedAt: string | null;
  status?: string | null;
  applicationFeeAmount?: number;
  job: RmsJobPosting;
  projectName?: string | null;
  masterProfile?: any;
  jobSpecific?: any;
}

export default function Step4Confirmation({
  applicationNumber,
  applicationId,
  submittedAt,
  status,
  applicationFeeAmount = 0,
  job,
  projectName,
}: Step4ConfirmationProps) {
  const navigate = useNavigate();
  const { profile, verifiedMobile } = useCandidateAuth();

  const isValidUuid = (val?: string | null): boolean =>
    Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));

  // Authoritative Application Binding (strictly rejects synthetic/random fallbacks)
  const [activeAppId, setActiveAppId] = useState<string>(() => {
    return isValidUuid(applicationId) ? applicationId.trim() : '';
  });
  const [activeAppNumber, setActiveAppNumber] = useState<string>(applicationNumber || '');

  const isFreeJob = applicationFeeAmount === 0;

  // Status & Verification States
  const [currentStatus, setCurrentStatus] = useState<string>(
    status || (isFreeJob ? 'submitted' : 'payment_pending')
  );

  const [isPaymentVerified, setIsPaymentVerified] = useState<boolean>(
    isFreeJob ||
    currentStatus === 'payment_successful' ||
    currentStatus === 'interview_scheduled' ||
    currentStatus === 'interview_slot_pending'
  );

  const [paymentProcessing, setPaymentProcessing] = useState<boolean>(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [resolvedAppRecord, setResolvedAppRecord] = useState<Partial<RmsApplication> | null>(null);
  const [latestFeePayment, setLatestFeePayment] = useState<any>(null);

  // Interview Booking States (declared before memoized journey calculation)
  const [interviewBooking, setInterviewBooking] = useState<(RmsInterviewBooking & { slot?: RmsInterviewSlot }) | null>(null);
  const [, setBookingLoading] = useState<boolean>(true);

  const authoritativeAppPayload = useMemo<Partial<RmsApplication>>(
    () =>
      resolvedAppRecord || {
        status: currentStatus as RmsApplication['status'],
        effective_workflow_mode: job?.interview_workflow_mode || 'hr_screening',
        screening_status:
          job?.interview_workflow_mode === 'direct_interview' ? 'not_required' : 'pending_review',
        interview_invitation_status: 'not_sent',
      },
    [resolvedAppRecord, currentStatus, job?.interview_workflow_mode]
  );

  const bookingGate = useMemo(
    () => isInterviewBookingUnlockedForApplication(authoritativeAppPayload, job, 'hr_screening'),
    [authoritativeAppPayload, job]
  );

  const confirmationJourney = useMemo(
    () =>
      buildCandidateConfirmationJourney({
        application: authoritativeAppPayload,
        job: {
          ...job,
          application_fee_amount: applicationFeeAmount,
        },
        isPaymentVerified,
        latestFeePayment,
        interviewBooking,
      }),
    [authoritativeAppPayload, job, applicationFeeAmount, isPaymentVerified, latestFeePayment, interviewBooking]
  );

  const [showSlotPicker, setShowSlotPicker] = useState<boolean>(false);
  const [availableSlots, setAvailableSlots] = useState<RmsInterviewSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState<boolean>(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [pendingConfirmationSlot, setPendingConfirmationSlot] = useState<RmsInterviewSlot | null>(null);
  const [slotBookingProcessing, setSlotBookingProcessing] = useState<boolean>(false);
  const [slotBookingError, setSlotBookingError] = useState<string | null>(null);
  const [authoritativeSubmittedAt, setAuthoritativeSubmittedAt] = useState<string | null>(submittedAt || null);

  // ── Enhancement States: Filter, Full Calendar & Month View ─────────────────
  const [timeFilter, setTimeFilter] = useState<'all' | 'morning' | 'afternoon' | 'evening'>('all');
  const [dateViewMode, setDateViewMode] = useState<'strip' | 'calendar'>('strip');
  const [calendarViewMonth, setCalendarViewMonth] = useState<Date>(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });

  // ── Authoritative Hydration: Verified Payments & Scheduled Bookings ──────────
  const refreshApplicationState = useCallback(async () => {
    let currentAppId = activeAppId;
    const cleanMobile = (
      verifiedMobile ||
      profile?.mobile ||
      (typeof window !== 'undefined' ? sessionStorage.getItem('maha_candidate_verified_mobile') || localStorage.getItem('maha_candidate_verified_mobile') : '') ||
      ''
    ).replace(/\D/g, '').slice(-10);

    // Always hydrate authoritative workflow/screening/invitation fields from PostgreSQL when job + mobile are available
    if (job?.id && cleanMobile) {
      try {
        const resolved = await resolveCandidateApplication(job.id, cleanMobile);
        if (resolved.data && resolved.data.status !== 'draft') {
          setResolvedAppRecord(resolved.data);
          if (!isValidUuid(currentAppId) && isValidUuid(resolved.data.id)) {
            currentAppId = resolved.data.id;
            setActiveAppId(resolved.data.id);
          }
          if (resolved.data.application_number) {
            setActiveAppNumber(resolved.data.application_number);
          }
          if (resolved.data.status) {
            setCurrentStatus(resolved.data.status);
          }
          if (resolved.data.submitted_at) {
            setAuthoritativeSubmittedAt(resolved.data.submitted_at);
          }
        }
      } catch {}
    }

    if (!isValidUuid(currentAppId)) return;

    try {
      // 1. Check existing interview booking for this specific application
      const bookingRes = await getMyInterviewBooking(currentAppId);
      if (bookingRes.data) {
        setInterviewBooking(bookingRes.data);
      } else if (!authoritativeSubmittedAt && job?.id && cleanMobile) {
        try {
          const resolved = await resolveCandidateApplication(job.id, cleanMobile);
          if (resolved.data?.submitted_at) {
            setAuthoritativeSubmittedAt(resolved.data.submitted_at);
          }
        } catch {}
      }
    } catch {
      // Graceful fallback
    } finally {
      setBookingLoading(false);
    }

    // 2. Check verified payment status if paid position
    if (!isFreeJob && profile?.id) {
      try {
        const payRes = await getMyPayments(profile.id);
        const payments = payRes.data || [];
        const appPayments = payments.filter(
          p => (p.application_id === currentAppId || (p.application as any)?.id === currentAppId) && (!p.payment_type || p.payment_type === 'application_fee')
        );
        const appPayment = appPayments.find(p => p.status === 'success' || p.status === 'waived') || appPayments[0];
        if (appPayment) {
          setLatestFeePayment(appPayment);
        }
        if (appPayment && (appPayment.status === 'success' || appPayment.status === 'waived')) {
          setIsPaymentVerified(true);
          setCurrentStatus('payment_successful');
          setResolvedAppRecord(prev => (prev ? { ...prev, status: 'payment_successful' } : prev));
        }
      } catch {
        // Graceful fallback
      }
    }
  }, [activeAppId, isFreeJob, job?.id, profile?.id, profile?.mobile, verifiedMobile]);

  useEffect(() => {
    refreshApplicationState();
  }, [refreshApplicationState]);

  // ── Formatted Submission Date & Time ────────────────────────────────────────
  const effectiveSubmittedAt = authoritativeSubmittedAt || submittedAt;
  const formattedTimestamp = effectiveSubmittedAt
    ? new Date(effectiveSubmittedAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
    : new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

  // ── Razorpay Payment Gateway Integration ────────────────────────────────────
  const handleProceedToPayment = async () => {
    if (paymentProcessing) return;
    setPaymentProcessing(true);
    setPaymentError(null);

    try {
      const authHeaders = await getCandidatePaymentAuthHeaders();
      if (!authHeaders.Authorization) {
        throw new Error('Authentication session expired. Please sign in again to complete online payment.');
      }

      // 1. Create order on authoritative NestJS backend
      const res = await fetch(`${API_BASE_URL}/api/v1/integration/rms/payment/orders`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          applicationId,
          candidateId: profile?.id,
          customerName: profile?.full_name || '',
          customerPhone: profile?.mobile || '',
          customerEmail: profile?.email || '',
          paymentType: 'application_fee',
        }),
      });

      const orderData = await res.json().catch(() => ({}));

      if (!res.ok || !orderData.orderId) {
        throw new Error(orderData.message || 'Payment gateway service is currently unavailable. You may retry here or from Candidate Dashboard.');
      }

      // 2. Load Razorpay Checkout SDK
      const sdkReady = await loadRazorpayScript();
      if (!sdkReady) {
        throw new Error('Could not load payment checkout script. Please check your internet connection and try again.');
      }

      // 3. Launch Checkout Modal
      const rzpOptions = {
        key: orderData.keyId,
        amount: Math.round(orderData.amount * 100),
        currency: orderData.currency || 'INR',
        name: 'MAHA-AGRI Recruitment Platform',
        description: `Application Fee - ${job.title}`,
        order_id: orderData.orderId,
        prefill: {
          name: profile?.full_name || '',
          contact: profile?.mobile || '',
          email: profile?.email || '',
        },
        theme: { color: '#16a34a' },
        handler: async (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          setPaymentProcessing(true);
          try {
            // Authoritative server-side signature verification
            const freshAuthHeaders = await getCandidatePaymentAuthHeaders();
            const verifyRes = await fetch(`${API_BASE_URL}/api/v1/integration/rms/payment/verify`, {
              method: 'POST',
              headers: freshAuthHeaders,
              body: JSON.stringify({
                applicationId,
                candidateId: profile?.id,
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
                paymentType: 'application_fee',
              }),
            });

            const verifyData = await verifyRes.json().catch(() => ({}));

            if (verifyRes.ok && verifyData.success) {
              setIsPaymentVerified(true);
              setCurrentStatus('payment_successful');
              setPaymentError(null);
              await refreshApplicationState();
            } else {
              setPaymentError(verifyData.message || 'Payment signature verification failed. Please contact support.');
            }
          } catch (verifyErr: any) {
            setPaymentError(`Network verification error: ${verifyErr.message}`);
          } finally {
            setPaymentProcessing(false);
          }
        },
        modal: {
          ondismiss: () => {
            setPaymentProcessing(false);
          },
        },
      };

      const rzp = new (window as any).Razorpay(rzpOptions);
      rzp.on('payment.failed', (failResp: any) => {
        setPaymentProcessing(false);
        setPaymentError(`Payment failed: ${failResp.error?.description || 'Transaction declined by bank.'}`);
      });

      rzp.open();
    } catch (err: any) {
      setPaymentProcessing(false);
      setPaymentError(err.message || 'Could not initiate payment. Please try again or proceed to Payments from Dashboard.');
    }
  };

  // ── Online Interview Slot Booking Flow ──────────────────────────────────────
  const handleOpenSlotPicker = async () => {
    if (!bookingGate.unlocked || (!isFreeJob && !isPaymentVerified)) {
      setSlotBookingError(
        bookingGate.reason ||
          'Interview slot booking is currently locked until HR screening and official invitation delivery complete.'
      );
      return;
    }
    setShowSlotPicker(true);
    setSlotsLoading(true);
    setSlotBookingError(null);
    try {
      let targetAppId = activeAppId;
      let effectiveSubmittedAt = authoritativeSubmittedAt;
      const cleanMobile = (
        verifiedMobile ||
        profile?.mobile ||
        (typeof window !== 'undefined' ? sessionStorage.getItem('maha_candidate_verified_mobile') || localStorage.getItem('maha_candidate_verified_mobile') : '') ||
        ''
      ).replace(/\D/g, '').slice(-10);

      if ((!isValidUuid(targetAppId) || !effectiveSubmittedAt) && job?.id && cleanMobile) {
        try {
          const resolved = await resolveCandidateApplication(job.id, cleanMobile);
          if (resolved.data?.id && isValidUuid(resolved.data.id)) {
            targetAppId = resolved.data.id;
            setActiveAppId(resolved.data.id);
          }
          if (resolved.data?.submitted_at) {
            effectiveSubmittedAt = resolved.data.submitted_at;
            setAuthoritativeSubmittedAt(resolved.data.submitted_at);
          }
        } catch {}
      }

      const res = isValidUuid(targetAppId)
        ? await listAvailableSlotsForApplication(job.id, targetAppId, effectiveSubmittedAt)
        : await listAvailableSlots(job.id);
      if (res.error) {
        setSlotBookingError('Unable to load available slots. Please try again.');
      } else {
        const dbSubmissionRef = (res as any).submissionDateIST || effectiveSubmittedAt;
        if ((res as any).submissionDateIST && !authoritativeSubmittedAt) {
          setAuthoritativeSubmittedAt((res as any).submissionDateIST);
        }
        const slots = filterEligibleInterviewSlotsForApplication(res.data || [], {
          submittedAt: dbSubmissionRef,
          jobPostingId: job.id,
        });
        setAvailableSlots(slots);
        if (slots.length > 0) {
          const sorted = [...slots].sort((a, b) => new Date(a.slot_date).getTime() - new Date(b.slot_date).getTime());
          const firstDate = String(sorted[0].slot_date).split('T')[0];
          setSelectedDate(firstDate);
          setSelectedSlotId(null);
        } else {
          setSelectedDate(null);
          setSelectedSlotId(null);
        }
      }
    } catch {
      setSlotBookingError('Failed to load interview slots. Please check your connection.');
    } finally {
      setSlotsLoading(false);
    }
  };

  const submissionDateIST = useMemo(
    () => toISTCalendarDateString(authoritativeSubmittedAt),
    [authoritativeSubmittedAt],
  );
  const earliestEligibleDateIST = useMemo(
    () => getEarliestEligibleInterviewDateIST(authoritativeSubmittedAt),
    [authoritativeSubmittedAt],
  );
  const eligibleAvailableSlots = useMemo(
    () =>
      filterEligibleInterviewSlotsForApplication(availableSlots, {
        submittedAt: authoritativeSubmittedAt,
        jobPostingId: job?.id,
      }),
    [availableSlots, authoritativeSubmittedAt, job?.id],
  );

  // ── Two-Tier Slot Grouping: Dates & Morning/Afternoon Sessions ─────────────
  const dateSlotGroups = useMemo(() => {
    const map = new Map<string, RmsInterviewSlot[]>();
    eligibleAvailableSlots.forEach(slot => {
      const dKey = String(slot.slot_date).split('T')[0];
      if (!map.has(dKey)) map.set(dKey, []);
      map.get(dKey)!.push(slot);
    });

    const sortedDates = Array.from(map.keys()).sort(
      (a, b) => new Date(a).getTime() - new Date(b).getTime()
    );

    return sortedDates.map(dStr => {
      const daySlots = map.get(dStr)!;
      daySlots.sort((a, b) => (a.slot_time || '').localeCompare(b.slot_time || ''));
      const availableSeats = daySlots.reduce(
        (sum, s) => sum + Math.max(0, (s.capacity || 1) - (s.booked_count || 0)),
        0
      );
      return {
        dateStr: dStr,
        slots: daySlots,
        count: daySlots.length,
        availableSeats,
      };
    });
  }, [eligibleAvailableSlots]);

  // Overall Availability Metrics
  const totalAvailableSeats = useMemo(() => {
    return eligibleAvailableSlots.reduce(
      (sum, s) => sum + Math.max(0, (s.capacity || 1) - (s.booked_count || 0)),
      0
    );
  }, [eligibleAvailableSlots]);

  // Keep selectedDate valid if dateSlotGroups updates
  useEffect(() => {
    if (dateSlotGroups.length > 0) {
      if (!selectedDate || !dateSlotGroups.some(g => g.dateStr === selectedDate)) {
        setSelectedDate(dateSlotGroups[0].dateStr);
      }
    } else {
      setSelectedDate(null);
    }
  }, [dateSlotGroups, selectedDate]);

  const activeGroupSlots = useMemo(() => {
    if (!selectedDate) return [];
    const group = dateSlotGroups.find(g => g.dateStr === selectedDate);
    return group ? group.slots : [];
  }, [dateSlotGroups, selectedDate]);

  const { morningSlots, afternoonSlots, eveningSlots } = useMemo(() => {
    const morning: RmsInterviewSlot[] = [];
    const afternoon: RmsInterviewSlot[] = [];
    const evening: RmsInterviewSlot[] = [];

    activeGroupSlots.forEach(slot => {
      const timeStr = slot.slot_time || '';
      const hour = parseInt(timeStr.split(':')[0] || '0', 10);
      if (hour < 12) {
        morning.push(slot);
      } else if (hour < 17) {
        afternoon.push(slot);
      } else {
        evening.push(slot);
      }
    });
    return { morningSlots: morning, afternoonSlots: afternoon, eveningSlots: evening };
  }, [activeGroupSlots]);

  const filteredSlots = useMemo(() => {
    if (timeFilter === 'morning') return morningSlots;
    if (timeFilter === 'afternoon') return afternoonSlots;
    if (timeFilter === 'evening') return eveningSlots;
    return activeGroupSlots;
  }, [timeFilter, morningSlots, afternoonSlots, eveningSlots, activeGroupSlots]);

  const activeSelectedSlot = useMemo(() => {
    if (!selectedSlotId) return null;
    return eligibleAvailableSlots.find(s => s.id === selectedSlotId) || null;
  }, [eligibleAvailableSlots, selectedSlotId]);

  // ── Smart Suggested Slot: First genuinely available slot for selected date ─
  // Note: Only highlighted as a suggestion with pulse animation. Never auto-selected as final.
  const suggestedSlot = useMemo(() => {
    if (!filteredSlots || filteredSlots.length === 0) return null;
    return (
      filteredSlots.find(s => {
        const isOpen = s.status === 'open' || s.status === 'available' || !s.status;
        const remainingSeats = Math.max(0, (s.capacity || 1) - (s.booked_count || 0));
        return isOpen && remainingSeats > 0;
      }) || null
    );
  }, [filteredSlots]);

  // Candidate-Driven Slot Selection: Clicking any slot opens the confirmation popup
  const handleSlotClick = (slot: RmsInterviewSlot) => {
    const remainingSeats = Math.max(0, (slot.capacity || 1) - (slot.booked_count || 0));
    const isUnavailable =
      slot.status === 'full' ||
      slot.status === 'cancelled' ||
      slot.status === 'blocked' ||
      remainingSeats <= 0;
    if (isUnavailable) return;

    setSelectedSlotId(slot.id);
    setSlotBookingError(null);
    setPendingConfirmationSlot(slot);
  };

  // ── Full Calendar Month View Matrix ─────────────────────────────────────────
  const calendarMonthLabel = calendarViewMonth.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  const calendarGrid = useMemo(() => {
    const year = calendarViewMonth.getFullYear();
    const month = calendarViewMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const totalDays = lastDay.getDate();

    // Monday-based indexing: Mon=0 .. Sun=6
    let startDayOfWeek = firstDay.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const days: ({ dateStr: string; dayNum: number; availableSeats: number; hasSlots: boolean } | null)[] = [];
    for (let i = 0; i < startDayOfWeek; i++) {
      days.push(null);
    }

    const groupMap = new Map(dateSlotGroups.map(g => [g.dateStr, g.availableSeats]));

    for (let d = 1; d <= totalDays; d++) {
      const dObj = new Date(year, month, d);
      const yyyy = dObj.getFullYear();
      const mm = String(dObj.getMonth() + 1).padStart(2, '0');
      const dd = String(dObj.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}-${mm}-${dd}`;
      const isBeforeEligibleDate = Boolean(submissionDateIST && dateStr <= submissionDateIST);
      const seats = isBeforeEligibleDate ? undefined : groupMap.get(dateStr);
      days.push({
        dateStr,
        dayNum: d,
        availableSeats: seats ?? 0,
        hasSlots: seats !== undefined,
      });
    }

    return days;
  }, [calendarViewMonth, dateSlotGroups, submissionDateIST]);

  const handlePrevMonth = () => {
    setCalendarViewMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCalendarViewMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  // ── Concurrency-Safe Booking with Real-Time Race Protection ────────────────
  const handleConfirmSlotBooking = async (explicitSlotId?: string) => {
    const slotIdToBook =
      (typeof explicitSlotId === 'string' && explicitSlotId.trim())
        ? explicitSlotId.trim()
        : (pendingConfirmationSlot?.id || selectedSlotId);

    if (!slotIdToBook || slotBookingProcessing) return;

    if (!bookingGate.unlocked || (!isFreeJob && !isPaymentVerified)) {
      setSlotBookingError(
        bookingGate.reason ||
          'Interview slot booking is locked until HR screening and official WhatsApp invitation delivery complete.'
      );
      return;
    }

    let targetAppId = activeAppId;
    const cleanMobile = (
      verifiedMobile ||
      profile?.mobile ||
      (typeof window !== 'undefined' ? sessionStorage.getItem('maha_candidate_verified_mobile') || localStorage.getItem('maha_candidate_verified_mobile') : '') ||
      ''
    ).replace(/\D/g, '').slice(-10);

    // Attempt authoritative database resolution if current ID is not a valid canonical UUID
    if (!isValidUuid(targetAppId) && job?.id && cleanMobile) {
      try {
        const resolved = await resolveCandidateApplication(job.id, cleanMobile);
        if (resolved.data?.id && isValidUuid(resolved.data.id)) {
          targetAppId = resolved.data.id;
          setActiveAppId(resolved.data.id);
          if (resolved.data.application_number) {
            setActiveAppNumber(resolved.data.application_number);
          }
        }
      } catch {}
    }

    if (!isValidUuid(targetAppId)) {
      setSlotBookingError('Application record could not be verified. Please refresh the page and try again.');
      return;
    }

    // Preserve selected slot ID throughout the request
    setSelectedSlotId(slotIdToBook);
    setSlotBookingProcessing(true);
    setSlotBookingError(null);

    try {
      const selectedSlotId = slotIdToBook;
      const applicationId = targetAppId;
      const { data, error } = await bookApplicationToSlot(applicationId, selectedSlotId);

      if (error || !data) {
        const errMsg = (error as any)?.message || 'Failed to book slot. Please select another slot.';
        const isRace =
          (error as any)?.code === 'SLOT_FULL' ||
          (error as any)?.code === 'SAME_DAY_BOOKING_NOT_ALLOWED' ||
          errMsg.toLowerCase().includes('full') ||
          errMsg.toLowerCase().includes('already booked') ||
          errMsg.toLowerCase().includes('capacity');

        const formattedErr =
          (error as any)?.code === 'SAME_DAY_BOOKING_NOT_ALLOWED'
            ? errMsg
            : isRace
            ? 'This slot was just booked by another applicant. We have refreshed the live slot list for you. Please choose another available slot.'
            : errMsg;

        setSlotBookingError(formattedErr);

        if (isRace) {
          setSelectedSlotId(null);
          setPendingConfirmationSlot(null);
          try {
            const fresh = isValidUuid(applicationId)
              ? await listAvailableSlotsForApplication(job.id, applicationId, authoritativeSubmittedAt)
              : await listAvailableSlots(job.id);
            if (fresh.data) {
              setAvailableSlots(
                filterEligibleInterviewSlotsForApplication(fresh.data, {
                  submittedAt: (fresh as any).submissionDateIST || authoritativeSubmittedAt,
                  jobPostingId: job.id,
                }),
              );
            }
          } catch {}
        }
        return;
      }

      // Successful Booking:
      setInterviewBooking(data);
      setPendingConfirmationSlot(null);
      setShowSlotPicker(false);
      setCurrentStatus('interview_scheduled');

      if (data?.id) {
        navigate(`/careers/interview/confirmation/${data.id}`, { state: { booking: data } });
      } else {
        const fallbackBooking = (await getMyInterviewBooking(applicationId)).data;
        if (fallbackBooking?.id) {
          navigate(`/careers/interview/confirmation/${fallbackBooking.id}`, { state: { booking: fallbackBooking } });
        } else {
          await refreshApplicationState();
        }
      }
    } catch (err: any) {
      setSlotBookingError(err.message || 'An unexpected error occurred while booking.');
    } finally {
      setSlotBookingProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <ConfirmationJourneySection
        applicationNumber={activeAppNumber || applicationNumber || 'PENDING'}
        jobTitle={job.title}
        projectName={projectName}
        formattedTimestamp={formattedTimestamp}
        journey={confirmationJourney}
        feeAmount={applicationFeeAmount}
        paymentProcessing={paymentProcessing}
        paymentError={paymentError}
        slotBookingError={slotBookingError}
        onProceedToPayment={handleProceedToPayment}
        onBookSlot={handleOpenSlotPicker}
        onGoToDashboard={() => navigate('/candidate/dashboard')}
        onViewApplications={() => navigate('/candidate/applications')}
        bookedDetailsSlot={
          interviewBooking ? (
            <ConfirmedInterviewCard
              booking={interviewBooking}
              jobTitle={job.title}
              applicationNumber={activeAppNumber || applicationNumber || 'PENDING'}
            />
          ) : undefined
        }
      />

      {/* ── 5. INTERVIEW SLOT PICKER MODAL (Premium Smart Hybrid 2-Tier Picker) ── */}
      {showSlotPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[92vh] max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto">
            
            {/* Modal Header (Fixed Non-scrolling) */}
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-white">
              <div className="flex items-center gap-2.5 text-[#102a43]">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center border border-emerald-100">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold uppercase tracking-wider text-[#102a43]">
                    Available Interview Slots
                  </h3>
                  <p className="text-[11px] text-[#627d98]">
                    Select your preferred date, session time, and confirm your booking
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSlotPicker(false)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {slotsLoading ? (
              <div className="flex-1 p-8 text-center text-xs text-slate-500 space-y-2 flex flex-col items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-emerald-600 mx-auto" />
                <p className="font-semibold text-slate-800 text-sm">Checking available interview slots...</p>
                <p className="text-[11px] text-slate-400">Loading open schedules from the recruitment pool</p>
              </div>
            ) : eligibleAvailableSlots.length === 0 ? (
              <div className="flex-1 p-8 text-center space-y-3 flex flex-col items-center justify-center">
                <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <Calendar className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-bold text-[#102a43]">No Eligible Interview Slots Available</p>
                  <p className="text-xs text-[#627d98] leading-relaxed max-w-sm mx-auto">
                    Interviews can be booked from the day after your application submission date
                    {earliestEligibleDateIST ? ` (${formatISTCalendarDateLabel(earliestEligibleDateIST)} IST onwards)` : ''},
                    {' '}subject to slot availability. Please check again later or contact support if no future dates are open yet.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSlotPicker(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Close &amp; Return
                </button>
              </div>
            ) : (
              <>
                {/* Scrollable Form Body */}
                <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 p-4 sm:p-5 space-y-4">

                {/* ── METRICS BANNER: Your Interview Availability ───────────── */}
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 grid grid-cols-3 gap-2 text-center">
                  <div className="border-r border-slate-200/80 pr-2">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">
                      Available Dates
                    </span>
                    <span className="text-base sm:text-lg font-extrabold text-[#102a43]">
                      {dateSlotGroups.length}
                    </span>
                  </div>
                  <div className="border-r border-slate-200/80 pr-2">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">
                      Earliest Available
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-emerald-700 truncate block mt-0.5">
                      {dateSlotGroups.length > 0 ? formatDatePillParts(dateSlotGroups[0].dateStr).dayNum + ' ' + formatDatePillParts(dateSlotGroups[0].dateStr).monthStr : 'None'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pl-1">
                    <div className="text-center w-full">
                      <span className="text-[10px] font-bold uppercase text-slate-500 block">
                        Total Open Slots
                      </span>
                      <span className="text-base sm:text-lg font-extrabold text-emerald-600">
                        {totalAvailableSeats}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenSlotPicker()}
                      title="Refresh live slot availability"
                      className="p-1.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* ── 1. SELECT INTERVIEW DATE (Strip vs Full Calendar) ──────── */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-[#102a43] uppercase tracking-wider flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                        1. Select Interview Date
                      </span>
                      {selectedDate && (
                        <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          {formatDatePillParts(selectedDate).fullDateDisplay}
                        </span>
                      )}
                    </div>

                    {/* View Switcher: Strip vs Calendar */}
                    <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setDateViewMode('strip')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                          dateViewMode === 'strip'
                            ? 'bg-white text-emerald-800 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Grid className="w-3 h-3" />
                        <span>Strip View</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDateViewMode('calendar')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                          dateViewMode === 'calendar'
                            ? 'bg-white text-emerald-800 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <CalendarDays className="w-3 h-3" />
                        <span>Full Calendar</span>
                      </button>
                    </div>
                  </div>

                  {dateViewMode === 'strip' ? (
                    /* ── Horizontal Date Strip ── */
                    <div className="flex items-center gap-2 overflow-x-auto pb-2 pt-1 scroll-smooth">
                      {dateSlotGroups.map(group => {
                        const isDateSelected = selectedDate === group.dateStr;
                        const { weekday, dayNum, monthStr } = formatDatePillParts(group.dateStr);

                        return (
                          <button
                            key={group.dateStr}
                            type="button"
                            onClick={() => {
                              setSelectedDate(group.dateStr);
                              setSelectedSlotId(null);
                              setPendingConfirmationSlot(null);
                              setSlotBookingError(null);
                            }}
                            className={`shrink-0 flex flex-col items-center justify-center min-w-[90px] px-3.5 py-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                              isDateSelected
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-md ring-2 ring-emerald-500/30'
                                : 'bg-slate-50 hover:bg-slate-100 hover:border-slate-300 border-slate-200 text-slate-700'
                            }`}
                          >
                            <span className={`text-[10px] font-bold uppercase tracking-wider ${isDateSelected ? 'text-emerald-100' : 'text-slate-500'}`}>
                              {weekday}
                            </span>
                            <span className="text-sm sm:text-base font-extrabold leading-tight my-0.5">
                              {dayNum} {monthStr}
                            </span>
                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full mt-0.5 ${
                              isDateSelected ? 'bg-emerald-700 text-emerald-100' : 'bg-slate-200/80 text-slate-600'
                            }`}>
                              {group.availableSeats} Slots
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    /* ── Full Calendar Month View ── */
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2 animate-in fade-in">
                      <div className="flex items-center justify-between pb-1 flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-800">
                            {calendarMonthLabel}
                          </span>
                          {/* If viewing different month, offer quick return */}
                          {selectedDate && !calendarMonthLabel.includes(formatDatePillParts(selectedDate).monthStr) && (
                            <button
                              type="button"
                              onClick={() => {
                                const parts = selectedDate.split('T')[0].split('-');
                                if (parts.length === 3) {
                                  setCalendarViewMonth(new Date(Number(parts[0]), Number(parts[1]) - 1, 1));
                                }
                              }}
                              className="text-[10px] text-emerald-700 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              (Go to selected: {formatDatePillParts(selectedDate).dayNum} {formatDatePillParts(selectedDate).monthStr})
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={handlePrevMonth}
                            className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                            aria-label="Previous Month"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={handleNextMonth}
                            className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                            aria-label="Next Month"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-7 gap-1 text-center">
                        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => (
                          <div key={day} className="text-[10px] font-bold text-slate-400 uppercase py-0.5">
                            {day}
                          </div>
                        ))}
                        {calendarGrid.map((cell, idx) => {
                          if (!cell) {
                            return <div key={`empty-${idx}`} className="h-10 rounded-lg bg-slate-100/40" />;
                          }
                          const isSelected = selectedDate === cell.dateStr;
                          const hasOpen = cell.hasSlots && cell.availableSeats > 0;

                          return (
                            <button
                              key={cell.dateStr}
                              type="button"
                              disabled={!hasOpen}
                              onClick={() => {
                                setSelectedDate(cell.dateStr);
                                setSelectedSlotId(null);
                                setPendingConfirmationSlot(null);
                                setSlotBookingError(null);
                              }}
                              className={`h-11 rounded-lg border p-1 flex flex-col items-center justify-between transition-all ${
                                isSelected
                                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs ring-2 ring-emerald-500/40'
                                  : hasOpen
                                  ? 'bg-white hover:bg-emerald-50 hover:border-emerald-300 border-slate-200 text-slate-800 cursor-pointer'
                                  : 'bg-slate-100/50 border-slate-100 text-slate-300 cursor-not-allowed'
                              }`}
                            >
                              <span className="text-[11px] font-bold leading-none">{cell.dayNum}</span>
                              {hasOpen && (
                                <span className={`text-[8px] font-extrabold px-1 rounded ${
                                  isSelected ? 'bg-emerald-700 text-emerald-100' : 'bg-emerald-100 text-emerald-800'
                                }`}>
                                  {cell.availableSeats}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* ── 2. PREFERRED TIME FILTERS & TIME SLOTS GRID ──────────── */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-[#102a43] uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-emerald-600" />
                      2. Select Time Slot
                    </span>
                    {selectedDate && (
                      <span className="text-[11px] font-semibold text-emerald-900 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                        {formatDatePillParts(selectedDate).fullDateDisplay}
                      </span>
                    )}
                  </div>

                  {/* Preferred Time Filter Tabs */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTimeFilter('all')}
                      className={`px-3 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                        timeFilter === 'all'
                          ? 'bg-[#102a43] text-white border-[#102a43]'
                          : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'
                      }`}
                    >
                      All ({activeGroupSlots.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTimeFilter('morning')}
                      className={`px-3 py-1 rounded-lg font-bold border flex items-center gap-1 transition-colors cursor-pointer ${
                        timeFilter === 'morning'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'
                      }`}
                    >
                      <Sunrise className="w-3.5 h-3.5" />
                      <span>Morning ({morningSlots.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTimeFilter('afternoon')}
                      className={`px-3 py-1 rounded-lg font-bold border flex items-center gap-1 transition-colors cursor-pointer ${
                        timeFilter === 'afternoon'
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" />
                      <span>Afternoon ({afternoonSlots.length})</span>
                    </button>
                    {eveningSlots.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTimeFilter('evening')}
                        className={`px-3 py-1 rounded-lg font-bold border flex items-center gap-1 transition-colors cursor-pointer ${
                          timeFilter === 'evening'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'
                        }`}
                      >
                        <Sunset className="w-3.5 h-3.5" />
                        <span>Evening ({eveningSlots.length})</span>
                      </button>
                    )}
                  </div>

                  {/* Time Slots Grid with Explicit Selection UI */}
                  <div className="space-y-2">
                    {filteredSlots.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-500 bg-slate-50/60 rounded-xl border border-dashed border-slate-200">
                        No available slots for this date. Please select another date from the calendar.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {filteredSlots.map(slot => {
                          const isSelected = selectedSlotId === slot.id;
                          const isOnline = slot.mode === 'online';
                          const remainingSeats = Math.max(0, (slot.capacity || 1) - (slot.booked_count || 0));
                          const isOpen = slot.status === 'open' || slot.status === 'available' || !slot.status;
                          const isAvailable = isOpen && remainingSeats > 0;
                          const isSuggested = suggestedSlot?.id === slot.id && !isSelected && isAvailable;

                          return (
                            <button
                              key={slot.id}
                              type="button"
                              disabled={!isAvailable}
                              onClick={() => handleSlotClick(slot)}
                              className={`p-3 rounded-xl border text-xs font-semibold flex flex-col justify-between transition-all ${
                                isSelected
                                  ? 'bg-emerald-700 border-emerald-800 text-white shadow-md ring-2 ring-emerald-500/40 scale-[1.01]'
                                  : isSuggested
                                  ? 'bg-amber-50/80 border-amber-400 hover:border-amber-500 hover:bg-amber-100/70 text-slate-900 shadow-xs ring-2 ring-amber-300/60 cursor-pointer motion-safe:animate-pulse motion-reduce:animate-none'
                                  : isAvailable
                                  ? 'bg-white hover:bg-emerald-50/60 hover:border-emerald-300 border-slate-200 text-slate-800 cursor-pointer'
                                  : 'bg-slate-100/70 border-slate-200 text-slate-400 opacity-60 cursor-not-allowed'
                              }`}
                            >
                              <div className="flex items-center justify-between w-full mb-1">
                                <span className="font-mono font-extrabold text-sm">
                                  {formatSlotTime12h(slot.slot_time)}
                                </span>
                                <span className="flex items-center gap-1 text-[10px]">
                                  {isOnline ? (
                                    <Monitor className={`w-3.5 h-3.5 ${isSelected ? 'text-emerald-100' : isSuggested ? 'text-amber-600' : 'text-blue-500'}`} />
                                  ) : (
                                    <MapPin className={`w-3.5 h-3.5 ${isSelected ? 'text-emerald-100' : isSuggested ? 'text-amber-600' : 'text-amber-500'}`} />
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center justify-between w-full text-[11px] pt-1.5 border-t border-slate-100/30">
                                <span className={`text-[10px] font-bold ${isSelected ? 'text-emerald-100' : isSuggested ? 'text-amber-900' : 'text-slate-500'}`}>
                                  {isOnline ? 'Online Video' : (slot.venue || 'Venue')}
                                </span>
                                {isSelected ? (
                                  <span className="bg-white text-emerald-800 font-extrabold px-2 py-0.5 rounded text-[10px] flex items-center gap-1 shadow-2xs">
                                    <Check className="w-3 h-3 text-emerald-800 stroke-[3]" />
                                    <span>Selected</span>
                                  </span>
                                ) : isSuggested ? (
                                  <span className="bg-amber-100 text-amber-900 border border-amber-300 font-bold px-2 py-0.5 rounded text-[10px] flex items-center gap-1 shadow-2xs motion-safe:animate-pulse motion-reduce:animate-none">
                                    <Sparkles className="w-3 h-3 text-amber-600 shrink-0" />
                                    <span>Suggested</span>
                                  </span>
                                ) : isAvailable ? (
                                  <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 font-extrabold px-2 py-0.5 rounded text-[10px]">
                                    {remainingSeats} Available
                                  </span>
                                ) : (
                                  <span className="bg-slate-200/80 text-slate-500 font-bold px-1.5 py-0.5 rounded text-[10px]">
                                    Booked
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* ── 3. BOOKING CONFIRMATION SUMMARY CARD ─────────────────── */}
                {activeSelectedSlot && (
                  <div className="p-4 bg-emerald-50/90 border border-emerald-300/80 rounded-2xl space-y-2.5 text-xs animate-in fade-in shadow-xs">
                    <div className="flex items-center justify-between pb-2 border-b border-emerald-200">
                      <span className="text-xs font-bold text-emerald-950 uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        Booking Confirmation Summary
                      </span>
                      <span className="text-[10px] font-bold bg-emerald-600 text-white px-2.5 py-0.5 rounded-full">
                        Ready to Confirm
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-emerald-950">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-emerald-800 block">Position Name</span>
                        <span className="font-extrabold text-sm text-[#102a43]">{job.title}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-emerald-800 block">Application Number</span>
                        <span className="font-mono font-bold text-emerald-900">{activeAppNumber || applicationNumber || 'PENDING'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-emerald-800 block">Interview Date</span>
                        <span className="font-bold flex items-center gap-1 text-emerald-950">
                          <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                          {formatDatePillParts(activeSelectedSlot.slot_date).fullDateDisplay}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-emerald-800 block">Selected Time Slot</span>
                        <span className="font-mono font-bold flex items-center gap-1 text-emerald-950 text-sm">
                          <Clock className="w-3.5 h-3.5 text-emerald-700" />
                          {formatSlotTime12h(activeSelectedSlot.slot_time)}
                        </span>
                      </div>
                      <div className="sm:col-span-2 pt-1.5 border-t border-emerald-200/60 flex items-center justify-between flex-wrap gap-2 text-[11px] text-emerald-900">
                        <span className="flex items-center gap-1">
                          {activeSelectedSlot.mode === 'online' ? (
                            <Monitor className="w-3.5 h-3.5 text-blue-600" />
                          ) : (
                            <MapPin className="w-3.5 h-3.5 text-amber-600" />
                          )}
                          Mode: <strong>{activeSelectedSlot.mode === 'online' ? 'Online Video Interview' : (activeSelectedSlot.venue || 'District Coordination Centre')}</strong>
                        </span>
                        <span className="text-emerald-800 font-semibold">Instant WhatsApp confirmation will be sent upon booking</span>
                      </div>
                    </div>
                  </div>
                )}

                {slotBookingError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Booking Notice</p>
                      <p className="mt-0.5">{slotBookingError}</p>
                    </div>
                  </div>
                )}

                </div>

                {/* ── 4. NON-SCROLLING STICKY FOOTER ACTIONS ──────────────── */}
                <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-100 bg-slate-50/90">
                  <div className="text-xs text-slate-600 truncate">
                    {activeSelectedSlot ? (
                      <span className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Selected: <strong className="text-slate-900 font-mono">{formatSlotTime12h(activeSelectedSlot.slot_time)}</strong> ({formatDatePillParts(activeSelectedSlot.slot_date).fullDateDisplay})</span>
                      </span>
                    ) : suggestedSlot ? (
                      <span className="flex items-center gap-1.5 text-amber-800">
                        <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>Suggested: <strong className="text-slate-900 font-mono">{formatSlotTime12h(suggestedSlot.slot_time)}</strong> (Click to select &amp; confirm)</span>
                      </span>
                    ) : (
                      <span className="text-slate-400">No time slot selected yet</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowSlotPicker(false)}
                      className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeSelectedSlot) {
                          setPendingConfirmationSlot(activeSelectedSlot);
                        } else if (suggestedSlot) {
                          handleSlotClick(suggestedSlot);
                        }
                      }}
                      disabled={(!selectedSlotId && !suggestedSlot) || slotBookingProcessing}
                      className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs disabled:opacity-50 flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {slotBookingProcessing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Confirming Booking...</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Confirm Booking</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* ── 5. CANDIDATE-DRIVEN SLOT SELECTION & CONFIRMATION POPUP ─────── */}
                {pendingConfirmationSlot && (
                  <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-in fade-in">
                    <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden my-auto animate-in zoom-in-95">
                      
                      {/* Header */}
                      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-emerald-50/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center border border-emerald-200">
                            <Calendar className="w-5 h-5" />
                          </div>
                          <div>
                            <h4 className="text-sm sm:text-base font-bold text-[#102a43]">
                              Confirm Interview Slot Selection
                            </h4>
                            <p className="text-[11px] text-[#627d98]">
                              Review your chosen slot details before scheduling
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingConfirmationSlot(null);
                            setSlotBookingError(null);
                          }}
                          disabled={slotBookingProcessing}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50 transition-colors"
                          aria-label="Close"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>

                      {/* Popup Body */}
                      <div className="p-5 space-y-4">
                        <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200/70">
                            <div>
                              <span className="text-[10px] font-bold uppercase text-slate-500 block">Position Name</span>
                              <span className="font-extrabold text-sm text-[#102a43]">{job.title}</span>
                            </div>
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <Sparkles className="w-3 h-3 text-emerald-600" />
                              Ready to Book
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-3 text-xs">
                            <div>
                              <span className="text-[10px] font-bold uppercase text-slate-500 block mb-0.5">Interview Date</span>
                              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                                {formatDatePillParts(pendingConfirmationSlot.slot_date).fullDateDisplay}
                              </span>
                            </div>

                            <div>
                              <span className="text-[10px] font-bold uppercase text-slate-500 block mb-0.5">Interview Time</span>
                              <span className="font-mono font-bold text-slate-900 flex items-center gap-1.5 text-sm">
                                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                                {formatSlotTime12h(pendingConfirmationSlot.slot_time)}
                              </span>
                            </div>

                            <div className="col-span-2 pt-2 border-t border-slate-200/60 flex items-center justify-between text-[11px] text-slate-600">
                              <span className="flex items-center gap-1.5">
                                <Monitor className="w-3.5 h-3.5 text-blue-600" />
                                Mode: <strong>{pendingConfirmationSlot.mode === 'online' ? 'Online Video Interview' : (pendingConfirmationSlot.venue || 'Designated Centre')}</strong>
                              </span>
                              <span className="font-semibold text-emerald-700">Official IST</span>
                            </div>
                          </div>
                        </div>

                        {slotBookingError && (
                          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                            <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                            <div>
                              <p className="font-bold">Booking Notice</p>
                              <p className="mt-0.5">{slotBookingError}</p>
                            </div>
                          </div>
                        )}

                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          By confirming, this slot will be officially booked for your application. An instant WhatsApp confirmation will be sent to your registered mobile number.
                        </p>
                      </div>

                      {/* Popup Actions */}
                      <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-slate-100 bg-slate-50/80">
                        <button
                          type="button"
                          onClick={() => {
                            setPendingConfirmationSlot(null);
                            setSlotBookingError(null);
                          }}
                          disabled={slotBookingProcessing}
                          className="px-4 py-2.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Change Date / Time
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirmSlotBooking(pendingConfirmationSlot.id)}
                          disabled={slotBookingProcessing}
                          className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          {slotBookingProcessing ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Confirming your interview booking...</span>
                            </>
                          ) : (
                            <>
                              <Check className="w-4 h-4" />
                              <span>Confirm Selection</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
