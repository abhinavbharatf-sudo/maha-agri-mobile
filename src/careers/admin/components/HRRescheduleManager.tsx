import React, { useState } from 'react';
import {
  RefreshCw, CheckCircle2, XCircle, AlertCircle, Clock, Calendar,
  ArrowRight, ShieldCheck, User, Check, X, Filter, Search, Info
} from 'lucide-react';
import type { RmsRescheduleRequest } from '../../lib/types';

interface HRRescheduleManagerProps {
  requests: RmsRescheduleRequest[];
  loading: boolean;
  onReview: (requestId: string, action: 'approved' | 'rejected', remarks?: string) => Promise<void>;
  reviewingId: string | null;
  onNavigateToSlot?: (slotId: string) => void;
}

export default function HRRescheduleManager({
  requests,
  loading,
  onReview,
  reviewingId,
  onNavigateToSlot,
}: HRRescheduleManagerProps) {
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});

  const filteredRequests = requests.filter(req => {
    // Status filter
    if (filterStatus !== 'all' && req.status !== filterStatus) return false;

    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const candName = (req.application?.candidate?.full_name || '').toLowerCase();
      const candId = (req.application?.candidate?.candidate_id || '').toLowerCase();
      const appNum = (req.application?.application_number || '').toLowerCase();
      const jobTitle = (req.application?.job_posting?.title || '').toLowerCase();
      const reason = (req.reason || '').toLowerCase();
      return candName.includes(q) || candId.includes(q) || appNum.includes(q) || jobTitle.includes(q) || reason.includes(q);
    }
    return true;
  });

  const pendingCount = requests.filter(r => r.status === 'pending').length;
  const approvedCount = requests.filter(r => r.status === 'approved').length;
  const rejectedCount = requests.filter(r => r.status === 'rejected').length;

  const handleAction = async (requestId: string, action: 'approved' | 'rejected') => {
    const remarks = remarksMap[requestId] || (action === 'approved' ? 'Approved by Admin/HR' : 'Rejected by Admin/HR');
    await onReview(requestId, action, remarks);
    setRemarksMap(prev => {
      const copy = { ...prev };
      delete copy[requestId];
      return copy;
    });
  };

  return (
    <div className="space-y-5">
      {/* Policy Mandate Header Banner */}
      <div className="bg-gradient-to-r from-amber-950 via-amber-900 to-amber-950 text-white rounded-2xl px-5 py-3.5 shadow-sm border border-amber-800 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-300 uppercase tracking-wider">
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <span>Enterprise Interview Reschedule Policy &amp; Replacement Assurance</span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400/20 text-amber-200 border border-amber-400/30 uppercase tracking-wide">
            Active Enterprise Policy &mdash; Live Review Queue
          </span>
        </div>
        <p className="text-xs text-amber-100 leading-relaxed max-w-4xl">
          <strong>Non-Negotiable Booking Protection:</strong> Candidate&apos;s original confirmed interview booking remains strictly locked and valid until a replacement slot is successfully confirmed. First and second reschedules require a minimum of 24 hours advance notice; requests with &lt;24 hours notice or 3rd attempts require mandatory HR administrative justification and review. Upon approval, the previous slot capacity is released exactly once and the prior meeting link is invalidated.
        </p>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white rounded-2xl border border-primary-200 p-3 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Status Filters */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilterStatus('pending')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              filterStatus === 'pending'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Pending Review</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              filterStatus === 'pending' ? 'bg-amber-700 text-white' : 'bg-white text-slate-700'
            }`}>
              {pendingCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('approved')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              filterStatus === 'approved'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Approved Swaps</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              filterStatus === 'approved' ? 'bg-emerald-800 text-white' : 'bg-white text-slate-700'
            }`}>
              {approvedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('rejected')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              filterStatus === 'rejected'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>Rejected</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              filterStatus === 'rejected' ? 'bg-rose-800 text-white' : 'bg-white text-slate-700'
            }`}>
              {rejectedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('all')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
              filterStatus === 'all'
                ? 'bg-primary-900 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            All Requests ({requests.length})
          </button>
        </div>

        {/* Search */}
        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-primary-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search candidate, job, or application..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full text-xs border border-primary-200 rounded-xl pl-8 pr-3 py-1.5 bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
        </div>
      </div>

      {/* Requests List */}
      <div className="space-y-3.5">
        {loading ? (
          <div className="h-40 bg-white rounded-2xl border border-primary-200 animate-pulse flex items-center justify-center">
            <span className="text-xs text-primary-500 font-medium">Loading reschedule requests...</span>
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-12 bg-white rounded-2xl border border-primary-200 text-center text-xs text-primary-500 space-y-2">
            <RefreshCw className="w-8 h-8 text-primary-300 mx-auto" />
            <p className="font-bold text-sm text-primary-900">No Reschedule Requests Found</p>
            <p className="text-primary-500">
              {filterStatus === 'pending'
                ? 'No candidate reschedule requests are currently pending administrative review.'
                : 'No requests match the selected filters.'}
            </p>
          </div>
        ) : (
          filteredRequests.map(req => {
            const isPending = req.status === 'pending';
            const isApproved = req.status === 'approved';
            const isRejected = req.status === 'rejected';
            const attemptNumber = req.reschedule_number || 1;
            const isThirdAttempt = attemptNumber >= 3;

            return (
              <div
                key={req.id}
                className="bg-white rounded-2xl border border-primary-200 p-5 shadow-2xs space-y-4 hover:border-primary-300 transition-all"
              >
                {/* Header: Candidate, Job, Badges */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-primary-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-primary-950">
                        {req.application?.candidate?.full_name || 'Candidate'}
                      </span>
                      {req.application?.candidate?.candidate_id && (
                        <span className="font-mono text-[10px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full font-bold">
                          {req.application.candidate.candidate_id}
                        </span>
                      )}
                      {req.application?.application_number && (
                        <span className="font-mono text-[10px] bg-blue-50 text-blue-800 px-2 py-0.5 rounded-full font-bold border border-blue-200">
                          {req.application.application_number}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-primary-600 mt-1">
                      Applied Position: <strong className="text-primary-900">{req.application?.job_posting?.title || 'Open Position'}</strong>
                      {req.application?.candidate?.mobile && (
                        <span className="text-primary-500 ml-2 font-mono">📱 {req.application.candidate.mobile}</span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Attempt Badge */}
                    <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                      isThirdAttempt
                        ? 'bg-rose-50 text-rose-800 border-rose-300'
                        : attemptNumber === 2
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-blue-50 text-blue-800 border-blue-200'
                    }`}>
                      {isThirdAttempt ? 'Attempt #3 (HR Mandatory Review)' : `Attempt #${attemptNumber}`}
                    </span>

                    {/* Status Pill */}
                    <span className={`text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider border ${
                      isApproved ? 'bg-emerald-50 text-emerald-800 border-emerald-300' :
                      isRejected ? 'bg-rose-50 text-rose-800 border-rose-300' :
                      'bg-amber-50 text-amber-800 border-amber-300'
                    }`}>
                      {req.status}
                    </span>
                  </div>
                </div>

                {/* Slot Comparison Box: Original Confirmed vs Requested Replacement */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {/* Original Confirmed Booking */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-slate-500" /> Original Confirmed Slot
                      </span>
                      <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.2 rounded border border-emerald-200">
                        Preserved &amp; Active
                      </span>
                    </div>
                    {req.current_booking?.slot ? (
                      <div className="space-y-1">
                        <p className="font-bold text-slate-900 text-xs">
                          {new Date(req.current_booking.slot.slot_date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} at {req.current_booking.slot.slot_time}
                        </p>
                        <div className="flex items-center gap-2 text-[11px] text-slate-600">
                          <span>Booking ID #{req.current_booking.id.slice(0, 8)}</span>
                          {req.current_booking.is_reattempt && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 font-semibold text-[10px]">
                              No-Show Reattempt Slot
                            </span>
                          )}
                          {onNavigateToSlot && req.current_booking.slot_id && (
                            <button
                              type="button"
                              onClick={() => onNavigateToSlot(req.current_booking!.slot_id)}
                              className="text-primary-700 hover:underline font-semibold cursor-pointer"
                            >
                              View Slot →
                            </button>
                          )}
                        </div>
                      </div>
                    ) : req.current_booking || req.booking ? (
                      <p className="font-bold text-slate-900 text-xs">
                        Booking ID #{(req.current_booking?.id || req.booking!.id).slice(0, 8)}
                      </p>
                    ) : (
                      <p className="text-slate-500 italic">Confirmed interview slot on file</p>
                    )}
                    <p className="text-[11px] text-slate-500">
                      Requested on: {new Date(req.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>

                  {/* Requested Replacement Target */}
                  <div className="p-3.5 rounded-xl bg-primary-50/60 border border-primary-200 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-primary-900 uppercase tracking-wider flex items-center gap-1.5">
                        <ArrowRight className="w-3.5 h-3.5 text-primary-700" /> Requested Replacement Slot
                      </span>
                      {req.requested_slot && (
                        <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.2 rounded border border-blue-200">
                          {req.requested_slot.mode.toUpperCase()}
                        </span>
                      )}
                    </div>
                    {req.requested_slot ? (
                      <div>
                        <p className="font-bold text-primary-950 text-xs">
                          {new Date(req.requested_slot.slot_date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} at {req.requested_slot.slot_time}
                        </p>
                        <p className="text-[11px] text-primary-600 mt-0.5">
                          Capacity: {req.requested_slot.booked_count || 0} / {req.requested_slot.capacity || 1} Booked
                        </p>
                      </div>
                    ) : (
                      <p className="text-primary-500 italic">Open replacement authorization requested</p>
                    )}
                  </div>
                </div>

                {/* Candidate Reason Box */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <p className="text-slate-700">
                    <strong className="text-slate-900">Candidate Stated Reason:</strong> {req.reason || 'No specific reason provided.'}
                  </p>
                  {req.admin_remarks && (
                    <p className="text-[11px] text-slate-600 border-t border-slate-200 pt-1.5 mt-1">
                      <strong>Admin Review Remarks:</strong> {req.admin_remarks}
                    </p>
                  )}
                </div>

                {/* Decision Actions for Pending Requests */}
                {isPending && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-primary-100">
                    <input
                      type="text"
                      placeholder="Enter admin approval / rejection justification..."
                      value={remarksMap[req.id] || ''}
                      onChange={e => setRemarksMap(prev => ({ ...prev, [req.id]: e.target.value }))}
                      className="flex-1 text-xs border border-primary-200 rounded-xl px-3 py-2 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-primary-400 focus:outline-none"
                    />

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAction(req.id, 'approved')}
                        disabled={reviewingId === req.id}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-2xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve Slot Swap</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleAction(req.id, 'rejected')}
                        disabled={reviewingId === req.id}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-2xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
