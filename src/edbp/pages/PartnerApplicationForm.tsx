import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Building2,
  User as UserIcon,
  Briefcase,
  MapPin,
  TrendingUp,
  Users,
  FileText,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Save,
  AlertCircle,
  ShieldCheck,
  Check,
  LayoutDashboard,
  RefreshCw,
  Lock,
  Edit3,
  Loader2
} from 'lucide-react';
import { MAHARASHTRA_DISTRICTS, DISTRICT_TALUKA_MAP } from '../../data/maharashtraGeography';
import { submitPartnerApplication, getMyPartnerProfile } from '../api';
import type { EdbpEntityType, EdbpPartnerProfile } from '../types';
import { isPartnerProfileComplete } from '../workflowEngine';

export interface FormSectionDef {
  num: number;
  label: string;
  shortLabel: string;
  shortDescription: string;
}

const FORM_SECTIONS: FormSectionDef[] = [
  { num: 1, label: 'Personal Details', shortLabel: 'Personal', shortDescription: 'Contact & Residential Info' },
  { num: 2, label: 'Legal Entity', shortLabel: 'Entity', shortDescription: 'Commercial Structure' },
  { num: 3, label: 'Business Profile', shortLabel: 'Business', shortDescription: 'Experience & Team Size' },
  { num: 4, label: 'Target District', shortLabel: 'District', shortDescription: 'Territory Preference' },
  { num: 5, label: 'Financial Capacity', shortLabel: 'Capacity', shortDescription: 'Working Capital & Assets' },
  { num: 6, label: 'Agri Network', shortLabel: 'Network', shortDescription: 'Farmer Reach & Linkages' },
  { num: 7, label: 'Business Proposal', shortLabel: 'Proposal', shortDescription: 'District Execution Plan' },
  { num: 8, label: 'Declaration & Submit', shortLabel: 'Submit', shortDescription: 'Review & Affirmation' },
];

export default function PartnerApplicationForm() {
  const navigate = useNavigate();
  const [currentSection, setCurrentSection] = useState(1);
  const [loading, setLoading] = useState(false);
  const [draftSaveStatus, setDraftSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [partnerProfile, setPartnerProfile] = useState<EdbpPartnerProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);

  // Form State across all 8 sections
  // Starts with clean empty fields to prevent false positive validation counts
  const [formData, setFormData] = useState({
    // Section 1: Personal
    full_name: '',
    email: '',
    residential_address: '',
    mobile: '',

    // Section 2: Entity Type
    entity_type: '' as EdbpEntityType | '',
    entity_name: '',
    registration_number: '',

    // Section 3: Business Profile
    has_existing_business: false,
    business_experience_years: '' as number | '',
    nature_of_business: '',
    business_registration_status: '',
    existing_staff_count: '' as number | '',
    has_office_infrastructure: false,
    office_details: '',

    // Section 4: Location
    state: 'Maharashtra',
    district: '',
    taluka: '',
    preferred_district: '',

    // Section 5: Financial Capacity
    investment_capacity: '',
    has_local_manpower: false,
    has_transport_vehicle: false,
    has_dedicated_office: false,
    has_it_infrastructure: false,
    vehicle_details: '',
    operational_infrastructure_notes: '',

    // Section 6: Agri Network
    agri_experience_years: '' as number | '',
    farmer_network_reach: '',
    has_fpo_cooperative_network: false,
    fpo_network_details: '',
    has_govt_scheme_experience: false,
    govt_scheme_details: '',
    ngo_rural_dev_experience: '',

    // Section 7: District Business Plan
    business_approach: '',
    market_development_strategy: '',
    farmer_outreach_strategy: '',
    twelve_month_goals: '',

    // Section 8: Declaration
    declaration_accepted: false,
  });

  useEffect(() => {
    const mobile = localStorage.getItem('edbp_verified_mobile') || sessionStorage.getItem('edbp_verified_phone');
    if (!mobile) {
      navigate('/district-partner/auth');
      return;
    }
    setFormData((prev) => ({ ...prev, mobile }));

    async function hydrateProfileAndDraft() {
      setProfileLoading(true);
      try {
        const { data: profile } = await getMyPartnerProfile();
        if (profile) {
          setPartnerProfile(profile);
          setFormData((prev) => ({
            ...prev,
            full_name: profile.full_name || prev.full_name,
            email: profile.email || prev.email,
            mobile: profile.mobile || prev.mobile,
            residential_address: profile.address_line1 || prev.residential_address,
            entity_type: (profile.entity_type as EdbpEntityType) || prev.entity_type,
            entity_name: profile.entity_name || prev.entity_name,
            registration_number: profile.registration_number || prev.registration_number,
            has_existing_business: profile.has_existing_business ?? prev.has_existing_business,
            business_experience_years: profile.business_experience_years ?? prev.business_experience_years,
            nature_of_business: profile.nature_of_business || prev.nature_of_business,
            existing_staff_count: profile.existing_staff_count ?? prev.existing_staff_count,
            has_office_infrastructure: profile.has_office_infrastructure ?? prev.has_office_infrastructure,
            office_details: profile.office_details || prev.office_details,
            district: profile.district || prev.district,
            taluka: profile.taluka || prev.taluka,
            preferred_district: prev.preferred_district || profile.district || '',
          }));
        }
      } catch (err) {
        console.warn('[PartnerApplicationForm] profile hydration error:', err);
      } finally {
        setProfileLoading(false);
      }

      // Load any saved draft
      const saved = localStorage.getItem(`edbp_draft_${mobile}`);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          setFormData((prev) => ({ ...prev, ...parsed }));
          setDraftSavedAt(new Date().toISOString());
        } catch (e) {
          // ignore
        }
      }
    }

    hydrateProfileAndDraft();
  }, [navigate]);

  const handleChange = (field: string, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleSaveDraft = () => {
    if (formData.mobile) {
      setDraftSaveStatus('saving');
      try {
        localStorage.setItem(`edbp_draft_${formData.mobile}`, JSON.stringify(formData));
        const now = new Date().toISOString();
        setDraftSavedAt(now);
        setDraftSaveStatus('saved');
        setTimeout(() => setDraftSaveStatus('idle'), 3000);
      } catch (e) {
        setDraftSaveStatus('error');
      }
    }
  };

  // Section completion evaluation logic (evidence-based validation: genuine required fields)
  const isSectionValid = (sectionNum: number): boolean => {
    switch (sectionNum) {
      case 1:
        return Boolean(formData.full_name?.trim() && formData.email?.trim() && formData.residential_address?.trim() && formData.mobile?.trim());
      case 2:
        return Boolean(formData.entity_type && (formData.entity_type === 'individual' || formData.entity_name?.trim()));
      case 3:
        return Boolean(formData.nature_of_business?.trim() || (typeof formData.business_experience_years === 'number' && formData.business_experience_years > 0));
      case 4:
        return Boolean(formData.district?.trim() && formData.taluka?.trim() && formData.preferred_district?.trim());
      case 5:
        return Boolean(formData.investment_capacity?.trim());
      case 6:
        return Boolean(formData.farmer_network_reach?.trim());
      case 7:
        return Boolean(formData.business_approach?.trim() && formData.twelve_month_goals?.trim());
      case 8:
        return Boolean(formData.declaration_accepted);
      default:
        return false;
    }
  };

  const completedSectionsCount = useMemo(() => {
    return [1, 2, 3, 4, 5, 6, 7, 8].filter(isSectionValid).length;
  }, [formData]);

  const percentComplete = Math.round((completedSectionsCount / 8) * 100);

  const handleNextSection = () => {
    setError(null);
    // Section-wise validation
    if (currentSection === 1) {
      if (!formData.full_name.trim() || !formData.email.trim() || !formData.residential_address.trim()) {
        setError('Please complete all required personal details (Full Name, Email, and Address).');
        return;
      }
    } else if (currentSection === 2) {
      if (!formData.entity_type) {
        setError('Please select an applicant legal entity type.');
        return;
      }
      if (formData.entity_type !== 'individual' && !formData.entity_name.trim()) {
        setError('Please enter the registered entity or business firm name.');
        return;
      }
    } else if (currentSection === 4) {
      if (!formData.district.trim() || !formData.taluka.trim() || !formData.preferred_district.trim()) {
        setError('Please select your resident district, taluka, and target preferred district.');
        return;
      }
    } else if (currentSection === 5) {
      if (!formData.investment_capacity.trim()) {
        setError('Please select your proposed working capital and operational scale.');
        return;
      }
    } else if (currentSection === 6) {
      if (!formData.farmer_network_reach.trim()) {
        setError('Please select your estimated direct farmer community reach.');
        return;
      }
    } else if (currentSection === 7) {
      if (!formData.business_approach.trim() || !formData.twelve_month_goals.trim()) {
        setError('Please outline your proposed district execution approach and 12-month goals.');
        return;
      }
    }
    setCurrentSection((prev) => Math.min(prev + 1, 8));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Gating check: ensure Partner Profile is complete before submission
    if (!partnerProfile || !isPartnerProfileComplete(partnerProfile)) {
      setError('Your Master Partner Profile (Sub-stages 3A & 3B) must be complete before submitting your application.');
      return;
    }

    if (!formData.declaration_accepted) {
      setError('Please accept the accuracy declaration and legal undertaking before submitting.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        ...formData,
        partner_profile_id: partnerProfile?.id,
        profile_snapshot: partnerProfile || undefined,
      };

      const { data, error: submitErr } = await submitPartnerApplication(payload as any);
      if (submitErr || !data) {
        throw new Error(submitErr?.message || 'Application submission failed.');
      }

      // Clear draft and store application ID
      localStorage.removeItem(`edbp_draft_${formData.mobile}`);
      localStorage.setItem('edbp_application_id', data.id);
      navigate('/district-partner/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Failed to submit application. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  const getFieldClass = (hasError = false, isReadOnly = false) =>
    `w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all focus:outline-none ${
      isReadOnly
        ? 'bg-slate-100 text-slate-700 border border-slate-300 cursor-not-allowed select-none'
        : hasError
        ? 'border-2 border-red-500 bg-red-50/40 text-red-950 focus:ring-2 focus:ring-red-500/20'
        : 'border border-slate-300 bg-white text-[#102a43] focus:ring-2 focus:ring-[#102a43]/20 focus:border-[#102a43]'
    }`;

  const availableTalukas = formData.district ? DISTRICT_TALUKA_MAP[formData.district] || [] : [];

  return (
    <div className="min-h-screen bg-[#f0f4f8] py-8 px-4 sm:px-6 text-slate-900 font-sans">
      <div className="max-w-4xl mx-auto space-y-6">

        {/* ── Top Header Card (Exact Careers CandidateApplyWizard Parity) ────── */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-4 pb-4 border-b border-slate-100">
            {/* Left: Title & Stage Subtitle */}
            <div className="space-y-0.5 min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-[#102a43] leading-tight tracking-tight">
                Exclusive District Business Partner Application
              </h1>
              <p className="text-xs sm:text-sm font-bold text-[#0b69a3] uppercase tracking-wider">
                Stage 03 &bull; Sub-stage 3C — District Partnership Selection
              </p>
            </div>

            {/* Right: Actions */}
            <div className="flex items-center gap-2.5 flex-wrap">
              {draftSaveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
                  <Loader2 className="w-3 h-3 animate-spin text-slate-500" />
                  Saving draft...
                </span>
              )}
              {draftSaveStatus === 'saved' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  Draft saved {draftSavedAt ? `(${new Date(draftSavedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })})` : ''}
                </span>
              )}

              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={draftSaveStatus === 'saving'}
                className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer shadow-2xs"
                title="Save current progress"
              >
                <Save className="w-3.5 h-3.5 text-slate-500" />
                <span>Save Draft</span>
              </button>

              <Link
                to="/district-partner/dashboard"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[#102a43] rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                title="Return to applicant dashboard"
              >
                <LayoutDashboard className="w-3.5 h-3.5 text-[#0b69a3]" />
                <span>Dashboard</span>
              </Link>

              {/* Applicant Identity Badge (Careers Style) */}
              <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-100 text-[#102a43] rounded-lg text-xs font-semibold border border-slate-200">
                <div className="w-6 h-6 rounded-full bg-[#102a43] text-white flex items-center justify-center font-bold text-[11px] shrink-0">
                  {formData.full_name ? formData.full_name.trim().charAt(0).toUpperCase() : 'P'}
                </div>
                <span className="font-mono text-slate-700">
                  {formData.mobile ? `+91 ${formData.mobile.slice(-10)}` : 'Demo Session'}
                </span>
                <span className="text-[10px] font-bold uppercase text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                  Mock Session
                </span>
              </div>
            </div>
          </div>

          {/* Progress Indicator Counter (Careers Standard) */}
          <div className="pt-4 pb-1">
            <div className="flex items-center justify-between text-xs font-semibold text-[#102a43] mb-1.5">
              <span>
                Section {currentSection} of 8:{' '}
                <span className="font-bold text-[#0b69a3]">{FORM_SECTIONS[currentSection - 1]?.label}</span>
              </span>
              <span className="text-slate-500 font-mono font-bold">
                {percentComplete}% Completed &bull; {completedSectionsCount} of 8 Sections Validated
              </span>
            </div>

            {/* Continuous Visual Progress Bar */}
            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0b69a3] transition-all duration-300 rounded-full"
                style={{ width: `${percentComplete}%` }}
              />
            </div>
          </div>

          {/* Stepper Progress Bar (Careers Responsive Grid: 4 columns x 2 rows on desktop) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-4">
            {FORM_SECTIONS.map((sec) => {
              const isCurrent = sec.num === currentSection;
              const isValid = isSectionValid(sec.num);
              const isPast = sec.num < currentSection;

              return (
                <button
                  key={sec.num}
                  type="button"
                  onClick={() => {
                    // Only allow navigating back or to current, or to previously completed valid sections
                    if (isPast || isValid) {
                      setCurrentSection(sec.num);
                    }
                  }}
                  disabled={!isPast && !isValid && !isCurrent}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    isCurrent
                      ? 'bg-[#102a43] text-white border-[#102a43] shadow-xs'
                      : isValid
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200 cursor-pointer hover:bg-emerald-100/60'
                      : 'bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed select-none'
                  }`}
                  title={isValid ? `Return to ${sec.label}` : isCurrent ? sec.label : 'Complete previous sections first'}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                        isCurrent
                          ? 'bg-white text-[#102a43]'
                          : isValid
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {isValid ? <CheckCircle2 className="w-3.5 h-3.5" /> : sec.num}
                    </span>
                    <span className="text-[11px] font-bold truncate hidden sm:inline">{sec.label}</span>
                    <span className="text-[11px] font-bold truncate sm:hidden">{sec.shortLabel}</span>
                  </div>
                  <p className={`text-[10px] truncate ${
                    isCurrent ? 'text-slate-200' : isValid ? 'text-emerald-700' : 'text-slate-400'
                  }`}>
                    {sec.shortDescription}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Global Error Alert Banner */}
        {error && (
          <div className="p-3.5 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-2xs">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* ── Active Form Section Body Card (Careers Standard) ────────────────── */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs">
          <form onSubmit={handleSubmit} noValidate className="space-y-6">

            {/* ── SECTION 1: PERSONAL INFORMATION ─────────────────────────────── */}
            {currentSection === 1 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <UserIcon className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 1: Personal Details &amp; Contact</h2>
                    <p className="text-xs text-[#627d98]">Applicant contact and residential location details</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Full Legal Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={formData.full_name}
                      onChange={(e) => handleChange('full_name', e.target.value)}
                      placeholder="Enter full legal name"
                      className={getFieldClass()}
                      required
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Must match Master Profile records</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Email Address <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      value={formData.email}
                      onChange={(e) => handleChange('email', e.target.value)}
                      placeholder="name@example.com"
                      className={getFieldClass()}
                      required
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Official correspondence email</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Verified Mobile Number <span className="text-emerald-600 font-bold">(Verified Session)</span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={`+91 ${formData.mobile ? formData.mobile.slice(-10) : ''}`}
                        disabled
                        className={getFieldClass(false, true)}
                      />
                      <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-emerald-600">
                        <Lock className="w-3.5 h-3.5 text-slate-400" />
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-[11px] text-[#627d98] mt-1.5">Bound to active WhatsApp session</p>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Residential Address <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={2}
                      value={formData.residential_address}
                      onChange={(e) => handleChange('residential_address', e.target.value)}
                      placeholder="Complete residential address with locality and PIN code"
                      className={getFieldClass()}
                      required
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Used for official correspondence</p>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION 2: APPLICANT / LEGAL ENTITY TYPE ─────────────────────── */}
            {currentSection === 2 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <Building2 className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 2: Legal Entity Structure</h2>
                    <p className="text-xs text-[#627d98]">Select the contracted legal entity structure for district operations</p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-2.5">
                    Select Legal Entity Type <span className="text-red-500">*</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {[
                      { id: 'individual', label: 'Individual', desc: 'Sole individual applicant' },
                      { id: 'proprietorship', label: 'Sole Proprietorship', desc: 'Registered commercial firm' },
                      { id: 'partnership', label: 'Partnership Firm', desc: 'Registered partnership deed' },
                      { id: 'llp', label: 'LLP', desc: 'Limited Liability Partnership' },
                      { id: 'pvt_ltd', label: 'Pvt Ltd Company', desc: 'Incorporated under MCA' },
                      { id: 'other', label: 'Other Lawful Entity', desc: 'Cooperative / FPO / Trust / Society' },
                    ].map((ent) => {
                      const isSelected = formData.entity_type === ent.id;
                      return (
                        <div
                          key={ent.id}
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={0}
                          onClick={() => handleChange('entity_type', ent.id)}
                          onKeyDown={(e) => {
                            if (e.key === ' ' || e.key === 'Enter') {
                              e.preventDefault();
                              handleChange('entity_type', ent.id);
                            }
                          }}
                          className={`p-3.5 rounded-xl border cursor-pointer transition-all flex flex-col justify-between select-none ${
                            isSelected
                              ? 'border-[#102a43] bg-slate-50 ring-2 ring-[#102a43]/20 shadow-xs'
                              : 'border-slate-200 hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-xs font-bold text-[#102a43]">{ent.label}</span>
                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                              isSelected ? 'border-[#102a43] bg-[#102a43]' : 'border-slate-300'
                            }`}>
                              {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                          </div>
                          <p className="text-[10px] text-[#627d98]">{ent.desc}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {formData.entity_type && formData.entity_type !== 'individual' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2">
                    <div>
                      <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                        Registered Entity / Firm Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={formData.entity_name}
                        onChange={(e) => handleChange('entity_name', e.target.value)}
                        placeholder="e.g. Maharashtra Agro Enterprises Pvt Ltd"
                        className={getFieldClass()}
                        required
                      />
                      <p className="text-[11px] text-[#627d98] mt-1.5">Exact legal or trade name registered with authorities</p>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                        Registration / CIN / Udyam Number
                      </label>
                      <input
                        type="text"
                        value={formData.registration_number}
                        onChange={(e) => handleChange('registration_number', e.target.value)}
                        placeholder="e.g. UDYAM-MH-XX-XXXXXXX"
                        className={`${getFieldClass()} font-mono`}
                      />
                      <p className="text-[11px] text-[#627d98] mt-1.5">Verified during Stage 10 document upload</p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── SECTION 3: BUSINESS PROFILE ─────────────────────────────────── */}
            {currentSection === 3 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <Briefcase className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 3: Existing Business Profile</h2>
                    <p className="text-xs text-[#627d98]">Overview of commercial operations, staff strength, and facilities</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Commercial Experience (Years)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={formData.business_experience_years === '' ? '' : formData.business_experience_years}
                      onChange={(e) => handleChange('business_experience_years', e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                      placeholder="0"
                      className={getFieldClass()}
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Total years in commercial management or enterprise leadership</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Current Staff Strength
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={formData.existing_staff_count === '' ? '' : formData.existing_staff_count}
                      onChange={(e) => handleChange('existing_staff_count', e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                      placeholder="0"
                      className={getFieldClass()}
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Number of team members currently employed</p>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Nature of Current Commercial Activity
                    </label>
                    <input
                      type="text"
                      value={formData.nature_of_business}
                      onChange={(e) => handleChange('nature_of_business', e.target.value)}
                      placeholder="e.g. Agri-inputs distribution, farm machinery, warehousing, rural trade, logistics"
                      className={getFieldClass()}
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Summarize existing commercial activities and field presence</p>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION 4: LOCATION & PREFERRED DISTRICT ─────────────────────── */}
            {currentSection === 4 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <MapPin className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 4: Location &amp; Target District Preference</h2>
                    <p className="text-xs text-[#627d98]">Residential base vs preferred partnership territory allocation</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Operating State
                    </label>
                    <input
                      type="text"
                      value="Maharashtra"
                      disabled
                      className={getFieldClass(false, true)}
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Jurisdiction of this digital partnership program</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Your Resident District <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={formData.district}
                      onChange={(e) => {
                        const dist = e.target.value;
                        handleChange('district', dist);
                        handleChange('taluka', '');
                      }}
                      className={getFieldClass()}
                    >
                      <option value="">Select District</option>
                      {MAHARASHTRA_DISTRICTS.map((dist) => (
                        <option key={dist} value={dist}>{dist}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-[#627d98] mt-1.5">Primary district of residence or headquarters</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Resident Taluka <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={formData.taluka}
                      onChange={(e) => handleChange('taluka', e.target.value)}
                      className={getFieldClass()}
                      required
                    >
                      <option value="">Select Taluka</option>
                      {availableTalukas.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-[#627d98] mt-1.5">Local administrative taluka</p>
                  </div>

                  <div className="sm:col-span-2 p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-2">
                    <label className="block text-xs font-bold text-[#102a43] uppercase tracking-wider">
                      Preferred Partnership District (Target Territory) <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={formData.preferred_district}
                      onChange={(e) => handleChange('preferred_district', e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#102a43] bg-white font-bold text-sm text-[#102a43] outline-none focus:ring-2 focus:ring-[#102a43]/20"
                    >
                      <option value="">Select Target District</option>
                      {MAHARASHTRA_DISTRICTS.map((dist) => (
                        <option key={dist} value={dist}>{dist}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-[#486581] leading-relaxed">
                      District allocation is finalized during formal evaluation based on district operational readiness. Initial application does not guarantee territory appointment.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION 5: FINANCIAL & INFRASTRUCTURE CAPACITY ───────────────── */}
            {currentSection === 5 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <TrendingUp className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 5: Financial &amp; Infrastructure Capacity</h2>
                    <p className="text-xs text-[#627d98]">Logistical readiness, capital availability, and field capability</p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-2.5">
                    Proposed Working Capital &amp; Operational Scale <span className="text-red-500">*</span>
                  </label>
                  {/* Strict Neutral presentation without any 'recommended' flags */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {[
                      { id: 'under_5_lakhs', label: 'Under ₹5 Lakhs', desc: 'Initial phase working capital' },
                      { id: '5-10_lakhs', label: '₹5 Lakhs – ₹10 Lakhs', desc: 'Standard initial scale' },
                      { id: '10-25_lakhs', label: '₹10 Lakhs – ₹25 Lakhs', desc: 'Multi-taluka operational scale' },
                      { id: '25-50_lakhs', label: '₹25 Lakhs – ₹50 Lakhs', desc: 'District-wide operational scale' },
                      { id: '50_lakhs_plus', label: 'Above ₹50 Lakhs', desc: 'Enterprise regional scale' },
                    ].map((cap) => {
                      const isSelected = formData.investment_capacity === cap.id;
                      return (
                        <div
                          key={cap.id}
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={0}
                          onClick={() => handleChange('investment_capacity', cap.id)}
                          onKeyDown={(e) => {
                            if (e.key === ' ' || e.key === 'Enter') {
                              e.preventDefault();
                              handleChange('investment_capacity', cap.id);
                            }
                          }}
                          className={`p-3.5 rounded-xl border cursor-pointer transition-all flex flex-col justify-between select-none ${
                            isSelected
                              ? 'border-[#102a43] bg-slate-50 ring-2 ring-[#102a43]/20 shadow-xs'
                              : 'border-slate-200 hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-xs font-bold text-[#102a43]">{cap.label}</span>
                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                              isSelected ? 'border-[#102a43] bg-[#102a43]' : 'border-slate-300'
                            }`}>
                              {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                          </div>
                          <p className="text-[10px] text-[#627d98]">{cap.desc}</p>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-[#627d98] mt-2">
                    Working capital represents operational capability deployed directly by the partner in field operations. No mandatory deposits or upfront franchise fees are collected by MAHA-AGRI.
                  </p>
                </div>

                <div className="space-y-2 pt-2">
                  <span className="block text-xs font-bold text-[#102a43]">
                    Operational Infrastructure Readiness
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer hover:bg-slate-50 transition-colors">
                      <input
                        type="checkbox"
                        checked={formData.has_local_manpower}
                        onChange={(e) => handleChange('has_local_manpower', e.target.checked)}
                        className="w-4 h-4 text-[#102a43] rounded mt-0.5"
                      />
                      <div>
                        <span className="text-xs font-bold text-[#102a43] block">Local Field Manpower Available</span>
                        <span className="text-[11px] text-[#627d98]">
                          Capacity to deploy field coordinators for village meetings and soil sampling camps.
                        </span>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer hover:bg-slate-50 transition-colors">
                      <input
                        type="checkbox"
                        checked={formData.has_transport_vehicle}
                        onChange={(e) => handleChange('has_transport_vehicle', e.target.checked)}
                        className="w-4 h-4 text-[#102a43] rounded mt-0.5"
                      />
                      <div>
                        <span className="text-xs font-bold text-[#102a43] block">Field Transport &amp; Logistics Available</span>
                        <span className="text-[11px] text-[#627d98]">
                          Transport vehicle or fleet available for equipment movement and sample transit.
                        </span>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer hover:bg-slate-50 transition-colors">
                      <input
                        type="checkbox"
                        checked={formData.has_dedicated_office}
                        onChange={(e) => handleChange('has_dedicated_office', e.target.checked)}
                        className="w-4 h-4 text-[#102a43] rounded mt-0.5"
                      />
                      <div>
                        <span className="text-xs font-bold text-[#102a43] block">Office / Commercial Facility Available</span>
                        <span className="text-[11px] text-[#627d98]">
                          Premises or commercial office space suitable for partner operational coordination.
                        </span>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer hover:bg-slate-50 transition-colors">
                      <input
                        type="checkbox"
                        checked={formData.has_it_infrastructure}
                        onChange={(e) => handleChange('has_it_infrastructure', e.target.checked)}
                        className="w-4 h-4 text-[#102a43] rounded mt-0.5"
                      />
                      <div>
                        <span className="text-xs font-bold text-[#102a43] block">IT &amp; Internet Connectivity</span>
                        <span className="text-[11px] text-[#627d98]">
                          Laptops/PCs and broadband internet for digital operations and platform ERP reporting.
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION 6: AGRICULTURAL & LOCAL NETWORK ─────────────────────── */}
            {currentSection === 6 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <Users className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 6: Agricultural Reach &amp; Community Network</h2>
                    <p className="text-xs text-[#627d98]">Grassroots farmer linkages, FPO relationships, and institutional associations</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Agricultural Sector Experience (Years)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={formData.agri_experience_years === '' ? '' : formData.agri_experience_years}
                      onChange={(e) => handleChange('agri_experience_years', e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                      placeholder="0"
                      className={getFieldClass()}
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Years in farming, inputs distribution, or rural enterprise</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Direct Farmer Community Reach <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={formData.farmer_network_reach}
                      onChange={(e) => handleChange('farmer_network_reach', e.target.value)}
                      className={getFieldClass()}
                      required
                    >
                      <option value="">Select Estimated Reach</option>
                      <option value="under_500">Under 500 Farmers</option>
                      <option value="500_2000">500 &ndash; 2,000 Farmers</option>
                      <option value="2000_5000">2,000 &ndash; 5,000 Farmers</option>
                      <option value="5000_plus">Above 5,000 Farmers</option>
                    </select>
                    <p className="text-[11px] text-[#627d98] mt-1.5">Estimated farmer base accessible through your network</p>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      FPO / Cooperative / Farmer Group Associations
                    </label>
                    <textarea
                      rows={2}
                      value={formData.fpo_network_details}
                      onChange={(e) => handleChange('fpo_network_details', e.target.value)}
                      placeholder="List associated Farmer Producer Organizations, PACS, cooperative societies, or village panchayats"
                      className={getFieldClass()}
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">Evaluated during Stage 07 online meeting</p>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION 7: PROPOSED DISTRICT BUSINESS PLAN ──────────────────── */}
            {currentSection === 7 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <FileText className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 7: Proposed District Business Plan</h2>
                    <p className="text-xs text-[#627d98]">Strategic execution plan for establishing operations in target district</p>
                  </div>
                </div>

                <div className="space-y-5">
                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Proposed District Execution Approach <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={4}
                      value={formData.business_approach}
                      onChange={(e) => handleChange('business_approach', e.target.value)}
                      placeholder="Outline your strategy to deploy MAHA-AGRI precision soil diagnostics, drone fleet services, and village-level farmer support in your preferred district."
                      className={getFieldClass()}
                      required
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">
                      Describe team recruitment, village camp scheduling, and promotional activities.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      12-Month Operational Goals &amp; Milestones <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={4}
                      value={formData.twelve_month_goals}
                      onChange={(e) => handleChange('twelve_month_goals', e.target.value)}
                      placeholder="Provide realistic milestones (e.g. 5,000 soil tests processed, 2,000 acres drone-sprayed, 50 village camps conducted across 6 talukas)."
                      className={getFieldClass()}
                      required
                    />
                    <p className="text-[11px] text-[#627d98] mt-1.5">
                      Target milestones are evaluated during the Stage 07 Online Evaluation Meeting.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION 8: DECLARATION AND SUBMISSION ────────────────────────── */}
            {currentSection === 8 && (
              <div className="space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-xl bg-[#102a43] text-white flex items-center justify-center shadow-xs shrink-0">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#102a43]">Section 8: Review Summary &amp; Final Submission</h2>
                    <p className="text-xs text-[#627d98]">Review summary, statutory declaration, and formal submission</p>
                  </div>
                </div>

                {/* Comprehensive Application Summary Box with Jump Edit links */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <h4 className="font-bold text-[#102a43] uppercase tracking-wider text-[11px]">
                      Application Snapshot Review
                    </h4>
                    <span className="text-[11px] text-slate-500 font-medium">Verify before formal submission</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[#627d98] text-[10px] font-bold uppercase">Target District</span>
                        <button type="button" onClick={() => setCurrentSection(4)} className="text-[#0b69a3] hover:underline text-[10px] inline-flex items-center gap-0.5">
                          <Edit3 className="w-2.5 h-2.5" /> Edit
                        </button>
                      </div>
                      <span className="font-bold text-[#102a43] text-xs block">{formData.preferred_district || 'Not selected'}</span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[#627d98] text-[10px] font-bold uppercase">Entity Structure</span>
                        <button type="button" onClick={() => setCurrentSection(2)} className="text-[#0b69a3] hover:underline text-[10px] inline-flex items-center gap-0.5">
                          <Edit3 className="w-2.5 h-2.5" /> Edit
                        </button>
                      </div>
                      <span className="font-bold text-[#102a43] text-xs capitalize block">
                        {formData.entity_type ? formData.entity_type.replace('_', ' ') : 'Not selected'}
                      </span>
                      {formData.entity_name && (
                        <span className="text-[11px] text-slate-500 truncate block" title={formData.entity_name}>
                          {formData.entity_name}
                        </span>
                      )}
                    </div>

                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[#627d98] text-[10px] font-bold uppercase">Investment Scale</span>
                        <button type="button" onClick={() => setCurrentSection(5)} className="text-[#0b69a3] hover:underline text-[10px] inline-flex items-center gap-0.5">
                          <Edit3 className="w-2.5 h-2.5" /> Edit
                        </button>
                      </div>
                      <span className="font-bold text-[#102a43] text-xs capitalize block">
                        {formData.investment_capacity ? formData.investment_capacity.replace(/_/g, ' ') : 'Not selected'}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[#627d98] text-[10px] font-bold uppercase">Farmer Reach</span>
                        <button type="button" onClick={() => setCurrentSection(6)} className="text-[#0b69a3] hover:underline text-[10px] inline-flex items-center gap-0.5">
                          <Edit3 className="w-2.5 h-2.5" /> Edit
                        </button>
                      </div>
                      <span className="font-bold text-[#102a43] text-xs block">
                        {formData.farmer_network_reach === 'under_500'
                          ? 'Under 500 Farmers'
                          : formData.farmer_network_reach === '500_2000'
                          ? '500 – 2,000 Farmers'
                          : formData.farmer_network_reach === '2000_5000'
                          ? '2,000 – 5,000 Farmers'
                          : formData.farmer_network_reach === '5000_plus'
                          ? 'Above 5,000 Farmers'
                          : 'Not selected'}
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[#627d98] text-[10px] font-bold uppercase">Proposed Execution Strategy</span>
                      <button type="button" onClick={() => setCurrentSection(7)} className="text-[#0b69a3] hover:underline text-[10px] inline-flex items-center gap-0.5">
                        <Edit3 className="w-2.5 h-2.5" /> Edit
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 line-clamp-2 italic">
                      "{formData.business_approach || 'Strategy details provided in Section 7.'}"
                    </p>
                  </div>
                </div>

                {/* Statutory Legal Affirmation Box */}
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 text-xs text-slate-700 space-y-2 leading-relaxed">
                  <p>1. <strong>Solemn Affirmation:</strong> I solemnly affirm that all details submitted in this application are authentic, accurate, and verifiable against official commercial and government records.</p>
                  <p>2. <strong>Zero Initial Application Fee:</strong> I acknowledge that this submission is free of charge and does not confer any preliminary entitlement, reservation, or guarantee of appointment.</p>
                  <p>3. <strong>Sequential Workflow Agreement:</strong> I agree to participate in the official 16-stage screening, online meeting evaluation, document verification, and onboarding protocol established by MAHA-AGRI State Management.</p>
                </div>

                {/* Mandatory Acceptance Checkbox */}
                <label className="flex items-start gap-3 cursor-pointer p-4 rounded-xl bg-blue-50/40 border border-blue-200 hover:bg-blue-50/70 transition-colors">
                  <input
                    type="checkbox"
                    checked={formData.declaration_accepted}
                    onChange={(e) => handleChange('declaration_accepted', e.target.checked)}
                    className="w-5 h-5 rounded text-[#102a43] border-slate-300 focus:ring-[#102a43] mt-0.5 cursor-pointer shrink-0"
                    required
                  />
                  <span className="text-xs sm:text-sm font-semibold text-[#102a43] leading-relaxed">
                    I accept the statutory declaration, affirm the authenticity of all submitted information, and submit this application for official MAHA-AGRI District Business Partner review.
                  </span>
                </label>
              </div>
            )}

            {/* ── Section Navigation Controls (Previous, Next, Submit - Careers Style) ── */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-6 mt-8">
              {currentSection > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    setCurrentSection((prev) => Math.max(prev - 1, 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Previous Section</span>
                </button>
              ) : <div />}

              {currentSection < 8 ? (
                <button
                  type="button"
                  onClick={handleNextSection}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#102a43] hover:bg-[#243b53] text-white text-xs font-bold transition-all cursor-pointer shadow-xs"
                >
                  <span>Continue to Next Section</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={loading || !formData.declaration_accepted}
                  className="inline-flex items-center gap-2 px-8 py-3 rounded-xl bg-[#102a43] hover:bg-[#243b53] text-white text-xs sm:text-sm font-bold transition-all cursor-pointer disabled:opacity-50 shadow-sm"
                >
                  {loading ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Submitting Application...</span>
                    </>
                  ) : (
                    <>
                      <span>Submit Official District Application</span>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    </>
                  )}
                </button>
              )}
            </div>

          </form>
        </div>

      </div>
    </div>
  );
}
