import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Info,
  MessageSquare,
  Monitor,
  ShieldCheck,
  Sparkles,
  Video,
} from 'lucide-react';
import type { RmsInterviewBooking, RmsInterviewSlot } from '../lib/types';
import { safeExternalHttpUrl } from '../../lib/utils/security';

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

function formatFullDateDisplay(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('T')[0].split('-');
  const d =
    parts.length === 3
      ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
      : new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export interface ConfirmedInterviewCardProps {
  booking: RmsInterviewBooking & { slot?: RmsInterviewSlot };
  jobTitle: string;
  applicationNumber: string;
}

export default function ConfirmedInterviewCard({
  booking,
  jobTitle,
  applicationNumber,
}: ConfirmedInterviewCardProps) {
  const meetingLink = booking.slot?.location_or_link || (booking as any).meeting_link;

  return (
    <div className="p-5 sm:p-6 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent border border-emerald-200 rounded-2xl shadow-sm space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-emerald-200/80">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 mb-0.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                <Sparkles className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                Interview Slot Confirmed
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900">
              Interview Booked Successfully
            </h3>
            <p className="text-xs text-slate-600">
              Your interview schedule has been confirmed.
            </p>
          </div>
        </div>

        <div className="sm:text-right bg-white sm:bg-transparent p-2.5 sm:p-0 rounded-xl border sm:border-0 border-emerald-100">
          <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">
            Booking Reference
          </span>
          <span className="font-mono font-black text-emerald-700 text-sm sm:text-base">
            {booking.id ? `INT-${booking.id.slice(0, 8).toUpperCase()}` : 'CONFIRMED'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-white p-4 rounded-xl border border-emerald-100 shadow-2xs text-xs">
        <div>
          <span className="text-[10px] uppercase font-bold text-slate-500 block mb-0.5">
            Position Name
          </span>
          <span className="font-bold text-slate-900 text-sm">{jobTitle}</span>
        </div>

        <div>
          <span className="text-[10px] uppercase font-bold text-slate-500 block mb-0.5">
            Official Application No.
          </span>
          <span className="font-mono font-bold text-slate-800 text-sm">
            {applicationNumber || 'PENDING'}
          </span>
        </div>

        <div>
          <span className="text-[10px] uppercase font-bold text-slate-500 block mb-0.5">
            Interview Date
          </span>
          <span className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-emerald-600" aria-hidden="true" />
            {formatFullDateDisplay(booking.slot?.slot_date || booking.booked_at)}
          </span>
        </div>

        <div>
          <span className="text-[10px] uppercase font-bold text-slate-500 block mb-0.5">
            Interview Time
          </span>
          <span className="font-black text-emerald-700 text-base flex items-center gap-1.5 font-mono">
            <Clock className="w-4 h-4 text-emerald-600" aria-hidden="true" />
            {formatSlotTime12h(booking.slot?.slot_time || '') ||
              booking.slot?.slot_time ||
              'Scheduled'}
          </span>
        </div>

        <div className="sm:col-span-2 pt-2 border-t border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-500 block mb-0.5">
              Interview Format &amp; Mode
            </span>
            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Monitor className="w-4 h-4 text-blue-600" aria-hidden="true" />
              {booking.slot?.mode === 'online'
                ? 'Online Video Interview'
                : booking.slot?.venue || 'District Coordination Centre Interview'}
            </span>
          </div>

          {(() => {
            const safeMeetingLink = safeExternalHttpUrl(meetingLink);
            return safeMeetingLink ? (
              <a
                href={safeMeetingLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                <Video className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Join Video Interview</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            ) : (
              <span className="text-[11px] text-slate-500 italic flex items-center gap-1">
                <Info className="w-3.5 h-3.5 text-blue-500" aria-hidden="true" />
                Link will be active 15 mins before interview
              </span>
            );
          })()}
        </div>
      </div>

      <div className="p-3.5 bg-emerald-100/60 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs text-emerald-950">
        <MessageSquare className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <p className="font-bold text-emerald-900">Official WhatsApp Confirmation Sent</p>
          <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
            Your interview schedule and appointment details have been sent to your registered WhatsApp mobile number.
          </p>
        </div>
      </div>

      <div className="space-y-2 pt-1 text-xs">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          Candidate Interview Guidelines
        </span>
        <ul className="space-y-1.5 text-slate-600 pl-1">
          <li className="flex items-start gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0 mt-1.5" />
            <span>Video interview link will be activated 15 minutes before your scheduled interview time.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0 mt-1.5" />
            <span>Keep your registered WhatsApp mobile active to receive real-time schedule alerts.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0 mt-1.5" />
            <span>Please join 10–15 minutes early to test your audio, microphone, and camera setup.</span>
          </li>
        </ul>
      </div>

      <div className="pt-2 border-t border-emerald-200/80">
        <button
          type="button"
          onClick={() => window.print()}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>Download Interview Confirmation</span>
        </button>
      </div>
    </div>
  );
}
