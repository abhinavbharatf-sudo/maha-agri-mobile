import React, { useState } from 'react';
import {
  AlertCircle, CheckCircle, Clock, ShieldCheck, XCircle, Check, X,
  Calendar, User, AlertTriangle, ShieldAlert, FileText, Search
} from 'lucide-react';
import type { RmsNoShowRequest } from '../../lib/types';

interface HRNoShowsAppealsManagerProps {
  requests: RmsNoShowRequest[];
  loading: boolean;
  onReview: (requestId: string, action: 'approve' | 'reject', remarks?: string, emergencyException?: boolean) => Promise<void>;
  reviewingId: string | null;
  submittingAction: boolean;
}

export default function HRNoShowsAppealsManager({
  requests,
  loading,
  onReview,
  reviewingId,
  submittingAction,
}: HRNoShowsAppealsManagerProps) {
  const [filterStatus, setFilterStatus] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [emergencyMap, setEmergencyMap] = useState<Record<string, boolean>>({});

  const filteredRequests = requests.filter(req => {
    const daysRemaining = req.expiry_date
      ? Math.max(0, Math.ceil((new Date(req.expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
      : 15;
    const isExpired = req.status === 'expired' || (daysRemaining === 0 && req.status !== 'approved');

    if (filterStatus === 'pending' && req.status !== 'pending') return false;
    if (filterStatus === 'approved' && req.status !== 'approved') return false;
    if (filterStatus === 'rejected' && (req.status !== 'rejected' && !isExpired)) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const candName = (req.application?.candidate?.full_name || '').toLowerCase();
      const candId = (req.application?.candidate?.candidate_id || '').toLowerCase();
      const appNum = (req.application?.application_number || '').toLowerCase();
      const jobTitle = (req.application?.job?.title || '').toLowerCase();
      const reason = (req.reason || '').toLowerCase();
      return candName.includes(q) || candId.includes(q) || appNum.includes(q) || jobTitle.includes(q) || reason.includes(q);
    }
    return true;
  });

  const pendingCount = requests.filter(r => r.status === 'pending').length;
  const approvedCount = requests.filter(r => r.status === 'approved').length;
  const rejectedCount = requests.filter(r => r.status === 'rejected' || r.status === 'expired').length;

  const handleAction = async (requestId: string, action: 'approve' | 'reject', isSecondNoShow = false) => {
    const emergencyException = isSecondNoShow && action === 'approve' ? Boolean(emergencyMap[requestId]) : false;
    if (isSecondNoShow && action === 'approve' && (!emergencyException || !(remarksMap[requestId] || '').trim())) {
      alert('2nd No-Show reattempt requires Super Admin Emergency Exception confirmation and a mandatory justification.');
      return;
    }
    const remarks = (remarksMap[requestId] || '').trim() || (action === 'approve' ? 'Committee Approved Reattempt' : 'Committee Rejected Appeal');
    await onReview(requestId, action, remarks, emergencyException);
    setRemarksMap(prev => {
      const copy = { ...prev };
      delete copy[requestId];
      return copy;
    });
    setEmergencyMap(prev => {
      const copy = { ...prev };
      delete copy[requestId];
      return copy;
    });
  };

  return (
    <div className="space-y-5">
      {/* Policy Mandate Header Banner */}
      <div className="bg-gradient-to-r from-rose-950 via-rose-900 to-rose-950 text-white rounded-2xl px-5 py-3.5 shadow-sm border border-rose-800 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-rose-300 uppercase tracking-wider">
            <ShieldAlert className="w-4 h-4 text-rose-400" />
            <span>15-Day Candidate No-Show Appeal Policy &amp; Committee Review</span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-400/20 text-rose-200 border border-rose-400/30 uppercase tracking-wide">
            Active Enterprise Policy &mdash; Committee Queue
          </span>
        </div>
        <p className="text-xs text-rose-100 leading-relaxed max-w-4xl">
          <strong>Fair Opportunity Safeguard:</strong> Candidates marked absent have a non-negotiable <strong>15-calendar-day appeal window</strong> from their missed interview date to submit legitimate explanations (e.g. medical emergency, infrastructure outage). While an appeal is pending review, the application is <strong>strictly protected from automatic expiration</strong>. First-time no-show approvals authorize the candidate to book a replacement LIVE slot; second no-shows constitute grounds for permanent recruitment disqualification and require final Committee consensus.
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
            <span>Pending Committee Review</span>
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
            <CheckCircle className="w-3.5 h-3.5" />
            <span>Reattempts Authorized</span>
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
            <span>Rejected / Expired</span>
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
            All Appeals ({requests.length})
          </button>
        </div>

        {/* Search */}
        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-primary-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search candidate, job, or reason..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full text-xs border border-primary-200 rounded-xl pl-8 pr-3 py-1.5 bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
        </div>
      </div>

      {/* Appeals List */}
      <div className="space-y-3.5">
        {loading ? (
          <div className="h-40 bg-white rounded-2xl border border-primary-200 animate-pulse flex items-center justify-center">
            <span className="text-xs text-primary-500 font-medium">Loading candidate no-show appeals...</span>
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-12 bg-white rounded-2xl border border-primary-200 text-center text-xs text-primary-500 space-y-2">
            <CheckCircle className="w-8 h-8 text-emerald-500 mx-auto" />
            <p className="font-bold text-sm text-primary-900">No Pending No-Show Appeals</p>
            <p className="text-primary-500">
              {filterStatus === 'pending'
                ? 'All candidate no-show cases have been reviewed or have not submitted an appeal.'
                : 'No appeal records match the selected filter.'}
            </p>
          </div>
        ) : (
          filteredRequests.map(req => {
            const daysRemaining = req.expiry_date
              ? Math.max(0, Math.ceil((new Date(req.expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
              : 15;
            const isExpired = req.status === 'expired' || (daysRemaining === 0 && req.status !== 'approved');
            const isPending = req.status === 'pending';
            const isApproved = req.status === 'approved';
            const isRejected = req.status === 'rejected';

            // Determine if 1st vs 2nd No-Show
            const noShowCount = req.booking?.no_show_count || 1;
            const isSecondNoShow = noShowCount >= 2;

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
                      Position: <strong className="text-primary-900">{req.application?.job?.title || 'Applied Position'}</strong> &bull;
                      Missed On: <strong className="text-primary-900 font-mono">{req.no_show_at ? new Date(req.no_show_at).toLocaleDateString('en-IN') : 'Recent'}</strong>
                      {req.application?.candidate?.mobile && (
                        <span className="text-primary-500 ml-2 font-mono">📱 {req.application.candidate.mobile}</span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* 1st vs 2nd No-Show Indicator */}
                    <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                      isSecondNoShow
                        ? 'bg-rose-100 text-rose-900 border-rose-300'
                        : 'bg-amber-50 text-amber-900 border-amber-300'
                    }`}>
                      {isSecondNoShow ? '⚠️ 2nd No-Show (Disqualification Risk)' : '1st No-Show (Eligible for 1 Reattempt)'}
                    </span>

                    {/* 10-Min Grace Period Visibility Badge */}
                    <span className="text-[10px] font-semibold bg-slate-100 text-slate-700 px-2 py-1 rounded-full border border-slate-200">
                      10-min Grace Period Exceeded
                    </span>

                    {/* 15-Day Appeal Countdown */}
                    {!isExpired && req.status !== 'approved' && req.status !== 'rejected' && (
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                        daysRemaining <= 3
                          ? 'bg-rose-100 text-rose-800 border-rose-300 animate-pulse'
                          : daysRemaining <= 7
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      }`}>
                        ⏳ {daysRemaining} Day{daysRemaining > 1 ? 's' : ''} Left to Appeal
                      </span>
                    )}

                    {/* Status Badge */}
                    <span className={`text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider border ${
                      isApproved ? 'bg-emerald-50 text-emerald-800 border-emerald-300' :
                      isRejected ? 'bg-rose-50 text-rose-800 border-rose-300' :
                      isExpired ? 'bg-slate-100 text-slate-700 border-slate-300' :
                      'bg-amber-50 text-amber-800 border-amber-300'
                    }`}>
                      {isApproved ? 'Reattempt Authorized' :
                       isRejected ? 'Appeal Rejected' :
                       isExpired ? '15-Day Window Closed' :
                       'Pending Review'}
                    </span>
                  </div>
                </div>

                {/* Expiry Protection Shield Notice */}
                <div className="flex items-center gap-2 p-2.5 bg-blue-50/70 border border-blue-200 rounded-xl text-xs text-blue-900">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    <strong>Application Protection Active:</strong> This application is safeguarded against automated rejection or expiration while the formal committee appeal is under review.
                  </span>
                </div>

                {/* Formal Appeal Reason Box */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5">
                  <p className="text-slate-800 leading-relaxed">
                    <strong className="text-slate-950">Candidate Formal Statement / Explanation:</strong>{' '}
                    {req.reason ? (
                      <span>&ldquo;{req.reason}&rdquo;</span>
                    ) : (
                      <span className="text-slate-400 italic">No written appeal submitted yet. Candidate is within the 15-day window.</span>
                    )}
                  </p>
                  {req.review_notes && (
                    <p className="text-[11px] text-slate-600 border-t border-slate-200 pt-1.5 mt-1">
                      <strong>Committee Official Decision Notes:</strong> {req.review_notes}
                    </p>
                  )}
                </div>

                {/* Decision Actions for Pending Appeals */}
                {isPending && (
                  <div className="space-y-2.5 pt-2 border-t border-primary-100">
                    {isSecondNoShow && (
                      <label className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(emergencyMap[req.id])}
                          onChange={e => setEmergencyMap(prev => ({ ...prev, [req.id]: e.target.checked }))}
                          className="mt-0.5 rounded border-rose-400 text-rose-700 focus:ring-rose-500"
                        />
                        <span>
                          <strong>Super Admin Emergency Exception Required:</strong> Authorizing a 2nd No-Show reattempt is restricted strictly to Super Admin with mandatory written justification.
                        </span>
                      </label>
                    )}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        placeholder={isSecondNoShow ? 'Mandatory Super Admin emergency exception or rejection reason...' : 'Enter mandatory committee approval / rejection justification...'}
                        value={remarksMap[req.id] || ''}
                        onChange={e => setRemarksMap(prev => ({ ...prev, [req.id]: e.target.value }))}
                        className="flex-1 text-xs border border-primary-200 rounded-xl px-3 py-2 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-primary-400 focus:outline-none"
                      />

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleAction(req.id, 'approve', isSecondNoShow)}
                          disabled={
                            submittingAction ||
                            reviewingId === req.id ||
                            (isSecondNoShow && (!emergencyMap[req.id] || !(remarksMap[req.id] || '').trim()))
                          }
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-2xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{isSecondNoShow ? 'Authorize Emergency Exception' : 'Authorize Reattempt'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleAction(req.id, 'reject', isSecondNoShow)}
                          disabled={submittingAction || reviewingId === req.id}
                          className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-2xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject Appeal</span>
                        </button>
                      </div>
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
