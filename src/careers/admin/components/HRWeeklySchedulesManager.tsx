import React, { useState } from 'react';
import {
  Calendar, Clock, AlertTriangle, Plus, Trash2, CheckCircle2,
  CalendarX, ShieldAlert, Sparkles, User, AlertCircle, Info
} from 'lucide-react';
import type { RmsInterviewer, RmsInterviewerSchedule, RmsInterviewerOverride } from '../../../lib/types';
import type { SlotWithBookings } from './HRSlotDetailDrawer';

function Label({ children }: { children: React.ReactNode }) {
  return <label className="block text-xs font-bold text-primary-500 uppercase tracking-wider mb-1.5">{children}</label>;
}

const DAYS_OF_WEEK = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

interface HRWeeklySchedulesManagerProps {
  interviewers: RmsInterviewer[];
  selectedInterviewerId: string;
  onSelectInterviewer: (id: string) => void;
  schedules: RmsInterviewerSchedule[];
  overrides: RmsInterviewerOverride[];
  onSaveSchedule: (dayOfWeek: number, startTime: string, endTime: string, capacity: number) => Promise<void>;
  onAddOverride: (date: string, isLeave: boolean, reason: string) => Promise<void>;
  onDeleteOverride?: (overrideId: string) => Promise<void>;
  savingSchedule: boolean;
  slots?: SlotWithBookings[];
}

export default function HRWeeklySchedulesManager({
  interviewers,
  selectedInterviewerId,
  onSelectInterviewer,
  schedules,
  overrides,
  onSaveSchedule,
  onAddOverride,
  onDeleteOverride,
  savingSchedule,
  slots = [],
}: HRWeeklySchedulesManagerProps) {
  const [newDate, setNewDate] = useState('');
  const [isLeave, setIsLeave] = useState(true);
  const [reason, setReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const selectedInterviewer = interviewers.find(i => i.id === selectedInterviewerId);

  // Detect conflicts: Does selected interviewer have existing bookings on upcoming leave dates?
  const conflicts = overrides
    .filter(o => o.is_leave)
    .map(ovr => {
      const conflictingSlots = slots.filter(
        s => s.slot_date === ovr.override_date &&
             (s.interviewer_id === selectedInterviewerId || s.interviewer_name?.toLowerCase() === (selectedInterviewer?.user_profile?.full_name || '').toLowerCase()) &&
             (s.booked_count || 0) > 0
      );
      return {
        override: ovr,
        conflictingSlots,
        totalBookedCandidates: conflictingSlots.reduce((acc, s) => acc + (s.booked_count || 0), 0),
      };
    })
    .filter(c => c.totalBookedCandidates > 0);

  const handleCreateOverride = async () => {
    if (!selectedInterviewerId || !newDate) {
      setActionMsg({ type: 'error', text: 'Please select a valid date for schedule override.' });
      return;
    }
    setSavingOverride(true);
    setActionMsg(null);
    try {
      await onAddOverride(newDate, isLeave, reason);
      setNewDate('');
      setReason('');
      setActionMsg({ type: 'success', text: isLeave ? 'Leave registered successfully.' : 'Custom schedule registered.' });
    } catch {
      setActionMsg({ type: 'error', text: 'Failed to register date override.' });
    } finally {
      setSavingOverride(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Selector Header Bar */}
      <div className="bg-white rounded-2xl border border-primary-200 p-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-900 text-white flex items-center justify-center font-bold text-sm shrink-0">
            <Clock className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-primary-950 flex items-center gap-2">
              Weekly Availability, Working Hours &amp; Leaves
            </h3>
            <p className="text-xs text-primary-600 mt-0.5">
              Set weekly working time windows, daily interview capacity limits, and leave exceptions.
            </p>
          </div>
        </div>

        {/* Interviewer Selector */}
        <div className="w-full md:w-80">
          <Label>Select Interviewer Panelist</Label>
          <select
            value={selectedInterviewerId}
            onChange={e => onSelectInterviewer(e.target.value)}
            className="w-full border border-primary-200 rounded-xl px-3 py-2 bg-slate-50 focus:bg-white text-xs font-semibold focus:ring-2 focus:ring-primary-400 mt-1"
          >
            <option value="">-- Select Interviewer Panelist --</option>
            {interviewers.map(i => (
              <option key={i.id} value={i.id}>
                {i.user_profile?.full_name || 'Panelist'} ({i.is_active ? 'Active' : 'Deauthorized'}) — {i.user_profile?.designation || 'Staff'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* When no interviewer is selected, show empty state */}
      {!selectedInterviewerId ? (
        <div className="bg-white rounded-2xl border border-primary-200 p-12 text-center shadow-2xs space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-primary-100 border border-primary-200 text-primary-900 flex items-center justify-center mx-auto shadow-xs">
            <User className="w-6 h-6 text-primary-700" />
          </div>
          <h4 className="text-sm font-bold text-primary-950">
            Select an Interviewer to View or Manage Availability
          </h4>
          <p className="text-xs text-primary-600 max-w-md mx-auto leading-relaxed">
            Please choose an authorized interviewer panelist from the dropdown above to inspect or configure their recurring weekly working hours, daily interview capacity, and leave exceptions.
          </p>
          {interviewers.length > 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onSelectInterviewer(interviewers[0].id)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-primary-900 text-white rounded-xl hover:bg-primary-800 transition-colors shadow-xs"
              >
                <span>Select {interviewers[0].user_profile?.full_name || 'First Panelist'}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Proactive Conflict Alert Banner */}
          {conflicts.length > 0 && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Operational Schedule Conflict Detected ({conflicts.length} Date{conflicts.length > 1 ? 's' : ''})</span>
              </div>
              <p className="text-xs text-rose-800 leading-relaxed">
                This interviewer has registered <strong>On Leave</strong> on dates that currently contain active candidate bookings. Please reassign those interview slots or coordinate rescheduling to avoid candidate disruption:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
                {conflicts.map(c => (
                  <div key={c.override.id} className="p-2.5 rounded-xl bg-white border border-rose-200 text-xs">
                    <p className="font-bold text-rose-950">{c.override.override_date} ({c.override.reason || 'Leave'})</p>
                    <p className="text-[11px] text-rose-700 mt-0.5">
                      &bull; {c.totalBookedCandidates} booked candidate(s) across {c.conflictingSlots.length} slot(s).
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Notification */}
          {actionMsg && (
            <div className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
              actionMsg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}>
              <div className="flex items-center gap-2">
                {actionMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-rose-600" />}
                <span>{actionMsg.text}</span>
              </div>
              <button onClick={() => setActionMsg(null)} className="text-slate-400 hover:text-slate-700">
                <CalendarX className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Standard template baseline notice if no custom schedule persisted */}
          {schedules.length === 0 && (
            <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs flex items-center gap-2.5 text-blue-900">
              <Info className="w-4 h-4 text-blue-600 shrink-0" />
              <span>
                <strong>Baseline Schedule Active:</strong> No custom schedule records are saved in the database for this panelist yet. Standard organizational working hours (Monday–Friday, 10:00–17:00, Capacity: 8) are displayed. Adjust and click <strong>Save</strong> on any day to persist a custom schedule.
              </span>
            </div>
          )}

          {/* 2-Column Grid: Weekly Working Days + Date Overrides */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Weekly Recurring Schedule Grid (Left 7 Columns) */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-primary-200 p-5 shadow-2xs space-y-4">
              <div className="flex items-center justify-between border-b border-primary-100 pb-3">
                <div>
                  <h4 className="text-xs font-bold text-primary-950 uppercase tracking-wider flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-primary-700" /> Weekly Recurring Schedule (7 Days)
                  </h4>
                  <p className="text-[11px] text-primary-500 mt-0.5">
                    Set active working time windows and maximum daily interview capacity (30-minute standard slot).
                  </p>
                </div>
                <span className="text-[11px] font-bold text-primary-800 bg-primary-50 px-2.5 py-1 rounded-full border border-primary-200">
                  {schedules.length > 0
                    ? `${schedules.filter(s => s.is_active !== false).length} Custom Saved Days`
                    : '5 Default Active Days'}
                </span>
              </div>

              <div className="space-y-2.5">
                {DAYS_OF_WEEK.map((dayName, dayIdx) => {
                  const sched = schedules.find(s => s.day_of_week === dayIdx);
                  const isWorkingDay = sched ? sched.is_active !== false : (dayIdx >= 1 && dayIdx <= 5); // Default Mon-Fri

                  return (
                    <div
                      key={dayIdx}
                      className={`py-2.5 px-3 rounded-xl border transition-all text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        isWorkingDay ? 'bg-white border-primary-200 hover:border-primary-300 shadow-2xs' : 'bg-slate-50/70 border-slate-200 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className={`w-24 font-bold text-xs ${isWorkingDay ? 'text-primary-950' : 'text-slate-400 line-through'}`}>
                          {dayName}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isWorkingDay ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-slate-200 text-slate-600'
                        }`}>
                          {isWorkingDay ? 'Working' : 'Off'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-primary-400">From</span>
                          <input
                            type="time"
                            defaultValue={sched?.start_time || '10:00'}
                            id={`start-${dayIdx}`}
                            className="border border-primary-200 rounded-lg px-2 py-1 text-xs font-mono bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
                          />
                        </div>

                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-primary-400">To</span>
                          <input
                            type="time"
                            defaultValue={sched?.end_time || '17:00'}
                            id={`end-${dayIdx}`}
                            className="border border-primary-200 rounded-lg px-2 py-1 text-xs font-mono bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
                          />
                        </div>

                        <div className="flex items-center gap-1" title="Maximum daily candidate capacity">
                          <span className="text-[10px] text-primary-400">Cap</span>
                          <input
                            type="number"
                            defaultValue={sched?.daily_capacity || 8}
                            id={`cap-${dayIdx}`}
                            min={1}
                            max={30}
                            className="w-12 border border-primary-200 rounded-lg py-1 text-center text-xs font-bold bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={savingSchedule}
                          onClick={() => {
                            const s = (document.getElementById(`start-${dayIdx}`) as HTMLInputElement)?.value;
                            const e = (document.getElementById(`end-${dayIdx}`) as HTMLInputElement)?.value;
                            const c = Number((document.getElementById(`cap-${dayIdx}`) as HTMLInputElement)?.value || 8);
                            onSaveSchedule(dayIdx, s, e, c);
                          }}
                          className="px-3 py-1 bg-primary-900 hover:bg-primary-800 text-white font-bold rounded-lg text-xs transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Date Overrides & Leave Management (Right 5 Columns) */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-primary-200 p-5 shadow-2xs space-y-4">
          <div className="border-b border-primary-100 pb-3">
            <h4 className="text-xs font-bold text-primary-950 uppercase tracking-wider flex items-center gap-2">
              <CalendarX className="w-4 h-4 text-rose-600" /> Leave &amp; Schedule Overrides
            </h4>
            <p className="text-[11px] text-primary-500 mt-0.5">
              Register official leaves, holidays, or field-visit exceptions to lock out automated slot scheduling.
            </p>
          </div>

          {/* New Override Form */}
          <div className="p-3.5 bg-primary-50/50 rounded-xl border border-primary-100 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label>Override Date *</Label>
                <input
                  type="date"
                  value={newDate}
                  onChange={e => setNewDate(e.target.value)}
                  className="w-full border border-primary-200 rounded-lg px-2.5 py-1.5 bg-white text-xs font-mono focus:ring-1 focus:ring-primary-400 mt-1"
                />
              </div>

              <div>
                <Label>Type</Label>
                <select
                  value={isLeave ? 'leave' : 'custom'}
                  onChange={e => setIsLeave(e.target.value === 'leave')}
                  className="w-full border border-primary-200 rounded-lg px-2.5 py-1.5 bg-white text-xs font-semibold focus:ring-1 focus:ring-primary-400 mt-1"
                >
                  <option value="leave">On Leave (Unavailable)</option>
                  <option value="custom">Custom Working Hours</option>
                </select>
              </div>
            </div>

            <div>
              <Label>Reason / Administrative Note</Label>
              <input
                type="text"
                placeholder="e.g. Field Agronomy audit, sick leave, training..."
                value={reason}
                onChange={e => setReason(e.target.value)}
                className="w-full border border-primary-200 rounded-lg px-2.5 py-1.5 bg-white text-xs focus:ring-1 focus:ring-primary-400 mt-1"
              />
            </div>

            <button
              type="button"
              onClick={handleCreateOverride}
              disabled={savingOverride || !newDate}
              className="w-full py-2 bg-primary-900 hover:bg-primary-800 text-white font-bold rounded-xl text-xs transition-colors shadow-2xs cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{savingOverride ? 'Registering...' : 'Register Date Override / Leave'}</span>
            </button>
          </div>

          {/* List of Registered Overrides */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold text-primary-700 uppercase tracking-wide">
              Upcoming Registered Leaves &amp; Overrides:
            </p>

            {overrides.length === 0 ? (
              <div className="p-6 text-center text-xs text-primary-400 border border-dashed border-primary-200 rounded-xl">
                No leave or schedule overrides registered for this interviewer.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {overrides.map(ovr => (
                  <div
                    key={ovr.id}
                    className="p-3 rounded-xl border border-primary-100 flex items-center justify-between text-xs bg-slate-50/70 hover:bg-white transition-colors shadow-2xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-primary-950 font-mono">
                          {new Date(ovr.override_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.2 rounded-full ${
                          ovr.is_leave
                            ? 'bg-rose-100 text-rose-800 border border-rose-200'
                            : 'bg-blue-100 text-blue-800 border border-blue-200'
                        }`}>
                          {ovr.is_leave ? 'ON LEAVE' : 'CUSTOM HOURS'}
                        </span>
                      </div>
                      {ovr.reason && (
                        <p className="text-[11px] text-primary-600 mt-0.5 leading-snug">
                          {ovr.reason}
                        </p>
                      )}
                    </div>

                    {onDeleteOverride && (
                      <button
                        type="button"
                        onClick={() => onDeleteOverride(ovr.id)}
                        className="text-rose-500 hover:text-rose-700 p-1 rounded-lg hover:bg-rose-50 transition-colors"
                        title="Remove override"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
}
