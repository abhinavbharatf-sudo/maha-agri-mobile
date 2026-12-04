import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  CheckCircle2,
  ShieldCheck,
  Award,
  ArrowRight,
  TrendingUp,
  MapPin,
  Calendar,
  FileText,
  CreditCard,
  Users,
  AlertCircle,
  AlertTriangle,
  Briefcase,
  Compass,
  Check,
  Lock,
  Layers,
  Sprout
} from 'lucide-react';
import { EDBP_STAGES } from '../workflowEngine';

export default function PartnerInfoPage() {
  const navigate = useNavigate();
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAgreeAndContinue = () => {
    if (!agreed) {
      setError('Please acknowledge and accept the partnership guidelines to continue.');
      return;
    }
    // Record preliminary acceptance in session storage for the OTP screen
    sessionStorage.setItem('edbp_info_accepted', 'true');
    sessionStorage.setItem('edbp_info_accepted_at', new Date().toISOString());
    sessionStorage.setItem('edbp_info_version', 'v1.0-20261129');
    navigate('/district-partner/auth');
  };

  return (
    <div className="min-h-screen bg-[#f0f4f8] text-slate-900 pb-20 font-sans">
      {/* ── Enterprise Hero Header (Careers Design Parity) ─────────────────────── */}
      <div className="bg-[#102a43] text-white border-b border-[#243b53] py-14 px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl mx-auto space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-bold tracking-wide uppercase">
              <Building2 className="w-3.5 h-3.5" />
              Abhinav Bharat Foundation • MAHA-AGRI Digital Operations
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-700/60 border border-slate-600 text-slate-300 text-xs font-mono">
              District Business Partner Program
            </span>
          </div>

          <h1 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight text-white">
            Exclusive District Business Partner
          </h1>

          <p className="text-sm sm:text-base text-slate-300 max-w-3xl leading-relaxed">
            Partner with MAHA-AGRI to establish, lead, and scale sustainable agricultural digital operations, rural enterprise networks, precision soil diagnostics, and farmer service centers across Maharashtra.
          </p>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-slate-800">
            <div className="p-3 bg-white/5 rounded-xl border border-white/10">
              <span className="block text-[11px] text-slate-400 font-semibold uppercase tracking-wider">Territory Scope</span>
              <span className="text-sm sm:text-base font-bold text-white">36 Districts (MH)</span>
            </div>
            <div className="p-3 bg-white/5 rounded-xl border border-white/10">
              <span className="block text-[11px] text-slate-400 font-semibold uppercase tracking-wider">District Evaluation</span>
              <span className="text-sm sm:text-base font-bold text-white">Merit-Based Screening</span>
            </div>
            <div className="p-3 bg-white/5 rounded-xl border border-white/10">
              <span className="block text-[11px] text-slate-400 font-semibold uppercase tracking-wider">Selection Process</span>
              <span className="text-sm sm:text-base font-bold text-white">16-Stage Audited</span>
            </div>
            <div className="p-3 bg-white/5 rounded-xl border border-white/10">
              <span className="block text-[11px] text-slate-400 font-semibold uppercase tracking-wider">Application Fee</span>
              <span className="text-sm sm:text-base font-bold text-emerald-400">₹0 (Free Initial Application)</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Content Container ──────────────────────────────────────────────── */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 -mt-6 space-y-6">

        {/* Section 1: Partnership Opportunity Overview */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-4">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold">
              <Award className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#102a43]">1. The Exclusive District Business Partner Opportunity</h2>
              <p className="text-xs text-[#627d98]">Commercial leadership and district-level operational authority</p>
            </div>
          </div>

          <p className="text-sm text-slate-700 leading-relaxed">
            An <strong>Exclusive District Business Partner (EDBP)</strong> serves as the official administrative, operational, and commercial catalyst for MAHA-AGRI digital agriculture initiatives in their assigned district. Partners lead local field teams, coordinate diagnostic infrastructure, and build grassroots agribusiness channels under institutional standards.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
              <div className="flex items-center gap-2 text-[#102a43] font-bold text-xs sm:text-sm">
                <Compass className="w-4 h-4 text-[#0b69a3]" />
                <span>Territorial Allocation</span>
              </div>
              <p className="text-xs text-[#486581] leading-normal">
                Management allocates dedicated operational territory upon formal selection to support market development and field operations.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
              <div className="flex items-center gap-2 text-[#102a43] font-bold text-xs sm:text-sm">
                <TrendingUp className="w-4 h-4 text-[#0b69a3]" />
                <span>Operational Margins</span>
              </div>
              <p className="text-xs text-[#486581] leading-normal">
                Institutional revenue share across soil diagnostic testing, drone service operations, and farmer linkage programs.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
              <div className="flex items-center gap-2 text-[#102a43] font-bold text-xs sm:text-sm">
                <Users className="w-4 h-4 text-[#0b69a3]" />
                <span>Field Force Leadership</span>
              </div>
              <p className="text-xs text-[#486581] leading-normal">
                Oversee village-level coordinators (Maha-Agridoot), farmer camps, and local agro-dealer distribution networks.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
              <div className="flex items-center gap-2 text-[#102a43] font-bold text-xs sm:text-sm">
                <Building2 className="w-4 h-4 text-[#0b69a3]" />
                <span>Enterprise Platform Access</span>
              </div>
              <p className="text-xs text-[#486581] leading-normal">
                Official credentials, ERP dashboard, district marketing collaterals, and structured management training.
              </p>
            </div>
          </div>
        </div>

        {/* Section 2: Platform Digital Operations */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-4">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold">
              <Layers className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#102a43]">2. MAHA-AGRI Operational Ecosystem</h2>
              <p className="text-xs text-[#627d98]">Integrated digital and physical services deployed across the district</p>
            </div>
          </div>

          <p className="text-sm text-slate-700 leading-relaxed">
            MAHA-AGRI connects technological innovation with grassroots farming communities through three core operational pillars:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs">
                01
              </div>
              <h3 className="text-sm font-bold text-[#102a43]">Precision Soil Diagnostics</h3>
              <p className="text-xs text-[#486581] leading-relaxed">
                Collection of soil samples, automated lab processing, GIS mapping, and digital soil health card issuance for targeted fertilization.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
              <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-800 flex items-center justify-center font-bold text-xs">
                02
              </div>
              <h3 className="text-sm font-bold text-[#102a43]">Drone Spraying &amp; Surveying Fleet</h3>
              <p className="text-xs text-[#486581] leading-relaxed">
                DGCA-compliant drone spraying services for crop protection, reducing water usage by up to 90% and input wastage by up to 30%.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
              <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center font-bold text-xs">
                03
              </div>
              <h3 className="text-sm font-bold text-[#102a43]">Rural Entrepreneurship Networks</h3>
              <p className="text-xs text-[#486581] leading-relaxed">
                Training and empowering local village women and youth (Mee Swayamsevika &amp; EDP cohorts) to act as community agricultural catalysts.
              </p>
            </div>
          </div>
        </div>

        {/* Section 3: Partner Capacity & Investment Expectations */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-4">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold">
              <Briefcase className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#102a43]">3. Infrastructure, Capital &amp; Operational Expectations</h2>
              <p className="text-xs text-[#627d98]">Requirements for prospective district business leaders</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs sm:text-sm text-slate-700">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
              <h4 className="font-bold text-[#102a43] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Physical Infrastructure
              </h4>
              <p className="text-xs text-[#486581] leading-relaxed">
                Ability to establish or designate a commercial office or coordination hub in the preferred district for meetings, sample handling, and staff operations.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
              <h4 className="font-bold text-[#102a43] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Working Capital Readiness
              </h4>
              <p className="text-xs text-[#486581] leading-relaxed">
                Adequate working capital capacity (typically ₹10 Lakhs to ₹50 Lakhs depending on district size) to manage regional logistical cycles and team deployment.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
              <h4 className="font-bold text-[#102a43] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Transportation &amp; Field Logistics
              </h4>
              <p className="text-xs text-[#486581] leading-relaxed">
                Mobility support or transport vehicles for field coordinators to visit remote villages, Farmer Producer Organizations (FPOs), and demonstration plots.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
              <h4 className="font-bold text-[#102a43] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Commercial Entity Registration
              </h4>
              <p className="text-xs text-[#486581] leading-relaxed">
                Applications are open to Individuals, Proprietorships, Partnerships, LLPs, and Pvt Ltd Companies with clean regulatory standing and valid tax credentials.
              </p>
            </div>
          </div>
        </div>

        {/* Section 4: 16-Stage Audited Selection Workflow */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-4">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold">
              <Calendar className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#102a43]">4. Structured 16-Stage Selection &amp; Onboarding Pipeline</h2>
              <p className="text-xs text-[#627d98]">Transparent, multi-tier evaluation ensures institutional governance and fair selection</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
            {EDBP_STAGES.map((st) => (
              <div
                key={st.key}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between hover:border-[#102a43] transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-mono font-bold text-[#0b69a3] bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                      Stage {String(st.order).padStart(2, '0')} of 16
                    </span>
                  </div>
                  <h4 className="font-bold text-[#102a43] text-xs sm:text-sm">{st.label}</h4>
                  <p className="text-[11px] text-[#486581] mt-1 leading-normal">{st.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Section 5: Statutory Governance Disclaimers */}
        <div className="bg-amber-50/90 rounded-2xl border border-amber-200 p-6 sm:p-7 shadow-xs space-y-3">
          <div className="flex items-center gap-2.5 text-amber-950 font-bold text-sm sm:text-base">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
            <h3>Important Governance Notice &amp; Legal Disclaimers</h3>
          </div>
          <ul className="space-y-2 text-xs sm:text-sm text-amber-950 list-disc list-inside leading-relaxed">
            <li>
              <strong>Zero Initial Application Fee:</strong> Submitting this online application is 100% free. No payment of any kind is collected during registration, screening, or interview booking.
            </li>
            <li>
              <strong>Non-Government Status:</strong> MAHA-AGRI Digital Operations is an enterprise digital initiative operated by Abhinav Bharat Foundation. It does not claim Government of Maharashtra endorsement, official state department status, or government seals.
            </li>
            <li>
              <strong>Not a Franchise Sale:</strong> This application constitutes an expression of commercial interest and partner evaluation, not a commercial franchise sale or automated business opportunity.
            </li>
            <li>
              <strong>No Guarantee of Selection:</strong> Application submission does not guarantee selection, territory reservation, or appointment. All applicants are evaluated through administrative and interview screening.
            </li>
            <li>
              <strong>Provisional Selection is Not an Appointment:</strong> Provisional selection only authorizes the candidate to proceed to document verification. Official Partner status is conferred strictly after full compliance, advocate review, and formal agreement signing.
            </li>
            <li>
              <strong>No Guaranteed Financial Returns:</strong> The platform does not promise or guarantee fixed returns, assured income, or guaranteed transaction volumes. Commercial success depends on local execution and market development.
            </li>
            <li>
              <strong>Controlled Onboarding Protocol:</strong> The approved partner onboarding and training fee is collected strictly via official payment integration after Final Selection and document approval.
            </li>
          </ul>
        </div>

        {/* Section 6: Mandatory Candidate Acceptance & Agreement */}
        <div className="bg-white rounded-2xl border-2 border-[#102a43] p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
            <ShieldCheck className="w-6 h-6 text-[#102a43] shrink-0" />
            <div>
              <h3 className="text-base sm:text-lg font-bold text-[#102a43]">Candidate Agreement &amp; Acknowledgement</h3>
              <p className="text-xs text-[#627d98]">Mandatory verification requirement before proceeding to mobile authentication</p>
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer p-4 rounded-xl bg-slate-50 border border-slate-200 hover:bg-slate-100/60 transition-colors">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked);
                if (e.target.checked) setError(null);
              }}
              className="w-5 h-5 rounded text-[#102a43] border-slate-300 focus:ring-[#102a43] mt-0.5 cursor-pointer shrink-0"
            />
            <span className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium">
              I have read, understood, and accept the MAHA-AGRI Exclusive District Business Partner guidelines, operational expectations, selection pipeline, and governance disclaimers. I confirm that all information submitted during this process will be true, authentic, and verifiable upon request.
            </span>
          </label>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
            <span className="text-xs text-slate-500 font-mono">
              Version v1.0-20261129 • Non-transferable Verification
            </span>
            <button
              type="button"
              onClick={handleAgreeAndContinue}
              className={`w-full sm:w-auto px-8 py-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-sm ${
                agreed
                  ? 'bg-[#102a43] hover:bg-[#243b53] text-white cursor-pointer active:scale-[0.98]'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <span>I Agree &amp; Continue</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
