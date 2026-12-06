import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Calendar, Plus, Clock, User, Monitor, MapPin, Link2,
  ChevronDown, X, Loader2, CheckCircle, Edit3, Users,
  ExternalLink, UserCheck, ShieldCheck, AlertCircle, RefreshCw,
  Award, Trash2, CheckCircle2, Video, History, Search,
  Mail, Building2, Check, Info, Eye, Grid, List, CalendarDays,
  ChevronLeft, ChevronRight, SlidersHorizontal, Layers,
  BarChart3, TrendingUp, AlertTriangle, CalendarCheck, ArrowUpRight,
  Briefcase, UserX, Sparkles, ArrowUpDown, Filter, RotateCcw,
  FileText, CheckCheck, Zap, Play, Lock, XCircle, MoreVertical
} from 'lucide-react';
import {
  listInterviewSlotsForHR,
  createInterviewSlot,
  updateInterviewSlot,
  listAllJobs,
  updateInterviewAttendance,
  listInterviewers,
  authorizeInterviewer,
  updateInterviewer,
  toggleInterviewerStatus,
  getInterviewerAuditHistory,
  listStaffDirectory,
  getInterviewerSchedules,
  upsertInterviewerSchedule,
  getInterviewerOverrides,
  createInterviewerOverride,
  listRescheduleRequests,
  reviewRescheduleRequest,
  recordNoShow,
  approveNoShowReattempt,
  updateBookingMeetLink,
  listNoShowRequests,
  reviewNoShowRequest,
  bulkCreateInterviewSlots,
  deleteInterviewSlot,
  toggleJobInterviewBooking,
  updateJobInterviewLifecycle,
  adminReassignInterviewSlot,
} from '../lib/api';
import type {
  RmsInterviewSlot,
  RmsJobPosting,
  RmsInterviewer,
  RmsInterviewerSchedule,
  RmsInterviewerOverride,
  RmsRescheduleRequest,
  StaffUser,
  InterviewerAuditEntry,
  PositionInterviewStatus,
  PositionInterviewHistoryEntry,
} from '../lib/types';
import InterviewEvaluationModal from './components/InterviewEvaluationModal';
import HRCandidateProfile from './HRCandidateProfile';
import HRInterviewerDashboard from './HRInterviewerDashboard';
import HRSlotDetailDrawer, { type SlotWithBookings } from './components/HRSlotDetailDrawer';
import { evaluateInterviewLifecycle } from '../lib/interviewLifecycle';
import HRSlotsCalendarViews from './components/HRSlotsCalendarViews';
import HRInterviewerPoolManager from './components/HRInterviewerPoolManager';
import HRWeeklySchedulesManager from './components/HRWeeklySchedulesManager';
import HRRescheduleManager from './components/HRRescheduleManager';
import HRNoShowsAppealsManager from './components/HRNoShowsAppealsManager';

type ActiveTab = 'overview' | 'slots' | 'cockpit' | 'interviewers' | 'schedules' | 'reschedules' | 'noshows';
type SlotStatus = 'open' | 'full' | 'cancelled' | 'completed';
type InterviewMode = 'online' | 'offline' | 'hybrid';

function getDetailedSlotStatus(slot: SlotWithBookings): { label: string; color: string; bg: string } {
  if (slot.status === 'cancelled') {
    return { label: 'Cancelled', color: 'text-red-700', bg: 'bg-red-50 border-red-200' };
  }
  if (slot.status === 'completed') {
    return { label: 'Closed', color: 'text-neutral-600', bg: 'bg-neutral-50 border-neutral-200' };
  }
  if (!slot.interviewer_name?.trim()) {
    return { label: 'Unassigned', color: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' };
  }
  const booked = slot.booked_count || (slot.bookings?.length || 0);
  const capacity = slot.capacity || 0;
  if (booked >= capacity || slot.status === 'full') {
    return { label: 'Full', color: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' };
  }
  if (booked > 0 && booked < capacity) {
    return { label: 'Partially Booked', color: 'text-cyan-700', bg: 'bg-cyan-50 border-cyan-200' };
  }
  return { label: 'Open', color: 'text-green-700', bg: 'bg-green-50 border-green-200' };
}

const DAYS_OF_WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ── Interview Readiness & Presentation Helpers ─────────────────────────────
export function isValidMeetingUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed === '#' || trimmed.toLowerCase().includes('abc-defg-hij')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    // Must be valid video conference or authorized organization domain
    const isApprovedDomain =
      host.includes('meet.google.com') ||
      host.includes('teams.microsoft.com') ||
      host.includes('zoom.us') ||
      host.includes('webex.com') ||
      host.endsWith('.gov.in') ||
      host.endsWith('.nic.in') ||
      host.includes('maha-agri') ||
      host.includes('localhost');
    return isApprovedDomain;
  } catch {
    return false;
  }
}

export function maskMobileNumber(mobile?: string | null): string {
  if (!mobile || typeof mobile !== 'string') return '—';
  const clean = mobile.trim();
  if (clean.length < 5) return clean;
  if (clean.length === 10) {
    return clean.slice(0, 2) + '******' + clean.slice(8);
  }
  return clean.slice(0, 2) + '****' + clean.slice(-2);
}

export function getSlotTimeStateBadge(slotTime: string): { label: string; bg: string; text: string; border: string; dot?: string } {
  try {
    const now = new Date();
    const parts = (slotTime || '00:00').split(':');
    const h = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    const slotStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
    const slotEnd = new Date(slotStart.getTime() + 45 * 60 * 1000); // 45-minute standard slot duration
    const nowMs = now.getTime();

    if (nowMs < slotStart.getTime()) {
      return {
        label: 'Scheduled Today',
        bg: 'bg-blue-50',
        text: 'text-blue-700',
        border: 'border-blue-200',
      };
    } else if (nowMs >= slotStart.getTime() && nowMs <= slotEnd.getTime()) {
      return {
        label: 'LIVE NOW',
        bg: 'bg-emerald-50',
        text: 'text-emerald-700',
        border: 'border-emerald-300',
        dot: 'bg-emerald-500 animate-pulse',
      };
    } else {
      return {
        label: 'Earlier Today (Time Passed)',
        bg: 'bg-neutral-100',
        text: 'text-neutral-600',
        border: 'border-neutral-200',
      };
    }
  } catch {
    return {
      label: 'Scheduled Today',
      bg: 'bg-blue-50',
      text: 'text-blue-700',
      border: 'border-blue-200',
    };
  }
}

export interface InterviewReadinessResult {
  isReady: boolean;
  interviewerAssigned: boolean;
  hasMeetingLink: boolean;
  statusLabel: 'READY' | 'NOT READY';
  badges: string[];
}

export function evaluateInterviewReadiness(
  slot: { mode?: string; interviewer_name?: string | null; interviewer_id?: string | null; location_or_link?: string | null; status?: string },
  booking?: { google_meet_link?: string | null; attendance_status?: string | null; cancelled_at?: string | null },
  activeInterviewerIds?: Set<string> | string[]
): InterviewReadinessResult {
  // Hardened Interviewer Assignment:
  // A non-empty interviewer name alone cannot establish assignment without a valid interviewer ID.
  let interviewerAssigned = false;
  if (slot.interviewer_id && slot.interviewer_id.trim()) {
    if (activeInterviewerIds) {
      const idSet = activeInterviewerIds instanceof Set ? activeInterviewerIds : new Set(activeInterviewerIds);
      interviewerAssigned = idSet.size === 0 || idSet.has(slot.interviewer_id);
    } else {
      interviewerAssigned = true;
    }
  }

  const meetUrl = booking?.google_meet_link || slot.location_or_link;
  const isOnlineOrHybrid = slot.mode === 'online' || slot.mode === 'hybrid';
  const hasMeetingLink = isOnlineOrHybrid ? isValidMeetingUrl(meetUrl) : true;

  const isSlotCancelled = slot.status === 'cancelled';
  const isBookingInactive = booking?.cancelled_at != null || booking?.attendance_status === 'rescheduled';

  const badges: string[] = [];
  if (!interviewerAssigned) {
    badges.push(slot.interviewer_id ? 'Panelist Inactive' : 'Panelist Unassigned');
  }
  if (isOnlineOrHybrid && !hasMeetingLink) badges.push('Meeting Link Missing');
  if (isSlotCancelled) badges.push('Slot Cancelled');
  if (isBookingInactive) badges.push('Booking Inactive');

  const isReady = interviewerAssigned && hasMeetingLink && !isSlotCancelled && !isBookingInactive;
  return {
    isReady,
    interviewerAssigned,
    hasMeetingLink,
    statusLabel: isReady ? 'READY' : 'NOT READY',
    badges,
  };
}

export function formatDisplayDate(dateStr: string): string {
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${d} ${months[m - 1]} ${y}`;
  } catch {
    return dateStr;
  }
}

export function formatDisplayTime(timeStr: string): string {
  try {
    const parts = timeStr.split(':');
    if (parts.length < 2) return timeStr;
    let hours = parseInt(parts[0], 10);
    const minutes = parts[1];
    if (isNaN(hours)) return timeStr;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    return `${hours}:${minutes} ${ampm}`;
  } catch {
    return timeStr;
  }
}

export function getAttendanceDisplay(booking: { attendance_status?: string | null; application?: { status?: string | null } }): { label: string; colorClass: string } {
  const status = (booking.attendance_status || 'booked').toLowerCase();
  const appStatus = (booking.application?.status || '').toLowerCase();

  if (status === 'present' && appStatus === 'interview_completed') {
    return { label: 'COMPLETED', colorClass: 'bg-emerald-100 text-emerald-800 border-emerald-300' };
  }
  if (status === 'present') {
    return { label: 'PRESENT', colorClass: 'bg-green-100 text-green-800 border-green-300' };
  }
  if (status === 'absent') {
    return { label: 'ABSENT', colorClass: 'bg-rose-100 text-rose-800 border-rose-300' };
  }
  if (status === 'rescheduled') {
    return { label: 'RESCHEDULED', colorClass: 'bg-amber-100 text-amber-800 border-amber-300' };
  }
  return { label: 'BOOKED', colorClass: 'bg-blue-100 text-blue-800 border-blue-300' };
}

export function getReadinessDisplay(readiness: InterviewReadinessResult): { label: string; isReady: boolean } {
  if (readiness.isReady) {
    return { label: 'READY', isReady: true };
  }
  if (!readiness.interviewerAssigned) {
    return { label: 'NOT READY — PANEL UNASSIGNED', isReady: false };
  }
  if (!readiness.hasMeetingLink) {
    return { label: 'NOT READY — MEETING LINK MISSING', isReady: false };
  }
  if (readiness.badges.length > 0) {
    const b = readiness.badges[0].toUpperCase();
    if (b.includes('PANEL')) return { label: 'NOT READY — PANEL UNASSIGNED', isReady: false };
    if (b.includes('MEETING')) return { label: 'NOT READY — MEETING LINK MISSING', isReady: false };
    return { label: `NOT READY — ${b}`, isReady: false };
  }
  return { label: 'NOT READY — OTHER VALIDATION ISSUE', isReady: false };
}

const MODE_CONFIG: Record<InterviewMode, { label: string; icon: React.ElementType; color: string; bg: string }> = {
  online:  { label: 'Online',  icon: Monitor, color: 'text-blue-700',   bg: 'bg-blue-50' },
  offline: { label: 'Offline', icon: MapPin,  color: 'text-orange-700', bg: 'bg-orange-50' },
  hybrid:  { label: 'Hybrid',  icon: Link2,   color: 'text-purple-700', bg: 'bg-purple-50' },
};

const STATUS_CONFIG: Record<SlotStatus, { label: string; color: string; bg: string }> = {
  open:      { label: 'Open',      color: 'text-green-700',   bg: 'bg-green-50 border-green-200' },
  full:      { label: 'Full',      color: 'text-amber-700',   bg: 'bg-amber-50 border-amber-200' },
  cancelled: { label: 'Cancelled', color: 'text-red-700',     bg: 'bg-red-50 border-red-200' },
  completed: { label: 'Completed', color: 'text-neutral-600', bg: 'bg-neutral-50 border-neutral-200' },
};

const ATTENDANCE_CONFIG: Record<string, { label: string; color: string }> = {
  booked:      { label: 'Booked',      color: 'text-blue-700' },
  present:     { label: 'Present',     color: 'text-green-700' },
  absent:      { label: 'Absent (No-Show)', color: 'text-red-700' },
  rescheduled: { label: 'Rescheduled', color: 'text-amber-700' },
};

interface SlotForm {
  job_posting_id: string;
  slot_date: string;
  slot_time: string;
  interviewer_name: string;
  mode: InterviewMode;
  location_or_link: string;
  capacity: number;
  status: SlotStatus;
}

const EMPTY_FORM: SlotForm = {
  job_posting_id: 'all',
  slot_date: new Date().toISOString().split('T')[0],
  slot_time: '10:00',
  interviewer_name: '',
  mode: 'online',
  location_or_link: 'https://meet.google.com/',
  capacity: 1,
  status: 'open',
};

export default function HRInterviewSlots() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as ActiveTab) || 'overview';
  const [activeTab, setActiveTabState] = useState<ActiveTab>(initialTab);

  const setActiveTab = useCallback((tab: ActiveTab) => {
    setActiveTabState(tab);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    });
  }, [setSearchParams]);

  useEffect(() => {
    const tabParam = searchParams.get('tab') as ActiveTab;
    if (tabParam && tabParam !== activeTab) {
      setActiveTabState(tabParam);
    }
  }, [searchParams, activeTab]);

  const [slots, setSlots] = useState<SlotWithBookings[]>([]);
  const [jobs, setJobs] = useState<Array<Pick<RmsJobPosting, 'id' | 'title' | 'status'> & {
    interview_status: PositionInterviewStatus;
    interview_status_reason?: string | null;
    interview_effective_date?: string | null;
    interview_expected_resume_date?: string | null;
    interview_allow_future_reopen?: boolean | null;
    interview_cancel_scope?: 'new_only' | 'all_existing' | null;
    interview_history?: PositionInterviewHistoryEntry[];
    interview_updated_at?: string | null;
  }>>([]);
  const [togglingJobId, setTogglingJobId] = useState<string | null>(null);
  const [lifecycleModalJob, setLifecycleModalJob] = useState<any | null>(null);
  const [lifecycleTargetStatus, setLifecycleTargetStatus] = useState<PositionInterviewStatus>('active');
  const [lifecycleReason, setLifecycleReason] = useState<string>('');
  const [lifecycleEffectiveDate, setLifecycleEffectiveDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [lifecycleExpectedResumeDate, setLifecycleExpectedResumeDate] = useState<string>('');
  const [lifecycleAllowReopen, setLifecycleAllowReopen] = useState<boolean>(true);
  const [lifecycleCancelScope, setLifecycleCancelScope] = useState<'new_only' | 'all_existing'>('new_only');
  const [lifecycleSaving, setLifecycleSaving] = useState(false);
  const [lifecycleHistoryJob, setLifecycleHistoryJob] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SlotForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [expandedSlot, setExpandedSlot] = useState<string | null>(null);
  const [jobFilter, setJobFilter] = useState('');
  const [attendanceLoading, setAttendanceLoading] = useState<string | null>(null);
  const [selectedCandidateAppId, setSelectedCandidateAppId] = useState<string | null>(null);

  // Advanced Filters & Sorting & Drawer State
  const [slotSearchQuery, setSlotSearchQuery] = useState('');
  const [dateRangeFilter, setDateRangeFilter] = useState<'all' | 'today' | 'tomorrow' | 'this_week'>('all');
  const [roundFilter, setRoundFilter] = useState<string>('all');
  const [interviewerFilter, setInterviewerFilter] = useState<string>('all');
  const [slotStatusFilter, setSlotStatusFilter] = useState<string>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('all');
  const [sortField, setSortField] = useState<'date' | 'capacity' | 'booked'>('date');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(15);
  const [drawerSlot, setDrawerSlot] = useState<SlotWithBookings | null>(null);

  // Calendar Views State
  const [calendarView, setCalendarView] = useState<'list' | 'month' | 'week' | 'day'>('list');
  const [viewDate, setViewDate] = useState<Date>(new Date());

  // Bulk Generator State
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkForm, setBulkForm] = useState({
    job_posting_id: 'all',
    start_date: new Date().toISOString().split('T')[0],
    end_date: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
    working_days: [1, 2, 3, 4, 5],
    start_time: '10:00',
    end_time: '17:00',
    duration_minutes: 20,
    buffer_minutes: 10,
    capacity: 1,
    mode: 'online',
    status: 'open',
    meeting_link: 'https://meet.google.com/',
  });
  const [generatingBulk, setGeneratingBulk] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ success: boolean; message: string } | null>(null);

  // No-Show Appeals State
  const [noShowRequests, setNoShowRequests] = useState<any[]>([]);
  const [loadingNoShows, setLoadingNoShows] = useState(false);
  const [reviewingNoShowId, setReviewingNoShowId] = useState<string | null>(null);
  const [noShowRemarks, setNoShowRemarks] = useState('');
  const [submittingNoShowAction, setSubmittingNoShowAction] = useState(false);

  // Interviewers State
  const [interviewers, setInterviewers] = useState<RmsInterviewer[]>([]);
  const [loadingInterviewers, setLoadingInterviewers] = useState(false);
  const [newInterviewerUserId, setNewInterviewerUserId] = useState('');
  const [newInterviewerMeetLink, setNewInterviewerMeetLink] = useState('');
  const [authorizing, setAuthorizing] = useState(false);

  // Staff Directory & Interviewer Authorization State
  const [staffList, setStaffList] = useState<StaffUser[]>([]);
  const [loadingStaffList, setLoadingStaffList] = useState(false);
  const [staffSearchQuery, setStaffSearchQuery] = useState('');
  const [authFeedback, setAuthFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Deauthorization Modal State
  const [deauthModal, setDeauthModal] = useState<{
    isOpen: boolean;
    interviewer: RmsInterviewer | null;
    reason: string;
    customReason: string;
    submitting: boolean;
  }>({
    isOpen: false,
    interviewer: null,
    reason: 'On Leave',
    customReason: '',
    submitting: false,
  });

  // Audit History Modal State
  const [auditModal, setAuditModal] = useState<{
    isOpen: boolean;
    interviewer: RmsInterviewer | null;
    logs: InterviewerAuditEntry[];
    loading: boolean;
  }>({
    isOpen: false,
    interviewer: null,
    logs: [],
    loading: false,
  });

  // Schedules & Overrides State
  const [selectedInterviewerId, setSelectedInterviewerId] = useState<string>('');
  const [schedules, setSchedules] = useState<RmsInterviewerSchedule[]>([]);
  const [overrides, setOverrides] = useState<RmsInterviewerOverride[]>([]);
  const [newOverrideDate, setNewOverrideDate] = useState(new Date().toISOString().split('T')[0]);
  const [newOverrideIsLeave, setNewOverrideIsLeave] = useState(true);
  const [newOverrideReason, setNewOverrideReason] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Reschedule Requests State
  const [rescheduleRequests, setRescheduleRequests] = useState<RmsRescheduleRequest[]>([]);
  const [loadingReschedules, setLoadingReschedules] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [adminRemarks, setAdminRemarks] = useState('');

  // Meeting Link Management State (Correction 4)
  const [meetLinkInputs, setMeetLinkInputs] = useState<Record<string, string>>({});
  const [savingMeetLinkId, setSavingMeetLinkId] = useState<string | null>(null);
  const [meetLinkMsg, setMeetLinkMsg] = useState<{ id: string; success: boolean; text: string } | null>(null);

  // Evaluation Modal State
  const [evaluationModal, setEvaluationModal] = useState<{
    isOpen: boolean;
    applicationId: string;
    candidateName: string;
    jobTitle: string;
  }>({
    isOpen: false,
    applicationId: '',
    candidateName: '',
    jobTitle: '',
  });

  const loadSlots = useCallback(() => {
    setLoading(true);
    listInterviewSlotsForHR(jobFilter ? { job_posting_id: jobFilter } : undefined).then(r => {
      setSlots((r.data ?? []) as SlotWithBookings[]);
      setLoading(false);
    });
  }, [jobFilter]);

  const loadInterviewersData = useCallback(() => {
    setLoadingInterviewers(true);
    listInterviewers().then(r => {
      setInterviewers(r.data);
      if (r.data.length > 0 && !selectedInterviewerId) {
        setSelectedInterviewerId(r.data[0].id);
      }
      setLoadingInterviewers(false);
    });
  }, [selectedInterviewerId]);

  const loadStaffList = useCallback(async () => {
    setLoadingStaffList(true);
    const res = await listStaffDirectory({ status: 'active' });
    if (res.data) setStaffList(res.data);
    setLoadingStaffList(false);
  }, []);

  const loadReschedules = useCallback(() => {
    setLoadingReschedules(true);
    listRescheduleRequests().then(r => {
      setRescheduleRequests(r.data);
      setLoadingReschedules(false);
    });
  }, []);

  const loadNoShows = useCallback(() => {
    setLoadingNoShows(true);
    listNoShowRequests().then(r => {
      setNoShowRequests(r.data);
      setLoadingNoShows(false);
    });
  }, []);

  const handleReviewNoShow = async (
    requestId: string,
    action: 'approve' | 'reject',
    remarks?: string,
    emergencyException = false,
  ) => {
    setReviewingNoShowId(requestId);
    setSubmittingNoShowAction(true);
    try {
      const effectiveRemarks = (remarks ?? noShowRemarks).trim() || (action === 'approve' ? 'Committee Approved Reattempt' : 'Committee Rejected Appeal');
      const { error } = await reviewNoShowRequest(requestId, action, effectiveRemarks, emergencyException);
      if (error) {
        alert(`Failed to process no-show review: ${error}`);
      } else {
        setNoShowRemarks('');
        await Promise.all([loadNoShows(), loadSlots()]);
      }
    } finally {
      setReviewingNoShowId(null);
      setSubmittingNoShowAction(false);
    }
  };

  const [deletingSlotId, setDeletingSlotId] = useState<string | null>(null);

  const handleDeleteSlot = async (slotId: string) => {
    if (!window.confirm('Are you sure you want to delete this interview slot? This action cannot be undone.')) {
      return;
    }
    setDeletingSlotId(slotId);
    try {
      const res = await deleteInterviewSlot(slotId);
      if (res.error) {
        alert(`Failed to delete slot: ${res.error}`);
      } else {
        loadSlots();
      }
    } catch (err: any) {
      alert(`Error deleting slot: ${err?.message || err}`);
    } finally {
      setDeletingSlotId(null);
    }
  };

  const handleGenerateBulk = async () => {
    if (!bulkForm.job_posting_id || !bulkForm.start_date || !bulkForm.end_date) return;
    setGeneratingBulk(true);
    setBulkFeedback(null);

    const dates: string[] = [];
    const curr = new Date(bulkForm.start_date);
    const end = new Date(bulkForm.end_date);
    while (curr <= end) {
      if (bulkForm.working_days.includes(curr.getDay())) {
        dates.push(curr.toISOString().split('T')[0]);
      }
      curr.setDate(curr.getDate() + 1);
    }

    if (dates.length === 0) {
      setBulkFeedback({ success: false, message: 'No dates matched the selected working days.' });
      setGeneratingBulk(false);
      return;
    }

    const isPooled = !bulkForm.job_posting_id || bulkForm.job_posting_id === 'all';
    const targetJobIds = isPooled ? jobs.map(j => j.id) : [bulkForm.job_posting_id];

    if (isPooled && targetJobIds.length === 0) {
      setBulkFeedback({ success: false, message: 'No published positions found to generate pooled slots. Please create an active job role first.' });
      setGeneratingBulk(false);
      return;
    }

    const res = await bulkCreateInterviewSlots({
      job_posting_id: isPooled ? null : bulkForm.job_posting_id,
      job_posting_ids: isPooled ? targetJobIds : undefined,
      dates,
      start_time: bulkForm.start_time,
      end_time: bulkForm.end_time,
      duration_minutes: bulkForm.duration_minutes || 20,
      buffer_minutes: bulkForm.buffer_minutes !== undefined ? bulkForm.buffer_minutes : 10,
      capacity: bulkForm.capacity || 1,
      mode: bulkForm.mode,
      status: bulkForm.status,
      meeting_link: bulkForm.meeting_link,
    });

    if (res.error) {
      setBulkFeedback({ success: false, message: res.error });
    } else {
      setBulkFeedback({ success: true, message: `Successfully generated slots across ${dates.length} days!` });
      loadSlots();
      setTimeout(() => setShowBulkModal(false), 1200);
    }
    setGeneratingBulk(false);
  };

  const todayStr = useMemo(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }, []);

  const overviewStats = useMemo(() => {
    const activeSlots = slots.filter(s => s.status !== 'cancelled');
    const totalSlots = activeSlots.length;
    const totalCapacity = activeSlots.reduce((acc, s) => acc + (s.capacity || 0), 0);
    const totalBooked = activeSlots.reduce((acc, s) => acc + (s.booked_count || 0), 0);
    const availableSeats = Math.max(0, totalCapacity - totalBooked);
    const fillRateVal = totalCapacity > 0 ? (totalBooked / totalCapacity) * 100 : 0;
    const fillRate = Math.round(fillRateVal);
    const fillRateDisplay = (Math.round(fillRateVal * 10) / 10).toFixed(1) + '%';

    let todayInterviewsCount = 0;
    let completedCount = 0;
    let absentCount = 0;
    const todayBookingsList: Array<{
      bookingId: string;
      slot: SlotWithBookings;
      booking: NonNullable<SlotWithBookings['bookings']>[0];
    }> = [];

    slots.forEach(s => {
      const isToday = s.slot_date === todayStr;
      (s.bookings || []).forEach(b => {
        const lifecycle = evaluateInterviewLifecycle({
          attendance_status: b.attendance_status,
          application_status: b.application?.status,
          session_status: (b as any).session?.status,
          evaluation: (b as any).evaluation,
        });

        if (lifecycle.isCompleted) completedCount++;
        if (lifecycle.isNoShow) absentCount++;
        if (isToday) {
          todayInterviewsCount++;
          todayBookingsList.push({
            bookingId: b.id,
            slot: s,
            booking: b,
          });
        }
      });
    });

    const pendingReschedules = rescheduleRequests.filter(r => r.status === 'pending').length;
    const pendingNoShows = noShowRequests.filter(r => r.status === 'pending' || r.status === 'awaiting_appeal').length;
    const unassignedSlots = activeSlots.filter(s => s.status === 'open' && !s.interviewer_name?.trim()).length;
    const pendingEvaluations = slots.reduce((acc, s) => {
      return acc + (s.bookings || []).filter(b => {
        const lifecycle = evaluateInterviewLifecycle({
          attendance_status: b.attendance_status,
          application_status: b.application?.status,
          session_status: (b as any).session?.status,
          evaluation: (b as any).evaluation,
        });
        return lifecycle.isEvaluationPending;
      }).length;
    }, 0);
    const slotsWithAvailableCapacity = activeSlots.filter(s => (s.booked_count || 0) < (s.capacity || 1)).length;
    const noShowRateVal = (completedCount + absentCount) > 0 ? (absentCount / (completedCount + absentCount)) * 100 : 0;
    const noShowRate = Math.round(noShowRateVal);
    const noShowRateDisplay = (Math.round(noShowRateVal * 10) / 10).toFixed(1) + '%';

    const modeBreakdown = {
      online: activeSlots.filter(s => s.mode === 'online').length,
      offline: activeSlots.filter(s => s.mode === 'offline').length,
      hybrid: activeSlots.filter(s => s.mode === 'hybrid').length,
    };

    return {
      totalSlots,
      totalCapacity,
      totalBooked,
      availableSeats,
      fillRate,
      fillRateVal,
      fillRateDisplay,
      todayInterviewsCount,
      completedCount,
      absentCount,
      noShowRate,
      noShowRateVal,
      noShowRateDisplay,
      pendingReschedules,
      pendingNoShows,
      unassignedSlots,
      pendingEvaluations,
      slotsWithAvailableCapacity,
      todayBookingsList,
      modeBreakdown,
    };
  }, [slots, rescheduleRequests, noShowRequests, todayStr]);

  const { upcoming7DaysSlots, upcomingDateRangeLabel } = useMemo(() => {
    const today = new Date();
    const nextWeek = new Date();
    nextWeek.setDate(today.getDate() + 7);
    const nwY = nextWeek.getFullYear();
    const nwM = String(nextWeek.getMonth() + 1).padStart(2, '0');
    const nwD = String(nextWeek.getDate()).padStart(2, '0');
    const nextWeekLocal = `${nwY}-${nwM}-${nwD}`;

    const filtered = slots
      .filter(s => s.status !== 'cancelled' && s.slot_date >= todayStr && s.slot_date <= nextWeekLocal)
      .sort((a, b) => `${a.slot_date} ${a.slot_time}`.localeCompare(`${b.slot_date} ${b.slot_time}`));

    const startLabel = today.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const endLabel = nextWeek.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const rangeLabel = `${startLabel} – ${endLabel} (Today + 7 Days Window)`;

    return {
      upcoming7DaysSlots: filtered,
      upcomingDateRangeLabel: rangeLabel,
    };
  }, [slots, todayStr]);

  const activeInterviewerIdSet = useMemo(() => {
    const active = interviewers.filter(i => (i as any).status === 'active' || (i as any).is_active !== false);
    const ids = new Set<string>();
    active.forEach(i => {
      if (i.id) ids.add(i.id);
      if (i.user_id) ids.add(i.user_id);
    });
    return ids;
  }, [interviewers]);

  const filteredSlots = useMemo(() => {
    let result = [...slots];

    // Search query
    if (slotSearchQuery.trim()) {
      const q = slotSearchQuery.toLowerCase();
      result = result.filter(s =>
        (s.job_posting?.title || '').toLowerCase().includes(q) ||
        (s.interviewer_name || '').toLowerCase().includes(q) ||
        s.slot_date.includes(q) ||
        (s.bookings || []).some(b =>
          (b.application?.candidate?.full_name || '').toLowerCase().includes(q) ||
          (b.application?.application_number || '').toLowerCase().includes(q) ||
          (b.application?.candidate?.mobile || '').includes(q)
        )
      );
    }

    // Job filter
    if (jobFilter) {
      if (jobFilter === 'pooled') {
        result = result.filter(s => !s.job_posting_id);
      } else {
        result = result.filter(s => s.job_posting_id === jobFilter);
      }
    }

    // Round filter
    if (roundFilter && roundFilter !== 'all') {
      const rNum = Number(roundFilter);
      result = result.filter(s => (s.round_number || 1) === rNum);
    }

    // Interviewer filter
    if (interviewerFilter && interviewerFilter !== 'all') {
      if (interviewerFilter === 'unassigned') {
        result = result.filter(s => !s.interviewer_name?.trim());
      } else {
        result = result.filter(s => (s.interviewer_name || '').toLowerCase().includes(interviewerFilter.toLowerCase()));
      }
    }

    // Slot status filter (Open, Partially Booked, Full, Closed/Completed, Cancelled, Unassigned)
    if (slotStatusFilter && slotStatusFilter !== 'all') {
      if (slotStatusFilter === 'partially_booked') {
        result = result.filter(s => s.status === 'open' && (s.booked_count || 0) > 0 && (s.booked_count || 0) < (s.capacity || 0));
      } else if (slotStatusFilter === 'unassigned') {
        result = result.filter(s => !s.interviewer_name?.trim());
      } else {
        result = result.filter(s => s.status === slotStatusFilter);
      }
    }

    // Availability filter
    if (availabilityFilter && availabilityFilter !== 'all') {
      if (availabilityFilter === 'available') {
        result = result.filter(s => (s.capacity || 0) - (s.booked_count || 0) > 0 && s.status === 'open');
      } else if (availabilityFilter === 'full') {
        result = result.filter(s => (s.capacity || 0) <= (s.booked_count || 0) || s.status === 'full');
      }
    }

    // Date range filter
    if (dateRangeFilter === 'today') {
      result = result.filter(s => s.slot_date === todayStr);
    } else if (dateRangeFilter === 'tomorrow') {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomStr = tomorrow.toISOString().split('T')[0];
      result = result.filter(s => s.slot_date === tomStr);
    } else if (dateRangeFilter === 'this_week') {
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      const nwStr = nextWeek.toISOString().split('T')[0];
      result = result.filter(s => s.slot_date >= todayStr && s.slot_date <= nwStr);
    }

    // Sorting
    result.sort((a, b) => {
      if (sortField === 'date') {
        if (sortDirection === 'asc') {
          // Upcoming slots first (slot_date >= todayStr) ascending, then past slots
          const isUpcomingA = a.slot_date >= todayStr;
          const isUpcomingB = b.slot_date >= todayStr;
          if (isUpcomingA !== isUpcomingB) {
            return isUpcomingA ? -1 : 1;
          }
          const dComp = a.slot_date.localeCompare(b.slot_date);
          if (dComp !== 0) return dComp;
          return a.slot_time.localeCompare(b.slot_time);
        } else {
          const dComp = b.slot_date.localeCompare(a.slot_date);
          if (dComp !== 0) return dComp;
          return b.slot_time.localeCompare(a.slot_time);
        }
      }
      if (sortField === 'capacity') {
        const diff = (a.capacity || 0) - (b.capacity || 0);
        return sortDirection === 'asc' ? diff : -diff;
      }
      if (sortField === 'booked') {
        const diff = (a.booked_count || 0) - (b.booked_count || 0);
        return sortDirection === 'asc' ? diff : -diff;
      }
      return 0;
    });

    return result;
  }, [slots, slotSearchQuery, jobFilter, roundFilter, interviewerFilter, slotStatusFilter, availabilityFilter, dateRangeFilter, sortField, sortDirection, todayStr]);

  const totalPages = Math.max(1, Math.ceil(filteredSlots.length / pageSize));
  const paginatedSlots = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredSlots.slice(start, start + pageSize);
  }, [filteredSlots, currentPage, pageSize]);

  useEffect(() => {
    loadSlots();
    loadNoShows();
    loadReschedules();
    loadInterviewersData();
    loadStaffList();
  }, [loadSlots, loadNoShows, loadReschedules, loadInterviewersData, loadStaffList]);

  useEffect(() => {
    listAllJobs().then(r => setJobs((r.data ?? []).map(j => {
      const alloc = (j.vacancy_allocations || {}) as any;
      const status: PositionInterviewStatus = alloc.interview_status ||
        ((j as any).interview_booking_enabled === false ? 'paused' : 'active');
      return {
        id: j.id,
        title: j.title,
        status: j.status,
        interview_status: status,
        interview_status_reason: alloc.interview_status_reason || null,
        interview_effective_date: alloc.interview_effective_date || null,
        interview_expected_resume_date: alloc.interview_expected_resume_date || null,
        interview_allow_future_reopen: alloc.interview_allow_future_reopen ?? null,
        interview_cancel_scope: alloc.interview_cancel_scope || null,
        interview_history: Array.isArray(alloc.interview_history) ? alloc.interview_history : [],
        interview_updated_at: alloc.interview_updated_at || null,
      };
    })));
  }, []);

  const handleOpenLifecycleModal = (job: typeof jobs[0], targetStatus: PositionInterviewStatus) => {
    setLifecycleModalJob(job);
    setLifecycleTargetStatus(targetStatus);
    setLifecycleReason('');
    const today = new Date().toISOString().split('T')[0];
    setLifecycleEffectiveDate(today);
    const defaultResumeDate = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
    setLifecycleExpectedResumeDate(targetStatus === 'on_hold' || targetStatus === 'paused' ? defaultResumeDate : '');
    setLifecycleAllowReopen(true);
    setLifecycleCancelScope('new_only');
  };

  const handleSaveLifecycleStatus = async () => {
    if (!lifecycleModalJob) return;
    setLifecycleSaving(true);
    const jobId = lifecycleModalJob.id;
    const oldStatus = lifecycleModalJob.interview_status || 'active';
    const newStatus = lifecycleTargetStatus;
    const reason = lifecycleReason.trim();

    // Optimistic UI update
    setJobs(prev => prev.map(j => {
      if (j.id !== jobId) return j;
      const history: PositionInterviewHistoryEntry[] = [...(j.interview_history || [])];
      history.push({
        timestamp: new Date().toISOString(),
        old_status: oldStatus,
        new_status: newStatus,
        changed_by: 'HR Admin',
        reason: reason || undefined,
        effective_date: lifecycleEffectiveDate || undefined,
        expected_resume_date: (newStatus === 'on_hold' || newStatus === 'paused') ? (lifecycleExpectedResumeDate || undefined) : undefined,
        allow_future_reopen: newStatus === 'booking_closed' ? lifecycleAllowReopen : undefined,
        cancel_scope: newStatus === 'cancelled' ? lifecycleCancelScope : undefined,
      });
      return {
        ...j,
        interview_status: newStatus,
        interview_status_reason: reason || null,
        interview_effective_date: lifecycleEffectiveDate || null,
        interview_expected_resume_date: (newStatus === 'on_hold' || newStatus === 'paused') ? (lifecycleExpectedResumeDate || null) : null,
        interview_allow_future_reopen: newStatus === 'booking_closed' ? lifecycleAllowReopen : null,
        interview_cancel_scope: newStatus === 'cancelled' ? lifecycleCancelScope : null,
        interview_history: history,
        interview_updated_at: new Date().toISOString(),
      };
    }));

    const res = await updateJobInterviewLifecycle(jobId, newStatus, {
      reason: reason || undefined,
      changedBy: 'HR Admin',
      effectiveDate: lifecycleEffectiveDate || undefined,
      expectedResumeDate: (newStatus === 'on_hold' || newStatus === 'paused') ? (lifecycleExpectedResumeDate || undefined) : undefined,
      allowFutureReopen: newStatus === 'booking_closed' ? lifecycleAllowReopen : undefined,
      cancelScope: newStatus === 'cancelled' ? lifecycleCancelScope : undefined,
    });
    if (res.error) {
      console.error('Failed to update interview lifecycle:', res.error);
      // rollback on error
      setJobs(prev => prev.map(j => j.id === jobId ? lifecycleModalJob : j));
    }
    setLifecycleSaving(false);
    setLifecycleModalJob(null);
  };

  const handleQuickResumeJob = async (job: typeof jobs[0]) => {
    setTogglingJobId(job.id);
    const jobId = job.id;
    const oldStatus = job.interview_status;
    const newStatus: PositionInterviewStatus = 'active';
    const reason = 'Resumed active interview booking';
    const today = new Date().toISOString().split('T')[0];

    setJobs(prev => prev.map(j => {
      if (j.id !== jobId) return j;
      const history: PositionInterviewHistoryEntry[] = [...(j.interview_history || [])];
      history.push({
        timestamp: new Date().toISOString(),
        old_status: oldStatus,
        new_status: newStatus,
        changed_by: 'HR Admin',
        reason,
        effective_date: today,
      });
      return {
        ...j,
        interview_status: newStatus,
        interview_status_reason: reason,
        interview_effective_date: today,
        interview_expected_resume_date: null,
        interview_allow_future_reopen: null,
        interview_cancel_scope: null,
        interview_history: history,
        interview_updated_at: new Date().toISOString(),
      };
    }));

    const res = await updateJobInterviewLifecycle(jobId, newStatus, {
      reason,
      changedBy: 'HR Admin',
      effectiveDate: today,
    });
    if (res.error) {
      console.error('Failed to resume interview booking:', res.error);
      setJobs(prev => prev.map(j => j.id === jobId ? job : j));
    }
    setTogglingJobId(null);
  };

  useEffect(() => {
    if (activeTab === 'interviewers' || activeTab === 'schedules') {
      loadInterviewersData();
      loadStaffList();
    } else if (activeTab === 'reschedules') {
      loadReschedules();
    } else if (activeTab === 'noshows') {
      loadNoShows();
    }
  }, [activeTab, loadInterviewersData, loadStaffList, loadReschedules, loadNoShows]);

  useEffect(() => {
    if (selectedInterviewerId) {
      getInterviewerSchedules(selectedInterviewerId).then(r => setSchedules(r.data));
      getInterviewerOverrides(selectedInterviewerId).then(r => setOverrides(r.data));
    }
  }, [selectedInterviewerId]);

  const openCreate = () => { setEditingId(null); setForm(EMPTY_FORM); setShowForm(true); };
  const openEdit = (slot: SlotWithBookings) => {
    setEditingId(slot.id);
    setForm({
      job_posting_id: slot.job_posting_id || 'all',
      slot_date: slot.slot_date,
      slot_time: slot.slot_time,
      interviewer_name: (slot as unknown as { interviewer_name?: string }).interviewer_name ?? '',
      mode: slot.mode as InterviewMode,
      location_or_link: slot.location_or_link ?? '',
      capacity: slot.capacity || 1,
      status: slot.status as SlotStatus,
    });
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.job_posting_id || !form.slot_date || !form.slot_time) return;
    setSaving(true);
    const resolvedJobId = (!form.job_posting_id || form.job_posting_id === 'all') ? null : form.job_posting_id;
    const payload = {
      job_posting_id: resolvedJobId,
      slot_date: form.slot_date,
      slot_time: form.slot_time,
      interviewer_name: form.interviewer_name,
      mode: form.mode,
      location_or_link: form.location_or_link,
      capacity: form.capacity || 1,
      status: form.status,
    };
    if (editingId) {
      await updateInterviewSlot(editingId, payload as any);
    } else {
      await createInterviewSlot(payload as Parameters<typeof createInterviewSlot>[0]);
    }
    setSaving(false);
    setShowForm(false);
    loadSlots();
  };

  const handleAttendance = async (bookingId: string, status: 'present' | 'absent') => {
    setAttendanceLoading(bookingId);
    if (status === 'absent') {
      await recordNoShow(bookingId, 'Candidate marked absent by interviewer');
    } else {
      await updateInterviewAttendance(bookingId, 'present');
    }
    setAttendanceLoading(null);
    loadSlots();
  };

  const handleApproveReattempt = async (bookingId: string) => {
    setAttendanceLoading(bookingId);
    await approveNoShowReattempt(bookingId, 'Admin approved single re-attempt');
    setAttendanceLoading(null);
    loadSlots();
  };

  const selectedStaff = staffList.find(s => s.id === newInterviewerUserId);
  const existingInterviewStatus = interviewers.find(i => i.user_id === newInterviewerUserId);

  const handleAuthorizeInterviewer = async () => {
    if (!newInterviewerUserId.trim()) return;
    setAuthorizing(true);
    setAuthFeedback(null);
    try {
      const res = await authorizeInterviewer(
        newInterviewerUserId.trim(),
        newInterviewerMeetLink.trim() || undefined,
        selectedStaff?.designation || undefined
      );
      if (res.error) {
        setAuthFeedback({ type: 'error', message: res.error.message || 'Failed to authorize interviewer.' });
      } else {
        setAuthFeedback({ type: 'success', message: `Successfully authorized ${selectedStaff?.full_name || 'Staff User'} as an interviewer.` });
        setNewInterviewerUserId('');
        setNewInterviewerMeetLink('');
        loadInterviewersData();
      }
    } catch (err: unknown) {
      setAuthFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Error authorizing interviewer' });
    } finally {
      setAuthorizing(false);
    }
  };

  const handleQuickReactivate = async (interviewerId: string) => {
    setAuthorizing(true);
    setAuthFeedback(null);
    const res = await toggleInterviewerStatus(interviewerId, true);
    if (res.error) {
      setAuthFeedback({ type: 'error', message: res.error.message });
    } else {
      setAuthFeedback({ type: 'success', message: 'Interviewer reactivated successfully.' });
      setNewInterviewerUserId('');
      loadInterviewersData();
    }
    setAuthorizing(false);
  };

  const openDeauthModal = (intv: RmsInterviewer) => {
    setDeauthModal({
      isOpen: true,
      interviewer: intv,
      reason: 'On Leave',
      customReason: '',
      submitting: false,
    });
  };

  const handleConfirmDeauth = async () => {
    if (!deauthModal.interviewer) return;
    setDeauthModal(prev => ({ ...prev, submitting: true }));
    const finalReason = deauthModal.reason === 'Other' ? (deauthModal.customReason || 'Deauthorized by admin') : deauthModal.reason;
    const res = await toggleInterviewerStatus(deauthModal.interviewer.id, false, finalReason);
    if (res.error) {
      setAuthFeedback({ type: 'error', message: res.error.message });
    } else {
      setAuthFeedback({ type: 'success', message: `Interviewer ${deauthModal.interviewer.user_profile?.full_name || ''} deauthorized.` });
      loadInterviewersData();
    }
    setDeauthModal(prev => ({ ...prev, isOpen: false, submitting: false }));
  };

  const handleToggleInterviewerActive = async (intv: RmsInterviewer) => {
    if (intv.is_active) {
      openDeauthModal(intv);
    } else {
      const res = await toggleInterviewerStatus(intv.id, true);
      if (res.error) {
        setAuthFeedback({ type: 'error', message: res.error.message });
      } else {
        setAuthFeedback({ type: 'success', message: 'Interviewer reactivated.' });
        loadInterviewersData();
      }
    }
  };

  const openAuditModal = async (intv: RmsInterviewer) => {
    setAuditModal({
      isOpen: true,
      interviewer: intv,
      logs: [],
      loading: true,
    });
    const res = await getInterviewerAuditHistory(intv.id);
    setAuditModal(prev => ({
      ...prev,
      logs: res.data || [],
      loading: false,
    }));
  };

  const handleSaveDaySchedule = async (dayOfWeek: number, startTime: string, endTime: string, capacity: number) => {
    if (!selectedInterviewerId) return;
    setSavingSchedule(true);
    await upsertInterviewerSchedule({
      interviewer_id: selectedInterviewerId,
      day_of_week: dayOfWeek,
      start_time: startTime,
      end_time: endTime,
      daily_capacity: capacity,
      is_active: true,
    });
    const { data } = await getInterviewerSchedules(selectedInterviewerId);
    setSchedules(data);
    setSavingSchedule(false);
  };

  const handleAddOverride = async () => {
    if (!selectedInterviewerId || !newOverrideDate) return;
    await createInterviewerOverride({
      interviewer_id: selectedInterviewerId,
      override_date: newOverrideDate,
      is_leave: newOverrideIsLeave,
      reason: newOverrideReason,
    });
    const { data } = await getInterviewerOverrides(selectedInterviewerId);
    setOverrides(data);
    setNewOverrideReason('');
  };

  const handleReviewReschedule = async (
    requestId: string,
    action: 'approved' | 'rejected',
    remarks?: string,
  ) => {
    setReviewingId(requestId);
    try {
      const effectiveRemarks = (remarks ?? adminRemarks).trim() || (action === 'approved' ? 'Approved by Admin/HR' : 'Rejected by Admin/HR');
      const { error } = await reviewRescheduleRequest(requestId, action, effectiveRemarks);
      if (error) {
        alert(`Failed to process reschedule review: ${error}`);
      } else {
        setAdminRemarks('');
        await Promise.all([loadReschedules(), loadSlots()]);
      }
    } finally {
      setReviewingId(null);
    }
  };

  const handleAdminReassignSlot = async (bookingId: string, newSlotId: string, reason: string) => {
    const { error } = await adminReassignInterviewSlot(bookingId, newSlotId, reason);
    if (error) {
      alert(`Failed to reassign slot: ${error}`);
      return;
    }
    setDrawerSlot(null);
    await loadSlots();
  };

  const handleSaveMeetLink = async (bookingId: string) => {
    const link = (meetLinkInputs[bookingId] ?? '').trim();
    setSavingMeetLinkId(bookingId);
    setMeetLinkMsg(null);
    try {
      const { error } = await updateBookingMeetLink(bookingId, link);
      if (error) {
        setMeetLinkMsg({ id: bookingId, success: false, text: error });
      } else {
        setMeetLinkMsg({ id: bookingId, success: true, text: 'Google Meet link saved successfully!' });
        loadSlots();
      }
    } catch (err: any) {
      setMeetLinkMsg({ id: bookingId, success: false, text: err?.message || 'Failed to update meeting link.' });
    } finally {
      setSavingMeetLinkId(null);
    }
  };

  const f = (k: keyof SlotForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(p => ({ ...p, [k]: k === 'capacity' ? Number(e.target.value) : e.target.value }));

  return (
    <div className="space-y-6">
      {/* Top Navigation Tabs */}
      <div className="flex border-b border-primary-200 gap-1 overflow-x-auto pb-1">
        <button
          onClick={() => setActiveTab('overview')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'overview'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <BarChart3 className="w-4 h-4" /> Operations Overview
        </button>
        <button
          onClick={() => setActiveTab('slots')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'slots'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <Calendar className="w-4 h-4" /> Slots &amp; Scheduling
        </button>
        <button
          onClick={() => setActiveTab('cockpit')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'cockpit'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <Video className="w-4 h-4" /> Interviewer Cockpit
        </button>
        <button
          onClick={() => setActiveTab('interviewers')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'interviewers'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <UserCheck className="w-4 h-4" /> Interviewer Pool ({interviewers.length})
        </button>
        <button
          onClick={() => setActiveTab('schedules')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'schedules'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <Clock className="w-4 h-4" /> Weekly Schedules &amp; Leaves
        </button>
        <button
          onClick={() => setActiveTab('reschedules')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'reschedules'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <RefreshCw className="w-4 h-4" /> Reschedules ({rescheduleRequests.filter(r => r.status === 'pending').length})
        </button>
        <button
          onClick={() => setActiveTab('noshows')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all ${
            activeTab === 'noshows'
              ? 'bg-primary-900 text-white border-b-2 border-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
          }`}
        >
          <AlertCircle className="w-4 h-4" /> No-Shows &amp; Appeals ({noShowRequests.filter(r => r.status === 'pending' || r.status === 'awaiting_appeal').length})
        </button>
      </div>

      {/* ── TAB 0: OPERATIONS OVERVIEW (COMMAND CENTER) ────────── */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Executive Header */}
          <div className="bg-gradient-to-r from-primary-950 via-primary-900 to-primary-950 text-white rounded-2xl px-6 py-4.5 shadow-md border border-primary-800">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-primary-300 uppercase tracking-wider mb-1">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  MAHA-AGRI Recruitment Management System
                </div>
                <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white">
                  Interview Operations &amp; Scheduling Command Center
                </h2>
                <p className="text-xs md:text-sm text-primary-200 mt-1 max-w-2xl">
                  Real-time leadership monitoring, candidate booking velocity, panel capacity utilization, and operational exception triage.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => { setShowForm(true); setEditingId(null); setForm(EMPTY_FORM); setActiveTab('slots'); }}
                  className="flex items-center gap-2 px-3.5 py-2 bg-white text-primary-950 hover:bg-primary-50 text-xs font-bold rounded-xl shadow-xs transition-colors"
                >
                  <Plus className="w-4 h-4 text-primary-900" />
                  Schedule Slot
                </button>
                <button
                  type="button"
                  onClick={() => { setShowBulkModal(true); setActiveTab('slots'); }}
                  className="flex items-center gap-2 px-3.5 py-2 bg-primary-800/80 hover:bg-primary-700/80 text-white text-xs font-semibold rounded-xl border border-primary-600/50 shadow-xs transition-colors"
                >
                  <Layers className="w-4 h-4" />
                  Bulk Generator
                </button>
                <button
                  type="button"
                  onClick={() => { loadSlots(); loadNoShows(); loadReschedules(); loadInterviewersData(); }}
                  className="p-2 bg-primary-800/60 hover:bg-primary-700 text-primary-200 hover:text-white rounded-xl border border-primary-700 transition-colors"
                  title="Refresh Operational Metrics"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* 5 Reorganized Operational KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {/* Card 1: Active Slots */}
            <div
              onClick={() => { setSlotStatusFilter('all'); setActiveTab('slots'); }}
              className="bg-white rounded-xl p-3.5 border border-primary-200/80 shadow-xs flex flex-col justify-between cursor-pointer hover:border-primary-400 hover:shadow-sm transition-all"
              title="Click to view all active slots"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-primary-500 uppercase tracking-wider">Active Slots</span>
                <Calendar className="w-4 h-4 text-primary-400" />
              </div>
              <div className="mt-2">
                <div className="text-2xl font-black text-primary-950">{overviewStats.totalSlots}</div>
                <div className="text-[11px] text-primary-500 mt-0.5">
                  {overviewStats.modeBreakdown.online} Online &bull; {overviewStats.modeBreakdown.offline} Offline
                </div>
              </div>
            </div>

            {/* Card 2: Booked Seats */}
            <div
              onClick={() => { setAvailabilityFilter('all'); setActiveTab('slots'); }}
              className="bg-white rounded-xl p-3.5 border border-primary-200/80 shadow-xs flex flex-col justify-between cursor-pointer hover:border-blue-300 hover:shadow-sm transition-all"
              title="Click to view booked candidate capacity"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-primary-500 uppercase tracking-wider">Booked Seats</span>
                <Users className="w-4 h-4 text-blue-500" />
              </div>
              <div className="mt-2">
                <div className="text-2xl font-black text-blue-700">{overviewStats.totalBooked}</div>
                <div className="text-[11px] text-primary-500 mt-0.5">
                  of {overviewStats.totalCapacity} total seats
                </div>
              </div>
            </div>

            {/* Card 3: Fill Rate */}
            <div
              onClick={() => { setActiveTab('slots'); }}
              className="bg-white rounded-xl p-3.5 border border-primary-200/80 shadow-xs flex flex-col justify-between cursor-pointer hover:border-emerald-300 hover:shadow-sm transition-all"
              title="Click to manage seat capacity"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-primary-500 uppercase tracking-wider">Fill Rate</span>
                <TrendingUp className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="mt-2">
                <div className="text-2xl font-black text-emerald-700">{overviewStats.fillRateDisplay}</div>
                <div className="w-full bg-primary-100 rounded-full h-1.5 mt-1.5 overflow-hidden">
                  <div
                    className="bg-emerald-600 h-1.5 rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(overviewStats.fillRateVal, 100)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Card 4: Completed Interviews */}
            <div
              onClick={() => { setActiveTab('cockpit'); }}
              className="bg-white rounded-xl p-3.5 border border-primary-200/80 shadow-xs flex flex-col justify-between cursor-pointer hover:border-green-300 hover:shadow-sm transition-all"
              title="Click to open Interviewer Cockpit"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-primary-500 uppercase tracking-wider">Completed</span>
                <CheckCircle2 className="w-4 h-4 text-green-500" />
              </div>
              <div className="mt-2">
                <div className="text-2xl font-black text-green-700">{overviewStats.completedCount}</div>
                <div className="text-[11px] text-green-600 mt-0.5">
                  Present &amp; evaluated
                </div>
              </div>
            </div>

            {/* Card 5: No-Show Rate */}
            <div
              onClick={() => { setActiveTab('noshows'); }}
              className="bg-white rounded-xl p-3.5 border border-primary-200/80 shadow-xs flex flex-col justify-between cursor-pointer hover:border-rose-300 hover:shadow-sm transition-all"
              title="Click to review No-Shows & Appeals"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-primary-500 uppercase tracking-wider">No-Show Rate</span>
                <AlertTriangle className="w-4 h-4 text-rose-500" />
              </div>
              <div className="mt-2">
                <div className="text-2xl font-black text-rose-700">{overviewStats.noShowRateDisplay}</div>
                <div className="text-[11px] text-rose-600 mt-0.5">
                  {overviewStats.absentCount} absent total
                </div>
              </div>
            </div>
          </div>

          {/* Priority Operations Triage Hub */}
          <div className="bg-white rounded-2xl border border-primary-200/80 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-500" />
                <h3 className="text-xs font-bold text-primary-950 uppercase tracking-wider">Priority Operations Triage</h3>
              </div>
              <span className="text-[11px] text-primary-500">Realtime Operational Action Items</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => { setInterviewerFilter('unassigned'); setActiveTab('slots'); }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  overviewStats.unassignedSlots > 0 ? 'bg-blue-50/60 border-blue-200 hover:bg-blue-100/60' : 'bg-primary-50/40 border-primary-100 hover:bg-primary-100/40'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className={overviewStats.unassignedSlots > 0 ? 'text-blue-900' : 'text-primary-700'}>Unassigned Slots</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${overviewStats.unassignedSlots > 0 ? 'bg-blue-200 text-blue-900 font-extrabold' : 'bg-primary-200 text-primary-600'}`}>
                    {overviewStats.unassignedSlots}
                  </span>
                </div>
                <p className="text-[11px] text-primary-500 mt-1">Assign panelists to slots</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('cockpit')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  overviewStats.pendingEvaluations > 0 ? 'bg-indigo-50/60 border-indigo-200 hover:bg-indigo-100/60' : 'bg-primary-50/40 border-primary-100 hover:bg-primary-100/40'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className={overviewStats.pendingEvaluations > 0 ? 'text-indigo-900' : 'text-primary-700'}>Pending Evaluations</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${overviewStats.pendingEvaluations > 0 ? 'bg-indigo-200 text-indigo-900 font-extrabold' : 'bg-primary-200 text-primary-600'}`}>
                    {overviewStats.pendingEvaluations}
                  </span>
                </div>
                <p className="text-[11px] text-primary-500 mt-1">Submit rubric evaluations</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('reschedules')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  overviewStats.pendingReschedules > 0 ? 'bg-amber-50/60 border-amber-200 hover:bg-amber-100/60' : 'bg-primary-50/40 border-primary-100 hover:bg-primary-100/40'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className={overviewStats.pendingReschedules > 0 ? 'text-amber-900' : 'text-primary-700'}>Reschedule Queue</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${overviewStats.pendingReschedules > 0 ? 'bg-amber-200 text-amber-900 font-extrabold' : 'bg-primary-200 text-primary-600'}`}>
                    {overviewStats.pendingReschedules}
                  </span>
                </div>
                <p className="text-[11px] text-primary-500 mt-1">Approve candidate requests</p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('noshows')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  overviewStats.pendingNoShows > 0 ? 'bg-rose-50/60 border-rose-200 hover:bg-rose-100/60' : 'bg-primary-50/40 border-primary-100 hover:bg-primary-100/40'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className={overviewStats.pendingNoShows > 0 ? 'text-rose-900' : 'text-primary-700'}>No-Show Appeals</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${overviewStats.pendingNoShows > 0 ? 'bg-rose-200 text-rose-900 font-extrabold' : 'bg-primary-200 text-primary-600'}`}>
                    {overviewStats.pendingNoShows}
                  </span>
                </div>
                <p className="text-[11px] text-primary-500 mt-1">Triage 15-day appeals</p>
              </button>
            </div>
          </div>

          {/* Today's Schedule Live Radar */}
          <div className="bg-white rounded-2xl border border-primary-200/80 shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-primary-200/80 flex flex-wrap items-center justify-between gap-3 bg-primary-50/50">
              <div className="flex items-center gap-2.5">
                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <h3 className="text-sm font-bold text-primary-950">Today's Live Interview Queue</h3>
                <span className="text-xs text-primary-500 font-medium">({todayStr})</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-primary-200 text-primary-800 font-semibold">
                  {overviewStats.todayBookingsList.length} candidate{overviewStats.todayBookingsList.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveTab('cockpit')}
                  className="flex items-center gap-1.5 text-xs font-bold text-primary-800 hover:text-primary-950 hover:underline cursor-pointer"
                >
                  Open Cockpit View &rarr;
                </button>
              </div>
            </div>

            {overviewStats.todayBookingsList.length === 0 ? (
              <div className="p-8 text-center">
                <div className="w-12 h-12 rounded-full bg-primary-100 flex items-center justify-center text-primary-400 mx-auto mb-3">
                  <CalendarCheck className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-primary-800">No Interviews Scheduled for Today</h4>
                <p className="text-xs text-primary-500 mt-1 max-w-sm mx-auto">
                  There are no candidate interview bookings on record for {todayStr}. Use Slots &amp; Scheduling to create or open upcoming slots.
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    onClick={() => setActiveTab('slots')}
                    className="px-3.5 py-1.5 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors cursor-pointer"
                  >
                    View All Schedules
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-primary-100/50 text-primary-600 font-semibold border-b border-primary-200/80">
                    <tr>
                      <th className="py-2.5 px-4">Time</th>
                      <th className="py-2.5 px-4">Candidate</th>
                      <th className="py-2.5 px-4">Position</th>
                      <th className="py-2.5 px-4">Interviewer / Panel</th>
                      <th className="py-2.5 px-4">Mode</th>
                      <th className="py-2.5 px-4">Readiness &amp; Status</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-primary-100">
                    {overviewStats.todayBookingsList.map(({ bookingId, slot, booking }) => {
                      const meetLink = booking.google_meet_link || slot.location_or_link || '';
                      const hasValidUrl = isValidMeetingUrl(meetLink);
                      const readiness = evaluateInterviewReadiness(slot, booking, activeInterviewerIdSet);
                      const attendance = getAttendanceDisplay(booking);
                      const readinessDisplay = getReadinessDisplay(readiness);
                      const timeBadge = getSlotTimeStateBadge(slot.slot_time);
                      const lifecycle = evaluateInterviewLifecycle({
                        attendance_status: booking.attendance_status,
                        application_status: booking.application?.status,
                        session_status: (booking as any).session?.status,
                        cancelled_at: (booking as any).cancelled_at,
                        no_show_recorded_at: (booking as any).no_show_recorded_at,
                        evaluation: (booking as any).evaluation,
                      });

                      return (
                        <tr key={bookingId} className="hover:bg-primary-50/40 transition-colors">
                          <td className="py-3 px-4 font-bold text-primary-950 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-primary-400" />
                              {formatDisplayTime(slot.slot_time)}
                            </div>
                            <div className="mt-1">
                              <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${timeBadge.bg} ${timeBadge.text} ${timeBadge.border}`}>
                                {timeBadge.dot && <span className={`w-1.5 h-1.5 rounded-full ${timeBadge.dot}`} />}
                                {timeBadge.label}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-primary-900">
                              {booking.application?.candidate?.full_name || 'Candidate'}
                            </div>
                            <div className="text-[11px] text-primary-500 font-mono">
                              {maskMobileNumber(booking.application?.candidate?.mobile)} &bull; {booking.application?.application_number || ''}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-primary-800 font-medium">
                            {booking.application?.job_posting?.title || slot.job_posting?.title || 'Job Position'}
                          </td>
                          <td className="py-3 px-4 text-primary-700">
                            {slot.interviewer_name ? (
                              <span className="font-semibold text-primary-900">{slot.interviewer_name}</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => { setSelectedSlot(slot); }}
                                className="inline-flex items-center justify-center gap-1.5 w-[118px] h-[40px] text-amber-800 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-xl text-xs font-bold cursor-pointer transition-colors shadow-2xs"
                              >
                                <UserX className="w-3.5 h-3.5 text-amber-600" />
                                Assign Panelist
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              slot.mode === 'online' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                              slot.mode === 'offline' ? 'bg-orange-50 text-orange-700 border border-orange-200' :
                              'bg-purple-50 text-purple-700 border border-purple-200'
                            }`}>
                              {slot.mode === 'online' && <Monitor className="w-3 h-3" />}
                              {slot.mode === 'offline' && <MapPin className="w-3 h-3" />}
                              {slot.mode === 'hybrid' && <Link2 className="w-3 h-3" />}
                              {slot.mode.charAt(0).toUpperCase() + slot.mode.slice(1)}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-col gap-1.5 items-start">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] uppercase tracking-wider font-semibold text-primary-400">Attendance:</span>
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-black tracking-wide border ${attendance.colorClass}`}>
                                  {attendance.label}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] uppercase tracking-wider font-semibold text-primary-400">Lifecycle:</span>
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${lifecycle.statusBadgeClass.bg} ${lifecycle.statusBadgeClass.text} ${lifecycle.statusBadgeClass.border}`}>
                                  {lifecycle.displayLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] uppercase tracking-wider font-semibold text-primary-400">Readiness:</span>
                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                  readinessDisplay.isReady
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${readinessDisplay.isReady ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                                  {readinessDisplay.label}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {hasValidUrl && (
                                <a
                                  href={meetLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center justify-center gap-1 px-3 h-[38px] bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl border border-blue-200 transition-colors shadow-2xs"
                                  title="Join Google Meet"
                                >
                                  <Video className="w-3.5 h-3.5 text-blue-600" />
                                  Meet
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (readiness.isReady) {
                                    navigate(`/admin/rms/interview/${bookingId}`);
                                  }
                                }}
                                disabled={!readiness.isReady}
                                title={
                                  readiness.isReady
                                    ? 'Launch Interview Cockpit'
                                    : `Launch blocked: ${readiness.badges.join(', ') || 'Requirements not satisfied'}`
                                }
                                className={`inline-flex items-center justify-center gap-1.5 px-3.5 h-[38px] text-xs font-bold rounded-xl transition-all ${
                                  readiness.isReady
                                    ? 'bg-primary-950 hover:bg-primary-900 text-white shadow-xs cursor-pointer active:scale-95'
                                    : 'bg-neutral-100 text-neutral-400 border border-neutral-200 cursor-not-allowed opacity-75'
                                }`}
                              >
                                <Video className="w-3.5 h-3.5" />
                                Launch Cockpit
                              </button>
                            </div>
                            {!readiness.isReady && (
                              <div className="text-[10px] text-amber-700 font-medium text-right mt-1 truncate max-w-[210px] ml-auto" title={readiness.badges.join(', ')}>
                                Blocked: {readiness.badges.join(', ')}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Upcoming Next 7 Days Timeline Strip */}
          <div className="bg-white rounded-2xl border border-primary-200/80 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-primary-200/80 flex items-center justify-between bg-primary-50/50">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-primary-600" />
                <h3 className="text-xs font-bold text-primary-950 uppercase tracking-wider flex items-center gap-1.5 flex-wrap">
                  <span>Next 7 Days Timeline</span>
                  <span className="text-[11px] font-medium text-primary-600 font-mono">({upcomingDateRangeLabel})</span>
                </h3>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-200 text-primary-800 font-semibold">
                  {upcoming7DaysSlots.length} slot{upcoming7DaysSlots.length === 1 ? '' : 's'}
                </span>
              </div>
              <button
                onClick={() => setActiveTab('slots')}
                className="text-xs font-bold text-primary-800 hover:text-primary-950 hover:underline cursor-pointer"
              >
                View Full Calendar &rarr;
              </button>
            </div>
            {upcoming7DaysSlots.length === 0 ? (
              <div className="p-6 text-center text-xs text-primary-500">
                No interview slots scheduled for the next 7 days.
              </div>
            ) : (
              <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {upcoming7DaysSlots.slice(0, 6).map(slot => {
                  const readiness = evaluateInterviewReadiness(slot, undefined, activeInterviewerIdSet);
                  const isFull = (slot.booked_count || 0) >= (slot.capacity || 1);
                  const readinessText = readiness.isReady
                    ? 'READY'
                    : (readiness.badges.length > 0 ? `NOT READY — ${readiness.badges[0].toUpperCase()}` : 'NOT READY');

                  return (
                    <div
                      key={slot.id}
                      onClick={() => setSelectedSlot(slot)}
                      className="p-3.5 rounded-xl border border-primary-200/90 hover:border-primary-400 hover:shadow-xs transition-all cursor-pointer bg-white flex flex-col justify-between gap-2.5"
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-primary-100">
                        <div className="flex items-center gap-1.5 font-bold text-xs text-primary-950">
                          <Calendar className="w-3.5 h-3.5 text-primary-600" />
                          <span>{formatDisplayDate(slot.slot_date)}</span>
                          <span className="text-primary-300">&bull;</span>
                          <Clock className="w-3.5 h-3.5 text-primary-400" />
                          <span>{formatDisplayTime(slot.slot_time)}</span>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          readiness.isReady
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}>
                          {readiness.isReady ? 'READY' : 'NOT READY'}
                        </span>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-primary-500 text-[11px] font-medium">Position:</span>
                          <span className="font-bold text-primary-900 truncate max-w-[170px]" title={slot.job_posting?.title || 'All Live Roles (Pooled)'}>
                            {slot.job_posting?.title || (
                              <span className="text-emerald-800 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded text-[11px] border border-emerald-200">
                                🌟 All Live Roles
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-primary-500 text-[11px] font-medium">Panel:</span>
                          <span className="font-medium text-primary-800 truncate max-w-[170px]">
                            {slot.interviewer_name ? (
                              <span className="font-semibold text-primary-900">{slot.interviewer_name}</span>
                            ) : (
                              <span className="text-amber-700 font-bold">Unassigned</span>
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-primary-500 text-[11px] font-medium">Seats:</span>
                          <span className={`font-bold ${isFull ? 'text-primary-700' : 'text-emerald-700'}`}>
                            {slot.booked_count || 0} / {slot.capacity || 1}
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-primary-50">
                          <span className="text-primary-500 text-[11px] font-medium">Readiness:</span>
                          <span className={`font-bold text-[10px] ${readiness.isReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {readinessText}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB COCKPIT: EMBEDDED INTERVIEWER COCKPIT ────────────── */}
      {activeTab === 'cockpit' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-primary-200">
            <div>
              <h2 className="text-sm font-bold text-primary-800">Interviewer Execution Cockpit</h2>
              <p className="text-xs text-primary-400">Live candidate interview evaluations, meeting link launcher, and multi-round scoring</p>
            </div>
            <button
              onClick={() => setActiveTab('overview')}
              className="text-xs text-primary-600 hover:text-primary-900 font-semibold"
            >
              &larr; Back to Command Center
            </button>
          </div>
          <HRInterviewerDashboard />
        </div>
      )}

      {/* ── TAB 1: INTERVIEW SLOTS & SCHEDULING ─────────────────── */}
      {activeTab === 'slots' && (
        <div className="space-y-4">
          {/* Top Actions & View Switcher Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-primary-200/80 shadow-xs">
            <div>
              <h2 className="text-sm font-bold text-primary-950">Interview Scheduling &amp; Capacity Workspace</h2>
              <p className="text-xs text-primary-500">Live operational slot matrix, panelist allocations, and candidate booking capacity.</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* View Mode Switcher */}
              <div className="flex items-center bg-primary-100/60 p-0.5 rounded-xl border border-primary-200">
                <button
                  type="button"
                  onClick={() => setCalendarView('list')}
                  className={`flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                    calendarView === 'list' ? 'bg-white text-primary-900 shadow-xs' : 'text-primary-600 hover:text-primary-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5" /> Table
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarView('month')}
                  className={`flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                    calendarView === 'month' ? 'bg-white text-primary-900 shadow-xs' : 'text-primary-600 hover:text-primary-900'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" /> Month
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarView('week')}
                  className={`flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                    calendarView === 'week' ? 'bg-white text-primary-900 shadow-xs' : 'text-primary-600 hover:text-primary-900'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5" /> Week
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarView('day')}
                  className={`flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                    calendarView === 'day' ? 'bg-white text-primary-900 shadow-xs' : 'text-primary-600 hover:text-primary-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" /> Day
                </button>
              </div>

              <button
                onClick={() => setShowBulkModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> Bulk Generate
              </button>
              <button
                onClick={openCreate}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-primary-900 hover:bg-primary-800 text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Create Slot
              </button>
            </div>
          </div>

          {/* Position-wise Interview Lifecycle Controller */}
          {jobs.length > 0 && (
            <div className="bg-gradient-to-r from-primary-950 via-primary-900 to-slate-900 text-white p-4 rounded-2xl shadow-sm border border-primary-800 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-primary-800/80 pb-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-400">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold tracking-tight text-white flex items-center gap-2">
                      Position-wise Interview Lifecycle Controller
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-primary-800 text-primary-200">
                        {jobs.length} Active Positions
                      </span>
                    </h3>
                    <p className="text-[11px] text-primary-300">
                      Manage position-level interview lifecycle states, pause or hold booking drives, or reopen recruitment per role.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-primary-300">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" /> Active ({jobs.filter(j => (j.interview_status || 'active') === 'active').length})
                  </span>
                  <span className="text-primary-600">&bull;</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                    <span className="w-2 h-2 rounded-full bg-amber-400" /> Hold/Paused ({jobs.filter(j => j.interview_status === 'on_hold' || j.interview_status === 'paused').length})
                  </span>
                  <span className="text-primary-600">&bull;</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-purple-300">
                    <span className="w-2 h-2 rounded-full bg-purple-400" /> Closed/Done ({jobs.filter(j => j.interview_status === 'booking_closed' || j.interview_status === 'completed' || j.interview_status === 'cancelled').length})
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                {jobs.map(job => {
                  const status: PositionInterviewStatus = job.interview_status || 'active';
                  const isToggling = togglingJobId === job.id;

                  const statusConfig = {
                    active: { label: 'Active', bg: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40', dot: 'bg-emerald-400 animate-pulse' },
                    on_hold: { label: 'On Hold', bg: 'bg-amber-500/20 text-amber-300 border-amber-500/40', dot: 'bg-amber-400' },
                    paused: { label: 'Paused', bg: 'bg-orange-500/20 text-orange-300 border-orange-500/40', dot: 'bg-orange-400' },
                    booking_closed: { label: 'Booking Closed', bg: 'bg-purple-500/20 text-purple-300 border-purple-500/40', dot: 'bg-purple-400' },
                    completed: { label: 'Completed', bg: 'bg-blue-500/20 text-blue-300 border-blue-500/40', dot: 'bg-blue-400' },
                    cancelled: { label: 'Cancelled', bg: 'bg-rose-500/20 text-rose-300 border-rose-500/40', dot: 'bg-rose-400' },
                  }[status] || { label: status, bg: 'bg-slate-500/20 text-slate-300 border-slate-500/40', dot: 'bg-slate-400' };

                  return (
                    <div
                      key={job.id}
                      className="bg-primary-900/60 hover:bg-primary-900/90 border border-primary-700/70 p-3 rounded-xl transition-all space-y-2.5 shadow-2xs"
                    >
                      {/* Job Header & Status Pill */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h4 className="text-xs font-bold text-white truncate" title={job.title}>
                            {job.title}
                          </h4>
                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border mt-1 ${statusConfig.bg}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${statusConfig.dot}`} />
                            {statusConfig.label}
                          </span>
                        </div>

                        {/* Resume / Reopen Button for Inactive Roles */}
                        {status !== 'active' && (
                          <button
                            type="button"
                            disabled={isToggling}
                            onClick={() => handleQuickResumeJob(job)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-colors shrink-0"
                            title="Resume / Reopen active interview booking for this position"
                          >
                            {isToggling ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <>
                                <Play className="w-3 h-3" /> Resume
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Administrative Reason (if set) */}
                      {job.interview_status_reason && (
                        <p className="text-[10px] text-primary-300/90 bg-primary-950/60 px-2 py-1 rounded-md border border-primary-800/80 truncate" title={job.interview_status_reason}>
                          <span className="text-primary-400 font-semibold">Note:</span> {job.interview_status_reason}
                        </p>
                      )}

                      {/* Action Bar */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-primary-800/60 text-[10px]">
                        {/* Status Change Selector */}
                        <select
                          value=""
                          onChange={e => {
                            if (e.target.value) {
                              handleOpenLifecycleModal(job, e.target.value as PositionInterviewStatus);
                            }
                          }}
                          className="text-[10px] font-semibold bg-primary-950/90 text-primary-200 border border-primary-700 rounded-lg px-2 py-1 focus:outline-hidden hover:border-primary-500 transition-colors cursor-pointer"
                        >
                          <option value="">Actions / Change Status...</option>
                          {status !== 'active' && <option value="active">▶ Resume / Reopen Booking</option>}
                          {status !== 'on_hold' && <option value="on_hold">⏸ Put on Hold</option>}
                          {status !== 'paused' && <option value="paused">⏹ Pause Process</option>}
                          {status !== 'booking_closed' && <option value="booking_closed">🔒 Close New Bookings</option>}
                          {status !== 'completed' && <option value="completed">✔ Mark Completed</option>}
                          {status !== 'cancelled' && <option value="cancelled">✖ Cancel Interviews</option>}
                        </select>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* Quick Add Slots pre-filled for this job */}
                          <button
                            type="button"
                            onClick={() => {
                              setBulkForm(prev => ({ ...prev, job_posting_id: job.id }));
                              setShowBulkModal(true);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-primary-200 hover:text-white bg-primary-800/80 hover:bg-primary-700/80 rounded-md transition-colors"
                            title="Generate slots specifically for this role"
                          >
                            <Plus className="w-3 h-3" /> Slots
                          </button>

                          {/* View Lifecycle Audit History */}
                          <button
                            type="button"
                            onClick={() => setLifecycleHistoryJob(job)}
                            className="p-1 text-primary-300 hover:text-white hover:bg-primary-800/80 rounded-md transition-colors"
                            title="View Lifecycle Audit History"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Search & Multi-Parameter Filter Toolbar */}
          <div className="bg-white p-3 rounded-2xl border border-primary-200/80 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Search */}
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-primary-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search by role, candidate, interviewer, app #..."
                  value={slotSearchQuery}
                  onChange={e => { setSlotSearchQuery(e.target.value); setCurrentPage(1); }}
                  className="w-full text-xs pl-8 pr-3 py-1.5 border border-primary-200 rounded-xl focus:ring-1 focus:ring-primary-400 bg-white"
                />
                {slotSearchQuery && (
                  <button
                    onClick={() => { setSlotSearchQuery(''); setCurrentPage(1); }}
                    className="absolute right-2.5 top-2 text-primary-400 hover:text-primary-700 text-xs"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Date Range quick filter */}
              <select
                value={dateRangeFilter}
                onChange={e => { setDateRangeFilter(e.target.value as any); setCurrentPage(1); }}
                className="text-xs border border-primary-200 rounded-xl px-2.5 py-1.5 bg-white text-primary-800 font-medium"
              >
                <option value="all">All Dates</option>
                <option value="today">Today Only ({todayStr})</option>
                <option value="tomorrow">Tomorrow</option>
                <option value="this_week">Next 7 Days</option>
              </select>

              {/* Job Role filter */}
              <select
                value={jobFilter}
                onChange={e => { setJobFilter(e.target.value); setCurrentPage(1); }}
                className="text-xs border border-primary-200 rounded-xl px-2.5 py-1.5 bg-white text-primary-800 font-medium max-w-[180px] truncate"
              >
                <option value="">All Job Roles</option>
                <option value="pooled">🌟 Pooled Slots (All Roles)</option>
                {jobs.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
              </select>

              {/* Round filter */}
              <select
                value={roundFilter}
                onChange={e => { setRoundFilter(e.target.value); setCurrentPage(1); }}
                className="text-xs border border-primary-200 rounded-xl px-2.5 py-1.5 bg-white text-primary-800 font-medium"
              >
                <option value="all">All Rounds</option>
                <option value="1">Round 1</option>
                <option value="2">Round 2</option>
                <option value="3">Round 3</option>
              </select>

              {/* Interviewer filter */}
              <select
                value={interviewerFilter}
                onChange={e => { setInterviewerFilter(e.target.value); setCurrentPage(1); }}
                className="text-xs border border-primary-200 rounded-xl px-2.5 py-1.5 bg-white text-primary-800 font-medium"
              >
                <option value="all">All Interviewers</option>
                <option value="unassigned">Unassigned Only</option>
                {Array.from(new Set(slots.map(s => s.interviewer_name).filter(Boolean))).map(name => (
                  <option key={name!} value={name!}>{name}</option>
                ))}
              </select>

              {/* Slot Status filter */}
              <select
                value={slotStatusFilter}
                onChange={e => { setSlotStatusFilter(e.target.value); setCurrentPage(1); }}
                className="text-xs border border-primary-200 rounded-xl px-2.5 py-1.5 bg-white text-primary-800 font-medium"
              >
                <option value="all">All Statuses</option>
                <option value="open">Open</option>
                <option value="partially_booked">Partially Booked</option>
                <option value="full">Full</option>
                <option value="unassigned">Unassigned</option>
                <option value="completed">Closed / Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>

              {/* Availability filter */}
              <select
                value={availabilityFilter}
                onChange={e => { setAvailabilityFilter(e.target.value); setCurrentPage(1); }}
                className="text-xs border border-primary-200 rounded-xl px-2.5 py-1.5 bg-white text-primary-800 font-medium"
              >
                <option value="all">All Availability</option>
                <option value="available">Available Seats Only</option>
                <option value="full">Fully Booked Only</option>
              </select>

              {/* Reset filter button */}
              {(slotSearchQuery || jobFilter || roundFilter !== 'all' || interviewerFilter !== 'all' || slotStatusFilter !== 'all' || availabilityFilter !== 'all' || dateRangeFilter !== 'all') && (
                <button
                  onClick={() => {
                    setSlotSearchQuery('');
                    setJobFilter('');
                    setRoundFilter('all');
                    setInterviewerFilter('all');
                    setSlotStatusFilter('all');
                    setAvailabilityFilter('all');
                    setDateRangeFilter('all');
                    setCurrentPage(1);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 rounded-xl transition-colors font-semibold"
                  title="Reset all filters"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </button>
              )}
            </div>
          </div>

          {/* Create/Edit Form */}
          <AnimatePresence>
            {showForm && (
              <motion.div
                initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                className="bg-white border border-primary-200 rounded-2xl p-5 shadow-sm"
              >
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-8 h-8 rounded-lg bg-primary-900 flex items-center justify-center">
                    <Calendar className="w-4 h-4 text-white" />
                  </div>
                  <h3 className="font-bold text-primary-900 text-sm">{editingId ? 'Edit Interview Slot' : 'Create Interview Slot'}</h3>
                  <button onClick={() => setShowForm(false)} className="ml-auto p-1 hover:bg-primary-50 rounded-lg text-primary-400">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div className="md:col-span-2">
                    <Label>Job Role / Scope *</Label>
                    <select value={form.job_posting_id} onChange={f('job_posting_id')} className={IC}>
                      <option value="all">🌟 All Live Roles (Pooled Interview Drive)</option>
                      {jobs.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
                    </select>
                  </div>

                  <div>
                    <Label>Date *</Label>
                    <input type="date" value={form.slot_date} onChange={f('slot_date')} className={IC} />
                  </div>

                  <div>
                    <Label>Time *</Label>
                    <input type="time" value={form.slot_time} onChange={f('slot_time')} className={IC} />
                  </div>

                  <div>
                    <Label>Mode</Label>
                    <select value={form.mode} onChange={f('mode')} className={IC}>
                      <option value="online">Online (Google Meet)</option>
                      <option value="offline">Offline</option>
                      <option value="hybrid">Hybrid</option>
                    </select>
                  </div>

                  <div>
                    <Label>{form.mode === 'online' ? 'Google Meet Link *' : 'Venue / Location'}</Label>
                    <input
                      type="text"
                      value={form.location_or_link}
                      onChange={f('location_or_link')}
                      placeholder={form.mode === 'online' ? 'https://meet.google.com/abc-defg-hij' : 'Office, District HQ...'}
                      className={IC}
                    />
                  </div>

                  <div>
                    <Label>Capacity (Default 8)</Label>
                    <input type="number" value={form.capacity} onChange={f('capacity')} min={1} max={50} className={IC} />
                  </div>

                  {editingId && (
                    <div>
                      <Label>Status</Label>
                      <select value={form.status} onChange={f('status')} className={IC}>
                        <option value="open">Open</option>
                        <option value="full">Full</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                    </div>
                  )}
                </div>

                <div className="flex gap-2.5 mt-4">
                  <button onClick={handleSave} disabled={saving || !form.job_posting_id || !form.slot_date || !form.slot_time}
                    className="flex items-center gap-1.5 px-4 py-2 bg-primary-900 text-white text-xs font-bold rounded-xl hover:bg-primary-800 disabled:opacity-60 transition-colors">
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                    {editingId ? 'Update Slot' : 'Create Slot'}
                  </button>
                  <button onClick={() => setShowForm(false)}
                    className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-primary-200 text-primary-700 hover:bg-primary-50">
                    Cancel
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* VIEW RENDERERS */}
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className="bg-white rounded-xl border border-primary-100 h-16 animate-pulse" />
              ))}
            </div>
          ) : calendarView !== 'list' ? (
            <HRSlotsCalendarViews
              slots={filteredSlots}
              viewMode={calendarView}
              currentDate={viewDate}
              onDateChange={setViewDate}
              onSelectSlot={slot => setDrawerSlot(slot)}
            />
          ) : filteredSlots.length === 0 ? (
            <div className="bg-white rounded-2xl border border-primary-200 p-12 text-center">
              <Calendar className="w-10 h-10 text-primary-300 mx-auto mb-2" />
              <h3 className="font-bold text-primary-900 text-sm mb-1">No Matching Interview Slots</h3>
              <p className="text-xs text-primary-500 max-w-sm mx-auto mb-4">
                No slots match the active filters. Adjust your search criteria or create a new slot.
              </p>
              <button
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-primary-900 text-white text-xs font-bold rounded-xl hover:bg-primary-800"
              >
                <Plus className="w-3.5 h-3.5" /> Create Slot
              </button>
            </div>
          ) : (
            /* COMPACT ENTERPRISE DATA TABLE */
            <div className="bg-white rounded-2xl border border-primary-200/90 shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-primary-100/60 text-primary-700 font-bold border-b border-primary-200/90 sticky top-0 z-10 select-none">
                    <tr>
                      <th className="py-2.5 px-3 w-[105px] whitespace-nowrap cursor-pointer hover:bg-primary-200/60" onClick={() => { setSortField('date'); setSortDirection(p => p === 'asc' ? 'desc' : 'asc'); }}>
                        <div className="flex items-center gap-1">
                          Date <ArrowUpDown className="w-3 h-3 text-primary-400" />
                        </div>
                      </th>
                      <th className="py-2.5 px-3 w-[85px] whitespace-nowrap">Time</th>
                      <th className="py-2.5 px-3 max-w-[180px]">Job Position</th>
                      <th className="py-2.5 px-2 w-[55px] text-center">Round</th>
                      <th className="py-2.5 px-2.5 w-[85px]">Mode</th>
                      <th className="py-2.5 px-3 max-w-[130px]">Assigned Panel</th>
                      <th className="py-2.5 px-2 w-[45px] text-center cursor-pointer hover:bg-primary-200/60" onClick={() => { setSortField('capacity'); setSortDirection(p => p === 'asc' ? 'desc' : 'asc'); }}>
                        <div className="flex items-center justify-center gap-1">
                          Cap <ArrowUpDown className="w-3 h-3 text-primary-400" />
                        </div>
                      </th>
                      <th className="py-2.5 px-2 w-[55px] text-center cursor-pointer hover:bg-primary-200/60" onClick={() => { setSortField('booked'); setSortDirection(p => p === 'asc' ? 'desc' : 'asc'); }}>
                        <div className="flex items-center justify-center gap-1">
                          Booked <ArrowUpDown className="w-3 h-3 text-primary-400" />
                        </div>
                      </th>
                      <th className="py-2.5 px-2 w-[60px] text-center">Available</th>
                      <th className="py-2.5 px-3 w-[100px]">Status</th>
                      <th className="py-2.5 px-3 w-[75px] text-right sticky right-0 z-20 bg-primary-100/95 backdrop-blur-xs shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)]">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-primary-100">
                    {paginatedSlots.map((slot) => {
                      const detailedStatus = getDetailedSlotStatus(slot);
                      const booked = slot.booked_count || (slot.bookings?.length || 0);
                      const capacity = slot.capacity || 1;
                      const available = Math.max(0, capacity - booked);

                      return (
                        <tr
                          key={slot.id}
                          onClick={() => setDrawerSlot(slot)}
                          className="hover:bg-primary-50/60 transition-colors cursor-pointer group"
                        >
                          <td className="py-2.5 px-3 font-bold text-primary-950 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5 text-primary-400" />
                              {new Date(slot.slot_date).toLocaleDateString('en-IN', {
                                weekday: 'short', day: '2-digit', month: 'short'
                              })}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-primary-800 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <Clock className="w-3 h-3 text-primary-400" />
                              {slot.slot_time}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 max-w-[200px]">
                            <div className="font-bold text-primary-900 truncate" title={slot.job_posting?.title || 'All Live Roles (Pooled)'}>
                              {slot.job_posting?.title || (
                                <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded text-xs border border-emerald-200">
                                  🌟 Pooled (All Roles)
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-primary-400 font-mono">
                              ID: {slot.id.slice(0, 8)}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-center whitespace-nowrap">
                            <span className="inline-block px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                              R{slot.round_number || 1}
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              slot.mode === 'online' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                              slot.mode === 'offline' ? 'bg-orange-50 text-orange-700 border border-orange-200' :
                              'bg-purple-50 text-purple-700 border border-purple-200'
                            }`}>
                              {slot.mode === 'online' && <Monitor className="w-3 h-3" />}
                              {slot.mode === 'offline' && <MapPin className="w-3 h-3" />}
                              {slot.mode === 'hybrid' && <Link2 className="w-3 h-3" />}
                              {slot.mode.charAt(0).toUpperCase() + slot.mode.slice(1)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {slot.interviewer_name ? (
                              <div className="font-semibold text-primary-900 truncate max-w-[130px]" title={slot.interviewer_name}>
                                {slot.interviewer_name}
                              </div>
                            ) : (
                              <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                Unassigned
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center font-bold text-primary-700">
                            {capacity}
                          </td>
                          <td className="py-2.5 px-2 text-center font-black text-blue-700">
                            {booked}
                          </td>
                          <td className="py-2.5 px-2 text-center font-bold">
                            <span className={available > 0 ? 'text-emerald-700' : 'text-neutral-400'}>
                              {available}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${detailedStatus.bg} ${detailedStatus.color}`}>
                              {detailedStatus.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white group-hover:bg-primary-50/95 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)]" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => setDrawerSlot(slot)}
                                className="p-1.5 text-primary-600 hover:text-primary-900 hover:bg-primary-100 rounded-lg transition-colors cursor-pointer"
                                title="Inspect Slot Detail Drawer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => openEdit(slot)}
                                className="p-1.5 text-primary-600 hover:text-primary-900 hover:bg-primary-100 rounded-lg transition-colors cursor-pointer"
                                title="Edit Slot"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleDeleteSlot(slot.id)}
                                disabled={deletingSlotId === slot.id}
                                className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                                title="Delete Slot"
                              >
                                {deletingSlotId === slot.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar */}
              <div className="px-4 py-3 border-t border-primary-200 bg-primary-50/40 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-primary-500 font-medium">
                  Showing <strong className="text-primary-900">{Math.min(filteredSlots.length, (currentPage - 1) * pageSize + 1)}</strong> to{' '}
                  <strong className="text-primary-900">{Math.min(filteredSlots.length, currentPage * pageSize)}</strong> of{' '}
                  <strong className="text-primary-900">{filteredSlots.length}</strong> slots
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5 text-primary-600">
                    <span>Rows per page:</span>
                    <select
                      value={pageSize}
                      onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
                      className="text-xs border border-primary-200 rounded-lg px-2 py-1 bg-white font-medium"
                    >
                      <option value={10}>10</option>
                      <option value={15}>15</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="p-1 rounded-lg border border-primary-200 text-primary-700 hover:bg-white disabled:opacity-40 transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2 font-bold text-primary-900">
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                      className="p-1 rounded-lg border border-primary-200 text-primary-700 hover:bg-white disabled:opacity-40 transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* DETAIL DRAWER */}
          <AnimatePresence>
            {drawerSlot && (
              <HRSlotDetailDrawer
                slot={drawerSlot}
                allSlots={slots}
                onClose={() => setDrawerSlot(null)}
                onEdit={slot => { setDrawerSlot(null); openEdit(slot); }}
                onSaveMeetLink={handleSaveMeetLink}
                onUpdateAttendance={(_slotId, bookingId, status) => handleAttendance(bookingId, status)}
                onReassignSlot={handleAdminReassignSlot}
                savingMeetLinkId={savingMeetLinkId}
                meetLinkMsg={meetLinkMsg}
                attendanceLoading={attendanceLoading}
              />
            )}
          </AnimatePresence>
        </div>
      )}

      {/* ── WORKSPACE 4: INTERVIEWER POOL MANAGEMENT ────────────────────── */}
      {activeTab === 'interviewers' && (
        <HRInterviewerPoolManager
          interviewers={interviewers}
          staffList={staffList}
          loadingInterviewers={loadingInterviewers}
          loadingStaffList={loadingStaffList}
          onAuthorize={async (userId, defaultMeetLink) => {
            setNewInterviewerUserId(userId);
            setNewInterviewerMeetLink(defaultMeetLink);
            await handleAuthorizeInterviewer();
          }}
          onToggleActive={handleToggleInterviewerActive}
          onQuickReactivate={handleQuickReactivate}
          onOpenAudit={openAuditModal}
          onSelectSchedule={intvId => {
            setSelectedInterviewerId(intvId);
            setActiveTab('schedules');
          }}
          authorizing={authorizing}
          authFeedback={authFeedback}
          onClearFeedback={() => setAuthFeedback(null)}
          jobs={jobs}
        />
      )}

      {/* ── WORKSPACE 5: WEEKLY SCHEDULES & LEAVES ──────────────────────── */}
      {activeTab === 'schedules' && (
        <HRWeeklySchedulesManager
          interviewers={interviewers}
          selectedInterviewerId={selectedInterviewerId}
          onSelectInterviewer={setSelectedInterviewerId}
          schedules={schedules}
          overrides={overrides}
          onSaveSchedule={handleSaveDaySchedule}
          onAddOverride={async (date, isLeave, reason) => {
            setNewOverrideDate(date);
            setNewOverrideIsLeave(isLeave);
            setNewOverrideReason(reason);
            await handleAddOverride();
          }}
          savingSchedule={savingSchedule}
          slots={slots}
        />
      )}

      {/* ── WORKSPACE 6: RESCHEDULE REQUESTS REVIEW ─────────────────────── */}
      {activeTab === 'reschedules' && (
        <HRRescheduleManager
          requests={rescheduleRequests}
          loading={loadingReschedules}
          onReview={handleReviewReschedule}
          reviewingId={reviewingId}
          onNavigateToSlot={slotId => {
            const found = slots.find(s => s.id === slotId);
            if (found) {
              setDrawerSlot(found);
              setActiveTab('slots');
            }
          }}
        />
      )}

      {/* ── WORKSPACE 7: NO-SHOW REATTEMPTS & APPEALS REVIEW ──────────────────── */}
      {activeTab === 'noshows' && (
        <HRNoShowsAppealsManager
          requests={noShowRequests}
          loading={loadingNoShows}
          onReview={handleReviewNoShow}
          reviewingId={reviewingNoShowId}
          submittingAction={submittingNoShowAction}
        />
      )}

      {/* ── BULK SCHEDULE GENERATOR MODAL ──────────────────────────────── */}
      {showBulkModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2.5 sm:p-4 overflow-hidden">
          <div className="bg-white rounded-2xl w-[calc(100vw-20px)] sm:w-[calc(100vw-32px)] md:w-full md:max-w-[760px] max-h-[calc(100vh-32px)] max-h-[calc(100dvh-32px)] flex flex-col shadow-2xl border border-primary-200 overflow-hidden">
            {/* Non-scrolling Fixed Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-primary-100 shrink-0 bg-white">
              <h3 className="text-sm sm:text-base font-bold text-primary-900 flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-emerald-600 shrink-0" /> Bulk Schedule Generator
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="text-primary-400 hover:text-primary-600 p-1 rounded-lg hover:bg-primary-50 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Independently Scrollable Form Body */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 p-5 space-y-4">
              {bulkFeedback && (
                <div className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                  bulkFeedback.success ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}>
                  {bulkFeedback.success ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{bulkFeedback.message}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <div className="sm:col-span-2">
                  <Label>Job Role / Scope *</Label>
                  <select
                    value={bulkForm.job_posting_id}
                    onChange={e => setBulkForm(prev => ({ ...prev, job_posting_id: e.target.value }))}
                    className={IC}
                  >
                    <option value="all">🌟 All Live Roles (Pooled Interview Drive)</option>
                    {jobs.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
                  </select>
                </div>

                <div>
                  <Label>Start Date *</Label>
                  <input
                    type="date"
                    value={bulkForm.start_date}
                    onChange={e => setBulkForm(prev => ({ ...prev, start_date: e.target.value }))}
                    className={IC}
                  />
                </div>

                <div>
                  <Label>End Date *</Label>
                  <input
                    type="date"
                    value={bulkForm.end_date}
                    onChange={e => setBulkForm(prev => ({ ...prev, end_date: e.target.value }))}
                    className={IC}
                  />
                </div>

                <div className="sm:col-span-2">
                  <Label>Working Days</Label>
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, idx) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          setBulkForm(prev => ({
                            ...prev,
                            working_days: prev.working_days.includes(idx)
                              ? prev.working_days.filter(x => x !== idx)
                              : [...prev.working_days, idx].sort(),
                          }));
                        }}
                        className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${
                          bulkForm.working_days.includes(idx)
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <Label>Daily Start Time</Label>
                  <input
                    type="time"
                    value={bulkForm.start_time}
                    onChange={e => setBulkForm(prev => ({ ...prev, start_time: e.target.value }))}
                    className={IC}
                  />
                </div>

                <div>
                  <Label>Daily End Time</Label>
                  <input
                    type="time"
                    value={bulkForm.end_time}
                    onChange={e => setBulkForm(prev => ({ ...prev, end_time: e.target.value }))}
                    className={IC}
                  />
                </div>

                <div>
                  <Label>Slot Duration (Mins)</Label>
                  <input
                    type="number"
                    value={bulkForm.duration_minutes}
                    onChange={e => setBulkForm(prev => ({ ...prev, duration_minutes: Number(e.target.value) }))}
                    min={10}
                    max={60}
                    className={IC}
                  />
                </div>

                <div>
                  <Label>Buffer (Mins)</Label>
                  <input
                    type="number"
                    value={bulkForm.buffer_minutes}
                    onChange={e => setBulkForm(prev => ({ ...prev, buffer_minutes: Number(e.target.value) }))}
                    min={0}
                    max={30}
                    className={IC}
                  />
                </div>

                <div>
                  <Label>Capacity Per Slot</Label>
                  <input
                    type="number"
                    value={bulkForm.capacity}
                    onChange={e => setBulkForm(prev => ({ ...prev, capacity: Number(e.target.value) }))}
                    min={1}
                    max={50}
                    className={IC}
                  />
                </div>

                <div>
                  <Label>Publish Status</Label>
                  <select
                    value={bulkForm.status}
                    onChange={e => setBulkForm(prev => ({ ...prev, status: e.target.value }))}
                    className={IC}
                  >
                    <option value="open">LIVE (Published)</option>
                    <option value="cancelled">Draft (Unpublished)</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <Label>Google Meet Link Template</Label>
                  <input
                    type="text"
                    value={bulkForm.meeting_link}
                    onChange={e => setBulkForm(prev => ({ ...prev, meeting_link: e.target.value }))}
                    placeholder="https://meet.google.com/xyz-abcd-efg"
                    className={IC}
                  />
                </div>
              </div>
            </div>

            {/* Non-scrolling Fixed Footer */}
            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-primary-100 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGenerateBulk}
                disabled={generatingBulk || !bulkForm.job_posting_id}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                {generatingBulk ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Generate Slots
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Evaluation Modal */}
      <InterviewEvaluationModal
        isOpen={evaluationModal.isOpen}
        applicationId={evaluationModal.applicationId}
        candidateName={evaluationModal.candidateName}
        jobTitle={evaluationModal.jobTitle}
        onClose={() => setEvaluationModal(prev => ({ ...prev, isOpen: false }))}
        onSubmitted={() => loadSlots()}
      />

      {/* Deauthorization Modal */}
      {deauthModal.isOpen && deauthModal.interviewer && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-primary-200">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-primary-900 flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-rose-600" /> Deauthorize Interviewer
              </h3>
              <button
                onClick={() => setDeauthModal(prev => ({ ...prev, isOpen: false }))}
                className="text-primary-400 hover:text-primary-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-primary-600">
              Are you sure you want to deauthorize{' '}
              <strong className="text-primary-900">
                {deauthModal.interviewer.user_profile?.full_name || 'this interviewer'}
              </strong>
              ? This excludes them from automatic interview allocation without deleting past interview evaluations.
            </p>

            <div className="space-y-2">
              <Label>Reason for Deauthorization *</Label>
              <select
                value={deauthModal.reason}
                onChange={e => setDeauthModal(prev => ({ ...prev, reason: e.target.value }))}
                className={IC}
              >
                <option value="On Leave">On Leave</option>
                <option value="Designation Changed">Designation Changed</option>
                <option value="Temporary Suspension">Temporary Suspension</option>
                <option value="Performance Review">Performance Review</option>
                <option value="Other">Other (Specify below)</option>
              </select>

              {deauthModal.reason === 'Other' && (
                <input
                  type="text"
                  placeholder="Enter specific reason..."
                  value={deauthModal.customReason}
                  onChange={e => setDeauthModal(prev => ({ ...prev, customReason: e.target.value }))}
                  className={IC}
                />
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeauthModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 border border-primary-200 text-primary-700 text-xs font-bold rounded-xl hover:bg-primary-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeauth}
                disabled={deauthModal.submitting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition-colors disabled:opacity-50"
              >
                {deauthModal.submitting ? 'Deauthorizing...' : 'Confirm Deauthorization'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit History Modal */}
      {auditModal.isOpen && auditModal.interviewer && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-primary-200">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-primary-900 flex items-center gap-2">
                  <History className="w-5 h-5 text-primary-800" /> Interviewer Audit History
                </h3>
                <p className="text-xs text-primary-500 mt-0.5">
                  {auditModal.interviewer.user_profile?.full_name || 'Interviewer'} ({auditModal.interviewer.user_profile?.email || auditModal.interviewer.user_id})
                </p>
              </div>
              <button
                onClick={() => setAuditModal(prev => ({ ...prev, isOpen: false }))}
                className="text-primary-400 hover:text-primary-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="max-h-[360px] overflow-y-auto space-y-2 pr-1">
              {auditModal.loading ? (
                <div className="p-8 text-center text-xs text-primary-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-primary-600" />
                  Loading audit events...
                </div>
              ) : auditModal.logs.length === 0 ? (
                <div className="p-8 text-center text-xs text-primary-500 border rounded-xl">
                  No authorization audit records logged yet.
                </div>
              ) : (
                auditModal.logs.map(log => {
                  const isAuth = log.action === 'AUTHORIZED' || log.action === 'REACTIVATED';
                  return (
                    <div key={log.id} className="p-3 rounded-xl border border-primary-100 bg-slate-50 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${
                            isAuth ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {log.action}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {new Date(log.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-slate-700 font-medium">
                        Designation at time: <strong className="text-slate-900">{log.designation_at_time || 'Staff'}</strong>
                      </p>
                      {log.reason && (
                        <p className="text-slate-500 text-[11px] italic">
                          Reason: {log.reason}
                        </p>
                      )}
                      <p className="text-[10px] text-slate-400 font-mono">
                        By user: {log.performed_by}
                      </p>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setAuditModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 bg-primary-900 text-white text-xs font-bold rounded-xl hover:bg-primary-800 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Position Interview Lifecycle Update Modal */}
      {lifecycleModalJob && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-primary-200">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-primary-950 flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-emerald-600" /> Update Interview Lifecycle
                </h3>
                <p className="text-xs text-primary-600 font-medium mt-0.5">
                  Position: <strong className="text-primary-950">{lifecycleModalJob.title}</strong>
                </p>
              </div>
              <button
                onClick={() => setLifecycleModalJob(null)}
                className="text-primary-400 hover:text-primary-600 p-1 rounded-lg hover:bg-primary-50 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <Label>New Interview Status *</Label>
                <select
                  value={lifecycleTargetStatus}
                  onChange={e => {
                    const next = e.target.value as PositionInterviewStatus;
                    setLifecycleTargetStatus(next);
                    if (next === 'on_hold' || next === 'paused') {
                      if (!lifecycleExpectedResumeDate) {
                        setLifecycleExpectedResumeDate(new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]);
                      }
                    }
                  }}
                  className={IC}
                >
                  <option value="active">▶ Active — Open for New Bookings</option>
                  <option value="on_hold">⏸ On Hold — Temporarily Suspended (Under Review)</option>
                  <option value="paused">⏹ Paused — Process Halted (Scrutiny Ongoing)</option>
                  <option value="booking_closed">🔒 Booking Closed — No New Slots (Prior Bookings Proceed)</option>
                  <option value="completed">✔ Completed — Interview Cycle Concluded</option>
                  <option value="cancelled">✖ Cancelled — Drive Cancelled</option>
                </select>
              </div>

              {/* Effective Date & Expected Resume Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>Effective Date *</Label>
                  <input
                    type="date"
                    value={lifecycleEffectiveDate}
                    onChange={e => setLifecycleEffectiveDate(e.target.value)}
                    className={IC}
                  />
                </div>
                {(lifecycleTargetStatus === 'on_hold' || lifecycleTargetStatus === 'paused') && (
                  <div>
                    <Label>Expected Resume Date (Optional)</Label>
                    <input
                      type="date"
                      value={lifecycleExpectedResumeDate}
                      onChange={e => setLifecycleExpectedResumeDate(e.target.value)}
                      className={IC}
                    />
                  </div>
                )}
              </div>

              {/* Booking Closed Options */}
              {lifecycleTargetStatus === 'booking_closed' && (
                <div className="flex items-center gap-2 p-3 bg-purple-50/70 border border-purple-200 rounded-xl">
                  <input
                    type="checkbox"
                    id="allowFutureReopen"
                    checked={lifecycleAllowReopen}
                    onChange={e => setLifecycleAllowReopen(e.target.checked)}
                    className="h-4 w-4 text-purple-600 rounded border-purple-300 focus:ring-purple-500 cursor-pointer"
                  />
                  <label htmlFor="allowFutureReopen" className="text-xs font-semibold text-purple-900 cursor-pointer select-none">
                    Allow Future Reopen (Permit reopening new candidate slot bookings later)
                  </label>
                </div>
              )}

              {/* Cancellation Safeguard & Scope */}
              {lifecycleTargetStatus === 'cancelled' && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
                  <p className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    Cancellation Scope &amp; Existing Booking Safeguard
                  </p>
                  <div className="space-y-2 pt-1 text-xs text-rose-950">
                    <label className="flex items-start gap-2 cursor-pointer p-2.5 rounded-lg bg-white/90 border border-rose-200 hover:border-rose-400 transition-colors">
                      <input
                        type="radio"
                        name="cancelScope"
                        value="new_only"
                        checked={lifecycleCancelScope === 'new_only'}
                        onChange={() => setLifecycleCancelScope('new_only')}
                        className="mt-0.5 text-rose-600 focus:ring-rose-500"
                      />
                      <div>
                        <span className="font-bold block">Cancel New Bookings Only (Recommended)</span>
                        <span className="text-[11px] text-rose-700">Preserve all previously booked candidate interviews. Only future slot registrations are halted.</span>
                      </div>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer p-2.5 rounded-lg bg-white/90 border border-rose-200 hover:border-rose-400 transition-colors">
                      <input
                        type="radio"
                        name="cancelScope"
                        value="all_existing"
                        checked={lifecycleCancelScope === 'all_existing'}
                        onChange={() => setLifecycleCancelScope('all_existing')}
                        className="mt-0.5 text-rose-600 focus:ring-rose-500"
                      />
                      <div>
                        <span className="font-bold block text-rose-800">Cancel Entire Drive (Including existing candidate bookings)</span>
                        <span className="text-[11px] text-rose-700">Marks all existing candidate bookings for this position as cancelled. Requires explicit administrative intent.</span>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              <div>
                <Label>Reason / Administrative Justification (Optional)</Label>
                <input
                  type="text"
                  placeholder="e.g. Scrutiny in progress, Quota filled..."
                  value={lifecycleReason}
                  onChange={e => setLifecycleReason(e.target.value)}
                  className={IC}
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <span className="text-[10px] text-primary-400 font-medium">Quick Presets:</span>
                  {[
                    'Document Scrutiny in Progress',
                    'Target Quota Reached',
                    'Panel Allocation Underway',
                    'Phase 1 Completed',
                    'Administrative Review'
                  ].map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setLifecycleReason(preset)}
                      className="text-[10px] bg-primary-50 hover:bg-primary-100 text-primary-700 px-2 py-0.5 rounded-md border border-primary-200 transition-colors"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Informational Callout */}
              <div className="p-3 bg-blue-50/80 rounded-xl border border-blue-200 text-xs text-blue-900 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-blue-600 shrink-0" /> Booking Security Assurance
                </p>
                <p className="text-[11px] text-blue-800 leading-relaxed">
                  Changing status to Hold, Paused, or Booking Closed does <strong>NOT delete or cancel</strong> previously scheduled candidate bookings. All prior bookings remain secure and visible to interviewers.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-primary-100">
              <button
                type="button"
                onClick={() => setLifecycleModalJob(null)}
                className="px-4 py-2 border border-primary-200 text-primary-700 text-xs font-bold rounded-xl hover:bg-primary-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveLifecycleStatus}
                disabled={lifecycleSaving}
                className="px-4 py-2 bg-primary-900 hover:bg-primary-800 text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50 flex items-center gap-1.5"
              >
                {lifecycleSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {lifecycleSaving ? 'Saving...' : 'Save Lifecycle Status'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Position Interview Lifecycle Audit History Modal */}
      {lifecycleHistoryJob && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-primary-200">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-primary-950 flex items-center gap-2">
                  <History className="w-5 h-5 text-primary-800" /> Lifecycle Audit History
                </h3>
                <p className="text-xs text-primary-600 font-medium mt-0.5">
                  Position: <strong className="text-primary-950">{lifecycleHistoryJob.title}</strong>
                </p>
              </div>
              <button
                onClick={() => setLifecycleHistoryJob(null)}
                className="text-primary-400 hover:text-primary-600 p-1 rounded-lg hover:bg-primary-50 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="max-h-[360px] overflow-y-auto space-y-2 pr-1">
              {!lifecycleHistoryJob.interview_history || lifecycleHistoryJob.interview_history.length === 0 ? (
                <div className="p-8 text-center text-xs text-primary-500">
                  <Info className="w-6 h-6 mx-auto mb-2 text-primary-300" />
                  No previous lifecycle status changes recorded for this position.
                </div>
              ) : (
                [...lifecycleHistoryJob.interview_history].reverse().map((entry, idx) => (
                  <div key={idx} className="p-3 rounded-xl border border-primary-100 bg-primary-50/40 space-y-1 text-xs">
                    <div className="flex items-center justify-between font-bold text-primary-950">
                      <span className="capitalize">{entry.old_status} &rarr; {entry.new_status}</span>
                      <span className="text-[10px] text-primary-500 font-mono">
                        {new Date(entry.timestamp).toLocaleString('en-IN', {
                          day: '2-digit', month: 'short', year: 'numeric',
                          hour: '2-digit', minute: '2-digit'
                        })}
                      </span>
                    </div>
                    {entry.reason && (
                      <p className="text-primary-700 text-[11px]">
                        <span className="font-semibold">Reason:</span> {entry.reason}
                      </p>
                    )}
                    {entry.effective_date && (
                      <p className="text-[11px] text-primary-600">
                        <span className="font-semibold">Effective Date:</span> {entry.effective_date}
                        {entry.expected_resume_date && (
                          <span className="ml-2 font-semibold text-emerald-700">
                            &bull; Expected Resume: {entry.expected_resume_date}
                          </span>
                        )}
                      </p>
                    )}
                    {entry.cancel_scope && (
                      <p className="text-[11px] text-rose-700 font-semibold">
                        Scope: {entry.cancel_scope === 'all_existing' ? 'All existing bookings cancelled' : 'New bookings only (Prior bookings preserved)'}
                      </p>
                    )}
                    {entry.allow_future_reopen !== undefined && (
                      <p className="text-[10px] text-purple-700">
                        Future Reopen: {entry.allow_future_reopen ? 'Allowed' : 'Not Allowed'}
                      </p>
                    )}
                    <p className="text-[10px] text-primary-400 font-mono">
                      Recorded by: {entry.changed_by || 'Admin'}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-primary-100">
              <button
                type="button"
                onClick={() => setLifecycleHistoryJob(null)}
                className="px-4 py-2 bg-primary-900 text-white text-xs font-bold rounded-xl hover:bg-primary-800 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedCandidateAppId && (
        <HRCandidateProfile
          applicationId={selectedCandidateAppId}
          onClose={() => setSelectedCandidateAppId(null)}
          onStatusChanged={() => loadSlots()}
        />
      )}
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <label className="block text-xs font-bold text-primary-500 uppercase tracking-wider mb-1.5">{children}</label>;
}

const IC = 'w-full text-xs border border-primary-200 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary-300 bg-white text-primary-700';
