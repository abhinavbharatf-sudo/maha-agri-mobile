import { useState, useEffect, useRef } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutDashboard, RefreshCw, Briefcase, User, FileText, Calendar, CreditCard,
  FolderOpen, Bell, Award,
  LogOut, Menu, X, ChevronRight, ChevronDown, Sprout, Lock, Settings,
  HelpCircle, MessageSquare, Headphones, CheckCircle2,
  Phone, AlertTriangle, Send, Star, ExternalLink, Globe, Search, Users
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import { getMyApplications, listMyNotifications } from '../lib/api';
import OTPLoginModal from '../components/OTPLoginModal';

interface NavItem {
  path: string;
  label: string;
  icon: typeof LayoutDashboard;
  showCheck?: boolean;
  showAppCount?: boolean;
  showNotifBadge?: boolean;
  isAction?: 'support' | 'feedback';
}

export default function CandidateDashboardLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, profile, signOut, loading, setVerifiedMobile } = useCandidateAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(true);

  // Sign out confirmation modal state
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);

  // Profile Header Dropdown state
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const profileDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileDropdownRef.current && !profileDropdownRef.current.contains(event.target as Node)) {
        setProfileDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileDropdownOpen(false);
    };

    if (profileDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileDropdownOpen]);

  // Support / Grievance modal state
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportSubmitted, setSupportSubmitted] = useState<string | null>(null);
  const [supportCategory, setSupportCategory] = useState('interview');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');

  // Feedback modal state
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [feedbackText, setFeedbackText] = useState('');

  // Bilingual display state
  const [currentLang, setCurrentLang] = useState<'mr' | 'en'>('en');

  // Application count & unread notifications for sidebar badge
  const [appCount, setAppCount] = useState<number>(0);
  const [candidateApps, setCandidateApps] = useState<any[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleSearchClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
    };
    document.addEventListener('mousedown', handleSearchClickOutside);
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleSearchClickOutside);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, []);

  useEffect(() => { setSidebarOpen(false); }, [location.pathname]);

  useEffect(() => {
    if (profile?.id) {
      getMyApplications(profile.id).then(res => {
        if (res.data) {
          setAppCount(res.data.length);
          setCandidateApps(res.data);
        }
      }).catch(() => {});
      listMyNotifications(20).then(res => {
        setUnreadNotifCount((res.data ?? []).filter(n => !n.is_read).length);
      }).catch(() => {});
    }
  }, [profile?.id, location.pathname]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-primary-50">
        <div className="animate-spin w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full" />
      </div>
    );
  }

  // Auth Guard: Unauthenticated users are presented with a working login flow
  if (!user) {
    return (
      <div className="min-h-screen bg-primary-50 flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-primary-100 p-8 text-center shadow-lg">
          <div className="w-14 h-14 rounded-2xl bg-primary-100 flex items-center justify-center mx-auto mb-4">
            <Lock className="w-7 h-7 text-primary-700" />
          </div>
          <h2 className="text-xl font-bold text-primary-900 mb-2">Candidate Login Required</h2>
          <p className="text-sm text-primary-600 mb-6 leading-relaxed">
            Please log in with your registered mobile number and OTP to access your candidate dashboard, profile, and applications.
          </p>
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              className="w-full flex items-center justify-center gap-2 py-3 bg-primary-900 text-white font-semibold rounded-xl hover:bg-primary-800 transition-colors shadow-sm"
            >
              <User className="w-4 h-4" />
              Log In with Mobile OTP
            </button>
            <Link
              to="/careers"
              className="block w-full py-2.5 text-xs text-primary-500 hover:text-primary-800 font-medium transition-colors"
            >
              ← Return to Careers Portal
            </Link>
          </div>
        </div>

        <OTPLoginModal
          isOpen={loginModalOpen}
          onClose={() => setLoginModalOpen(false)}
          onSuccess={(isNewUser, mobile) => {
            setLoginModalOpen(false);
            if (mobile) {
              const clean = mobile.replace(/\D/g, '').slice(-10);
              setVerifiedMobile(clean);
            }
            if (isNewUser) {
              navigate('/candidate/profile');
            }
          }}
          title="Candidate Login"
          subtitle="Enter your mobile number to receive a one-time verification code."
        />
      </div>
    );
  }

  const handleConfirmedSignOut = async () => {
    setSignOutConfirmOpen(false);
    await signOut();
    navigate('/careers');
  };

  const navItems: NavItem[] = [
    { path: '/candidate/dashboard',      label: 'Dashboard',             icon: LayoutDashboard },
    { path: '/candidate/profile',        label: 'My Profile',            icon: User, showCheck: true },
    { path: '/candidate/applications',   label: 'My Applications',       icon: FileText },
    { path: '/candidate/interviews',     label: 'Interview Schedule',    icon: Calendar },
    { path: '/candidate/payments',       label: 'Payments',              icon: CreditCard },
    { path: '/candidate/documents',      label: 'Documents',             icon: FolderOpen },
    { path: '/candidate/letters',        label: 'Letters & Certificates',icon: Award },
    { path: '/candidate/notifications',  label: 'Notifications',         icon: Bell, showNotifBadge: unreadNotifCount > 0 },
    { path: '#support',                  label: 'Support / Grievance',   icon: Headphones, isAction: 'support' },
    { path: '#feedback',                 label: 'Feedback',              icon: Star, isAction: 'feedback' },
  ];

  return (
    <div className="h-screen bg-slate-50 flex font-sans overflow-hidden">
      {/* Sidebar overlay (mobile) */}
      <AnimatePresence>
        {sidebarOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-xs z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* ─────────────────────────────────────────────────────────────────────────────
          LEFT SIDEBAR (Consolidated 11 Navigation Items + Fixed Bottom Sign Out)
          Pinned permanently on desktop: fits within viewport height, zero desktop scrollbar
         ───────────────────────────────────────────────────────────────────────────── */}
      <aside className={`fixed inset-y-0 left-0 z-50 w-64 bg-primary-950 text-white flex flex-col transform transition-transform duration-300 lg:translate-x-0 lg:static lg:h-full lg:shrink-0 lg:z-40 ${
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      }`}>
        {/* Neutral Department-Independent Branding */}
        <div className="px-4 py-3 border-b border-primary-800/80 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-green-400 flex items-center justify-center text-white shadow-md shadow-emerald-950/40 shrink-0">
              <Users className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white leading-tight">Candidate Dashboard</div>
              <div className="text-[11px] text-slate-400 font-medium leading-tight">Recruitment Portal</div>
            </div>
          </div>
        </div>

        {/* Navigation Items (10 Items, Compact Spacing to Fit Viewport) */}
        <nav className="flex-1 overflow-y-auto lg:overflow-y-hidden py-2 px-2.5 space-y-1">
          {navItems.map(item => {
            const active = location.pathname === item.path;

            if (item.isAction === 'support') {
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setSupportModalOpen(true);
                    setSidebarOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium text-primary-300 hover:bg-primary-800 hover:text-white transition-all text-left"
                >
                  <item.icon className="w-4 h-4 text-primary-400" />
                  <span>{item.label}</span>
                </button>
              );
            }

            if (item.isAction === 'feedback') {
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setFeedbackModalOpen(true);
                    setSidebarOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium text-primary-300 hover:bg-primary-800 hover:text-white transition-all text-left"
                >
                  <item.icon className="w-4 h-4 text-primary-400" />
                  <span>{item.label}</span>
                </button>
              );
            }

            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                  active
                    ? 'bg-gradient-to-r from-emerald-500 to-green-500 text-white font-bold shadow-md shadow-emerald-950/40'
                    : 'text-primary-200 hover:bg-primary-800/70 hover:text-white'
                }`}
              >
                <item.icon className={`w-4 h-4 ${active ? 'text-white' : 'text-primary-300'}`} />
                <span className="truncate">{item.label}</span>

                {/* Profile Complete checkmark badge */}
                {item.showCheck && profile?.profile_complete && (
                  <CheckCircle2 className="w-3.5 h-3.5 ml-auto text-emerald-400 shrink-0" />
                )}

                {/* Notifications unread badge */}
                {item.showNotifBadge && (
                  <span className="ml-auto w-2 h-2 rounded-full bg-emerald-400" />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Ambient Wave Graphic & Fixed Sign Out Button (Item 11) */}
        <div className="relative p-2.5 border-t border-primary-800/80 mt-auto overflow-hidden shrink-0">
          <div className="absolute inset-0 pointer-events-none opacity-20 overflow-hidden">
            <svg viewBox="0 0 256 90" fill="none" className="w-full h-full object-cover text-emerald-400" preserveAspectRatio="none">
              <path d="M0 60 C 80 20, 160 80, 256 40 L 256 90 L 0 90 Z" fill="currentColor" opacity="0.6"/>
              <path d="M0 75 C 60 45, 180 90, 256 65 L 256 90 L 0 90 Z" fill="currentColor" opacity="0.9"/>
            </svg>
          </div>
          <button
            type="button"
            onClick={() => setSignOutConfirmOpen(true)}
            className="group w-full relative z-10 flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-red-300 hover:bg-red-950/40 border border-primary-800/80 hover:border-red-500/40 bg-primary-900/30 transition-all cursor-pointer shadow-xs"
          >
            <LogOut className="w-3.5 h-3.5 text-slate-400 group-hover:text-red-400 transition-colors" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* ─────────────────────────────────────────────────────────────────────────────
          MAIN CONTENT AREA & TOP BAR
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Top Header Bar: Redundant Dashboard Title Removed; Global Search Occupies Space */}
        <header className="bg-white border-b border-slate-200 px-3 sm:px-6 h-14 flex items-center justify-between gap-3 shrink-0 z-30 shadow-2xs">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {/* Mobile Sidebar Hamburger Toggle */}
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg shrink-0 transition-colors"
              aria-label="Toggle navigation menu"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            {/* 1. Global Search Bar (Replaces Redundant Dashboard Title) */}
            <div className="relative flex-1 max-w-xs sm:max-w-md md:max-w-lg lg:max-w-xl" ref={searchRef}>
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  onFocus={() => setSearchOpen(true)}
                  placeholder="Search jobs, applications or application ID..."
                  className="w-full bg-slate-50 hover:bg-slate-100/80 focus:bg-white text-xs pl-8 pr-14 py-2 rounded-xl border border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 focus:outline-none transition-all placeholder:text-slate-400"
                />
                <span className="absolute right-2.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-medium text-slate-500 bg-slate-200/60 border border-slate-200 pointer-events-none hidden md:inline-block">
                  Ctrl + K
                </span>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => { setSearchQuery(''); setSearchOpen(false); }}
                    className="absolute right-14 text-slate-400 hover:text-slate-600 text-xs font-bold"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Search Results Dropdown */}
              {searchOpen && searchQuery.trim() && (
                <div className="absolute left-0 mt-1.5 w-full bg-white rounded-xl shadow-lg border border-slate-200 py-1.5 z-50 max-h-60 overflow-y-auto">
                  {candidateApps.filter(app => {
                    const q = searchQuery.toLowerCase();
                    const title = (app.job_posting?.title || '').toLowerCase();
                    const appNum = (app.application_number || app.id || '').toLowerCase();
                    return title.includes(q) || appNum.includes(q);
                  }).length > 0 ? (
                    candidateApps.filter(app => {
                      const q = searchQuery.toLowerCase();
                      const title = (app.job_posting?.title || '').toLowerCase();
                      const appNum = (app.application_number || app.id || '').toLowerCase();
                      return title.includes(q) || appNum.includes(q);
                    }).map(app => (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQuery('');
                          navigate(`/candidate/dashboard?appId=${app.id}`);
                          window.dispatchEvent(new CustomEvent('candidate:select-app', { detail: { appId: app.id } }));
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 transition-colors flex items-center justify-between gap-2 border-b border-slate-50 last:border-0"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {app.job_posting?.title || 'Application'}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            App #{app.application_number || app.id.slice(0, 8)}
                          </div>
                        </div>
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                          {app.status === 'draft' ? 'Draft' : app.status.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase())}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2.5 text-center text-xs text-slate-500">
                      No matching applications found.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Header Controls (Refresh, Notification Bell, Candidate Name & Profile Dropdown) */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* 2. Refresh Button */}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="p-2 rounded-full text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              title="Refresh Dashboard"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            {/* 3. Notification Bell with Badge */}
            <Link
              to="/candidate/notifications"
              className="relative p-2 rounded-full text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white">
                3
              </span>
            </Link>

            {/* 4 & 5. Candidate Name & Profile Dropdown (Circular Avatar Removed) */}
            {profile && (
              <div className="relative" ref={profileDropdownRef}>
                <button
                  type="button"
                  onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                  className="flex items-center gap-1.5 pl-2.5 py-1 text-slate-700 hover:text-slate-900 cursor-pointer transition-colors focus:outline-none"
                  aria-expanded={profileDropdownOpen}
                  aria-haspopup="true"
                >
                  <span className="text-xs font-bold text-slate-800 truncate max-w-[120px] sm:max-w-[160px] lg:max-w-[200px]">
                    {profile.full_name}
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${profileDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Candidate Profile Dropdown */}
                {profileDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-2xl shadow-xl border border-slate-200 p-2 z-50 text-slate-800 animate-in fade-in zoom-in-95 duration-100">
                    <div className="p-3 bg-slate-50/80 rounded-xl mb-1 border border-slate-100">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {profile.full_name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                        Candidate ID: {profile.candidate_id || `+91 ${profile.mobile}`}
                      </div>
                    </div>

                    <div className="py-1">
                      <Link
                        to="/candidate/profile"
                        onClick={() => setProfileDropdownOpen(false)}
                        className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg transition-colors"
                      >
                        <User className="w-3.5 h-3.5 text-slate-500" />
                        <span>My Profile</span>
                      </Link>
                    </div>

                    <div className="border-t border-slate-100 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setProfileDropdownOpen(false);
                          setSignOutConfirmOpen(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors text-left cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5 text-red-500" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Page Content Outlet */}
        <main className="flex-1 w-full max-w-7xl mx-auto p-3 sm:p-5 md:p-6 overflow-y-auto overflow-x-hidden">
          <Outlet />
        </main>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          MANDATORY SIGN OUT CONFIRMATION MODAL
         ───────────────────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {signOutConfirmOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="signout-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl p-5 sm:p-6 max-w-sm w-full border border-slate-200 shadow-xl space-y-4 text-center"
            >
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-100">
                <LogOut className="w-6 h-6" />
              </div>
              <div>
                <h3 id="signout-title" className="text-base font-bold text-slate-900">
                  Sign Out
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Are you sure you want to sign out of your account?
                </p>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSignOutConfirmOpen(false)}
                  className="flex-1 py-2 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmedSignOut}
                  className="flex-1 py-2 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors shadow-2xs"
                >
                  Yes, Sign Out
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ─────────────────────────────────────────────────────────────────────────────
          SUPPORT / GRIEVANCE REQUEST MODAL
         ───────────────────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {supportModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl p-5 sm:p-6 max-w-md w-full border border-slate-200 shadow-xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 border border-emerald-200">
                    <Headphones className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 id="support-modal-title" className="font-bold text-slate-900 text-base">
                      Candidate Support &amp; Grievance
                    </h3>
                    <p className="text-[11px] text-slate-500">Official candidate assistance desk</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSupportModalOpen(false); setSupportSubmitted(null); }}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {supportSubmitted ? (
                <div className="bg-emerald-50 rounded-xl p-4 border border-emerald-200 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <h4 className="font-bold text-emerald-900 text-sm">Request Submitted Successfully</h4>
                  <p className="text-xs text-emerald-800">
                    Your reference ticket ID is <strong className="font-mono text-emerald-950 font-bold">{supportSubmitted}</strong>.
                  </p>
                  <p className="text-[11px] text-emerald-700">
                    Our candidate helpdesk team will review your query within 24 working hours.
                  </p>
                  <button
                    type="button"
                    onClick={() => { setSupportModalOpen(false); setSupportSubmitted(null); }}
                    className="mt-2 px-4 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-bold hover:bg-emerald-800"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const ticketId = `TKT-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
                    setSupportSubmitted(ticketId);
                    setSupportSubject('');
                    setSupportMessage('');
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Issue Category</label>
                    <select
                      value={supportCategory}
                      onChange={(e) => setSupportCategory(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    >
                      <option value="interview">Interview Schedule / Slot Query</option>
                      <option value="documents">Document Verification Query</option>
                      <option value="payment">Application / Onboarding Fee Payment</option>
                      <option value="profile">Profile / Eligibility Correction</option>
                      <option value="general">General Support / Other Grievance</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Subject</label>
                    <input
                      type="text"
                      required
                      placeholder="Brief description of your issue"
                      value={supportSubject}
                      onChange={(e) => setSupportSubject(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    >
                    </input>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Detailed Message</label>
                    <textarea
                      required
                      rows={3}
                      placeholder="Please provide details including your Application Number if applicable..."
                      value={supportMessage}
                      onChange={(e) => setSupportMessage(e.target.value)}
                      className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSupportModalOpen(false)}
                      className="flex-1 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-2xs"
                    >
                      <Send className="w-3.5 h-3.5" /> Submit Request
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ─────────────────────────────────────────────────────────────────────────────
          FEEDBACK MODAL
         ───────────────────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {feedbackModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl p-5 sm:p-6 max-w-sm w-full border border-slate-200 shadow-xl space-y-4 text-center"
            >
              <div className="flex justify-between items-center">
                <h3 id="feedback-modal-title" className="font-bold text-slate-900 text-sm">
                  Portal Experience Feedback
                </h3>
                <button
                  type="button"
                  onClick={() => { setFeedbackModalOpen(false); setFeedbackSubmitted(false); }}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {feedbackSubmitted ? (
                <div className="py-4 space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <p className="font-bold text-slate-800 text-sm">Thank You for Your Feedback!</p>
                  <p className="text-xs text-slate-500">Your feedback helps us continuously improve the recruitment experience.</p>
                  <button
                    type="button"
                    onClick={() => { setFeedbackModalOpen(false); setFeedbackSubmitted(false); }}
                    className="mt-2 px-4 py-1.5 bg-slate-900 text-white text-xs rounded-lg font-bold"
                  >
                    Close
                  </button>
                </div>
              ) : (
                <div className="space-y-3 text-left">
                  <p className="text-xs text-slate-600 text-center">How would you rate your candidate portal experience?</p>
                  <div className="flex justify-center gap-1.5 py-1">
                    {[1, 2, 3, 4, 5].map(star => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setFeedbackRating(star)}
                        className="p-1 text-amber-400 hover:scale-110 transition-transform"
                      >
                        <Star className={`w-6 h-6 ${star <= feedbackRating ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`} />
                      </button>
                    ))}
                  </div>

                  <textarea
                    rows={3}
                    placeholder="Tell us what you liked or how we can improve..."
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    className="w-full text-xs rounded-lg border border-slate-300 p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />

                  <button
                    type="button"
                    onClick={() => setFeedbackSubmitted(true)}
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors"
                  >
                    Submit Feedback
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
