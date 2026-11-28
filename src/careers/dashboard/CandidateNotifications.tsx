import { Link } from 'react-router-dom';
import { Bell, ShieldCheck } from 'lucide-react';

export default function CandidateNotifications() {
  return (
    <div className="max-w-3xl mx-auto space-y-4 font-sans text-slate-900 pb-10">
      <div className="flex items-center justify-between">
        <Link
          to="/candidate/dashboard"
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
        >
          ← Back to Dashboard
        </Link>
      </div>
      <div className="bg-white rounded-xl border border-slate-200 p-8 sm:p-12 text-center space-y-3 shadow-2xs">
        <div className="w-12 h-12 rounded-xl bg-primary-50 text-primary-700 flex items-center justify-center mx-auto border border-primary-100">
          <Bell className="w-6 h-6" />
        </div>
        <h2 className="text-base sm:text-lg font-bold text-primary-900">Candidate Notification Center</h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          All official interview reminders, application status updates, and call letters will be dispatched here and to your registered mobile via SMS / WhatsApp.
        </p>
        <div className="pt-4 border-t border-slate-100 flex items-center justify-center gap-2 text-[11px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Real-time dispatch connected via MAHA-AGRI Notification Gateway</span>
        </div>
      </div>
    </div>
  );
}
