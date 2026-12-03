import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Award, Download, Calendar, Briefcase, ExternalLink, CheckCircle2,
  Clock, ShieldCheck, PenTool, RotateCcw, AlertCircle, Loader2,
  Lock, DollarSign, Check, X, FileText, Eye
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import {
  getMyAllAppointmentLetters,
  signProvisionalAppointmentLetter,
  getCandidatePaymentAuthHeaders,
} from '../lib/api';
import { supabase, candidateSupabase } from '../../lib/supabase/client';
import type { RmsAppointmentLetter, RmsApplicationWithDetails } from '../lib/types';
import PrintableAppointmentLetterModal from '../components/PrintableAppointmentLetterModal';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';

function loadRazorpayScript(): Promise<boolean> {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && (window as any).Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

type LetterWithRelations = RmsAppointmentLetter & {
  application?: RmsApplicationWithDetails;
};

export default function AppointmentLetters() {
  const { profile } = useCandidateAuth();
  const [letters, setLetters] = useState<LetterWithRelations[]>([]);
  const [loading, setLoading] = useState(true);

  // Digital Signature Modal State
  const [signingLetter, setSigningLetter] = useState<LetterWithRelations | null>(null);
  const [legalName, setLegalName] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [otpExpiresAt, setOtpExpiresAt] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [submittingSign, setSubmittingSign] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  // Canvas ref
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);

  // Payment State
  const [paying, setPaying] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Document Preview Modal State (Correction 5)
  const [previewLetter, setPreviewLetter] = useState<LetterWithRelations | null>(null);

  useEffect(() => {
    if (!profile) return;
    loadLetters();
  }, [profile]);

  const loadLetters = async () => {
    if (!profile) return;
    setLoading(true);
    const r = await getMyAllAppointmentLetters(profile.id);
    setLetters((r.data ?? []) as LetterWithRelations[]);
    setLoading(false);
  };

  // Canvas Drawing Handlers
  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setIsDrawing(true);
    const rect = canvas.getBoundingClientRect();
    const x = ('clientX' in e ? e.clientX : e.touches[0].clientX) - rect.left;
    const y = ('clientY' in e ? e.clientY : e.touches[0].clientY) - rect.top;

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0f172a';
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const x = ('clientX' in e ? e.clientX : e.touches[0].clientX) - rect.left;
    const y = ('clientY' in e ? e.clientY : e.touches[0].clientY) - rect.top;

    ctx.lineTo(x, y);
    ctx.stroke();
    setHasDrawn(true);
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  };

  const handleSendOtp = async () => {
    if (!profile?.mobile) {
      setSignError('Registered mobile number not found.');
      return;
    }
    if (!signingLetter?.id) {
      setSignError('Appointment letter context not found.');
      return;
    }
    setSendingOtp(true);
    setSignError(null);
    try {
      const candidateSession = (await candidateSupabase.auth.getSession()).data.session;
      const client = candidateSession ? candidateSupabase : supabase;
      const { data, error: invokeErr } = await client.functions.invoke('whatsapp', {
        body: {
          action: 'issueLetterSigningOtp',
          letter_id: signingLetter.id,
          channel: 'whatsapp',
        },
      });
      if (invokeErr) {
        setSignError(invokeErr.message || 'Failed to send WhatsApp OTP. Please try again.');
        return;
      }
      const payload = data as {
        success?: boolean;
        challenge_id?: string;
        expires_at?: string;
        error?: string;
      } | null;
      if (payload?.success && payload.challenge_id) {
        setChallengeId(payload.challenge_id);
        setOtpExpiresAt(payload.expires_at ?? null);
        setOtpCode('');
        setOtpSent(true);
      } else {
        setSignError(payload?.error || 'Failed to send WhatsApp OTP. Please try again.');
      }
    } catch (err: any) {
      setSignError(err?.message || 'Failed to send WhatsApp OTP. Please try again.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleConfirmSignature = async () => {
    if (!signingLetter) return;
    if (!legalName.trim()) {
      setSignError('Please enter your full legal name as declaration.');
      return;
    }
    if (!hasDrawn || !canvasRef.current) {
      setSignError('Please draw your digital signature on the canvas.');
      return;
    }
    if (!challengeId) {
      setSignError('OTP challenge not found. Please request a new OTP first.');
      return;
    }
    if (otpExpiresAt && new Date(otpExpiresAt).getTime() <= Date.now()) {
      setSignError('Your OTP challenge has expired. Please click Resend OTP to request a fresh code.');
      return;
    }
    if (!otpCode.trim()) {
      setSignError('Please enter the 6-digit WhatsApp OTP.');
      return;
    }

    setSubmittingSign(true);
    setSignError(null);
    try {
      const signatureData = canvasRef.current.toDataURL('image/png');
      const res = await signProvisionalAppointmentLetter(
        signingLetter.id,
        legalName.trim(),
        signatureData,
        otpCode.trim(),
        challengeId
      );

      if (res.error) {
        setSignError(res.error);
        return;
      }

      setSigningLetter(null);
      setChallengeId(null);
      setOtpExpiresAt(null);
      setOtpCode('');
      setOtpSent(false);
      await loadLetters();
    } catch (err: any) {
      setSignError(err?.message || 'Failed to submit digital signature.');
    } finally {
      setSubmittingSign(false);
    }
  };

  const handlePayOnboardingFee = async (letter: LetterWithRelations) => {
    if (!profile) return;
    setPaying(true);
    setActionMessage(null);

    try {
      const authHeaders = await getCandidatePaymentAuthHeaders();
      if (!authHeaders.Authorization) {
        throw new Error('Authentication session expired. Please sign in again before initiating payment.');
      }

      const res = await fetch(`${API_BASE_URL}/api/v1/integration/rms/payment/orders`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          applicationId: letter.application_id,
          candidateId: profile.id,
          customerName: profile.full_name || '',
          customerPhone: profile.mobile || '',
          customerEmail: profile.email || '',
          paymentType: 'onboarding_fee',
        }),
      });

      const orderData = await res.json().catch(() => ({}));

      if (!res.ok || !orderData.orderId) {
        throw new Error(orderData.message || 'Failed to create Razorpay payment order. Backend service may be unreachable.');
      }

      const sdkReady = await loadRazorpayScript();
      if (!sdkReady) {
        throw new Error('Could not load Razorpay payment gateway script. Please check your internet connection or ad-blocker.');
      }

      const rzpOptions = {
        key: orderData.keyId,
        amount: Math.round(orderData.amount * 100),
        currency: orderData.currency || 'INR',
        name: 'MAHA-AGRI Recruitment Platform',
        description: `Onboarding Fee - ${letter.application?.job_posting?.title || 'Recruitment'}`,
        order_id: orderData.orderId,
        prefill: {
          name: profile.full_name || '',
          contact: profile.mobile || '',
          email: profile.email || '',
        },
        theme: { color: '#047857' },
        handler: async (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          setPaying(true);
          try {
            const freshAuthHeaders = await getCandidatePaymentAuthHeaders();
            const verifyRes = await fetch(`${API_BASE_URL}/api/v1/integration/rms/payment/verify`, {
              method: 'POST',
              headers: freshAuthHeaders,
              body: JSON.stringify({
                applicationId: letter.application_id,
                candidateId: profile.id,
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
                paymentType: 'onboarding_fee',
              }),
            });

            const verifyData = await verifyRes.json().catch(() => ({}));

            if (verifyRes.ok && verifyData.success) {
              setActionMessage({
                type: 'success',
                text: `Onboarding fee payment successfully verified via Razorpay! Ref: ${response.razorpay_payment_id}. Training allocation can now proceed.`,
              });
              await loadLetters();
            } else {
              setActionMessage({
                type: 'error',
                text: verifyData.message || 'Payment signature verification failed. Please contact HR support.',
              });
            }
          } catch (verifyErr: any) {
            setActionMessage({
              type: 'error',
              text: `Network error during payment verification: ${verifyErr.message}`,
            });
          } finally {
            setPaying(false);
          }
        },
        modal: {
          ondismiss: () => {
            setPaying(false);
            setActionMessage({
              type: 'info',
              text: 'Payment checkout dismissed. Your onboarding fee obligation remains active.',
            });
          },
        },
      };

      const rzp = new (window as any).Razorpay(rzpOptions);
      rzp.on('payment.failed', (failResp: any) => {
        setPaying(false);
        setActionMessage({
          type: 'error',
          text: `Payment failed: ${failResp.error?.description || 'Transaction declined by bank'}`,
        });
      });

      rzp.open();
    } catch (err: any) {
      setPaying(false);
      setActionMessage({
        type: 'error',
        text: err.message || 'An unexpected error occurred while launching payment.',
      });
    }
  };

  if (loading) {
    return <div className="space-y-3">{[1,2].map(i => <div key={i} className="h-24 bg-white animate-pulse rounded-xl border border-primary-100" />)}</div>;
  }

  if (letters.length === 0) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-8 sm:p-12 text-center max-w-2xl mx-auto space-y-4 shadow-xs">
        <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
          <Award className="w-8 h-8" />
        </div>
        <div className="space-y-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-3 py-1 rounded-full">
            Sequential Workflow Notice
          </span>
          <h3 className="font-black text-slate-900 text-lg pt-2">No Appointment Letters Issued Yet</h3>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            Under MAHA-AGRI recruitment regulations, <strong>Provisional Call Letters (Stage 6)</strong> are issued only after passing your Interview and receiving HR Document Verification approval. <strong>Final Joining Letters (Stage 9)</strong> are issued upon completion of Training & Induction.
          </p>
        </div>
        <div className="pt-2">
          <Link
            to="/candidate/dashboard"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-xs"
          >
            Check Recruitment Journey Status
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto font-sans text-slate-900 pb-12">
      {actionMessage && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            actionMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : actionMessage.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          <span>{actionMessage.text}</span>
          <button type="button" onClick={() => setActionMessage(null)} className="p-0.5 opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* Back to Dashboard */}
      <div className="flex items-center justify-between">
        <Link
          to="/candidate/dashboard"
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
        >
          ← Back to Dashboard
        </Link>
      </div>
      <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800">
        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
        <p><strong>{letters.length}</strong> {letters.length === 1 ? 'Appointment Letter' : 'Appointment Letters'} available. Review terms, digitally sign, and complete onboarding fee payment.</p>
      </div>

      <div className="space-y-3">
        {letters.map((letter, idx) => {
          const isProvisional = letter.letter_type === 'provisional';
          const isSigned = letter.signature_status === 'signed';
          const isExpired = letter.signature_status === 'expired';
          const isPaymentPending = isSigned && letter.onboarding_payment_status === 'pending';
          const isPaymentCompleted = letter.onboarding_payment_status === 'completed';
          const isPaymentWaived = letter.onboarding_payment_status === 'waived';
          const isPaymentNotApplicable = letter.onboarding_payment_status === 'not_applicable';

          return (
            <motion.div key={letter.id}
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}
              className={`bg-white rounded-2xl border-2 p-5 ${isSigned ? 'border-emerald-200' : 'border-amber-200'}`}
            >
              <div className="flex items-start gap-3 flex-wrap">
                <div className={`w-11 h-11 rounded-xl ${isSigned ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'} flex items-center justify-center shrink-0`}>
                  <Award className="w-6 h-6" />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-bold text-primary-900 text-sm">
                      {(letter.application?.job_posting as { title?: string } | undefined)?.title ?? 'Appointment Letter'}
                    </span>
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                      isProvisional ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}>
                      {isProvisional ? 'Provisional Call Letter' : 'Final Joining Letter'}
                    </span>
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isSigned ? 'bg-green-100 text-green-800' : isExpired ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {isSigned ? 'Digitally Signed' : isExpired ? 'Expired' : 'Awaiting Digital Signature'}
                    </span>
                    {isProvisional && (
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        isPaymentCompleted ? 'bg-emerald-100 text-emerald-800' :
                        isPaymentWaived ? 'bg-purple-100 text-purple-800' :
                        isPaymentNotApplicable ? 'bg-slate-100 text-slate-700' :
                        isPaymentPending ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                      }`}>
                        Onboarding Fee: {
                          isPaymentCompleted ? 'Paid' :
                          isPaymentWaived ? 'Fee Waived' :
                          isPaymentNotApplicable ? 'Not Applicable' :
                          isPaymentPending ? 'Payment Required' : 'Not Set'
                        }
                      </span>
                    )}
                  </div>

                  <p className="font-mono text-xs text-primary-500 mb-2">{letter.letter_number}</p>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-primary-500">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-primary-400" />
                      Issued: {new Date(letter.issued_at).toLocaleDateString('en-IN')}
                    </span>
                    {letter.joining_date && (
                      <span className="flex items-center gap-1 font-semibold text-primary-800">
                        <Briefcase className="w-3.5 h-3.5 text-primary-400" />
                        Reporting Date: {new Date(letter.joining_date).toLocaleDateString('en-IN')}
                      </span>
                    )}
                    {letter.joining_venue && (
                      <span className="flex items-center gap-1 font-medium text-primary-700">
                        Venue: {letter.joining_venue}
                      </span>
                    )}
                  </div>

                  {/* 3-Day Signing Countdown Banner */}
                  {!isSigned && !isExpired && letter.signing_deadline_at && (
                    <div className="mt-3 p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                        <span><strong>3-Day Signing Deadline:</strong> Must be signed by {new Date(letter.signing_deadline_at).toLocaleDateString()}</span>
                      </div>
                      <button
                        onClick={() => {
                          setSigningLetter(letter);
                          setLegalName(profile?.full_name || '');
                          setChallengeId(null);
                          setOtpCode('');
                          setOtpSent(false);
                          setSignError(null);
                        }}
                        className="px-3.5 py-1.5 bg-amber-700 text-white font-bold rounded-lg hover:bg-amber-800 text-xs flex items-center gap-1 shrink-0"
                      >
                        <PenTool className="w-3 h-3" /> Review & Digitally Sign
                      </button>
                    </div>
                  )}

                  {/* Candidate Digital Signature Verification Proof */}
                  {isSigned && (
                    <div className="mt-3 p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs text-emerald-900 space-y-1">
                      <div className="flex items-center justify-between">
                        <p className="font-bold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          Digitally Signed & Verified via WhatsApp OTP
                        </p>
                        <span className="text-[11px] text-emerald-700">{new Date(letter.signed_at || '').toLocaleString()}</span>
                      </div>
                      <p className="text-[11px] text-emerald-700">
                        Signatory Declaration: <strong>{letter.signed_legal_name}</strong> &bull; Hash: <span className="font-mono">{letter.doc_hash?.substring(0, 24)}...</span>
                      </p>
                    </div>
                  )}

                  {/* 7-Day Onboarding Fee Payment Countdown */}
                  {isPaymentPending && letter.onboarding_payment_deadline_at && (
                    <div className="mt-3 p-3 bg-blue-50 rounded-xl border border-blue-200 text-xs text-blue-900 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold flex items-center gap-1.5">
                          <DollarSign className="w-4 h-4 text-blue-700" />
                          7-Day Onboarding Fee Window Open
                        </p>
                        <p className="text-[11px] text-blue-700">Payment deadline: {new Date(letter.onboarding_payment_deadline_at).toLocaleDateString()}</p>
                      </div>
                      <button
                        onClick={() => handlePayOnboardingFee(letter)}
                        disabled={paying}
                        className="px-4 py-1.5 bg-blue-700 text-white font-bold rounded-lg hover:bg-blue-800 text-xs flex items-center gap-1"
                      >
                        Pay Onboarding Fee
                      </button>
                    </div>
                  )}

                  {/* Fee Waived by Administrative Authorization */}
                  {isPaymentWaived && (
                    <div className="mt-3 p-3 bg-purple-50 rounded-xl border border-purple-200 text-xs text-purple-900 flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-bold">
                        <ShieldCheck className="w-4 h-4 text-purple-700" /> Onboarding Fee Waived by Administrative Authorization
                      </div>
                      <span className="text-xs font-bold text-purple-800 bg-purple-100 px-2 py-0.5 rounded-full">
                        Fee Waived
                      </span>
                    </div>
                  )}

                  {/* Fee Not Applicable */}
                  {isPaymentNotApplicable && (
                    <div className="mt-3 p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-800 flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-bold">
                        <ShieldCheck className="w-4 h-4 text-slate-600" /> Onboarding Fee Not Applicable for this Position
                      </div>
                      <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-full">
                        Not Applicable
                      </span>
                    </div>
                  )}

                  {/* Final Letter Issuance Note */}
                  {isPaymentCompleted && (
                    <div className="mt-3 p-3 bg-green-50 rounded-xl border border-green-200 text-xs text-green-900 flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-bold">
                        <ShieldCheck className="w-4 h-4 text-green-700" /> Onboarding Fee Verified & Official Appointment Confirmed
                      </div>
                      <button
                        onClick={() => window.print()}
                        className="px-3.5 py-1 bg-green-800 text-white rounded-lg font-bold text-xs flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> Download Official Letter
                      </button>
                    </div>
                  )}
                  {/* View / Print Official Document Button */}
                  <div className="mt-3 flex justify-end gap-2 pt-2 border-t border-primary-100">
                    <button
                      onClick={() => setPreviewLetter(letter)}
                      className="px-3.5 py-1.5 bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 hover:bg-slate-900 transition-colors shadow-sm"
                    >
                      <Eye className="w-3.5 h-3.5 text-amber-400" /> View & Print Official Document
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* ── PRINTABLE APPOINTMENT LETTER MODAL (Correction 5) ──────── */}
      <PrintableAppointmentLetterModal
        isOpen={!!previewLetter}
        onClose={() => setPreviewLetter(null)}
        letter={previewLetter}
        candidateName={profile?.full_name}
        candidateMobile={profile?.mobile}
      />

      {/* ── INTERACTIVE CANVAS DIGITAL SIGNATURE MODAL ───────────── */}
      <AnimatePresence>
        {signingLetter && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 space-y-4 border border-primary-200 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex justify-between items-center pb-3 border-b border-primary-100">
                <div className="flex items-center gap-2">
                  <PenTool className="w-5 h-5 text-primary-900" />
                  <h3 className="font-bold text-primary-900 text-sm">Digitally Sign Provisional Appointment Letter</h3>
                </div>
                <button onClick={() => setSigningLetter(null)} className="p-1 rounded-lg text-primary-400">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {signError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{signError}</span>
                </div>
              )}

              {/* Terms Preview */}
              <div className="p-3 bg-primary-50/60 rounded-xl border border-primary-100 text-xs space-y-1.5">
                <p className="font-bold text-primary-900 flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-primary-700" /> Letter Summary & Reporting Terms
                </p>
                <p className="text-primary-600">Letter #{signingLetter.letter_number} &bull; Joining Date: {signingLetter.joining_date || 'TBD'}</p>
                <p className="text-primary-600">Venue: {signingLetter.joining_venue || 'Pune Hub'}</p>
              </div>

              {/* Legal Name Declaration */}
              <div className="space-y-1 text-xs">
                <label className="block font-bold text-primary-700">Full Legal Name (Declaration) *</label>
                <input
                  type="text"
                  placeholder="Enter your full name as on government ID"
                  value={legalName}
                  onChange={e => setLegalName(e.target.value)}
                  className="w-full text-xs border border-primary-200 rounded-xl p-2.5 focus:ring-1 focus:ring-primary-300 font-semibold"
                />
              </div>

              {/* Canvas Signature Pad */}
              <div className="space-y-1 text-xs">
                <div className="flex justify-between items-center">
                  <label className="font-bold text-primary-700">Draw Your Signature with Mouse / Touch *</label>
                  <button
                    type="button"
                    onClick={clearCanvas}
                    className="text-[11px] text-primary-500 hover:text-primary-800 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Clear
                  </button>
                </div>
                <div className="border-2 border-dashed border-primary-300 rounded-xl bg-slate-50 overflow-hidden flex items-center justify-center">
                  <canvas
                    ref={canvasRef}
                    width={460}
                    height={140}
                    onMouseDown={startDrawing}
                    onMouseMove={draw}
                    onMouseUp={stopDrawing}
                    onMouseLeave={stopDrawing}
                    onTouchStart={startDrawing}
                    onTouchMove={draw}
                    onTouchEnd={stopDrawing}
                    className="w-full h-36 cursor-crosshair touch-none bg-white"
                  />
                </div>
                <p className="text-[11px] text-primary-400">Use finger on mobile or mouse pointer on desktop.</p>
              </div>

              {/* WhatsApp OTP Verification */}
              <div className="p-3.5 bg-blue-50/60 rounded-xl border border-blue-200 space-y-2 text-xs">
                <p className="font-bold text-blue-900 flex items-center gap-1">
                  <ShieldCheck className="w-4 h-4 text-blue-700" /> WhatsApp OTP Two-Factor Verification
                </p>
                <p className="text-[11px] text-blue-700">
                  Sends verification code to registered WhatsApp: <strong>{profile?.mobile}</strong>
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="Enter 6-digit OTP"
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value)}
                    className="w-36 text-xs border border-blue-300 rounded-xl p-2 text-center font-mono font-bold tracking-widest bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={sendingOtp}
                    className="px-3.5 py-2 bg-blue-700 text-white rounded-xl font-bold text-xs hover:bg-blue-800 disabled:opacity-50"
                  >
                    {sendingOtp ? 'Sending...' : otpSent ? 'Resend OTP' : 'Send WhatsApp OTP'}
                  </button>
                </div>
                {otpSent && (
                  <p className="text-[10px] text-emerald-700 font-semibold">
                    &bull; OTP dispatched to your registered WhatsApp
                    {otpExpiresAt ? ` (valid until ${new Date(otpExpiresAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })})` : ''}.
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-primary-100">
                <button
                  type="button"
                  onClick={() => setSigningLetter(null)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-primary-200 text-primary-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSignature}
                  disabled={submittingSign || !hasDrawn || !legalName.trim() || !challengeId || !otpCode.trim()}
                  className="px-5 py-2 bg-primary-900 text-white text-xs font-bold rounded-xl hover:bg-primary-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submittingSign ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                  Sign & Accept Appointment
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
