import React, { useState } from 'react';
import {
  Users, UserCheck, ShieldCheck, AlertCircle, CheckCircle, Search, Mail,
  Video, Clock, History, ExternalLink, Loader2, X, Plus, Filter, Info,
  AlertTriangle, Briefcase, CalendarCheck, CheckCircle2
} from 'lucide-react';
import type { RmsInterviewer, RmsJobPosting } from '../../../lib/types';
import { safeExternalHttpUrl } from '../../../lib/utils/security';

function Label({ children }: { children: React.ReactNode }) {
  return <label className="block text-xs font-bold text-primary-500 uppercase tracking-wider mb-1.5">{children}</label>;
}

interface StaffUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  designation?: string;
  department?: string;
  is_active: boolean;
}

interface HRInterviewerPoolManagerProps {
  interviewers: RmsInterviewer[];
  staffList: StaffUser[];
  loadingInterviewers: boolean;
  loadingStaffList: boolean;
  onAuthorize: (userId: string, defaultMeetLink: string) => Promise<void>;
  onToggleActive: (interviewer: RmsInterviewer) => Promise<void>;
  onQuickReactivate: (interviewerId: string) => Promise<void>;
  onOpenAudit: (interviewer: RmsInterviewer) => void;
  onSelectSchedule: (interviewerId: string) => void;
  authorizing: boolean;
  authFeedback: { type: 'success' | 'error'; message: string } | null;
  onClearFeedback: () => void;
  jobs?: RmsJobPosting[];
}

export default function HRInterviewerPoolManager({
  interviewers,
  staffList,
  loadingInterviewers,
  loadingStaffList,
  onAuthorize,
  onToggleActive,
  onQuickReactivate,
  onOpenAudit,
  onSelectSchedule,
  authorizing,
  authFeedback,
  onClearFeedback,
  jobs = [],
}: HRInterviewerPoolManagerProps) {
  const [subTab, setSubTab] = useState<'active' | 'deauthorized' | 'all'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAuthorizeBox, setShowAuthorizeBox] = useState(false);
  const [newUserId, setNewUserId] = useState('');
  const [newMeetLink, setNewMeetLink] = useState('');
  const [staffSearch, setStaffSearch] = useState('');

  // Selected staff user for pre-check
  const selectedStaff = staffList.find(s => s.id === newUserId);
  const existingInterviewerRecord = interviewers.find(i => i.user_id === newUserId);

  // Filter interviewers
  const filteredInterviewers = interviewers.filter(intv => {
    // Status filter
    if (subTab === 'active' && !intv.is_active) return false;
    if (subTab === 'deauthorized' && intv.is_active) return false;

    // Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const staff = staffList.find(s => s.id === intv.user_id);
      const name = (intv.user_profile?.full_name || staff?.full_name || '').toLowerCase();
      const email = (intv.user_profile?.email || staff?.email || '').toLowerCase();
      const desig = (intv.user_profile?.designation || staff?.designation || intv.role_at_authorization || '').toLowerCase();
      const dept = (intv.user_profile?.department || staff?.department || '').toLowerCase();
      return name.includes(q) || email.includes(q) || desig.includes(q) || dept.includes(q);
    }
    return true;
  });

  const activeCount = interviewers.filter(i => i.is_active).length;
  const deauthCount = interviewers.filter(i => !i.is_active).length;

  const handleAuthorizeSubmit = async () => {
    if (!newUserId.trim()) return;
    await onAuthorize(newUserId, newMeetLink);
    setNewUserId('');
    setNewMeetLink('');
    setShowAuthorizeBox(false);
  };

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {authFeedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between transition-all ${
            authFeedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {authFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-medium">{authFeedback.message}</span>
          </div>
          <button onClick={onClearFeedback} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header & Authorize Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-primary-200 shadow-2xs">
        <div>
          <h3 className="text-sm font-bold text-primary-950 flex items-center gap-2">
            <Users className="w-4 h-4 text-primary-700" /> Interviewer Pool &amp; Panel Authorization
          </h3>
          <p className="text-xs text-primary-600 mt-0.5">
            Internal MAHA-AGRI staff authorized to conduct candidate interviews across recruitment drives.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAuthorizeBox(prev => !prev)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-primary-900 hover:bg-primary-800 text-white text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer"
          >
            {showAuthorizeBox ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{showAuthorizeBox ? 'Close Panel' : 'Authorize Staff Member'}</span>
          </button>
        </div>
      </div>

      {/* Authorize New Staff Interviewer Box (Collapsible) */}
      {showAuthorizeBox && (
        <div className="bg-gradient-to-br from-primary-50/50 to-white rounded-2xl border border-primary-300 p-5 shadow-sm space-y-4 animate-in fade-in zoom-in-95">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-primary-100 pb-3">
            <div>
              <h4 className="text-xs font-bold text-primary-900 flex items-center gap-2 uppercase tracking-wider">
                <ShieldCheck className="w-4 h-4 text-emerald-700" /> Authorize New Staff Interviewer
              </h4>
              <p className="text-xs text-primary-600 mt-0.5">
                Select an active internal staff member to grant interviewer credentials and assign default meeting links.
              </p>
            </div>
            <span className="text-[11px] font-semibold bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded-full border border-emerald-200">
              {staffList.filter(s => s.is_active).length} Active Staff Eligible
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 text-xs">
            {/* Staff Selector */}
            <div className="lg:col-span-5 space-y-1.5">
              <Label>Select Active Staff User *</Label>
              <div className="space-y-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-primary-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Filter staff by name, email, or designation..."
                    value={staffSearch}
                    onChange={e => setStaffSearch(e.target.value)}
                    className="w-full text-[11px] border border-primary-200 rounded-lg pl-8 pr-3 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
                  />
                </div>
                <select
                  value={newUserId}
                  onChange={e => setNewUserId(e.target.value)}
                  className="w-full border border-primary-200 rounded-xl px-3 py-2 bg-white text-xs font-medium focus:ring-2 focus:ring-primary-400"
                  disabled={loadingStaffList}
                >
                  <option value="">-- Choose Staff Member ({loadingStaffList ? 'Loading...' : 'Select'} ) --</option>
                  {staffList
                    .filter(s => {
                      if (!staffSearch.trim()) return true;
                      const q = staffSearch.toLowerCase();
                      return (
                        s.full_name?.toLowerCase().includes(q) ||
                        s.email?.toLowerCase().includes(q) ||
                        s.designation?.toLowerCase().includes(q) ||
                        s.department?.toLowerCase().includes(q)
                      );
                    })
                    .map(s => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.designation || 'Staff'} • {s.department || 'Operations'}) — {s.email}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {/* Default Meet Link */}
            <div className="lg:col-span-5 space-y-1.5">
              <Label>Default Google Meet Link (Optional)</Label>
              <input
                type="url"
                placeholder="https://meet.google.com/abc-defg-hij"
                value={newMeetLink}
                onChange={e => setNewMeetLink(e.target.value)}
                className="w-full border border-primary-200 rounded-xl px-3 py-2 bg-white text-xs font-medium focus:ring-2 focus:ring-primary-400 font-mono"
              />
              <p className="text-[10px] text-primary-500">
                Can be updated at any time or overridden on individual interview slots.
              </p>
            </div>

            {/* Authorize Action Button */}
            <div className="lg:col-span-2 flex flex-col justify-end">
              <button
                type="button"
                onClick={handleAuthorizeSubmit}
                disabled={authorizing || !newUserId.trim() || !!(existingInterviewerRecord && existingInterviewerRecord.is_active)}
                className="w-full py-2.5 px-4 bg-primary-900 hover:bg-primary-800 text-white text-xs font-bold rounded-xl transition-all shadow-sm disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {authorizing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Authorizing...
                  </>
                ) : (
                  <>
                    <UserCheck className="w-3.5 h-3.5" /> Authorize
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Selected Staff Pre-Check Validation */}
          {newUserId && selectedStaff && (
            <div className="mt-2 p-3 rounded-xl bg-white border border-primary-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-primary-900 text-white flex items-center justify-center font-bold text-xs shrink-0">
                  {selectedStaff.full_name.charAt(0)}
                </div>
                <div>
                  <span className="font-bold text-primary-900">{selectedStaff.full_name}</span>
                  <span className="text-primary-500 text-[11px] ml-1.5">({selectedStaff.email})</span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-[10px] font-semibold bg-indigo-50 text-indigo-700 px-2 py-0.2 rounded border border-indigo-200">
                      {selectedStaff.designation || 'Staff'}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">
                      {selectedStaff.department || 'Operations'}
                    </span>
                  </div>
                </div>
              </div>

              {existingInterviewerRecord ? (
                existingInterviewerRecord.is_active ? (
                  <div className="flex items-center gap-1.5 text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200 font-semibold text-xs">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Already an Active Interviewer in the Pool</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-blue-700 bg-blue-50 px-3 py-1.5 rounded-lg border border-blue-200 text-xs">
                    <Info className="w-3.5 h-3.5" />
                    <span>Previously Deauthorized.</span>
                    <button
                      type="button"
                      onClick={() => onQuickReactivate(existingInterviewerRecord.id)}
                      disabled={authorizing}
                      className="px-2.5 py-1 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-lg text-[11px] transition-colors cursor-pointer"
                    >
                      ⚡ 1-Click Reactivate
                    </button>
                  </div>
                )
              ) : (
                <div className="flex items-center gap-1 text-emerald-700 font-semibold text-xs">
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>Eligible for Interviewer Authorization</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Filter Toolbar & Status Pills */}
      <div className="bg-white rounded-2xl border border-primary-200 p-3 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Status Filter Buttons */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('active')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'active'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <CheckCircle className="w-3.5 h-3.5" />
            <span>Active Panelists</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              subTab === 'active' ? 'bg-emerald-800 text-white' : 'bg-white text-slate-700'
            }`}>
              {activeCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('deauthorized')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'deauthorized'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5" />
            <span>Deauthorized</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              subTab === 'deauthorized' ? 'bg-rose-800 text-white' : 'bg-white text-slate-700'
            }`}>
              {deauthCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('all')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'all'
                ? 'bg-primary-900 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <span>All Pool</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              subTab === 'all' ? 'bg-primary-950 text-white' : 'bg-white text-slate-700'
            }`}>
              {interviewers.length}
            </span>
          </button>
        </div>

        {/* Search Input */}
        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-primary-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search interviewer by name, email, role..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full text-xs border border-primary-200 rounded-xl pl-8 pr-3 py-1.5 bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
        </div>
      </div>

      {/* Pool Table */}
      <div className="bg-white rounded-2xl border border-primary-200 shadow-sm overflow-hidden">
        {loadingInterviewers ? (
          <div className="p-12 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-primary-600 mx-auto mb-2" />
            <p className="text-xs text-primary-600">Loading authorized interviewer pool...</p>
          </div>
        ) : filteredInterviewers.length === 0 ? (
          <div className="p-12 text-center text-xs text-primary-500 space-y-2">
            <Users className="w-8 h-8 text-primary-300 mx-auto" />
            <p className="font-bold text-sm text-primary-800">No interviewers match current filters</p>
            <p className="text-primary-500">
              {subTab === 'deauthorized'
                ? 'No interviewers are currently deauthorized.'
                : 'Try adjusting your search query or authorize staff above.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-primary-50/70 border-b border-primary-100 text-primary-800 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-4">Interviewer / Staff Member</th>
                  <th className="py-3 px-3">Role &amp; Department</th>
                  <th className="py-3 px-3 text-center">Staff Account</th>
                  <th className="py-3 px-3 text-center">Pool Status</th>
                  <th className="py-3 px-3">Authorized On</th>
                  <th className="py-3 px-3">Default Meet Link</th>
                  <th className="py-3 px-4 text-right sticky right-0 z-10 bg-primary-50/95 backdrop-blur-xs shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary-100">
                {filteredInterviewers.map(intv => {
                  const staffInfo = staffList.find(s => s.id === intv.user_id);
                  const displayName = intv.user_profile?.full_name || staffInfo?.full_name || 'Staff Member';
                  const displayEmail = intv.user_profile?.email || staffInfo?.email || '—';
                  const displayDesignation = intv.user_profile?.designation || staffInfo?.designation || intv.role_at_authorization || 'Panelist';
                  const displayDept = intv.user_profile?.department || staffInfo?.department || 'Operations';
                  const isStaffActive = staffInfo?.is_active ?? intv.user_profile?.is_active ?? true;

                  return (
                    <tr key={intv.id} className="hover:bg-primary-50/40 transition-colors group">
                      {/* Name & Email */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-primary-100 text-primary-900 font-bold flex items-center justify-center shrink-0 text-xs">
                            {displayName.charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-primary-900 truncate">{displayName}</p>
                            <p className="text-[11px] text-primary-500 truncate flex items-center gap-1">
                              <Mail className="w-3 h-3 text-primary-400" /> {displayEmail}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* Designation & Dept */}
                      <td className="py-3.5 px-3">
                        <div className="space-y-0.5">
                          <span className="inline-block text-[10px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded border border-indigo-200">
                            {displayDesignation}
                          </span>
                          <p className="text-[11px] text-primary-500">{displayDept}</p>
                        </div>
                      </td>

                      {/* Staff Account Status */}
                      <td className="py-3.5 px-3 text-center">
                        {isStaffActive ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Active Staff
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" /> Inactive Staff
                          </span>
                        )}
                      </td>

                      {/* Interviewer Pool Status */}
                      <td className="py-3.5 px-3 text-center">
                        {intv.is_active ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
                            <CheckCircle className="w-3 h-3 text-emerald-600" /> Active Panelist
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200"
                            title={intv.deauthorization_reason ? `Reason: ${intv.deauthorization_reason}` : 'Deauthorized'}
                          >
                            <AlertCircle className="w-3 h-3 text-rose-600" /> Deauthorized
                          </span>
                        )}
                      </td>

                      {/* Authorized On */}
                      <td className="py-3.5 px-3">
                        <p className="text-primary-800 font-medium">
                          {intv.authorized_at ? new Date(intv.authorized_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                        </p>
                        <p className="text-[10px] text-primary-500 font-mono">
                          Role: {intv.role_at_authorization || displayDesignation}
                        </p>
                      </td>

                      {/* Meet Link */}
                      <td className="py-3.5 px-3">
                        {(() => {
                          const safeMeetLink = safeExternalHttpUrl(intv.default_meet_link);
                          return safeMeetLink ? (
                            <a
                              href={safeMeetLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:text-blue-800 flex items-center gap-1 text-[11px] font-mono hover:underline"
                              title={safeMeetLink}
                            >
                              <Video className="w-3 h-3 shrink-0" />
                              <span className="truncate max-w-[120px]">{safeMeetLink.replace(/^https?:\/\//i, '')}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-primary-400 text-[11px] italic">Not set</span>
                          );
                        })()}
                      </td>

                      {/* Action Buttons */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap sticky right-0 z-10 bg-white group-hover:bg-primary-50/95 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)]">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Toggle Active / Deactivate */}
                          {intv.is_active ? (
                            <button
                              type="button"
                              onClick={() => onToggleActive(intv)}
                              className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-colors cursor-pointer"
                              title="Deauthorize interviewer"
                            >
                              Deactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onToggleActive(intv)}
                              className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-colors cursor-pointer"
                              title="Reactivate interviewer"
                            >
                              Reactivate
                            </button>
                          )}

                          {/* View Weekly Schedule */}
                          <button
                            type="button"
                            onClick={() => onSelectSchedule(intv.id)}
                            className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-primary-200 text-primary-700 bg-white hover:bg-primary-50 transition-colors flex items-center gap-1 cursor-pointer"
                            title="Manage weekly availability"
                          >
                            <Clock className="w-3 h-3 text-primary-500" /> Schedule
                          </button>

                          {/* View Audit History */}
                          <button
                            type="button"
                            onClick={() => onOpenAudit(intv)}
                            className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 bg-slate-50 hover:bg-slate-100 transition-colors flex items-center gap-1 cursor-pointer"
                            title="View authorization logs"
                          >
                            <History className="w-3 h-3 text-slate-500" /> Logs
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
    </div>
  );
}
