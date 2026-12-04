import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Phone,
  MessageSquare,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Lock,
  Building2
} from 'lucide-react';
import { recordInformationAcceptance, getPartnerApplicationByMobile, getMyPartnerProfile } from '../api';
import { sendOTP, verifyCustomOtp } from '../../services/whatapi';
import { partnerSupabase } from '../../lib/supabase/client';
import { normalizeMobileNumber } from '../../lib/utils';
import { isDummyOtpMode, DUMMY_OTP_CODE } from '../../careers/lib/dummyOtp';

export default function PartnerAuthPage() {
  const navigate = useNavigate();
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [step, setStep] = useState<'mobile' | 'otp'>('mobile');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendTimer, setResendTimer] = useState(0);

  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Guard: Mandatory acceptance check from previous screen
  useEffect(() => {
    const accepted = sessionStorage.getItem('edbp_info_accepted');
    if (!accepted) {
      navigate('/district-partner/info');
    }
  }, [navigate]);

  useEffect(() => {
    if (resendTimer > 0) {
      const t = setTimeout(() => setResendTimer((r) => r - 1), 1000);
      return () => clearTimeout(t);
    }
  }, [resendTimer]);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = mobile.replace(/\D/g, '').slice(-10);
    if (cleaned.length !== 10) {
      setError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setLoading(true);
    try {
      if (isDummyOtpMode()) {
        sessionStorage.setItem('edbp_dummy_phone', cleaned);
      } else {
        const phone = `+91${cleaned}`;
        const sendRes = await sendOTP(phone, { template: 'user_alert_9' });
        if (!sendRes.success) {
          throw new Error(sendRes.error || 'Failed to dispatch WhatsApp OTP. Please retry.');
        }
      }

      setStep('otp');
      setResendTimer(30);
      setTimeout(() => otpRefs.current[0]?.focus(), 150);
    } catch (err: any) {
      setError(err?.message || 'Failed to dispatch WhatsApp OTP. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  const handleOtpChange = (index: number, value: string) => {
    const val = value.slice(-1);
    const nextOtp = [...otp];
    nextOtp[index] = val;
    setOtp(nextOtp);
    if (val && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (pasted.length === 6) {
      setOtp(pasted.split(''));
      otpRefs.current[5]?.focus();
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const fullOtp = otp.join('');
    if (fullOtp.length !== 6) {
      setError('Please enter the complete 6-digit OTP code.');
      return;
    }

    setLoading(true);
    try {
      const cleaned = mobile.replace(/\D/g, '').slice(-10);
      const phone = `+91${cleaned}`;
      let authPassword = '';

      if (isDummyOtpMode() && fullOtp === DUMMY_OTP_CODE) {
        // Local dev dummy OTP mode
        try {
          const { data: dummyData } = await (partnerSupabase.rpc as any)('rms_staging_dummy_otp_login', {
            p_mobile: cleaned,
            p_token: fullOtp,
          });
          if (dummyData?.password) {
            authPassword = dummyData.password;
          }
        } catch {
          authPassword = `dummy_edbp_pass_${cleaned}`;
        }
      } else {
        // 1. Mandatory server-side OTP verification via WhatAPI / Supabase Edge Function
        const verifyRes = await verifyCustomOtp(phone, fullOtp);
        if (!verifyRes.success || !verifyRes.password) {
          throw new Error(verifyRes.error || 'Invalid or expired OTP. Please check your WhatsApp message and try again.');
        }
        authPassword = verifyRes.password;
      }

      // 2. Establish genuine Supabase Auth session with signed JWT via partnerSupabase
      if (authPassword) {
        try {
          const { data: authData, error: authError } = await partnerSupabase.auth.signInWithPassword({
            phone,
            password: authPassword,
          });
          if (authError) {
            console.warn('[PartnerAuth] signInWithPassword error, checking active session:', authError.message);
          }
        } catch (authErr) {
          console.warn('[PartnerAuth] auth sign-in warning:', authErr);
        }
      }

      const sessionRef = `SESS-EDBP-${Date.now()}`;

      // Persist verified session in storage for fast hydration
      localStorage.setItem('edbp_verified_mobile', cleaned);
      sessionStorage.setItem('edbp_verified_phone', cleaned);
      localStorage.setItem('edbp_session_reference', sessionRef);

      // Record acceptance record in backend
      await recordInformationAcceptance(cleaned, sessionRef);

      // 3. Profile-First Routing: check if Partner Profile exists and is complete
      const { data: profile } = await getMyPartnerProfile();
      if (!profile) {
        // Sub-stage 3A: Needs to create initial partner profile
        navigate('/district-partner/profile?step=1');
      } else if (!profile.profile_completed) {
        // Sub-stage 3B: Needs to complete registered address & infrastructure
        navigate('/district-partner/profile?step=2');
      } else {
        // Profile complete: check for existing district application
        const { data: existingApp } = await getPartnerApplicationByMobile(cleaned);
        if (existingApp && existingApp.status !== 'draft') {
          localStorage.setItem('edbp_application_id', existingApp.id);
          navigate('/district-partner/dashboard');
        } else {
          navigate('/district-partner/apply');
        }
      }
    } catch (err: any) {
      setError(err?.message || 'OTP verification failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f4f8] flex flex-col justify-center items-center py-12 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-md">

        {/* ── Branded Header (Careers Design Parity) ────────────────────── */}
        <div className="text-center space-y-2">
          <div className="w-14 h-14 bg-[#102a43] text-white rounded-2xl mx-auto flex items-center justify-center shadow-xs">
            <Lock className="w-7 h-7 text-emerald-400" />
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[#0b69a3] text-[11px] font-bold tracking-wide uppercase">
            <Building2 className="w-3.5 h-3.5" />
            District Business Partner Portal
          </div>

          <h2 className="text-xl sm:text-2xl font-extrabold text-[#102a43] tracking-tight">
            WhatsApp Authentication
          </h2>

          <p className="text-xs text-[#486581] leading-relaxed">
            {step === 'mobile'
              ? 'Enter your 10-digit mobile number to receive a secure one-time verification code on WhatsApp.'
              : 'Enter the 6-digit verification code sent to your WhatsApp number.'}
          </p>
        </div>

        {/* Local Test Mode Hint */}
        {isDummyOtpMode() && (
          <div className="px-3.5 py-2 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-center justify-between">
            <span className="font-semibold">Local Test Mode Active</span>
            <span className="font-mono font-bold bg-white px-2 py-0.5 rounded border border-amber-200">
              OTP: {DUMMY_OTP_CODE}
            </span>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="flex items-start gap-2.5 p-3.5 bg-red-50 text-red-800 text-xs rounded-xl border border-red-200">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span className="font-medium leading-relaxed">{error}</span>
          </div>
        )}

        {/* ── Step 1: Mobile Number Entry ──────────────────────────────── */}
        {step === 'mobile' ? (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#102a43] uppercase tracking-wider mb-1.5">
                Mobile Number (WhatsApp Enabled) <span className="text-red-500">*</span>
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-3.5 text-slate-500 font-bold text-xs sm:text-sm">
                  +91
                </span>
                <input
                  type="tel"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="Enter 10-digit number"
                  maxLength={10}
                  className="w-full pl-12 pr-4 py-2.5 rounded-xl border border-slate-300 focus:border-[#102a43] focus:ring-2 focus:ring-[#102a43]/20 font-mono text-[#102a43] text-xs sm:text-sm font-semibold outline-none transition-all"
                  required
                  autoFocus
                />
              </div>
              <p className="text-[11px] text-[#627d98] mt-1.5">
                Official notices, interview meeting details, and status updates will be delivered to this WhatsApp number.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading || mobile.replace(/\D/g, '').length < 10}
              className="w-full py-3 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 shadow-sm"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Dispatching WhatsApp OTP...</span>
                </>
              ) : (
                <>
                  <MessageSquare className="w-4 h-4 text-emerald-400" />
                  <span>Send WhatsApp OTP</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        ) : (
          /* ── Step 2: 6-Digit OTP Verification ────────────────────────── */
          <form onSubmit={handleVerifyOtp} className="space-y-5">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
              <span className="text-[#486581]">
                Code sent to: <strong className="text-[#102a43] font-mono">+91 {mobile}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setStep('mobile');
                  setOtp(['', '', '', '', '', '']);
                  setError(null);
                }}
                className="text-[#0b69a3] hover:underline font-bold cursor-pointer"
              >
                Change
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#102a43] uppercase tracking-wider mb-2 text-center">
                Enter 6-Digit Code
              </label>
              <div className="flex justify-center gap-2" onPaste={handleOtpPaste}>
                {otp.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => (otpRefs.current[idx] = el)}
                    id={`edbp-otp-${idx}`}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={digit}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    className="w-11 h-12 text-center text-lg font-mono font-bold border border-slate-300 rounded-xl text-[#102a43] focus:border-[#102a43] focus:ring-2 focus:ring-[#102a43]/20 outline-none transition-all"
                  />
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || otp.join('').length < 6}
              className="w-full py-3 bg-[#102a43] hover:bg-[#243b53] text-white font-bold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 shadow-sm"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Verifying Code...</span>
                </>
              ) : (
                <>
                  <span>Verify &amp; Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="text-center pt-1">
              {resendTimer > 0 ? (
                <span className="text-xs text-[#627d98]">Resend code in <strong className="font-mono text-[#102a43]">{resendTimer}s</strong></span>
              ) : (
                <button
                  type="button"
                  onClick={handleSendOtp}
                  className="text-xs font-bold text-[#0b69a3] hover:underline cursor-pointer"
                >
                  Resend WhatsApp OTP
                </button>
              )}
            </div>
          </form>
        )}

        {/* ── Footer Security & Navigation ─────────────────────────────── */}
        <div className="border-t border-slate-100 pt-4 flex items-center justify-between text-xs text-slate-500">
          <span className="flex items-center gap-1.5 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Zero-Password Identity
          </span>
          <Link
            to="/district-partner/info"
            className="inline-flex items-center gap-1 text-[#0b69a3] hover:text-[#102a43] font-semibold transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Guidelines</span>
          </Link>
        </div>

      </div>
    </div>
  );
}
