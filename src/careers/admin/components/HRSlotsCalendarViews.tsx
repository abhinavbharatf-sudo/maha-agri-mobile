import React from 'react';
import {
  ChevronLeft, ChevronRight, Calendar, Clock, Monitor, MapPin, Link2,
  Users, User, ExternalLink, CheckCircle, Video
} from 'lucide-react';
import type { SlotWithBookings } from './HRSlotDetailDrawer';

interface HRSlotsCalendarViewsProps {
  slots: SlotWithBookings[];
  viewMode: 'month' | 'week' | 'day';
  currentDate: Date;
  onDateChange: (d: Date) => void;
  onSelectSlot: (slot: SlotWithBookings) => void;
}

export default function HRSlotsCalendarViews({
  slots,
  viewMode,
  currentDate,
  onDateChange,
  onSelectSlot,
}: HRSlotsCalendarViewsProps) {
  const handlePrev = () => {
    const next = new Date(currentDate);
    if (viewMode === 'month') next.setMonth(next.getMonth() - 1);
    else if (viewMode === 'week') next.setDate(next.getDate() - 7);
    else next.setDate(next.getDate() - 1);
    onDateChange(next);
  };

  const handleNext = () => {
    const next = new Date(currentDate);
    if (viewMode === 'month') next.setMonth(next.getMonth() + 1);
    else if (viewMode === 'week') next.setDate(next.getDate() + 7);
    else next.setDate(next.getDate() + 1);
    onDateChange(next);
  };

  const handleToday = () => {
    onDateChange(new Date());
  };

  // Helper date formatting
  const todayStr = new Date().toISOString().split('T')[0];

  return (
    <div className="bg-white rounded-2xl border border-primary-200 shadow-xs overflow-hidden">
      {/* Calendar Navigation Header */}
      <div className="p-4 border-b border-primary-200 bg-primary-50/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={handlePrev}
            className="p-1.5 hover:bg-primary-200 text-primary-700 rounded-lg transition-colors"
            title="Previous"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={handleToday}
            className="px-2.5 py-1 text-xs font-bold bg-white border border-primary-200 text-primary-800 hover:bg-primary-100 rounded-lg transition-colors"
          >
            Today
          </button>
          <button
            onClick={handleNext}
            className="p-1.5 hover:bg-primary-200 text-primary-700 rounded-lg transition-colors"
            title="Next"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="text-sm font-bold text-primary-950 ml-2">
            {viewMode === 'month' && currentDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
            {viewMode === 'week' && `Week of ${currentDate.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}`}
            {viewMode === 'day' && currentDate.toLocaleDateString('en-IN', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
          </span>
        </div>

        <div className="text-xs text-primary-500 font-medium">
          {slots.length} slot{slots.length === 1 ? '' : 's'} scheduled
        </div>
      </div>

      {/* View Renderers */}
      {viewMode === 'month' && (
        <MonthCalendarView slots={slots} currentDate={currentDate} onSelectSlot={onSelectSlot} todayStr={todayStr} />
      )}
      {viewMode === 'week' && (
        <WeekCalendarView slots={slots} currentDate={currentDate} onSelectSlot={onSelectSlot} todayStr={todayStr} />
      )}
      {viewMode === 'day' && (
        <DayCalendarView slots={slots} currentDate={currentDate} onSelectSlot={onSelectSlot} todayStr={todayStr} />
      )}
    </div>
  );
}

// ── MONTH CALENDAR VIEW ────────────────────────────────────────────────────────
function MonthCalendarView({
  slots,
  currentDate,
  onSelectSlot,
  todayStr,
}: {
  slots: SlotWithBookings[];
  currentDate: Date;
  onSelectSlot: (slot: SlotWithBookings) => void;
  todayStr: string;
}) {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const days: Array<{ dateStr: string; dayNum: number; isCurrentMonth: boolean }> = [];

  // Previous month trailing days
  const prevMonthDays = new Date(year, month, 0).getDate();
  for (let i = firstDay - 1; i >= 0; i--) {
    const d = prevMonthDays - i;
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    days.push({ dateStr, dayNum: d, isCurrentMonth: false });
  }

  // Current month days
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    days.push({ dateStr, dayNum: d, isCurrentMonth: true });
  }

  // Next month trailing days to complete 35 or 42 cells
  const remaining = (7 - (days.length % 7)) % 7;
  for (let d = 1; d <= remaining; d++) {
    const dateStr = `${year}-${String(month + 2).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    days.push({ dateStr, dayNum: d, isCurrentMonth: false });
  }

  const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div>
      {/* Weekday Header */}
      <div className="grid grid-cols-7 border-b border-primary-200 bg-primary-100/40 text-center text-xs font-bold text-primary-700 py-2">
        {daysOfWeek.map(d => <div key={d}>{d}</div>)}
      </div>

      {/* Days Grid */}
      <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-primary-100 min-h-[500px]">
        {days.map(({ dateStr, dayNum, isCurrentMonth }, idx) => {
          const daySlots = slots.filter(s => s.slot_date === dateStr);
          const isToday = dateStr === todayStr;

          return (
            <div
              key={idx}
              className={`p-2 flex flex-col justify-between min-h-[105px] transition-colors ${
                !isCurrentMonth ? 'bg-primary-50/30 text-primary-300' : 'bg-white text-primary-800'
              } ${isToday ? 'bg-blue-50/40' : ''}`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className={`text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center ${
                  isToday ? 'bg-primary-900 text-white font-black' : isCurrentMonth ? 'text-primary-900' : 'text-primary-300'
                }`}>
                  {dayNum}
                </span>
                {daySlots.length > 0 && (
                  <span className="text-[10px] font-bold text-primary-500">
                    {daySlots.length} slot{daySlots.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>

              {/* Slot Chips */}
              <div className="space-y-1 overflow-y-auto max-h-20">
                {daySlots.slice(0, 3).map(slot => {
                  const booked = slot.booked_count || (slot.bookings?.length || 0);
                  return (
                    <button
                      key={slot.id}
                      onClick={() => onSelectSlot(slot)}
                      className="w-full text-left px-1.5 py-0.5 rounded bg-primary-100 hover:bg-primary-200 text-primary-900 text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors truncate"
                      title={`${slot.slot_time} - ${slot.job_posting?.title || 'Job'} (${booked}/${slot.capacity})`}
                    >
                      <span className="truncate">{slot.slot_time} {slot.job_posting?.title?.slice(0, 10) || ''}</span>
                      <span className="text-[9px] font-bold shrink-0">{booked}/{slot.capacity}</span>
                    </button>
                  );
                })}
                {daySlots.length > 3 && (
                  <div className="text-[9px] text-primary-500 font-bold px-1">
                    +{daySlots.length - 3} more
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── WEEK CALENDAR VIEW ─────────────────────────────────────────────────────────
function WeekCalendarView({
  slots,
  currentDate,
  onSelectSlot,
  todayStr,
}: {
  slots: SlotWithBookings[];
  currentDate: Date;
  onSelectSlot: (slot: SlotWithBookings) => void;
  todayStr: string;
}) {
  const startOfWeek = new Date(currentDate);
  const day = startOfWeek.getDay();
  startOfWeek.setDate(startOfWeek.getDate() - day);

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(startOfWeek);
    d.setDate(d.getDate() + i);
    return {
      date: d,
      dateStr: d.toISOString().split('T')[0],
      dayName: d.toLocaleDateString('en-IN', { weekday: 'short' }),
      dayNum: d.getDate(),
    };
  });

  return (
    <div className="grid grid-cols-7 divide-x divide-primary-200 min-h-[550px]">
      {weekDays.map(({ dateStr, dayName, dayNum }) => {
        const daySlots = slots.filter(s => s.slot_date === dateStr);
        const isToday = dateStr === todayStr;

        return (
          <div key={dateStr} className={`flex flex-col ${isToday ? 'bg-blue-50/30' : 'bg-white'}`}>
            {/* Header */}
            <div className={`p-3 text-center border-b border-primary-200 ${isToday ? 'bg-primary-900 text-white' : 'bg-primary-50'}`}>
              <div className="text-[11px] font-semibold uppercase">{dayName}</div>
              <div className="text-base font-bold">{dayNum}</div>
              <div className="text-[10px] font-medium opacity-80 mt-0.5">{daySlots.length} slots</div>
            </div>

            {/* Slots Column */}
            <div className="p-2 space-y-2 flex-1 overflow-y-auto">
              {daySlots.map(slot => {
                const booked = slot.booked_count || (slot.bookings?.length || 0);
                return (
                  <button
                    key={slot.id}
                    onClick={() => onSelectSlot(slot)}
                    className="w-full text-left p-2.5 rounded-xl border border-primary-200 bg-white hover:border-primary-400 hover:shadow-xs transition-all space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold text-primary-950">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-primary-400" />
                        {slot.slot_time}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-primary-100 text-primary-800">
                        {booked}/{slot.capacity}
                      </span>
                    </div>

                    <div className="text-xs font-bold text-primary-900 truncate">
                      {slot.job_posting?.title || 'Job Position'}
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-primary-500">
                      <span className="capitalize">{slot.mode}</span>
                      <span className="truncate max-w-[90px]">{slot.interviewer_name || 'Unassigned'}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── DAY CALENDAR VIEW ──────────────────────────────────────────────────────────
function DayCalendarView({
  slots,
  currentDate,
  onSelectSlot,
  todayStr,
}: {
  slots: SlotWithBookings[];
  currentDate: Date;
  onSelectSlot: (slot: SlotWithBookings) => void;
  todayStr: string;
}) {
  const selectedDateStr = currentDate.toISOString().split('T')[0];
  const daySlots = slots.filter(s => s.slot_date === selectedDateStr);

  const hours = [
    '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'
  ];

  return (
    <div className="divide-y divide-primary-100">
      {hours.map(hour => {
        const hourPrefix = hour.split(':')[0];
        const matchingSlots = daySlots.filter(s => s.slot_time.startsWith(hourPrefix));

        return (
          <div key={hour} className="flex min-h-[75px] hover:bg-primary-50/20 transition-colors">
            {/* Time label */}
            <div className="w-24 p-3 border-r border-primary-200 text-xs font-bold text-primary-600 shrink-0 flex items-start">
              {hour}
            </div>

            {/* Slots container */}
            <div className="p-2 flex-1 flex flex-wrap gap-2 items-center">
              {matchingSlots.map(slot => {
                const booked = slot.booked_count || (slot.bookings?.length || 0);
                return (
                  <button
                    key={slot.id}
                    onClick={() => onSelectSlot(slot)}
                    className="p-3 bg-white border border-primary-200 hover:border-primary-400 rounded-xl shadow-xs text-left min-w-[240px] space-y-1 transition-all"
                  >
                    <div className="flex items-center justify-between text-xs font-bold text-primary-950">
                      <span>{slot.slot_time}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 font-bold">
                        {booked} / {slot.capacity} Booked
                      </span>
                    </div>
                    <div className="text-xs font-bold text-primary-900 truncate">
                      {slot.job_posting?.title || 'Job Position'}
                    </div>
                    <div className="text-[11px] text-primary-500 flex items-center justify-between">
                      <span>Panel: {slot.interviewer_name || 'Unassigned'}</span>
                      <span className="capitalize font-semibold">{slot.mode}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
