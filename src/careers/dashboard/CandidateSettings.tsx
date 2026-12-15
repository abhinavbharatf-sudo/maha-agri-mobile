import { Settings, LogOut, User, Phone, ShieldCheck } from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import { Link, useNavigate } from 'react-router-dom';

export default function CandidateSettings() {
  const { profile, signOut } = useCandidateAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate('/careers');
  };

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-10 font-sans text-slate-900">
      {/* ── Back to Dashboard Navigation ────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <Link
          to="/candidate/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-all duration-200 hover:-translate-x-0.5 group"
        >
          <span className="transition-transform duration-200 group-hover:-translate-x-1">←</span> Back to Dashboard
        </Link>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-8 space-y-5 shadow-2xs">
        <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-primary-50 text-primary-800 flex items-center justify-center shrink-0 border border-primary-100">
            <Settings className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold text-slate-900 text-base">Candidate Account Settings</h2>
            <p className="text-slate-500 text-xs">
              Manage your active recruitment profile identity and session security.
            </p>
          </div>
        </div>

        {/* Profile Details Card */}
        {profile && (
          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200/80 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-primary-700" /> {profile.full_name}
              </span>
              <span className="font-mono text-primary-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                {profile.candidate_id}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 pt-1">
              {profile.mobile && (
                <div className="flex items-center gap-1.5">
                  <Phone className="w-3 h-3 text-slate-400" />
                  <span>Mobile: +91 {profile.mobile}</span>
                </div>
              )}
              {profile.email && (
                <div className="truncate">
                  <span>Email: {profile.email}</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>End-to-end encrypted session active</span>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold text-xs rounded-lg border border-rose-200 transition-colors shadow-2xs"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out of Candidate Account
          </button>
        </div>
      </div>
    </div>
  );
}
