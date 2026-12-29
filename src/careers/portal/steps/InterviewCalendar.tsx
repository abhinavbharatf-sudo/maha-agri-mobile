import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar as CalendarIcon,
  Clock,
  Video,
  MapPin,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Users,
  ShieldCheck,
  Info,
  Check,
  ArrowRight,
  RotateCcw
} from 'lucide-react';
import type { RmsInterviewSlot, PositionInterviewStatus } from '../../lib/types';
import { listAvailableSlots } from '../../lib/api';
import {
  filterEligibleInterviewSlotsForApplication,
  toISTCalendarDateString,
} from '../../lib/interviewBookingEligibility';
import { supabase, candidateSupabase } from '../../../lib/supabase/client';

export interface InterviewCalendarProps {
  jobPostingId: string;
  jobTitle?: string;
  applicationId?: string;
  submittedAt?: string | null;
  selectedSlotId?: string | null;
  onSelectSlot?: (slot: RmsInterviewSlot) => void;
  onConfirmBooking?: (slot: RmsInterviewSlot) => Promise<void>;
  onCancel?: () => void;
  preloadedSlots?: RmsInterviewSlot[];
  excludeSlotId?: string;
  confirmButtonText?: string;
  isSubmitting?: boolean;
}

interface DateSlotGroup {
  dateStr: string; // YYYY-MM-DD
  dateObj: Date;
  slots: RmsInterviewSlot[];
  totalCapacity: number;
  totalBooked: number;
  availableCapacity: number;
  availabilityPercent: number; // 0 to 100
  status: 'available' | 'limited' | 'full' | 'past' | 'empty';
}

function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatSlotTimeRange(timeStr: string, durationMinutes = 20): string {
  if (!timeStr) return '';
  const clean = timeStr.slice(0, 5);
  const [hStr, mStr] = clean.split(':');
  const startHour = parseInt(hStr, 10);
  const startMin = parseInt(mStr || '0', 10);

  if (isNaN(startHour)) return clean;

  const startAmPm = startHour >= 12 ? 'PM' : 'AM';
  const startDisplayH = startHour % 12 || 12;
  const startTimeFormatted = `${startDisplayH}:${String(startMin).padStart(2, '0')} ${startAmPm}`;

  // End time calculation (default 20 mins)
  const totalStartMinutes = startHour * 60 + startMin;
  const totalEndMinutes = totalStartMinutes + durationMinutes;
  const endHour = Math.floor(totalEndMinutes / 60) % 24;
  const endMin = totalEndMinutes % 60;
  const endAmPm = endHour >= 12 ? 'PM' : 'AM';
  const endDisplayH = endHour % 12 || 12;
  const endTimeFormatted = `${endDisplayH}:${String(endMin).padStart(2, '0')} ${endAmPm}`;

  return `${startTimeFormatted} – ${endTimeFormatted} (${durationMinutes} mins)`;
}

export default function InterviewCalendar({
  jobPostingId,
  jobTitle,
  applicationId,
  submittedAt,
  selectedSlotId: externalSelectedSlotId,
  onSelectSlot,
  onConfirmBooking,
  onCancel,
  preloadedSlots,
  excludeSlotId,
  confirmButtonText = 'Confirm & Book Slot',
  isSubmitting = false,
}: InterviewCalendarProps) {
  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const [currentMonth, setCurrentMonth] = useState<Date>(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });

  const [slots, setSlots] = useState<RmsInterviewSlot[]>(preloadedSlots || []);
  const [loading, setLoading] = useState<boolean>(!preloadedSlots);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isBookingPaused, setIsBookingPaused] = useState<boolean>(false);
  const [positionStatus, setPositionStatus] = useState<PositionInterviewStatus>('active');
  const [statusReason, setStatusReason] = useState<string>('');
  const [expectedResumeDate, setExpectedResumeDate] = useState<string>('');

  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [internalSelectedSlot, setInternalSelectedSlot] = useState<RmsInterviewSlot | null>(null);
  const [submittingAction, setSubmittingAction] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [authoritativeSubmittedAt, setAuthoritativeSubmittedAt] = useState<string | null>(submittedAt || null);

  useEffect(() => {
    if (submittedAt) setAuthoritativeSubmittedAt(submittedAt);
  }, [submittedAt]);

  // ── Fetch Slots ─────────────────────────────────────────────────────────────
  const fetchMonthSlots = useCallback(async () => {
    if (preloadedSlots) {
      setSlots(
        filterEligibleInterviewSlotsForApplication(preloadedSlots, {
          submittedAt: authoritativeSubmittedAt,
          excludeSlotId,
          jobPostingId,
        }),
      );
      setLoading(false);
      return;
    }

    if (!jobPostingId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setFetchError(null);
    setIsBookingPaused(false);

    try {
      const res = await listAvailableSlots(jobPostingId, {
        applicationId,
        submittedAt: authoritativeSubmittedAt,
      });
      if (res.isPaused) {
        setIsBookingPaused(true);
        setPositionStatus((res as any).interviewStatus || 'paused');
        setStatusReason((res as any).statusReason || '');
        setExpectedResumeDate((res as any).expectedResumeDate || '');
        setSlots([]);
        setLoading(false);
        return;
      }
      if (res.error) {
        throw new Error(res.error.message || 'Failed to fetch interview slots');
      }
      const submissionRef = (res as any).submissionDateIST || authoritativeSubmittedAt;
      if ((res as any).submissionDateIST && !authoritativeSubmittedAt) {
        setAuthoritativeSubmittedAt((res as any).submissionDateIST);
      }
      const filtered = filterEligibleInterviewSlotsForApplication(res.data || [], {
        submittedAt: submissionRef,
        excludeSlotId,
        jobPostingId,
      });
      setSlots(filtered);
    } catch (err: any) {
      console.error('[InterviewCalendar] Error loading slots:', err);
      setFetchError(err.message || 'Unable to load interview slots.');
    } finally {
      setLoading(false);
    }
  }, [jobPostingId, applicationId, authoritativeSubmittedAt, preloadedSlots, excludeSlotId, today]);

  useEffect(() => {
    fetchMonthSlots();
  }, [fetchMonthSlots]);

  // Keep internal selected slot in sync if externalSelectedSlotId changes
  useEffect(() => {
    if (externalSelectedSlotId && slots.length > 0) {
      const matched = slots.find(s => s.id === externalSelectedSlotId);
      if (matched) {
        setInternalSelectedSlot(matched);
        setSelectedDateStr(String(matched.slot_date).split('T')[0]);
      }
    }
  }, [externalSelectedSlotId, slots]);

  // ── Month Navigation Helpers ───────────────────────────────────────────────
  const currentYearNum = currentMonth.getFullYear();
  const currentMonthNum = currentMonth.getMonth();

  const isCurrentOrPastMonth = useMemo(() => {
    const todayYear = today.getFullYear();
    const todayMonth = today.getMonth();
    return currentYearNum < todayYear || (currentYearNum === todayYear && currentMonthNum <= todayMonth);
  }, [currentYearNum, currentMonthNum, today]);

  const handlePrevMonth = () => {
    if (isCurrentOrPastMonth) return;
    setCurrentMonth(prev => {
      const prevDate = new Date(prev);
      prevDate.setMonth(prevDate.getMonth() - 1);
      return prevDate;
    });
  };

  const handleNextMonth = () => {
    setCurrentMonth(prev => {
      const nextDate = new Date(prev);
      nextDate.setMonth(nextDate.getMonth() + 1);
      return nextDate;
    });
  };

  const monthName = currentMonth.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  // ── Compute Calendar Grid Matrix ───────────────────────────────────────────
  const calendarData = useMemo(() => {
    const slotMap = new Map<string, RmsInterviewSlot[]>();
    slots.forEach(slot => {
      const dateKey = String(slot.slot_date).split('T')[0];
      if (!slotMap.has(dateKey)) {
        slotMap.set(dateKey, []);
      }
      slotMap.get(dateKey)!.push(slot);
    });

    const firstDay = new Date(currentYearNum, currentMonthNum, 1);
    const lastDay = new Date(currentYearNum, currentMonthNum + 1, 0);
    const totalDaysInMonth = lastDay.getDate();

    // Monday-based indexing: Mon = 0, Sun = 6
    let startDayOfWeek = firstDay.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const days: (DateSlotGroup | null)[] = [];

    // Leading padding cells
    for (let i = 0; i < startDayOfWeek; i++) {
      days.push(null);
    }

    const submissionDateIST = toISTCalendarDateString(authoritativeSubmittedAt);

    // Days of the month
    for (let dayNum = 1; dayNum <= totalDaysInMonth; dayNum++) {
      const dateObj = new Date(currentYearNum, currentMonthNum, dayNum);
      dateObj.setHours(0, 0, 0, 0);

      const yyyy = dateObj.getFullYear();
      const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
      const dd = String(dateObj.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}-${mm}-${dd}`;

      const isPast =
        dateObj.getTime() < today.getTime() ||
        Boolean(submissionDateIST && dateStr <= submissionDateIST);
      const daySlots = isPast ? [] : (slotMap.get(dateStr) || []);

      let totalCapacity = 0;
      let totalBooked = 0;
      daySlots.forEach(s => {
        totalCapacity += s.capacity || 0;
        totalBooked += s.booked_count || 0;
      });

      const availableCapacity = Math.max(0, totalCapacity - totalBooked);
      const availabilityPercent = totalCapacity > 0 ? (availableCapacity / totalCapacity) * 100 : 0;

      let status: DateSlotGroup['status'] = 'empty';
      if (isPast) {
        status = 'past';
      } else if (daySlots.length === 0) {
        status = 'empty';
      } else if (availableCapacity <= 0) {
        status = 'full';
      } else if (availabilityPercent <= 20) {
        status = 'limited';
      } else {
        status = 'available';
      }

      days.push({
        dateStr,
        dateObj,
        slots: daySlots,
        totalCapacity,
        totalBooked,
        availableCapacity,
        availabilityPercent,
        status,
      });
    }

    // Trailing padding cells to complete final row
    const remainder = days.length % 7;
    if (remainder !== 0) {
      for (let i = 0; i < 7 - remainder; i++) {
        days.push(null);
      }
    }

    return days;
  }, [slots, currentYearNum, currentMonthNum, today, authoritativeSubmittedAt]);

  // Automatically select first available date if nothing is selected
  useEffect(() => {
    if (!selectedDateStr && calendarData.length > 0) {
      const firstAvailable = calendarData.find(d => d && (d.status === 'available' || d.status === 'limited'));
      if (firstAvailable) {
        setSelectedDateStr(firstAvailable.dateStr);
      }
    }
  }, [calendarData, selectedDateStr]);

  // Active slots and metrics for selected date
  const selectedDateGroup = useMemo(() => {
    if (!selectedDateStr) return null;
    return calendarData.find(d => d && d.dateStr === selectedDateStr) || null;
  }, [calendarData, selectedDateStr]);

  const activeDateSlots = useMemo(() => {
    return selectedDateGroup?.slots || [];
  }, [selectedDateGroup]);

  // Step Calculation for Top Stepper
  const activeStep = useMemo<1 | 2 | 3>(() => {
    if (!selectedDateStr) return 1;
    if (!internalSelectedSlot) return 2;
    return 3;
  }, [selectedDateStr, internalSelectedSlot]);

  // Handle slot selection
  const handleSelectSlot = (slot: RmsInterviewSlot) => {
    const isFull = slot.booked_count >= slot.capacity;
    if (isFull) return;

    setInternalSelectedSlot(slot);
    setActionError(null);
    if (onSelectSlot) {
      onSelectSlot(slot);
    }
  };

  // Handle booking confirmation
  const handleConfirm = async () => {
    if (!internalSelectedSlot) return;
    setSubmittingAction(true);
    setActionError(null);
    try {
      if (onConfirmBooking) {
        await onConfirmBooking(internalSelectedSlot);
      }
    } catch (err: any) {
      console.error('[InterviewCalendar] Confirm error:', err);
      setActionError(err.message || 'Failed to complete interview slot booking.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-6">

      {/* ── 1. STEPPER PROGRESS BAR ───────────────────────────────────────────── */}
      <div className="border-b border-slate-100 pb-4">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-primary-700 bg-primary-50 px-2.5 py-1 rounded-md border border-primary-200">
              Selection Interview Booking
            </span>
            <h2 className="text-lg font-bold text-[#102a43] mt-1.5">
              {jobTitle || 'Official Position Interview Slot'}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span>Timezone: <strong>Indian Standard Time (IST)</strong></span>
          </div>
        </div>

        {/* Visual Stepper */}
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className={`p-2.5 rounded-xl border flex items-center gap-2 transition-all ${
            activeStep >= 1 ? 'border-primary-600 bg-primary-50/60 text-primary-900 font-bold' : 'border-slate-200 text-slate-400'
          }`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${
              activeStep > 1 ? 'bg-primary-900 text-white' : 'bg-primary-600 text-white'
            }`}>
              {activeStep > 1 ? <Check className="w-3 h-3" /> : '1'}
            </span>
            <span className="truncate">1. Select Date</span>
          </div>

          <div className={`p-2.5 rounded-xl border flex items-center gap-2 transition-all ${
            activeStep >= 2 ? 'border-primary-600 bg-primary-50/60 text-primary-900 font-bold' : 'border-slate-200 text-slate-400'
          }`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${
              activeStep > 2 ? 'bg-primary-900 text-white' : activeStep === 2 ? 'bg-primary-600 text-white' : 'bg-slate-200 text-slate-600'
            }`}>
              {activeStep > 2 ? <Check className="w-3 h-3" /> : '2'}
            </span>
            <span className="truncate">2. Pick Time Slot</span>
          </div>

          <div className={`p-2.5 rounded-xl border flex items-center gap-2 transition-all ${
            activeStep === 3 ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-bold' : 'border-slate-200 text-slate-400'
          }`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${
              activeStep === 3 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
            }`}>
              3
            </span>
            <span className="truncate">3. Confirm Booking</span>
          </div>
        </div>
      </div>

      {/* ── 2. TWO-COLUMN INTERACTIVE MATRIX ─────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

        {/* LEFT COLUMN: Calendar Month Grid (7 Cols) */}
        <div className="lg:col-span-7 space-y-3.5">
          {/* Calendar Month & Controls */}
          <div className="flex items-center justify-between pb-1">
            <div className="flex items-center gap-2">
              <CalendarIcon className="w-4 h-4 text-primary-700" />
              <span className="font-bold text-sm text-[#102a43]">{monthName}</span>
            </div>

            <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl p-0.5">
              <button
                type="button"
                onClick={handlePrevMonth}
                disabled={isCurrentOrPastMonth}
                aria-label="Previous Month"
                className="p-1.5 rounded-lg text-slate-600 hover:text-[#102a43] hover:bg-white disabled:opacity-30 disabled:cursor-not-allowed transition-all"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next Month"
                className="p-1.5 rounded-lg text-slate-600 hover:text-[#102a43] hover:bg-white transition-all cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Color-Coded Legend */}
          <div className="flex flex-wrap items-center gap-3 text-[10px] sm:text-[11px] text-slate-600 bg-slate-50 p-2 rounded-xl border border-slate-200/70">
            <span className="flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
              <span>Available</span>
            </span>
            <span className="flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
              <span>Limited</span>
            </span>
            <span className="flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
              <span>Full</span>
            </span>
            <span className="flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-300 shrink-0" />
              <span>Past/Closed</span>
            </span>
            <span className="flex items-center gap-1 font-medium ml-auto text-primary-800 font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-primary-600 shrink-0" />
              <span>Selected</span>
            </span>
          </div>

          {/* Calendar Grid Container */}
          {loading ? (
            <div className="py-20 text-center space-y-3 bg-slate-50 rounded-2xl border border-slate-200">
              <Loader2 className="w-7 h-7 animate-spin text-primary-700 mx-auto" />
              <p className="text-xs text-slate-500 font-medium">Loading interview slot calendar...</p>
            </div>
          ) : isBookingPaused ? (
            <div className={`py-12 px-6 rounded-2xl border text-center space-y-3 ${
              positionStatus === 'booking_closed' || positionStatus === 'completed'
                ? 'bg-slate-50/95 border-slate-200'
                : positionStatus === 'cancelled'
                ? 'bg-rose-50/90 border-rose-200'
                : 'bg-amber-50/90 border-amber-200'
            }`}>
              <div className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto shadow-xs ${
                positionStatus === 'booking_closed' || positionStatus === 'completed'
                  ? 'bg-slate-200 text-slate-700'
                  : positionStatus === 'cancelled'
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                <AlertCircle className="w-6 h-6" />
              </div>
              <h3 className={`text-sm font-bold ${
                positionStatus === 'booking_closed' || positionStatus === 'completed'
                  ? 'text-slate-900'
                  : positionStatus === 'cancelled'
                  ? 'text-rose-900'
                  : 'text-amber-900'
              }`}>
                {positionStatus === 'on_hold' && 'Interview Booking On Hold'}
                {positionStatus === 'paused' && 'Interview Process Paused'}
                {positionStatus === 'booking_closed' && 'Interview Slot Booking Closed'}
                {positionStatus === 'completed' && 'Interview Evaluation Phase Concluded'}
                {positionStatus === 'cancelled' && 'Interview Schedule Cancelled'}
                {positionStatus === 'active' && 'Interview Booking Suspended'}
              </h3>
              <p className={`text-xs max-w-md mx-auto leading-relaxed ${
                positionStatus === 'booking_closed' || positionStatus === 'completed'
                  ? 'text-slate-700'
                  : positionStatus === 'cancelled'
                  ? 'text-rose-800'
                  : 'text-amber-800'
              }`}>
                {positionStatus === 'booking_closed' ? (
                  <>
                    New interview slot bookings for <strong>{jobTitle || 'this position'}</strong> are currently closed. If you already have a confirmed interview slot, your scheduled interview will proceed as planned.
                  </>
                ) : positionStatus === 'on_hold' ? (
                  <>
                    Interview scheduling for <strong>{jobTitle || 'this position'}</strong> is temporarily on hold pending administrative review. Prior scheduled interviews remain secure.
                  </>
                ) : positionStatus === 'paused' ? (
                  <>
                    Interview scheduling for <strong>{jobTitle || 'this position'}</strong> is temporarily paused for scrutiny. Existing confirmed bookings remain valid and unaffected.
                  </>
                ) : positionStatus === 'completed' ? (
                  <>
                    The interview phase for <strong>{jobTitle || 'this position'}</strong> has concluded. No further slots are available.
                  </>
                ) : positionStatus === 'cancelled' ? (
                  <>
                    The interview drive for <strong>{jobTitle || 'this position'}</strong> has been cancelled. Further instructions will be communicated separately.
                  </>
                ) : (
                  <>
                    Interview slot allocation for <strong>{jobTitle || 'this position'}</strong> is temporarily suspended. Please check back later.
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                {expectedResumeDate && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                    <CalendarIcon className="w-3.5 h-3.5 text-amber-700" />
                    Expected to Resume: {new Date(expectedResumeDate).toLocaleDateString('en-IN', {
                      day: 'numeric', month: 'short', year: 'numeric'
                    })}
                  </div>
                )}
                {statusReason && (
                  <div className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-white/80 border border-slate-200 text-slate-700 shadow-2xs">
                    Administrative Note: {statusReason}
                  </div>
                )}
              </div>
            </div>
          ) : fetchError ? (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Unable to load calendar</p>
                <p className="mt-0.5">{fetchError}</p>
                <button
                  type="button"
                  onClick={fetchMonthSlots}
                  className="mt-2 text-xs font-bold text-red-800 underline hover:no-underline"
                >
                  Retry loading
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5 bg-slate-50/50 p-2 sm:p-3 rounded-2xl border border-slate-200">
              {/* Day of Week Labels */}
              <div className="grid grid-cols-7 gap-1 text-center">
                {DAYS_OF_WEEK.map(day => (
                  <div key={day} className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider py-1">
                    {day}
                  </div>
                ))}
              </div>

              {/* Day Cells Grid */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {calendarData.map((cell, idx) => {
                  if (!cell) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="min-h-[54px] sm:min-h-[64px] rounded-xl bg-slate-100/50 border border-dashed border-slate-200/50"
                      />
                    );
                  }

                  const { dateStr, dateObj, status, availableCapacity } = cell;
                  const dayNumber = dateObj.getDate();
                  const isSelected = selectedDateStr === dateStr;
                  const isToday = dateObj.getTime() === today.getTime();
                  const isClickable = status === 'available' || status === 'limited';

                  let cellClasses = 'min-h-[54px] sm:min-h-[64px] p-1 sm:p-1.5 rounded-xl border flex flex-col justify-between transition-all select-none ';

                  if (isSelected) {
                    cellClasses += 'border-primary-600 bg-primary-50 ring-2 ring-primary-600/30 shadow-xs cursor-pointer ';
                  } else if (status === 'available') {
                    cellClasses += 'border-emerald-300 bg-emerald-50/40 hover:bg-emerald-50 hover:border-emerald-400 cursor-pointer ';
                  } else if (status === 'limited') {
                    cellClasses += 'border-amber-300 bg-amber-50/40 hover:bg-amber-50 hover:border-amber-400 cursor-pointer ';
                  } else if (status === 'full') {
                    cellClasses += 'border-rose-200 bg-rose-50/20 opacity-60 cursor-not-allowed ';
                  } else {
                    cellClasses += 'border-slate-200/70 bg-slate-100/40 opacity-40 cursor-not-allowed ';
                  }

                  return (
                    <div
                      key={dateStr}
                      onClick={() => {
                        if (isClickable) {
                          setSelectedDateStr(dateStr);
                          if (internalSelectedSlot && String(internalSelectedSlot.slot_date).split('T')[0] !== dateStr) {
                            setInternalSelectedSlot(null);
                          }
                        }
                      }}
                      className={cellClasses}
                      role="button"
                      tabIndex={isClickable ? 0 : -1}
                      aria-label={`${dateStr} - ${status}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`text-xs sm:text-sm font-bold ${
                          isSelected ? 'text-primary-950 font-extrabold' : 'text-slate-800'
                        }`}>
                          {dayNumber}
                        </span>
                        {isToday && (
                          <span className="text-[8px] font-extrabold uppercase px-1 py-0.2 bg-primary-100 text-primary-900 rounded">
                            Today
                          </span>
                        )}
                      </div>

                      <div className="pt-0.5">
                        {status === 'available' && (
                          <span className="block text-center truncate text-[9px] font-bold bg-emerald-100 text-emerald-800 rounded px-1 py-0.5 border border-emerald-200">
                            {availableCapacity} Seats
                          </span>
                        )}
                        {status === 'limited' && (
                          <span className="block text-center truncate text-[9px] font-bold bg-amber-100 text-amber-800 rounded px-1 py-0.5 border border-amber-200">
                            {availableCapacity} Left
                          </span>
                        )}
                        {status === 'full' && (
                          <span className="block text-center truncate text-[9px] text-rose-700 bg-rose-100 rounded px-1 py-0.5">
                            Full
                          </span>
                        )}
                        {status === 'past' && (
                          <span className="block text-center text-[9px] text-slate-400">
                            Past
                          </span>
                        )}
                        {status === 'empty' && (
                          <span className="block text-center text-[9px] text-slate-300">
                            —
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Time Slots for Selected Date (5 Cols) */}
        <div className="lg:col-span-5 space-y-3.5">
          <div className="pb-1 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-primary-700" />
              <h3 className="text-xs sm:text-sm font-bold text-[#102a43]">
                {selectedDateStr ? formatDisplayDate(selectedDateStr) : 'Select a date'}
              </h3>
            </div>
            {selectedDateGroup && (
              <span className="text-[11px] font-medium text-slate-500">
                {activeDateSlots.length} slot{activeDateSlots.length === 1 ? '' : 's'} ({selectedDateGroup.availableCapacity} seats left)
              </span>
            )}
          </div>

          {!selectedDateStr ? (
            <div className="p-8 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
              <CalendarIcon className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">
                {slots.length === 0 ? 'No eligible interview dates available' : 'Please choose a date from the calendar'}
              </p>
              <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                {slots.length === 0
                  ? 'Interviews can be booked from the calendar day after your application submission date, subject to slot availability.'
                  : 'Select any highlighted green or amber date on the left to view available interview timings.'}
              </p>
            </div>
          ) : activeDateSlots.length === 0 ? (
            <div className="p-8 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
              <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
              <p className="text-xs font-bold text-slate-800">No open time slots on this date</p>
              <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                All interview sessions for this date are fully reserved. Please pick another highlighted date on the calendar.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-slate-200">
              {activeDateSlots.map(slot => {
                const isSelected = internalSelectedSlot?.id === slot.id;
                const remainingSeats = Math.max(0, (slot.capacity || 0) - (slot.booked_count || 0));
                const isFull = remainingSeats <= 0;
                const isOnline = slot.mode === 'online';

                return (
                  <div
                    key={slot.id}
                    onClick={() => handleSelectSlot(slot)}
                    className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer relative ${
                      isSelected
                        ? 'border-primary-600 bg-primary-50/90 ring-2 ring-primary-600/30 shadow-xs'
                        : isFull
                        ? 'border-slate-200 bg-slate-50/70 opacity-60 cursor-not-allowed'
                        : 'border-slate-200 bg-white hover:border-primary-300 hover:bg-slate-50/80 shadow-2xs'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono font-bold text-xs sm:text-sm text-[#102a43] flex items-center gap-1.5">
                        <Clock className={`w-3.5 h-3.5 ${isSelected ? 'text-primary-700' : 'text-slate-400'}`} />
                        {slot.slot_time.slice(0, 5)} IST
                      </span>

                      {isSelected ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-primary-900 text-white shadow-xs">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Selected
                        </span>
                      ) : (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          isFull
                            ? 'bg-rose-100 text-rose-700'
                            : remainingSeats <= 2
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {isFull ? '0 Seats Left' : `${remainingSeats} Seat${remainingSeats === 1 ? '' : 's'} Available`}
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-600 font-medium mb-1.5">
                      {formatSlotTimeRange(slot.slot_time, 20)}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                      <span className="flex items-center gap-1">
                        {isOnline ? (
                          <Video className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        ) : (
                          <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        )}
                        <span className="font-semibold text-slate-700 truncate">
                          {isOnline ? 'Online Video Interview' : (slot.location_or_link || 'District Centre')}
                        </span>
                      </span>

                      <span className="text-[10px] font-mono text-slate-400">
                        Cap: {slot.capacity}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── 3. BOOKING SUMMARY & CONFIRMATION CARD ────────────────────────────── */}
      {internalSelectedSlot && (
        <div className="bg-[#102a43] text-white rounded-2xl p-5 border border-slate-800 shadow-md space-y-4 animate-in slide-in-from-bottom-2">
          <div className="flex items-center justify-between pb-3 border-b border-slate-700/70">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              <h4 className="text-sm font-bold text-white tracking-tight">
                Review &amp; Confirm Interview Appointment
              </h4>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-bold">
              Slot Ready
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <span className="text-[11px] text-slate-400 block mb-0.5">Applied Position</span>
              <span className="font-bold text-white text-sm">
                {jobTitle || 'Official Vacancy Position'}
              </span>
            </div>

            <div>
              <span className="text-[11px] text-slate-400 block mb-0.5">Interview Date &amp; Time</span>
              <span className="font-bold text-white text-sm">
                {formatDisplayDate(String(internalSelectedSlot.slot_date).split('T')[0])} at {internalSelectedSlot.slot_time.slice(0, 5)} IST
              </span>
            </div>

            <div>
              <span className="text-[11px] text-slate-400 block mb-0.5">Format</span>
              <span className="font-bold text-emerald-300 text-sm flex items-center gap-1.5">
                <Video className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  {internalSelectedSlot.mode === 'online' ? 'Online Video Interview' : 'District Centre'}
                </span>
              </span>
            </div>
          </div>

          <div className="p-3 bg-slate-800/80 rounded-xl border border-slate-700/80 text-[11px] text-slate-300 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Official interview link and instructions will be automatically shared via <strong>WhatsApp and Candidate Portal</strong> prior to your session. Candidate privacy and evaluation integrity are strictly protected.
            </p>
          </div>

          {actionError && (
            <div className="p-3 bg-red-950/80 border border-red-700 rounded-xl text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Booking Error</p>
                <p className="mt-0.5">{actionError}</p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={submittingAction || isSubmitting}
                className="px-4 py-2.5 rounded-xl border border-slate-600 text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-semibold transition-all cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              onClick={handleConfirm}
              disabled={submittingAction || isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold transition-all shadow-md active:scale-98 cursor-pointer flex items-center gap-2 disabled:opacity-60"
            >
              {submittingAction || isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Confirming Slot...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{confirmButtonText}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
