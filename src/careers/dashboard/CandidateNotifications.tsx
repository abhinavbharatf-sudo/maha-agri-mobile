import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Bell, ShieldCheck, CheckCheck, ExternalLink, RefreshCw, AlertCircle, CheckCircle2, Info } from 'lucide-react';
import {
  listMyNotifications,
  markCandidateNotificationRead,
  markAllCandidateNotificationsRead,
} from '../lib/api';
import type { Notification } from '../../lib/types/database';

export default function CandidateNotifications() {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await listMyNotifications(50);
    if (res.error) setError(res.error);
    setNotifications(res.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    await markCandidateNotificationRead(id);
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, is_read: true } : n)));
    setBusyId(null);
  };

  const handleMarkAllRead = async () => {
    setBusyId('all');
    await markAllCandidateNotificationsRead();
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    setBusyId(null);
  };

  const unreadCount = notifications.filter(n => !n.is_read).length;

  return (
    <div className="max-w-3xl mx-auto space-y-4 font-sans text-slate-900 pb-10">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Link
          to="/candidate/dashboard"
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
        >
          ← Back to Dashboard
        </Link>
        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={busyId === 'all'}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark All Read ({unreadCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-20 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : notifications.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 sm:p-12 text-center space-y-3 shadow-2xs">
          <div className="w-12 h-12 rounded-xl bg-primary-50 text-primary-700 flex items-center justify-center mx-auto border border-primary-100">
            <Bell className="w-6 h-6" />
          </div>
          <h2 className="text-base sm:text-lg font-bold text-primary-900">Candidate Notification Center</h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            No notifications yet. HR screening decisions, clarification requests, interview invitations, and call letters will appear here automatically.
          </p>
          <div className="pt-4 border-t border-slate-100 flex items-center justify-center gap-2 text-[11px] text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Real-time dispatch connected via MAHA-AGRI Notification Gateway</span>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {notifications.map(n => (
            <div
              key={n.id}
              className={`bg-white rounded-xl border p-4 shadow-2xs transition-colors ${
                n.is_read ? 'border-slate-200' : 'border-emerald-300 bg-emerald-50/30'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {n.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : n.type === 'warning' || n.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                      {!n.is_read && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">New</span>
                      )}
                    </div>
                    {n.body && <p className="text-xs text-slate-600 leading-relaxed">{n.body}</p>}
                    <div className="flex items-center gap-3 pt-1 text-[11px] text-slate-400">
                      <span>{new Date(n.created_at).toLocaleString('en-IN')}</span>
                      {n.link && (
                        <Link
                          to={n.link}
                          onClick={() => { if (!n.is_read) handleMarkRead(n.id); }}
                          className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                        >
                          <span>Open</span>
                          <ExternalLink className="w-3 h-3" />
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
                {!n.is_read && (
                  <button
                    type="button"
                    disabled={busyId === n.id}
                    onClick={() => handleMarkRead(n.id)}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 px-2 py-1 rounded border border-slate-200 bg-white shrink-0 cursor-pointer"
                  >
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
