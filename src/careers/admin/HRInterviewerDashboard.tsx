import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Calendar, Clock, User, Monitor, ExternalLink,
  Search, RefreshCw, CheckCircle2, AlertTriangle, AlertCircle,
  Video, ArrowRight, Eye, ShieldAlert, Award,
  Sparkles, Layers
} from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { useAuth } from '../../lib/auth/AuthContext';
import { getInterviewerAssignedBookings } from '../lib/interviewSessionsApi';
import { evaluateInterviewLifecycle } from '../lib/interviewLifecycle';
import HRCandidateProfile from './HRCandidateProfile';

export interface AssignedInterviewBooking {
  id: string;
  application_id: string;
  slot_id: string;
  attendance_status: 'booked' | 'present' | 'absent' | 'rescheduled';
  google_meet_link?: string | null;
  reschedule_count?: number;
  no_show_recorded_at?: string | null;
  no_show_reattempt_approved?: boolean;
  booked_at: string;
  interviewer_id?: string | null;
  slot?: {
    id: string;
    slot_date: string;
    slot_time: string;
    mode: string;
    location_or_link?: string | null;
    capacity?: number;
    interviewer_name?: string | null;
  };
  application?: {
    id: string;
    application_number: string;
    status: string;
    job_posting?: {
      id: string;
      title: string;
      slug?: string;
    };
    candidate?: {
      id: string;
      candidate_id?: string;
      full_name: string;
      mobile: string;
      email?: string;
      highest_qualification?: string;
      qualification?: string;
      total_experience_months?: number;
    };
  };
  session?: {
    id: string;
    status: 'scheduled' | 'in_progress' | 'paused' | 'interrupted' | 'completed' | 'cancelled';
    actual_start?: string | null;
    actual_end?: string | null;
    total_pause_ms?: number | null;
    interruption_reason?: string | null;
  } | null;
  evaluation?: {
    id: string;
    is_locked?: boolean;
    is_draft?: boolean;
    total_score?: number;
    recommendation?: string;
    draft_saved_at?: string;
    final_submitted_at?: string;
  } | null;
}

type DateFilter = 'all' | 'today' | 'tomorrow' | 'upcoming' | 'custom';
type StatusFilter = 'all' | 'scheduled' | 'in_progress' | 'completed' | 'eval_pending' | 'interrupted' | 'no_show';

function getLocalDateString(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function HRInterviewerDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [bookings, setBookings] = useState<AssignedInterviewBooking[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<DateFilter>('today');
  const [customDate, setCustomDate] = useState<string>(() => getLocalDateString(new Date()));
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [myOnly, setMyOnly] = useState<boolean>(false);

  // Candidate Profile Drawer
  const [selectedCandidateAppId, setSelectedCandidateAppId] = useState<string | null>(null);

  const todayStr = useMemo(() => getLocalDateString(new Date()), []);
  const tomorrowStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return getLocalDateString(d);
  }, []);

  const fetchBookings = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const interviewerParam = myOnly && user?.id ? user.id : 'all';
      const data = await getInterviewerAssignedBookings(interviewerParam);
      setBookings(data as AssignedInterviewBooking[]);
    } catch (err: any) {
      console.error('Error fetching interviewer bookings:', err);
      setError(err?.message || 'Failed to load assigned interviews.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [myOnly, user?.id]);

  useEffect(() => {
    fetchBookings();
    // Auto-poll every 25 seconds for live status updates
    const interval = setInterval(() => fetchBookings(true), 25000);
    return () => clearInterval(interval);
  }, [fetchBookings]);

  // Summary Metrics Calculations
  const metrics = useMemo(() => {
    let todayCount = 0;
    let upcomingCount = 0;
    let completedCount = 0;
    let evalPendingCount = 0;
    let interruptedCount = 0;
    let noShowCount = 0;

    bookings.forEach((b) => {
      const slotDate = b.slot?.slot_date;
      const isToday = slotDate === todayStr;
      const isFuture = slotDate ? slotDate > todayStr : false;

      const lifecycle = evaluateInterviewLifecycle({
        attendance_status: b.attendance_status,
        application_status: b.application?.status,
        session_status: b.session?.status,
        cancelled_at: b.cancelled_at,
        no_show_recorded_at: b.no_show_recorded_at,
        evaluation: b.evaluation,
      });

      if (isToday) todayCount++;
      if (isFuture) upcomingCount++;
      if (lifecycle.isCompleted) completedCount++;
      if (lifecycle.isNoShow) noShowCount++;
      if (lifecycle.isInterrupted) interruptedCount++;
      if (lifecycle.isEvaluationPending) evalPendingCount++;
    });

    return {
      today: todayCount,
      upcoming: upcomingCount,
      completed: completedCount,
      evalPending: evalPendingCount,
      interrupted: interruptedCount,
      noShow: noShowCount,
    };
  }, [bookings, todayStr]);

  // Filtered Bookings List
  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      const candidateName = b.application?.candidate?.full_name?.toLowerCase() || '';
      const candidateId = b.application?.candidate?.candidate_id?.toLowerCase() || '';
      const appNumber = b.application?.application_number?.toLowerCase() || '';
      const jobRole = b.application?.job_posting?.title?.toLowerCase() || '';
      const q = searchQuery.toLowerCase().trim();

      // Search matching
      if (q && !candidateName.includes(q) && !candidateId.includes(q) && !appNumber.includes(q) && !jobRole.includes(q)) {
        return false;
      }

      // Date matching
      const slotDate = b.slot?.slot_date;
      if (dateFilter === 'today' && slotDate !== todayStr) return false;
      if (dateFilter === 'tomorrow' && slotDate !== tomorrowStr) return false;
      if (dateFilter === 'upcoming' && (!slotDate || slotDate < todayStr)) return false;
      if (dateFilter === 'custom' && slotDate !== customDate) return false;

      // Status matching using canonical lifecycle evaluator
      const lifecycle = evaluateInterviewLifecycle({
        attendance_status: b.attendance_status,
        application_status: b.application?.status,
        session_status: b.session?.status,
        cancelled_at: b.cancelled_at,
        no_show_recorded_at: b.no_show_recorded_at,
        evaluation: b.evaluation,
      });

      if (statusFilter === 'scheduled' && (lifecycle.isInProgress || lifecycle.isCompleted || lifecycle.isNoShow)) return false;
      if (statusFilter === 'in_progress' && !lifecycle.isInProgress && b.session?.status !== 'paused') return false;
      if (statusFilter === 'completed' && !lifecycle.isCompleted) return false;
      if (statusFilter === 'eval_pending' && !lifecycle.isEvaluationPending) return false;
      if (statusFilter === 'interrupted' && !lifecycle.isInterrupted) return false;
      if (statusFilter === 'no_show' && !lifecycle.isNoShow) return false;

      return true;
    });
  }, [bookings, searchQuery, dateFilter, todayStr, tomorrowStr, customDate, statusFilter]);

  const handleJoinMeeting = (link?: string | null) => {
    if (!link) {
      alert('No meeting link available for this interview slot.');
      return;
    }
    window.open(link, '_blank', 'noopener,noreferrer');
  };

  const handleOpenWorkspace = (bookingId: string) => {
    navigate(`/admin/rms/interview/${bookingId}`);
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-primary-200/80 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-primary-100 text-primary-900 rounded-xl">
              <Video className="w-6 h-6" />
            </span>
            <h1 className="text-2xl font-bold text-primary-950 tracking-tight">
              Interviewer Operations Cockpit
            </h1>
          </div>
          <p className="text-xs text-primary-600 mt-1.5 flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-primary-500" />
            MAHA-AGRI Recruitment Board &bull; Secure Real-time Interview Management & Evaluation Desk
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-primary-800 bg-primary-50 px-3 py-2 rounded-xl border border-primary-200 cursor-pointer hover:bg-primary-100 transition-colors" title="Check to view only interviews assigned to your account. Uncheck to view all organization-wide interviews across all panelists (Admin View).">
            <input
              type="checkbox"
              checked={myOnly}
              onChange={(e) => setMyOnly(e.target.checked)}
              className="rounded accent-primary-900 w-4 h-4 cursor-pointer"
            />
            <span>My Assigned Interviews Only</span>
          </label>

          <button
            onClick={() => fetchBookings(true)}
            disabled={refreshing}
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-primary-800 bg-white border border-primary-300 rounded-xl hover:bg-primary-50 transition-colors shadow-sm disabled:opacity-50"
            title="Refresh Interview Schedule"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-primary-600' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Summary Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {/* Metric 1: Today */}
        <button
          onClick={() => { setDateFilter('today'); setStatusFilter('all'); }}
          className={`p-4 rounded-xl border text-left transition-all ${
            dateFilter === 'today' && statusFilter === 'all'
              ? 'bg-primary-900 text-white border-primary-900 shadow-md ring-2 ring-primary-900/30'
              : 'bg-white hover:bg-primary-50/60 border-primary-200 text-primary-900 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">Today's</span>
            <Calendar className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-black">{metrics.today}</div>
          <div className="text-[11px] opacity-75 mt-0.5">Scheduled for today</div>
        </button>

        {/* Metric 2: Upcoming */}
        <button
          onClick={() => { setDateFilter('upcoming'); setStatusFilter('all'); }}
          className={`p-4 rounded-xl border text-left transition-all ${
            dateFilter === 'upcoming' && statusFilter === 'all'
              ? 'bg-primary-900 text-white border-primary-900 shadow-md ring-2 ring-primary-900/30'
              : 'bg-white hover:bg-primary-50/60 border-primary-200 text-primary-900 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">Upcoming</span>
            <Clock className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-black">{metrics.upcoming}</div>
          <div className="text-[11px] opacity-75 mt-0.5">Future dates</div>
        </button>

        {/* Metric 3: Completed */}
        <button
          onClick={() => { setDateFilter('all'); setStatusFilter('completed'); }}
          className={`p-4 rounded-xl border text-left transition-all ${
            statusFilter === 'completed'
              ? 'bg-emerald-900 text-white border-emerald-900 shadow-md ring-2 ring-emerald-900/30'
              : 'bg-white hover:bg-emerald-50/60 border-primary-200 text-emerald-950 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">Completed</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black">{metrics.completed}</div>
          <div className="text-[11px] opacity-75 mt-0.5">Conducted interviews</div>
        </button>

        {/* Metric 4: Evaluation Pending */}
        <button
          onClick={() => { setDateFilter('all'); setStatusFilter('eval_pending'); }}
          className={`p-4 rounded-xl border text-left transition-all ${
            statusFilter === 'eval_pending'
              ? 'bg-amber-900 text-white border-amber-900 shadow-md ring-2 ring-amber-900/30'
              : 'bg-white hover:bg-amber-50/60 border-primary-200 text-amber-950 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">Eval Pending</span>
            <Award className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-black">{metrics.evalPending}</div>
          <div className="text-[11px] opacity-75 mt-0.5">Marks not finalized</div>
        </button>

        {/* Metric 5: Technical Interruptions */}
        <button
          onClick={() => { setDateFilter('all'); setStatusFilter('interrupted'); }}
          className={`p-4 rounded-xl border text-left transition-all ${
            statusFilter === 'interrupted'
              ? 'bg-rose-900 text-white border-rose-900 shadow-md ring-2 ring-rose-900/30'
              : 'bg-white hover:bg-rose-50/60 border-primary-200 text-rose-950 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">Interrupts</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-black">{metrics.interrupted}</div>
          <div className="text-[11px] opacity-75 mt-0.5">Tech break flagged</div>
        </button>

        {/* Metric 6: No-Show Cases */}
        <button
          onClick={() => { setDateFilter('all'); setStatusFilter('no_show'); }}
          className={`p-4 rounded-xl border text-left transition-all ${
            statusFilter === 'no_show'
              ? 'bg-slate-900 text-white border-slate-900 shadow-md ring-2 ring-slate-900/30'
              : 'bg-white hover:bg-slate-100 border-primary-200 text-slate-900 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">No-Shows</span>
            <AlertCircle className="w-4 h-4 text-red-500" />
          </div>
          <div className="text-2xl font-black">{metrics.noShow}</div>
          <div className="text-[11px] opacity-75 mt-0.5">Absent candidate logs</div>
        </button>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-primary-200 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Search box */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-primary-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search candidate name, candidate ID, application no, or role..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs bg-primary-50/50 border border-primary-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-900/20 text-primary-900 font-medium placeholder:text-primary-400"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-primary-400 hover:text-primary-700"
              >
                Clear
              </button>
            )}
          </div>

          {/* Quick Date Selectors */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-primary-500 font-semibold mr-1">Date:</span>
            {(['today', 'tomorrow', 'upcoming', 'all'] as DateFilter[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setDateFilter(tab)}
                className={`px-3 py-1.5 rounded-lg font-semibold capitalize transition-all ${
                  dateFilter === tab
                    ? 'bg-primary-900 text-white shadow-sm'
                    : 'bg-primary-50 text-primary-700 hover:bg-primary-100'
                }`}
              >
                {tab === 'all' ? 'All Dates' : tab}
              </button>
            ))}
            <div className="flex items-center gap-1.5 ml-1">
              <input
                type="date"
                value={customDate}
                onChange={(e) => {
                  setCustomDate(e.target.value);
                  setDateFilter('custom');
                }}
                className={`text-xs px-2.5 py-1 rounded-lg border font-medium ${
                  dateFilter === 'custom'
                    ? 'border-primary-900 bg-primary-50 text-primary-900 ring-1 ring-primary-900'
                    : 'border-primary-200 text-primary-600 bg-white'
                }`}
              />
            </div>
          </div>
        </div>

        {/* Secondary Status Filters */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-primary-100 text-xs">
          <span className="text-primary-500 font-semibold mr-1 shrink-0">Status:</span>
          {[
            { key: 'all', label: 'All Statuses' },
            { key: 'scheduled', label: 'Scheduled' },
            { key: 'in_progress', label: 'In Progress' },
            { key: 'completed', label: 'Completed' },
            { key: 'eval_pending', label: 'Evaluation Pending' },
            { key: 'interrupted', label: 'Interrupted' },
            { key: 'no_show', label: 'No-Show' },
          ].map((item) => (
            <button
              key={item.key}
              onClick={() => setStatusFilter(item.key as StatusFilter)}
              className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                statusFilter === item.key
                  ? 'bg-primary-800 text-white'
                  : 'text-primary-600 hover:bg-primary-50'
              }`}
            >
              {item.label}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-primary-500 font-semibold shrink-0">
            Showing {filteredBookings.length} of {bookings.length} interviews
          </span>
        </div>
      </div>

      {/* Main Interviews List Table */}
      <div className="bg-white rounded-2xl border border-primary-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-8 h-8 text-primary-600 animate-spin" />
            <p className="text-xs font-semibold text-primary-700">Loading interview sessions...</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
            <p className="text-xs text-red-700 font-medium">{error}</p>
            <button
              onClick={() => fetchBookings(false)}
              className="text-xs font-semibold px-4 py-2 bg-primary-900 text-white rounded-xl hover:bg-primary-800"
            >
              Try Again
            </button>
          </div>
        ) : filteredBookings.length === 0 ? (
          <div className="py-16 text-center space-y-4 max-w-md mx-auto px-4">
            <div className="w-12 h-12 rounded-2xl bg-primary-100 border border-primary-200 text-primary-800 flex items-center justify-center mx-auto shadow-xs">
              <Video className="w-6 h-6 text-primary-700" />
            </div>

            {bookings.length === 0 ? (
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-primary-950">No Interview Bookings Found</h3>
                <p className="text-xs text-primary-600 leading-relaxed">
                  There are currently no interview bookings assigned to your panel account. Review the master slots schedule to verify candidate booking status or assign panelists.
                </p>
                <div className="pt-3">
                  <button
                    onClick={() => navigate('/admin/rms/interviews?tab=slots')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors shadow-xs"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Open Slots &amp; Scheduling</span>
                  </button>
                </div>
              </div>
            ) : searchQuery.trim().length > 0 ? (
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-primary-950">No Search Results</h3>
                <p className="text-xs text-primary-600 leading-relaxed">
                  No candidate, application number, or role matches &quot;<strong className="text-primary-900">{searchQuery}</strong>&quot;.
                </p>
                <div className="pt-3 flex items-center justify-center gap-2">
                  <button
                    onClick={() => setSearchQuery('')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors"
                  >
                    Clear Search
                  </button>
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setDateFilter('all');
                      setStatusFilter('all');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-primary-50 text-primary-800 border border-primary-200 rounded-xl hover:bg-primary-100 transition-colors"
                  >
                    Reset All Filters
                  </button>
                </div>
              </div>
            ) : dateFilter !== 'all' && bookings.length > 0 ? (
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-primary-950">
                  No Interviews Scheduled for {dateFilter === 'today' ? 'Today' : dateFilter === 'tomorrow' ? 'Tomorrow' : dateFilter === 'custom' ? customDate : 'Upcoming'}
                </h3>
                <p className="text-xs text-primary-600 leading-relaxed">
                  You have <strong className="text-primary-900">{bookings.length}</strong> total interview{bookings.length > 1 ? 's' : ''} scheduled on other dates.
                </p>
                <div className="pt-3 flex items-center justify-center gap-2">
                  <button
                    onClick={() => setDateFilter('all')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors shadow-xs"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Select All Dates</span>
                  </button>
                  <button
                    onClick={() => navigate('/admin/rms/interviews?tab=slots')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-primary-50 text-primary-800 border border-primary-200 rounded-xl hover:bg-primary-100 transition-colors"
                  >
                    <span>View All Slots</span>
                  </button>
                </div>
              </div>
            ) : statusFilter !== 'all' ? (
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-primary-950">No Interviews Matching Status</h3>
                <p className="text-xs text-primary-600 leading-relaxed">
                  There are no interviews with status &quot;<strong className="text-primary-900 capitalize">{statusFilter.replace('_', ' ')}</strong>&quot; currently found.
                </p>
                <div className="pt-3 flex items-center justify-center gap-2">
                  <button
                    onClick={() => setStatusFilter('all')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors shadow-xs"
                  >
                    <span>Show All Statuses</span>
                  </button>
                  <button
                    onClick={() => {
                      setDateFilter('all');
                      setStatusFilter('all');
                      setSearchQuery('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-primary-50 text-primary-800 border border-primary-200 rounded-xl hover:bg-primary-100 transition-colors"
                  >
                    <span>Reset All Filters</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-primary-950">No Interview Sessions Found</h3>
                <p className="text-xs text-primary-600 leading-relaxed">
                  There are no candidates matching your current filter selection. Try resetting filters or choosing All Dates.
                </p>
                <div className="pt-3 flex items-center justify-center gap-2">
                  <button
                    onClick={() => {
                      setDateFilter('all');
                      setStatusFilter('all');
                      setSearchQuery('');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors shadow-xs"
                  >
                    <span>Reset All Filters</span>
                  </button>
                  <button
                    onClick={() => navigate('/admin/rms/interviews?tab=slots')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-primary-50 text-primary-800 border border-primary-200 rounded-xl hover:bg-primary-100 transition-colors"
                  >
                    <span>Open Slots &amp; Scheduling</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-primary-50/70 border-b border-primary-200 text-[11px] font-bold text-primary-800 uppercase tracking-wider">
                  <th className="py-3.5 px-4">Candidate Information</th>
                  <th className="py-3.5 px-4">Job Role / Post</th>
                  <th className="py-3.5 px-4">Interview Schedule</th>
                  <th className="py-3.5 px-4">Session Status</th>
                  <th className="py-3.5 px-4">Evaluation State</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary-100 text-xs">
                {filteredBookings.map((b) => {
                  const cand = b.application?.candidate;
                  const isToday = b.slot?.slot_date === todayStr;
                  const lifecycle = evaluateInterviewLifecycle({
                    attendance_status: b.attendance_status,
                    application_status: b.application?.status,
                    session_status: b.session?.status,
                    cancelled_at: b.cancelled_at,
                    no_show_recorded_at: b.no_show_recorded_at,
                    evaluation: b.evaluation,
                  });
                  const isCompleted = lifecycle.isCompleted;
                  const sessStatus = b.session?.status;
                  const meetLink = b.google_meet_link || b.slot?.location_or_link;

                  return (
                    <tr
                      key={b.id}
                      className="hover:bg-primary-50/40 transition-colors group"
                    >
                      {/* Candidate Column */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-primary-100 border border-primary-200 text-primary-900 font-black flex items-center justify-center shrink-0 shadow-sm text-xs">
                            {cand?.full_name ? cand.full_name.charAt(0).toUpperCase() : 'C'}
                          </div>
                          <div>
                            <div className="font-bold text-primary-950 flex items-center gap-1.5">
                              <span>{cand?.full_name || 'Candidate Name'}</span>
                              {cand?.candidate_id && (
                                <span className="font-mono text-[10px] bg-primary-100/70 text-primary-800 px-1.5 py-0.5 rounded font-semibold">
                                  {cand.candidate_id}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-primary-500 font-mono mt-0.5">
                              App: {b.application?.application_number || 'N/A'}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Job Role Column */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-primary-900 max-w-[200px] truncate" title={b.application?.job_posting?.title}>
                          {b.application?.job_posting?.title || 'General Recruitment'}
                        </div>
                        <div className="text-[11px] text-primary-500 flex items-center gap-1 mt-0.5">
                          <Monitor className="w-3 h-3 text-blue-600" />
                          <span>Online Video Interview</span>
                        </div>
                      </td>

                      {/* Date & Time Column */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 font-bold text-primary-900">
                          <Calendar className="w-3.5 h-3.5 text-primary-500" />
                          <span>{b.slot?.slot_date ? new Date(b.slot.slot_date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Date TBD'}</span>
                          {isToday && (
                            <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-800 text-[10px] rounded font-extrabold uppercase">
                              Today
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-primary-600 font-medium mt-0.5">
                          <Clock className="w-3 h-3 text-primary-400" />
                          <span>{b.slot?.slot_time ? b.slot.slot_time.substring(0, 5) : '10:00 AM'}</span>
                        </div>
                      </td>

                      {/* Session Status Column */}
                      <td className="py-3.5 px-4">
                        {lifecycle.isPresentAwaiting ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200" title="Candidate marked present; interview session has not started">
                            <CheckCircle2 className="w-3 h-3 text-teal-600" />
                            Present (Awaiting Interview)
                          </span>
                        ) : !lifecycle.isInProgress && !lifecycle.isCompleted && !lifecycle.isNoShow && !lifecycle.isInterrupted ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-800 border border-blue-200" title="Candidate booked; live session not started yet">
                            <Clock className="w-3 h-3 text-blue-600" />
                            Session Not Started (Booked)
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${lifecycle.statusBadgeClass.bg} ${lifecycle.statusBadgeClass.text} ${lifecycle.statusBadgeClass.border}`}>
                            {lifecycle.isInProgress && <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />}
                            {lifecycle.isCompleted && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                            {lifecycle.isNoShow && <AlertCircle className="w-3 h-3 text-rose-600" />}
                            {lifecycle.isInterrupted && <AlertTriangle className="w-3 h-3 text-rose-600" />}
                            {lifecycle.displayLabel}
                          </span>
                        )}
                      </td>

                      {/* Evaluation State Column */}
                      <td className="py-3.5 px-4">
                        {b.evaluation?.is_locked ? (
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-200">
                              {b.evaluation.total_score ?? 0} / 100
                            </span>
                            <span className="text-[10px] text-emerald-700 font-bold uppercase tracking-wider">
                              Locked
                            </span>
                          </div>
                        ) : b.evaluation?.draft_saved_at || b.evaluation?.is_draft ? (
                          <div className="flex items-center gap-1 text-[11px] font-semibold text-blue-700">
                            <Sparkles className="w-3 h-3 text-blue-500" />
                            <span>Draft Saved ({b.evaluation.total_score ?? 0}/100)</span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-primary-400 font-medium italic">
                            Pending Evaluation
                          </span>
                        )}
                      </td>

                      {/* Actions Column */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Join Google Meet */}
                          <button
                            onClick={() => handleJoinMeeting(meetLink)}
                            className="p-1.5 text-blue-700 hover:text-blue-900 hover:bg-blue-50 rounded-lg border border-blue-200 transition-colors"
                            title="Join Google Meet Room"
                          >
                            <Video className="w-4 h-4" />
                          </button>

                          {/* View Candidate Profile Drawer */}
                          <button
                            onClick={() => {
                              if (b.application?.id) setSelectedCandidateAppId(b.application.id);
                            }}
                            className="p-1.5 text-primary-700 hover:text-primary-900 hover:bg-primary-100 rounded-lg border border-primary-200 transition-colors"
                            title="View Candidate Profile & Documents"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {/* Open Live Workspace */}
                          <button
                            onClick={() => handleOpenWorkspace(b.id)}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-all shadow-sm active:scale-95 ml-1"
                          >
                            <span>Live Cockpit</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Candidate Profile Drawer */}
      <AnimatePresence>
        {selectedCandidateAppId && (
          <HRCandidateProfile
            applicationId={selectedCandidateAppId}
            onClose={() => setSelectedCandidateAppId(null)}
            onStatusChanged={() => fetchBookings(true)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
