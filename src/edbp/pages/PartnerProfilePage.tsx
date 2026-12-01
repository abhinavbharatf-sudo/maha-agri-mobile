import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  User as UserIcon,
  Building2,
  MapPin,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  Save,
  ShieldCheck,
  AlertTriangle,
  Briefcase,
  HelpCircle,
  Phone,
  Mail,
  Lock,
  RefreshCw,
  LayoutDashboard
} from 'lucide-react';
import { MAHARASHTRA_DISTRICTS, DISTRICT_TALUKA_MAP } from '../../data/maharashtraGeography';
import { getMyPartnerProfile, createMyPartnerProfile, updateMyPartnerProfile } from '../api';
import type { EdbpEntityType, EdbpPartnerProfile } from '../types';
import { isPartnerProfileComplete } from '../workflowEngine';

export default function PartnerProfilePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const stepParam = parseInt(searchParams.get('step') || '1', 10);
  const [activeStep, setActiveStep] = useState<1 | 2>(stepParam === 2 ? 2 : 1);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Profile Form State
  const [formData, setFormData] = useState<Partial<EdbpPartnerProfile>>({
    full_name: '',
    email: '',
    mobile: '',
    alternate_mobile: '',
    date_of_birth: '',
    gender: 'prefer_not_to_say',

    entity_type: 'individual' as EdbpEntityType,
    entity_name: '',
    registration_number: '',
    gstin: '',
    pan_number: '',

    address_line1: '',
    address_line2: '',
    state: 'Maharashtra',
    district: MAHARASHTRA_DISTRICTS[0] || 'Ahilyanagar (Ahmednagar)',
    taluka: '',
    pincode: '',

    has_existing_business: false,
    business_experience_years: 0,
    nature_of_business: '',
    existing_staff_count: 0,
    has_office_infrastructure: false,
    office_details: '',
  });

  const verifiedMobile = localStorage.getItem('edbp_verified_mobile') || '';

  useEffect(() => {
    async function loadProfile() {
      setLoading(true);
      try {
        const { data: profile } = await getMyPartnerProfile();
        if (profile) {
          setFormData((prev) => ({
            ...prev,
            ...profile,
            mobile: profile.mobile || verifiedMobile,
          }));
        } else if (verifiedMobile) {
          setFormData((prev) => ({ ...prev, mobile: verifiedMobile }));
        }
      } catch (err: any) {
        console.warn('[PartnerProfilePage] error loading profile:', err);
      } finally {
        setLoading(false);
      }
    }
    loadProfile();
  }, [verifiedMobile]);

  const handleChange = (field: keyof EdbpPartnerProfile, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const availableTalukas = formData.district ? DISTRICT_TALUKA_MAP[formData.district] || [] : [];

  const handleNextStep = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Validate Step 1 (Sub-stage 3A)
    if (activeStep === 1) {
      if (!formData.full_name?.trim() || formData.full_name.trim().length < 2) {
        setError('Please enter your full legal name (at least 2 characters).');
        return;
      }
      if (!formData.email?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
        setError('Please enter a valid email address.');
        return;
      }
      if (!formData.mobile || formData.mobile.replace(/\D/g, '').length !== 10) {
        setError('Please enter a valid 10-digit Indian mobile number.');
        return;
      }
      if (['proprietorship', 'partnership', 'llp', 'pvt_ltd'].includes(formData.entity_type || '')) {
        if (!formData.entity_name?.trim()) {
          setError('Please provide your registered legal entity or business trade name.');
          return;
        }
      }

      setSaving(true);
      try {
        const { data: existing } = await getMyPartnerProfile();
        if (existing) {
          await updateMyPartnerProfile(formData);
        } else {
          await createMyPartnerProfile(formData);
        }
        setSaveSuccessMsg('Step 1 details saved. Please complete registered address & infrastructure.');
        setTimeout(() => setSaveSuccessMsg(null), 3000);
        setActiveStep(2);
        setSearchParams({ step: '2' });
      } catch (err: any) {
        setError(err?.message || 'Failed to save Step 1 details.');
      } finally {
        setSaving(false);
      }
      return;
    }

    // Validate Step 2 (Sub-stage 3B)
    if (activeStep === 2) {
      if (!formData.address_line1?.trim() || formData.address_line1.trim().length < 5) {
        setError('Please enter a complete registered office address.');
        return;
      }
      if (!formData.district?.trim()) {
        setError('Please select your registered district.');
        return;
      }
      if (!formData.taluka?.trim()) {
        setError('Please select your Taluka.');
        return;
      }
      if (!formData.pincode || !/^[1-9][0-9]{5}$/.test(formData.pincode.trim())) {
        setError('Please enter a valid 6-digit Indian PIN code (cannot start with 0).');
        return;
      }

      setSaving(true);
      try {
        await updateMyPartnerProfile({
          ...formData,
          profile_completed: true,
        });
        setSaveSuccessMsg('Partner Master Profile completed successfully! Redirecting to District Application...');
        setTimeout(() => {
          navigate('/district-partner/apply');
        }, 1200);
      } catch (err: any) {
        setError(err?.message || 'Failed to complete Partner Profile.');
      } finally {
        setSaving(false);
      }
    }
  };

  const handleSaveDraft = async () => {
    setError(null);
    setSaving(true);
    try {
      const { data: existing } = await getMyPartnerProfile();
      if (existing) {
        await updateMyPartnerProfile(formData);
      } else {
        await createMyPartnerProfile(formData);
      }
      setSaveSuccessMsg('Profile draft saved successfully.');
      setTimeout(() => setSaveSuccessMsg(null), 3000);
    } catch (err: any) {
      setError(err?.message || 'Failed to save profile draft.');
    } finally {
      setSaving(false);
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

  return (
    <div className="min-h-screen bg-[#f0f4f8] py-8 px-4 sm:px-6 lg:px-8 text-slate-900 font-sans">
      <div className="max-w-4xl mx-auto space-y-6">

        {/* ── Top Header Card (Careers Design Parity) ───────────────────────── */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#102a43] text-white text-[11px] font-bold uppercase tracking-wider">
                  <Building2 className="w-3.5 h-3.5 text-emerald-400" />
                  Stage 03
                </span>
                <span className="text-xs font-mono font-bold text-[#0b69a3]">
                  Sub-stages 3A &amp; 3B
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                  MOCK / NON-PROD MODE
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#102a43] tracking-tight">
                Partner Master Profile
              </h1>
              <p className="text-xs text-[#627d98]">
                Master commercial identity, legal registration, and infrastructure verification. Reusable across district allocations.
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
                title="Save current progress"
              >
                <Save className="w-3.5 h-3.5 text-slate-500" />
                <span>{saving ? 'Saving...' : 'Save Draft'}</span>
              </button>

              <Link
                to="/district-partner/dashboard"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#102a43] font-semibold text-xs transition-colors cursor-pointer border border-slate-200"
              >
                <LayoutDashboard className="w-3.5 h-3.5 text-[#0b69a3]" />
                <span>Dashboard</span>
              </Link>
            </div>
          </div>

          {/* Identity & Verification Meta Strip */}
          <div className="flex items-center justify-between flex-wrap gap-2 pt-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[#627d98] font-medium">Profile Reference:</span>
              <span className="font-mono font-bold text-[#102a43] bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                {formData.partner_profile_id ? `Draft Profile: ${formData.partner_profile_id}` : 'Assigned upon completion'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#0b69a3] font-semibold text-[11px]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0b69a3]" />
                {formData.profile_completed ? 'Profile Draft Complete' : 'Profile Incomplete'}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-mono text-[11px]">
                Demo Session (+91 {verifiedMobile ? verifiedMobile.slice(-10) : ''})
              </span>
            </div>
          </div>
        </div>

        {/* ── 2-Step Sub-Stage Stepper Navigation ────────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setActiveStep(1);
              setSearchParams({ step: '1' });
            }}
            className={`p-4 rounded-2xl border text-left transition-all ${
              activeStep === 1
                ? 'bg-[#102a43] text-white border-[#102a43] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
                activeStep === 1 ? 'bg-white/20 text-white' : 'bg-slate-100 text-[#0b69a3]'
              }`}>
                Sub-stage 3A
              </span>
              <UserIcon className={`w-4 h-4 ${activeStep === 1 ? 'text-emerald-400' : 'text-slate-400'}`} />
            </div>
            <h3 className={`text-sm font-bold ${activeStep === 1 ? 'text-white' : 'text-[#102a43]'}`}>
              Personal &amp; Legal Entity Details
            </h3>
            <p className={`text-xs mt-0.5 ${activeStep === 1 ? 'text-slate-300' : 'text-slate-500'}`}>
              Legal name, email, WhatsApp identity, and commercial entity registration
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveStep(2);
              setSearchParams({ step: '2' });
            }}
            className={`p-4 rounded-2xl border text-left transition-all ${
              activeStep === 2
                ? 'bg-[#102a43] text-white border-[#102a43] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
                activeStep === 2 ? 'bg-white/20 text-white' : 'bg-slate-100 text-[#0b69a3]'
              }`}>
                Sub-stage 3B
              </span>
              <MapPin className={`w-4 h-4 ${activeStep === 2 ? 'text-emerald-400' : 'text-slate-400'}`} />
            </div>
            <h3 className={`text-sm font-bold ${activeStep === 2 ? 'text-white' : 'text-[#102a43]'}`}>
              Registered Address &amp; Infrastructure
            </h3>
            <p className={`text-xs mt-0.5 ${activeStep === 2 ? 'text-slate-300' : 'text-slate-500'}`}>
              Maharashtra registered office, taluka, PIN code, and commercial background
            </p>
          </button>
        </div>

        {/* Feedback Messages */}
        {saveSuccessMsg && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-2xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveSuccessMsg}</span>
          </div>
        )}

        {error && (
          <div className="p-3.5 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-2xs">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* ── Form Card Container ───────────────────────────────────────────── */}
        <form onSubmit={handleNextStep} noValidate className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">

          {/* ── STEP 1: PERSONAL & ENTITY DETAILS (SUB-STAGE 3A) ───────────── */}
          {activeStep === 1 && (
            <div className="space-y-6">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-9 h-9 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold shrink-0">
                  <UserIcon className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#102a43]">Primary Applicant Identification</h2>
                  <p className="text-xs text-[#627d98]">
                    Enter your official legal name as registered in identity credentials and commercial filings.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Full Legal Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.full_name || ''}
                    onChange={(e) => handleChange('full_name', e.target.value)}
                    placeholder="Enter full legal name"
                    className={getFieldClass()}
                    required
                  />
                  <p className="text-[11px] text-[#627d98] mt-1">Must match PAN / Aadhaar records</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Email Address <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="email"
                    value={formData.email || ''}
                    onChange={(e) => handleChange('email', e.target.value)}
                    placeholder="name@example.com"
                    className={getFieldClass()}
                    required
                  />
                  <p className="text-[11px] text-[#627d98] mt-1">Official partnership notices will be sent here</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Verified WhatsApp Mobile <span className="text-emerald-600 font-bold">(Verified)</span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={formData.mobile || ''}
                      disabled
                      className={getFieldClass(false, true)}
                    />
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 absolute right-3.5 top-1/2 -translate-y-1/2" />
                  </div>
                  <p className="text-[11px] text-[#627d98] mt-1">Bound to your active WhatsApp session</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Alternate Contact Number
                  </label>
                  <input
                    type="tel"
                    value={formData.alternate_mobile || ''}
                    onChange={(e) => handleChange('alternate_mobile', e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="Optional 10-digit number"
                    className={getFieldClass()}
                  />
                  <p className="text-[11px] text-[#627d98] mt-1">Secondary mobile or office line</p>
                </div>
              </div>

              {/* Legal Entity Selection */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#102a43] flex items-center gap-2 mb-1">
                    <Building2 className="w-4 h-4 text-[#0b69a3]" />
                    Commercial Entity Type <span className="text-red-500">*</span>
                  </h2>
                  <p className="text-xs text-[#627d98]">
                    Select the legal entity format under which district operations will be contracted.
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {[
                    { id: 'individual', label: 'Individual', desc: 'Sole individual applicant' },
                    { id: 'proprietorship', label: 'Sole Proprietorship', desc: 'Registered enterprise' },
                    { id: 'partnership', label: 'Partnership Firm', desc: 'Registered partnership deed' },
                    { id: 'llp', label: 'LLP', desc: 'Limited Liability Partnership' },
                    { id: 'pvt_ltd', label: 'Pvt Ltd Company', desc: 'Incorporated under MCA' },
                    { id: 'other', label: 'Other Lawful Entity', desc: 'Cooperative / FPO / Trust' },
                  ].map((ent) => (
                    <label
                      key={ent.id}
                      className={`p-3.5 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                        formData.entity_type === ent.id
                          ? 'border-[#102a43] bg-slate-50 ring-2 ring-[#102a43]/20'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold text-[#102a43]">{ent.label}</span>
                        <input
                          type="radio"
                          name="entity_type"
                          value={ent.id}
                          checked={formData.entity_type === ent.id}
                          onChange={() => handleChange('entity_type', ent.id)}
                          className="text-[#102a43] focus:ring-[#102a43]"
                        />
                      </div>
                      <p className="text-[10px] text-[#627d98]">{ent.desc}</p>
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  {formData.entity_type !== 'individual' && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                        Registered Entity Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={formData.entity_name || ''}
                        onChange={(e) => handleChange('entity_name', e.target.value)}
                        placeholder="e.g. Maharashtra Agro Enterprise Pvt Ltd"
                        className={getFieldClass()}
                        required
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      PAN Card Number (Entity / Individual)
                    </label>
                    <input
                      type="text"
                      value={formData.pan_number || ''}
                      onChange={(e) => handleChange('pan_number', e.target.value.toUpperCase())}
                      placeholder="e.g. ABCDE1234F"
                      maxLength={10}
                      className={`${getFieldClass()} font-mono uppercase`}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      GSTIN (Optional)
                    </label>
                    <input
                      type="text"
                      value={formData.gstin || ''}
                      onChange={(e) => handleChange('gstin', e.target.value.toUpperCase())}
                      placeholder="e.g. 27AAAAA0000A1Z5"
                      maxLength={15}
                      className={`${getFieldClass()} font-mono uppercase`}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── STEP 2: REGISTERED ADDRESS & INFRASTRUCTURE (SUB-STAGE 3B) ─── */}
          {activeStep === 2 && (
            <div className="space-y-6">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-9 h-9 rounded-xl bg-[#102a43] text-white flex items-center justify-center font-bold shrink-0">
                  <MapPin className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#102a43]">Registered Office &amp; Operational Presence</h2>
                  <p className="text-xs text-[#627d98]">
                    Permanent commercial premises and location in Maharashtra.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Address Line 1 <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.address_line1 || ''}
                    onChange={(e) => handleChange('address_line1', e.target.value)}
                    placeholder="Building, Street, Commercial Plot, Office Number"
                    className={getFieldClass()}
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Address Line 2 (Optional)
                  </label>
                  <input
                    type="text"
                    value={formData.address_line2 || ''}
                    onChange={(e) => handleChange('address_line2', e.target.value)}
                    placeholder="Landmark, Industrial Estate, Area"
                    className={getFieldClass()}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    State
                  </label>
                  <input
                    type="text"
                    value="Maharashtra"
                    disabled
                    className={getFieldClass(false, true)}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    District <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formData.district || ''}
                    onChange={(e) => {
                      const dist = e.target.value;
                      handleChange('district', dist);
                      handleChange('taluka', '');
                    }}
                    className={getFieldClass()}
                    required
                  >
                    <option value="">Select Maharashtra District</option>
                    {MAHARASHTRA_DISTRICTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    Taluka <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formData.taluka || ''}
                    onChange={(e) => handleChange('taluka', e.target.value)}
                    className={getFieldClass()}
                    required
                    disabled={!formData.district}
                  >
                    <option value="">Select Taluka</option>
                    {availableTalukas.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                    PIN Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.pincode || ''}
                    onChange={(e) => handleChange('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="e.g. 411001"
                    maxLength={6}
                    className={`${getFieldClass()} font-mono`}
                    required
                  />
                  <p className="text-[11px] text-[#627d98] mt-1">6-digit Indian PIN (cannot start with 0)</p>
                </div>
              </div>

              {/* Business Infrastructure Details */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#102a43] flex items-center gap-2 mb-1">
                    <Briefcase className="w-4 h-4 text-[#0b69a3]" />
                    Operational Capacity &amp; Experience
                  </h2>
                  <p className="text-xs text-[#627d98]">
                    Provide details on existing commercial setup and workforce strength.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Commercial Business Experience (Years)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={formData.business_experience_years || 0}
                      onChange={(e) => handleChange('business_experience_years', parseInt(e.target.value, 10) || 0)}
                      className={getFieldClass()}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#102a43] mb-1.5">
                      Existing Full-Time Staff Strength
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={formData.existing_staff_count || 0}
                      onChange={(e) => handleChange('existing_staff_count', parseInt(e.target.value, 10) || 0)}
                      className={getFieldClass()}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Form Navigation & Action Controls ─────────────────────────── */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-4">
            {activeStep === 2 ? (
              <button
                type="button"
                onClick={() => {
                  setActiveStep(1);
                  setSearchParams({ step: '1' });
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to Step 1</span>
              </button>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              {saving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving Progress...</span>
                </>
              ) : (
                <>
                  <span>
                    {activeStep === 1
                      ? 'Save & Continue to Step 2'
                      : 'Complete Profile & Continue to Application'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>

        </form>

      </div>
    </div>
  );
}
