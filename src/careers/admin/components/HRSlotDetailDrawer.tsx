import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  X, Calendar, Clock, Monitor, MapPin, Link2, Users,
  Video, ExternalLink, CheckCircle, AlertTriangle, ShieldCheck,
  User, Phone, Mail, Award, Edit3, CheckCircle2, ChevronRight,
  Copy, Check
} from 'lucide-react';
import type { RmsInterviewSlot, RmsJobPosting } from '../../lib/types';
import { safeExternalHttpUrl } from '../../../lib/utils/security';

export type SlotWithBookings = RmsInterviewSlot & {
  job_posting?: Pick<RmsJobPosting, 'id' | 'title'>;
  bookings?: Array<{
    id: string;
    attendance_status: string;
    google_meet_link?: string;
    reschedule_count?: number;
    no_show_reattempt_approved?: boolean;
    booked_at?: string;
    round_number?: number;
    application?: {
      id: string;
      application_number?: string;
      status?: string;
      candidate?: { id?: string; candidate_id?: string; full_name: string; mobile: string; email?: string };
      job_posting?: { id?: string; title: string };
    };
  }>;
};

interface HRSlotDetailDrawerProps {
  slot: SlotWithBookings | null;
  allSlots?: RmsInterviewSlot[];
  onClose: () => void;
  onEdit: (slot: SlotWithBookings) => void;
  onSaveMeetLink: (bookingId: string, link: string) => Promise<void>;
  onUpdateAttendance: (slotId: string, bookingId: string, status: 'present' | 'absent') => Promise<void>;
  onReassignSlot?: (bookingId: string, newSlotId: string, reason: string) => Promise<void>;
  savingMeetLinkId: string | null;
  meetLinkMsg: { id: string; success: boolean; text: string } | null;
  attendanceLoading: string | null;
}

export default function HRSlotDetailDrawer({
  slot,
  allSlots = [],
  onClose,
  onEdit,
  onSaveMeetLink,
  onUpdateAttendance,
  onReassignSlot,
  savingMeetLinkId,
  meetLinkMsg,
  attendanceLoading,
}: HRSlotDetailDrawerProps) {
  const navigate = useNavigate();
  const [copiedLink, setCopiedLink] = useState(false);
  const [inlineLinks, setInlineLinks] = useState<Record<string, string>>({});
  const [reassigningBookingId, setReassigningBookingId] = useState<string | null>(null);
  const [targetSlotId, setTargetSlotId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [submittingReassign, setSubmittingReassign] = useState(false);

  if (!slot) return null;

  const bookings = slot.bookings ?? [];
  const bookedCount = slot.booked_count || bookings.length;
  const capacity = slot.capacity || 1;
  const availableSeats = Math.max(0, capacity - bookedCount);
  const fillRate = Math.round((bookedCount / capacity) * 100);

  const handleCopyLink = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden flex justify-end">
      {/* Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-primary-950/40 backdrop-blur-xs transition-opacity"
      />

      {/* Drawer Panel */}
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 300 }}
        className="relative w-full max-w-2xl bg-white shadow-2xl h-full flex flex-col z-10 border-l border-primary-200"
      >
        {/* Header */}
        <div className="p-5 border-b border-primary-200 bg-primary-50/60 flex items-start justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-sm bg-primary-200 text-primary-900">
                Slot ID: {slot.id.slice(0, 8)}
              </span>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                slot.status === 'open' ? 'bg-green-50 text-green-700 border-green-200' :
                slot.status === 'full' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                slot.status === 'cancelled' ? 'bg-red-50 text-red-700 border-red-200' :
                'bg-neutral-50 text-neutral-600 border-neutral-200'
              }`}>
                {slot.status.toUpperCase()}
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                Round {slot.round_number || 1}
              </span>
            </div>
            <h2 className="text-base font-bold text-primary-950">
              {slot.job_posting?.title || (
                <span className="inline-flex items-center gap-1.5 text-emerald-800 font-bold bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200">
                  🌟 All Live Roles (Pooled Interview Drive)
                </span>
              )}
            </h2>
            <div className="flex items-center gap-3 text-xs text-primary-600 font-medium">
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-primary-400" />
                {new Date(slot.slot_date).toLocaleDateString('en-IN', {
                  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
                })}
              </span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-primary-400" />
                {slot.slot_time}
              </span>
              <span className="capitalize text-primary-700 font-semibold">
                &bull; {slot.mode} Interview
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onEdit(slot)}
              className="p-2 text-primary-600 hover:text-primary-950 hover:bg-primary-100 rounded-lg transition-colors"
              title="Edit Slot Settings"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 text-primary-400 hover:text-primary-900 hover:bg-primary-100 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Capacity Utilization Card */}
          <div className="bg-primary-50/50 rounded-xl p-4 border border-primary-200/80">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-bold text-primary-900">Capacity &amp; Seat Utilization</span>
              <span className="font-bold text-primary-700">{bookedCount} of {capacity} Seats Booked ({fillRate}%)</span>
            </div>
            <div className="w-full bg-primary-200 rounded-full h-2 overflow-hidden">
              <div
                className={`h-2 rounded-full transition-all duration-300 ${
                  fillRate >= 100 ? 'bg-amber-500' : 'bg-emerald-600'
                }`}
                style={{ width: `${Math.min(fillRate, 100)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-primary-500 mt-2">
              <span>Available Seats: <strong className="text-primary-900">{availableSeats}</strong></span>
              <span>Interviewer: <strong className="text-primary-900">{slot.interviewer_name || 'Unassigned'}</strong></span>
            </div>
          </div>

          {/* Master Meeting Link / Location Card */}
          <div className="bg-white rounded-xl p-3.5 border border-primary-200 space-y-2">
            <div className="text-xs font-bold text-primary-900 flex items-center justify-between">
              <span>{slot.mode === 'offline' ? 'Interview Venue Location' : 'Default Google Meet Link'}</span>
              {slot.location_or_link && (
                <button
                  onClick={() => handleCopyLink(slot.location_or_link || '')}
                  className="flex items-center gap-1 text-[11px] text-primary-600 hover:text-primary-900"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedLink ? 'Copied' : 'Copy Link'}
                </button>
              )}
            </div>
            {slot.location_or_link ? (
              <div className="flex items-center gap-2 p-2 bg-primary-50 rounded-lg text-xs">
                {slot.mode === 'offline' ? (
                  <MapPin className="w-4 h-4 text-orange-600 shrink-0" />
                ) : (
                  <Video className="w-4 h-4 text-blue-600 shrink-0" />
                )}
                {(() => {
                  const safeLocationUrl = safeExternalHttpUrl(slot.location_or_link);
                  return safeLocationUrl ? (
                    <>
                      <a
                        href={safeLocationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-700 hover:underline truncate flex-1 font-medium"
                      >
                        {slot.location_or_link}
                      </a>
                      <a
                        href={safeLocationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 bg-primary-900 hover:bg-primary-800 text-white rounded text-[11px] font-semibold flex items-center gap-1 shrink-0"
                      >
                        Join <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  ) : (
                    <span className="text-primary-800 truncate flex-1 font-medium">
                      {slot.location_or_link}
                    </span>
                  );
                })()}
              </div>
            ) : (
              <p className="text-xs text-primary-400 italic">No master link or venue specified for this slot.</p>
            )}
          </div>

          {/* Booked Candidates Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-primary-900 uppercase tracking-wider flex items-center gap-2">
                <Users className="w-4 h-4 text-primary-500" />
                Candidate Booking Roster ({bookings.length})
              </h3>
              <span className="text-[11px] text-primary-500">
                Round {slot.round_number || 1} Evaluations
              </span>
            </div>

            {bookings.length === 0 ? (
              <div className="p-8 text-center bg-primary-50/50 rounded-xl border border-dashed border-primary-200">
                <Users className="w-8 h-8 text-primary-300 mx-auto mb-2" />
                <p className="text-xs font-semibold text-primary-700">No candidates booked for this slot yet</p>
                <p className="text-[11px] text-primary-400 mt-0.5">Eligible candidates can self-select this slot from their portal.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {bookings.map((b, idx) => {
                  const candidate = b.application?.candidate;
                  const currentMeetLink = inlineLinks[b.id] !== undefined ? inlineLinks[b.id] : (b.google_meet_link || '');
                  const isPresent = b.attendance_status === 'present';
                  const isAbsent = b.attendance_status === 'absent';

                  return (
                    <div
                      key={b.id}
                      className="bg-white rounded-xl border border-primary-200 p-4 shadow-xs space-y-3 hover:border-primary-300 transition-colors"
                    >
                      {/* Candidate Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-primary-950">
                              {candidate?.full_name || 'Candidate Name'}
                            </span>
                            {candidate?.candidate_id && (
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-primary-100 text-primary-800">
                                {candidate.candidate_id}
                              </span>
                            )}
                            {b.application?.application_number && (
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                                {b.application.application_number}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-[11px] text-primary-500 mt-1 flex-wrap">
                            {b.application?.job_posting?.title && (
                              <span>Role: <strong className="text-emerald-800 bg-emerald-50 px-1 rounded">{b.application.job_posting.title}</strong></span>
                            )}
                            <span>Mobile: <strong className="text-primary-800">+91 {candidate?.mobile || 'N/A'}</strong></span>
                            {candidate?.email && <span>Email: <strong className="text-primary-800">{candidate.email}</strong></span>}
                            <span>Round: <strong className="text-primary-800">Round {b.round_number || slot.round_number || 1}</strong></span>
                          </div>
                        </div>

                        {/* Status Badge */}
                        <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                          isPresent ? 'bg-green-100 text-green-800' :
                          isAbsent ? 'bg-red-100 text-red-800' :
                          b.attendance_status === 'rescheduled' ? 'bg-amber-100 text-amber-800' :
                          'bg-blue-100 text-blue-800'
                        }`}>
                          {b.attendance_status}
                        </span>
                      </div>

                      {/* Google Meet Link Row */}
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-primary-600">Candidate Meet Link:</label>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={currentMeetLink}
                            placeholder="https://meet.google.com/..."
                            onChange={e => setInlineLinks(p => ({ ...p, [b.id]: e.target.value }))}
                            className="flex-1 text-xs px-2.5 py-1.5 border border-primary-200 rounded-lg focus:ring-1 focus:ring-primary-500"
                          />
                          <button
                            onClick={() => onSaveMeetLink(b.id, currentMeetLink)}
                            disabled={savingMeetLinkId === b.id}
                            className="px-2.5 py-1.5 bg-primary-100 hover:bg-primary-200 text-primary-900 text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
                          >
                            {savingMeetLinkId === b.id ? 'Saving...' : 'Save'}
                          </button>
                          {currentMeetLink && (
                            <a
                              href={currentMeetLink}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg"
                              title="Join Meet"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                        {meetLinkMsg && meetLinkMsg.id === b.id && (
                          <p className={`text-[11px] font-semibold ${meetLinkMsg.success ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {meetLinkMsg.text}
                          </p>
                        )}
                      </div>

                      {/* Attendance & Cockpit Actions */}
                      <div className="pt-2 border-t border-primary-100 flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-primary-500 font-medium">Attendance:</span>
                          <button
                            onClick={() => onUpdateAttendance(slot.id, b.id, 'present')}
                            disabled={attendanceLoading === b.id || isPresent}
                            className={`px-2 py-1 text-xs font-bold rounded-lg transition-colors ${
                              isPresent ? 'bg-green-700 text-white' : 'bg-primary-100 text-primary-700 hover:bg-green-100 hover:text-green-800'
                            }`}
                          >
                            Present
                          </button>
                          <button
                            onClick={() => onUpdateAttendance(slot.id, b.id, 'absent')}
                            disabled={attendanceLoading === b.id || isAbsent}
                            className={`px-2 py-1 text-xs font-bold rounded-lg transition-colors ${
                              isAbsent ? 'bg-red-700 text-white' : 'bg-primary-100 text-primary-700 hover:bg-red-100 hover:text-red-800'
                            }`}
                          >
                            Absent
                          </button>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          {onReassignSlot && b.attendance_status !== 'present' && b.attendance_status !== 'rescheduled' && b.attendance_status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => {
                                setReassigningBookingId(prev => (prev === b.id ? null : b.id));
                                setTargetSlotId('');
                                setReassignReason('');
                              }}
                              className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold rounded-lg transition-colors"
                            >
                              Reassign Slot
                            </button>
                          )}
                          <button
                            onClick={() => {
                              onClose();
                              navigate(`/admin/rms/interview/${b.id}`);
                            }}
                            className="flex items-center gap-1 px-3 py-1 bg-primary-900 hover:bg-primary-800 text-white text-xs font-bold rounded-lg shadow-xs transition-colors"
                          >
                            <Video className="w-3.5 h-3.5 text-amber-400" />
                            Launch Cockpit
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {reassigningBookingId === b.id && onReassignSlot && (
                        <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-2 text-xs">
                          <p className="font-bold text-indigo-950">Admin Direct Slot Reassignment (Immutable Audit)</p>
                          <select
                            value={targetSlotId}
                            onChange={e => setTargetSlotId(e.target.value)}
                            className="w-full border border-indigo-200 rounded-lg px-2.5 py-1.5 bg-white text-primary-900"
                          >
                            <option value="">Select open replacement slot...</option>
                            {allSlots
                              .filter(s => s.id !== slot.id && s.status === 'open' && (s.booked_count || 0) < (s.capacity || 1))
                              .map(s => (
                                <option key={s.id} value={s.id}>
                                  {s.slot_date} {s.slot_time} · {s.interviewer_name || 'Panel'} ({(s.capacity || 1) - (s.booked_count || 0)} left)
                                </option>
                              ))}
                          </select>
                          <input
                            type="text"
                            value={reassignReason}
                            onChange={e => setReassignReason(e.target.value)}
                            placeholder="Mandatory audit reason (e.g., Panelist unavailable)..."
                            className="w-full border border-indigo-200 rounded-lg px-2.5 py-1.5 bg-white"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setReassigningBookingId(null)}
                              className="px-2.5 py-1 border border-indigo-200 bg-white rounded-lg text-indigo-800 font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={submittingReassign || !targetSlotId || !reassignReason.trim()}
                              onClick={async () => {
                                setSubmittingReassign(true);
                                await onReassignSlot(b.id, targetSlotId, reassignReason.trim());
                                setSubmittingReassign(false);
                                setReassigningBookingId(null);
                              }}
                              className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg disabled:opacity-50"
                            >
                              {submittingReassign ? 'Reassigning...' : 'Confirm Swap'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Audit Trail Section */}
          <div className="pt-3 border-t border-primary-200 text-[11px] text-primary-500 space-y-1">
            <div className="flex items-center justify-between">
              <span>Created At: {slot.created_at ? new Date(slot.created_at).toLocaleString('en-IN') : 'N/A'}</span>
              <span>Total Reschedules: {bookings.reduce((sum, b) => sum + (b.reschedule_count || 0), 0)}</span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-primary-200 bg-primary-50/40 flex items-center justify-between">
          <button
            onClick={() => onEdit(slot)}
            className="flex items-center gap-1.5 px-3.5 py-2 border border-primary-200 bg-white hover:bg-primary-50 text-primary-800 text-xs font-bold rounded-xl transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5" /> Edit Slot Settings
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-primary-900 text-white text-xs font-bold rounded-xl hover:bg-primary-800 transition-colors"
          >
            Close Drawer
          </button>
        </div>
      </motion.div>
    </div>
  );
}
