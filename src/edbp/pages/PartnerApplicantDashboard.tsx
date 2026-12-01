import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  Building2,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileText,
  CreditCard,
  Upload,
  Video,
  Award,
  ChevronRight,
  ShieldCheck,
  RefreshCw,
  LogOut,
  Download,
  Copy,
  Check,
  Lock,
  Compass,
  MapPin,
  TrendingUp,
  User as UserIcon,
  Users,
  Briefcase,
  AlertTriangle,
  ArrowRight,
  FileCheck
} from 'lucide-react';
import {
  getPartnerApplicationByMobile,
  getAvailableMeetingSlots,
  bookMeetingSlot,
  getApplicationMeetingBooking,
  getApplicationDocuments,
  uploadPartnerDocument,
  getApplicationPayment,
  initiateOnboardingPayment,
  verifyOnboardingPayment,
  getOnboardingTasks,
  getMyPartnerProfile,
} from '../api';
import { partnerSupabase } from '../../lib/supabase/client';
import { evaluateEdbpWorkflow, isPartnerProfileComplete, EDBP_STAGES } from '../workflowEngine';
import type {
  EdbpApplication,
  EdbpMeetingSlot,
  EdbpMeetingBooking,
  EdbpDocument,
  EdbpPayment,
  EdbpOnboardingTask,
  EdbpPartnerProfile,
} from '../types';

export default function PartnerApplicantDashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'overview';

  const [loading, setLoading] = useState(true);
  const [app, setApp] = useState<EdbpApplication | null>(null);
  const [booking, setBooking] = useState<EdbpMeetingBooking | null>(null);
  const [availableSlots, setAvailableSlots] = useState<EdbpMeetingSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');
  const [docs, setDocs] = useState<EdbpDocument[]>([]);
  const [payment, setPayment] = useState<EdbpPayment | null>(null);
  const [tasks, setTasks] = useState<EdbpOnboardingTask[]>([]);
  const [profile, setProfile] = useState<EdbpPartnerProfile | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const mobile = localStorage.getItem('edbp_verified_mobile') || '';

  const loadDashboardData = async () => {
    if (!mobile) {
      navigate('/district-partner/auth');
      return;
    }
    setLoading(true);
    try {
      // Load Partner Profile
      const { data: prof } = await getMyPartnerProfile();
      setProfile(prof);

      const { data: application } = await getPartnerApplicationByMobile(mobile);
      setApp(application);

      if (application) {
        // Load bookings
        const { data: b } = await getApplicationMeetingBooking(application.id);
        setBooking(b);

        // Load slots if meeting stage is active
        if (application.status === 'eligible_for_meeting') {
          const { data: slots } = await getAvailableMeetingSlots();
          setAvailableSlots(slots);
        }

        // Load documents
        const { data: d } = await getApplicationDocuments(application.id);
        setDocs(d);

        // Load payments
        const { data: p } = await getApplicationPayment(application.id);
        setPayment(p);

        // Load onboarding tasks
        const { data: t } = await getOnboardingTasks(application.id);
        setTasks(t);
      }
    } catch (e) {
      console.error('[PartnerDashboard] error loading data:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
  }, [mobile]);

  const handleCopyProfileId = () => {
    const val = profile?.partner_profile_id || app?.partner_id || `+91 ${mobile}`;
    if (val) {
      navigator.clipboard?.writeText(val).catch(() => {});
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    }
  };

  const handleBookSlot = async () => {
    if (!app || !selectedSlotId) return;
    setActionMsg(null);
    setActionErr(null);
    const { data, error } = await bookMeetingSlot(app.id, selectedSlotId, app.mobile);
    if (error) {
      setActionErr(error);
    } else {
      setActionMsg('Meeting slot successfully reserved. Details updated below.');
      loadDashboardData();
    }
  };

  const handleSimulateDocumentUpload = async (docType: string, docName: string) => {
    if (!app) return;
    setActionMsg(null);
    setActionErr(null);
    const simulatedUrl = `https://storage.maha-agri.gov.in/edbp/${app.id}/${docType}.pdf`;
    const { error } = await uploadPartnerDocument(app.id, docType, docName, simulatedUrl);
    if (error) {
      setActionErr(error.message);
    } else {
      setActionMsg(`${docName} uploaded successfully for administrative verification.`);
      loadDashboardData();
    }
  };

  const handleInitiatePayment = async () => {
    if (!app) return;
    setActionMsg(null);
    setActionErr(null);
    const { data, error } = await initiateOnboardingPayment(app.id, 25000);
    if (error) {
      setActionErr(error.message);
    } else if (data) {
      setActionMsg('Payment initiated. Click Complete Razorpay Verification below.');
      loadDashboardData();
    }
  };

  const handleVerifyPayment = async () => {
    if (!payment) return;
    setActionMsg(null);
    setActionErr(null);
    const razorpayPaymentId = `pay_edbp_${Date.now()}`;
    const { error } = await verifyOnboardingPayment(payment.id, razorpayPaymentId, 'order_edbp_001');
    if (error) {
      setActionErr(error.message);
    } else {
      setActionMsg('Onboarding payment verified via Razorpay! Training and district activation unlocked.');
      loadDashboardData();
    }
  };

  const handleSignOut = async () => {
    try {
      await partnerSupabase.auth.signOut();
    } catch {}
    localStorage.removeItem('edbp_verified_mobile');
    localStorage.removeItem('edbp_session_reference');
    localStorage.removeItem('edbp_application_id');
    navigate('/district-partner/auth');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f0f4f8] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-[#102a43]">
          <RefreshCw className="w-8 h-8 animate-spin text-[#0b69a3]" />
          <span className="text-xs font-semibold text-[#486581]">Loading District Partner Dashboard...</span>
        </div>
      </div>
    );
  }

  const workflow = evaluateEdbpWorkflow(app);
  const currentHour = new Date().getHours();
  const greeting = currentHour < 12 ? 'Good Morning' : currentHour < 17 ? 'Good Afternoon' : 'Good Evening';
  const partnerFirstName = (profile?.full_name || app?.full_name || 'Partner').trim().split(' ')[0];

  return (
    <div className="min-h-screen bg-[#f0f4f8] text-slate-900 pb-16 font-sans">

      {/* ── Top Header Navigation Bar (Careers Design Parity) ────────────────── */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-2xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold shadow-xs">
              <Building2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="font-extrabold text-[#102a43] text-sm sm:text-base leading-none">
                Exclusive District Business Partner
              </h1>
              <span className="text-[11px] text-[#627d98] font-mono mt-0.5 block">
                MAHA-AGRI Applicant Command Center
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {profile?.partner_profile_id && (
              <span className="text-xs font-mono bg-blue-50 text-[#0b69a3] px-2.5 py-1 rounded-md border border-blue-200 font-bold hidden md:inline">
                Profile: {profile.partner_profile_id}
              </span>
            )}
            <span className="text-xs font-mono bg-slate-100 text-slate-700 px-2.5 py-1 rounded-md border border-slate-200 hidden sm:inline">
              +91 {mobile ? mobile.slice(-10) : ''}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="text-xs font-semibold text-rose-700 hover:text-rose-900 px-3 py-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── Main Dashboard Body ────────────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">

        {/* Global Feedback Notifications */}
        {actionMsg && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-2xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionMsg}</span>
          </div>
        )}
        {actionErr && (
          <div className="p-3.5 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-2xs">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{actionErr}</span>
          </div>
        )}

        {/* Action Required: Incomplete Partner Profile Alert */}
        {(!profile || !isPartnerProfileComplete(profile)) && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-amber-950 shadow-xs">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
              <div>
                <h3 className="text-sm font-bold">Action Required: Complete Your Partner Master Profile</h3>
                <p className="text-xs text-amber-800 mt-0.5">
                  Your Master Profile (Sub-stages 3A &amp; 3B) must be finalized to advance through district partner evaluation.
                </p>
              </div>
            </div>
            <Link
              to="/district-partner/profile"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102a43] hover:bg-[#243b53] text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0 shadow-xs"
            >
              <span>Complete Profile Now</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}

        {/* ── Section 01: Hero Section & Exactly 4 KPI Cards (Careers Parity) ── */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <h2 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-[#102a43] leading-tight">
                {greeting}, {partnerFirstName}!
              </h2>
              <p className="text-xs sm:text-sm text-[#486581] leading-relaxed">
                Track your district partnership application, schedule online evaluation, and monitor operational onboarding.
              </p>

              {/* Meta Pill Strip */}
              <div className="flex items-center gap-2 pt-1 flex-wrap text-xs">
                {profile?.partner_profile_id && (
                  <div className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-md border border-slate-200 font-mono">
                    <span>Profile ID: {profile.partner_profile_id}</span>
                    <button
                      type="button"
                      onClick={handleCopyProfileId}
                      title="Copy Profile ID"
                      className="text-slate-400 hover:text-slate-700 transition-colors p-0.5 rounded cursor-pointer"
                    >
                      {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}

                <span className="inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded-md border border-emerald-200 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Verified Session (+91 {mobile})
                </span>

                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                  MOCK / NON-PROD MODE
                </span>

                {app && (
                  <span className="inline-flex items-center gap-1.5 bg-blue-50 text-[#0b69a3] px-2.5 py-1 rounded-md border border-blue-200 font-bold font-mono">
                    Ref: {app.application_number}
                  </span>
                )}
              </div>
            </div>

            {/* Hero CTAs */}
            <div className="flex items-center gap-2.5 shrink-0 flex-wrap self-start md:self-center">
              {app ? (
                <button
                  type="button"
                  onClick={() => setSearchParams({ tab: 'overview' })}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs sm:text-sm rounded-xl transition-all shadow-xs cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-emerald-400" />
                  <span>Review Application</span>
                </button>
              ) : (
                <Link
                  to="/district-partner/apply"
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs sm:text-sm rounded-xl transition-all shadow-xs"
                >
                  <span>Start Online Application</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              )}

              <Link
                to="/district-partner/profile"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm rounded-xl transition-colors"
              >
                <UserIcon className="w-4 h-4 text-slate-500" />
                <span>Master Profile</span>
              </Link>
            </div>
          </div>

          {/* 4 Standardized KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <span className="block text-[10px] font-bold text-[#627d98] uppercase tracking-wider">Application Status</span>
              <span className="text-xs sm:text-sm font-extrabold text-[#102a43] truncate block">
                {app ? app.status.replace(/_/g, ' ').toUpperCase() : 'NOT SUBMITTED'}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <span className="block text-[10px] font-bold text-[#627d98] uppercase tracking-wider">Master Profile</span>
              <span className="text-xs sm:text-sm font-extrabold text-emerald-800 truncate block">
                {profile && isPartnerProfileComplete(profile) ? '100% COMPLETE' : 'INCOMPLETE'}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <span className="block text-[10px] font-bold text-[#627d98] uppercase tracking-wider">Target Territory</span>
              <span className="text-xs sm:text-sm font-extrabold text-[#0b69a3] truncate block">
                {app?.preferred_district || profile?.district || 'Maharashtra'}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <span className="block text-[10px] font-bold text-[#627d98] uppercase tracking-wider">Current Pipeline Stage</span>
              <span className="text-xs sm:text-sm font-extrabold text-[#102a43] truncate block">
                Stage {String(workflow.currentStage.order).padStart(2, '0')}: {workflow.currentStage.label}
              </span>
            </div>
          </div>
        </div>

        {/* ── Section 02: 16-Stage Visual Sequential Progression Stepper ──────── */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#102a43]">Sequential 16-Stage Evaluation Pipeline</h3>
              <p className="text-xs text-[#627d98]">
                Applications advance strictly sequentially through administrative screening, meeting, and verification.
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-[#0b69a3] bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200">
              Active Stage: {workflow.currentStage.label}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 overflow-x-auto pb-1">
            {EDBP_STAGES.map((st) => {
              const stageState = workflow.stages.find((s) => s.key === st.key);
              const isCompleted = stageState?.state === 'completed';
              const isCurrent = workflow.currentStage.key === st.key;
              const isLocked = !isCompleted && !isCurrent;

              return (
                <div
                  key={st.key}
                  className={`p-3 rounded-xl border flex flex-col justify-between transition-all ${
                    isCurrent
                      ? 'bg-[#102a43] text-white border-[#102a43] shadow-xs ring-2 ring-[#102a43]/20'
                      : isCompleted
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                      : 'bg-slate-50 text-slate-400 border-slate-200 select-none'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className={`font-mono text-[9px] font-bold ${isCurrent ? 'text-slate-300' : isCompleted ? 'text-emerald-700' : 'text-slate-400'}`}>
                        #{String(st.order).padStart(2, '0')}
                      </span>
                      {isCompleted ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : isCurrent ? (
                        <Clock className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
                      ) : (
                        <Lock className="w-3 h-3 text-slate-300" />
                      )}
                    </div>
                    <div className="font-bold text-[11px] leading-tight line-clamp-2">{st.label}</div>
                  </div>

                  <div className={`text-[9px] font-semibold mt-2 ${isCurrent ? 'text-emerald-300' : isCompleted ? 'text-emerald-700' : 'text-slate-400'}`}>
                    {isCompleted ? 'Completed' : isCurrent ? 'Active Stage' : 'Locked'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Section 03: Tab Controls & Operational Workspaces ───────────────── */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {[
              { id: 'overview', label: 'Application Summary', icon: FileText },
              { id: 'meeting', label: 'Online Meeting', icon: Calendar },
              { id: 'documents', label: 'Document Verification', icon: ShieldCheck },
              { id: 'payment', label: 'Onboarding Payment', icon: CreditCard },
              { id: 'onboarding', label: 'Training & Induction', icon: Award },
            ].map((tab) => {
              const TabIcon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setSearchParams({ tab: tab.id })}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'bg-[#102a43] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900 border border-transparent'
                  }`}
                >
                  <TabIcon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: APPLICATION SUMMARY OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-bold text-[#102a43] text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#0b69a3]" />
                  Submitted Application Record
                </h3>
                {app && (
                  <span className="text-xs font-mono font-bold text-slate-500">
                    Application ID: {app.id}
                  </span>
                )}
              </div>

              {app ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[#627d98] block text-[10px] uppercase font-bold">Applicant / Entity</span>
                      <span className="font-bold text-[#102a43] text-xs uppercase block">{app.entity_type.replace('_', ' ')}</span>
                      <span className="text-[11px] text-slate-500">{app.entity_name || app.full_name}</span>
                    </div>

                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[#627d98] block text-[10px] uppercase font-bold">Target Preferred District</span>
                      <span className="font-bold text-[#0b69a3] text-xs block">{app.preferred_district}</span>
                      <span className="text-[11px] text-slate-500">Resident: {app.taluka}, {app.district}</span>
                    </div>

                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[#627d98] block text-[10px] uppercase font-bold">Proposed Working Capital</span>
                      <span className="font-bold text-[#102a43] text-xs block capitalize">
                        {app.investment_capacity ? app.investment_capacity.replace(/_/g, ' ') : '—'}
                      </span>
                      <span className="text-[11px] text-slate-500">Agri Exp: {app.agri_experience_years} Years</span>
                    </div>

                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[#627d98] block text-[10px] uppercase font-bold">Local Manpower &amp; Vehicles</span>
                      <span className="font-bold text-[#102a43] text-xs block">
                        {app.has_local_manpower ? 'Team Available' : 'No Team'} &bull; {app.has_transport_vehicle ? 'Vehicles Available' : 'No Vehicle'}
                      </span>
                    </div>

                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[#627d98] block text-[10px] uppercase font-bold">Direct Farmer Network Reach</span>
                      <span className="font-bold text-[#102a43] text-xs block capitalize">
                        {app.farmer_network_reach ? app.farmer_network_reach.replace(/_/g, ' ') : '—'} Farmers
                      </span>
                    </div>

                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[#627d98] block text-[10px] uppercase font-bold">Submission Timestamp</span>
                      <span className="font-bold text-[#102a43] text-xs font-mono block">
                        {new Date(app.submitted_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="text-xs font-bold text-[#102a43] block">Proposed District Business Plan</span>
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 p-4 rounded-xl leading-relaxed whitespace-pre-line">
                      {app.business_approach}
                    </p>
                  </div>
                </>
              ) : (
                <div className="text-center py-8 space-y-3">
                  <p className="text-xs text-slate-500">No active application submitted under this mobile session.</p>
                  <Link
                    to="/district-partner/apply"
                    className="inline-flex items-center gap-1.5 px-6 py-2.5 bg-[#102a43] text-white text-xs font-bold rounded-xl hover:bg-[#243b53] transition-colors"
                  >
                    <span>Start Online Application</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: ONLINE MEETING SCHEDULING */}
          {activeTab === 'meeting' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-bold text-[#102a43] text-sm flex items-center gap-2">
                  <Video className="w-4 h-4 text-[#0b69a3]" />
                  Stage 06 &amp; 07: Online Evaluation Meeting
                </h3>
              </div>

              {booking ? (
                <div className="p-5 bg-emerald-50 rounded-xl border border-emerald-200 space-y-3 text-xs">
                  <div className="flex items-center gap-2 text-emerald-950 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    <span>Evaluation Meeting Confirmed</span>
                  </div>
                  <div className="text-emerald-950 space-y-1 font-medium">
                    <p>Date: <strong className="font-bold">{booking.slot?.slot_date || 'Scheduled'}</strong></p>
                    <p>Time: <strong className="font-bold">{booking.slot?.start_time || '11:00 AM'} &ndash; {booking.slot?.end_time || '11:30 AM'}</strong></p>
                    <p>Meeting Method: <strong>{booking.slot?.meeting_platform || 'Online Video Conference (Admin-Arranged)'}</strong></p>
                  </div>
                  <a
                    href={booking.slot?.meeting_link || '#'}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102a43] hover:bg-[#243b53] text-white rounded-xl text-xs font-bold transition-colors shadow-2xs"
                  >
                    <Video className="w-4 h-4 text-emerald-400" />
                    <span>Join Video Conference</span>
                  </a>
                </div>
              ) : app?.status === 'eligible_for_meeting' ? (
                <div className="space-y-4">
                  <p className="text-xs text-[#486581] leading-relaxed">
                    Your application has successfully passed preliminary screening. Please select an available slot for your online leadership evaluation:
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {availableSlots.map((s) => (
                      <label
                        key={s.id}
                        className={`p-3.5 rounded-xl border cursor-pointer text-xs flex items-center justify-between transition-all ${
                          selectedSlotId === s.id
                            ? 'border-[#102a43] bg-blue-50/50 text-[#102a43] font-bold ring-2 ring-[#102a43]/20'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <span className="block font-bold">{s.slot_date}</span>
                          <span className="text-[11px] text-slate-500">{s.start_time} &ndash; {s.end_time}</span>
                        </div>
                        <input
                          type="radio"
                          name="slot_pick"
                          value={s.id}
                          checked={selectedSlotId === s.id}
                          onChange={() => setSelectedSlotId(s.id)}
                          className="text-[#102a43] focus:ring-[#102a43]"
                        />
                      </label>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleBookSlot}
                    disabled={!selectedSlotId}
                    className="px-6 py-2.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs rounded-xl cursor-pointer disabled:opacity-50 transition-colors shadow-xs"
                  >
                    Confirm Meeting Booking
                  </button>
                </div>
              ) : (
                <div className="p-4 bg-slate-50 rounded-xl text-xs text-slate-600 flex items-center gap-2.5 border border-slate-200">
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    Meeting scheduling is locked. It unlocks automatically when State Management approves your application in Stage 05 Screening.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: DOCUMENT VERIFICATION */}
          {activeTab === 'documents' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-bold text-[#102a43] text-sm flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0b69a3]" />
                  Stage 10 &amp; 11: Entity KYC &amp; Commercial Document Verification
                </h3>
              </div>

              {![
                'provisionally_selected', 'documents_pending', 'documents_submitted',
                'under_document_verification', 'correction_required', 'documents_verified',
                'finally_selected', 'official_district_partner'
              ].includes(app?.status || '') ? (
                <div className="p-4 bg-slate-50 rounded-xl text-xs text-slate-600 flex items-center gap-2.5 border border-slate-200">
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    Document upload unlocks strictly after Provisional Selection (Stage 09) approval by Management.
                  </span>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-xs text-[#486581]">
                    Upload verified commercial credentials for <strong className="text-[#102a43]">{app?.entity_type.toUpperCase()}</strong>:
                  </p>

                  <div className="space-y-3">
                    {[
                      { type: 'pan', name: 'PAN Card (Individual / Entity)' },
                      { type: 'business_reg', name: 'Commercial Registration / Udyam Certificate' },
                      { type: 'address_proof', name: 'Registered Office Premises Proof' },
                      { type: 'gst_cert', name: 'GST Certificate (If Applicable)' },
                    ].map((doc) => {
                      const uploaded = docs.find((d) => d.document_type === doc.type);

                      return (
                        <div
                          key={doc.type}
                          className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-4 bg-slate-50/50"
                        >
                          <div>
                            <h4 className="text-xs font-bold text-[#102a43]">{doc.name}</h4>
                            {uploaded ? (
                              <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1 mt-0.5">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {uploaded.verification_status === 'verified'
                                  ? 'Verified by State Management'
                                  : 'Uploaded &bull; Verification in Progress'}
                              </span>
                            ) : (
                              <span className="text-[11px] text-amber-700 font-semibold">Upload Pending</span>
                            )}
                          </div>

                          {!uploaded && (
                            <button
                              type="button"
                              onClick={() => handleSimulateDocumentUpload(doc.type, doc.name)}
                              className="px-3.5 py-1.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload File</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: ONBOARDING PAYMENT */}
          {activeTab === 'payment' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-bold text-[#102a43] text-sm flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#0b69a3]" />
                  Stage 13 &amp; 14: Partner Onboarding Fee
                </h3>
              </div>

              {!['finally_selected', 'payment_pending', 'payment_verified', 'official_district_partner'].includes(app?.status || '') ? (
                <div className="p-4 bg-slate-50 rounded-xl text-xs text-slate-600 flex items-center gap-2.5 border border-slate-200">
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    Onboarding payment unlocks strictly after Final Selection (Stage 12) approval by Management following document verification.
                  </span>
                </div>
              ) : payment?.payment_status === 'verified' ? (
                <div className="p-5 bg-emerald-50 rounded-xl border border-emerald-200 space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-emerald-950 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    <span>Onboarding Payment Verified</span>
                  </div>
                  <p className="text-emerald-950 font-medium">
                    Receipt Ref: <strong className="font-mono">{payment.receipt_number}</strong> &bull; Amount: <strong>₹{payment.amount.toLocaleString('en-IN')}</strong>
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2 text-xs">
                    <div className="flex justify-between font-bold text-[#102a43]">
                      <span>District Starter Kit, ERP License &amp; Induction Training</span>
                      <span>₹25,000.00</span>
                    </div>
                    <p className="text-[11px] text-[#627d98]">
                      Includes official territorial authorization certificate, enterprise ERP portal login, marketing collaterals, and induction training.
                    </p>
                  </div>

                  {!payment ? (
                    <button
                      type="button"
                      onClick={handleInitiatePayment}
                      className="px-6 py-2.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-xs"
                    >
                      Initiate Razorpay Payment
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleVerifyPayment}
                      className="px-6 py-2.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs rounded-xl cursor-pointer flex items-center gap-2 transition-colors shadow-xs"
                    >
                      <CreditCard className="w-4 h-4 text-emerald-400" />
                      <span>Complete Razorpay Verification</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: ONBOARDING & TRAINING */}
          {activeTab === 'onboarding' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-bold text-[#102a43] text-sm flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#0b69a3]" />
                  Stage 15 &amp; 16: Operational Induction &amp; Official Activation
                </h3>
              </div>

              {tasks.length === 0 ? (
                <div className="p-4 bg-slate-50 rounded-xl text-xs text-slate-600 flex items-center gap-2.5 border border-slate-200">
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    Onboarding checklist unlocks strictly after verified payment and final onboarding authorization.
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  {tasks.map((t) => (
                    <div
                      key={t.id}
                      className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/50"
                    >
                      <div>
                        <h4 className="text-xs font-bold text-[#102a43]">{t.title}</h4>
                        <span className="text-[11px] text-slate-500">
                          Status: <strong className="capitalize">{t.status}</strong>
                        </span>
                      </div>
                      {t.status === 'verified' ? (
                        <span className="text-xs text-emerald-700 font-bold flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4" /> Completed
                        </span>
                      ) : (
                        <span className="text-xs text-amber-700 font-medium">Under Review</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>

      </div>
    </div>
  );
}
