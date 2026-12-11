import { useState, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Clock,
  AlertCircle,
  Calendar,
  Copy,
  Info,
  Bell,
  ArrowRight,
  LayoutDashboard,
  FileText,
  CreditCard,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { ConfirmationJourneySummary, JourneyStepItem } from '../lib/confirmationJourney';

export interface ConfirmationJourneySectionProps {
  applicationNumber: string;
  jobTitle: string;
  projectName?: string | null;
  formattedTimestamp: string;
  journey: ConfirmationJourneySummary;
  feeAmount: number;
  paymentProcessing?: boolean;
  paymentError?: string | null;
  slotBookingError?: string | null;
  onProceedToPayment?: () => void;
  onBookSlot?: () => void;
  onGoToDashboard: () => void;
  onViewApplications: () => void;
  bookedDetailsSlot?: React.ReactNode;
}

const REFERENCE_BADGE_CLASSES: Record<ConfirmationJourneySummary['referenceStatusTone'], string> = {
  emerald: 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40',
  amber: 'bg-amber-500/20 text-amber-200 border border-amber-400/40',
  sky: 'bg-sky-500/20 text-sky-200 border border-sky-400/40',
  rose: 'bg-rose-500/20 text-rose-200 border border-rose-400/40',
  slate: 'bg-slate-600/40 text-slate-200 border border-slate-500/50',
};

const HEADER_PILL_CLASSES: Record<ConfirmationJourneySummary['referenceStatusTone'], string> = {
  emerald: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border border-amber-200',
  sky: 'bg-sky-50 text-sky-800 border border-sky-200',
  rose: 'bg-rose-50 text-rose-800 border border-rose-200',
  slate: 'bg-slate-100 text-slate-700 border border-slate-200',
};

const GUIDANCE_BOX_CLASSES: Record<ConfirmationJourneySummary['guidanceTone'], string> = {
  info: 'bg-[#f1f5f9] border-slate-200/90 text-[#102a43]',
  action: 'bg-emerald-50/80 border-emerald-200 text-emerald-950',
  warning: 'bg-amber-50 border-amber-200 text-amber-950',
  danger: 'bg-rose-50 border-rose-200 text-rose-950',
  success: 'bg-emerald-50 border-emerald-200 text-emerald-950',
};

function renderStepNode(step: JourneyStepItem) {
  switch (step.state) {
    case 'completed':
      return (
        <span
          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#16a34a] text-white shadow-2xs"
          aria-hidden="true"
        >
          <Check className="h-4 w-4 stroke-[2.75]" />
        </span>
      );
    case 'current':
      return (
        <span
          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-amber-700 bg-amber-50 text-amber-800 shadow-2xs"
          aria-hidden="true"
        >
          <Clock className="h-4 w-4 stroke-[2.25]" />
        </span>
      );
    case 'action_required':
      return (
        <span
          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-amber-700 bg-amber-100 text-amber-900 shadow-2xs"
          aria-hidden="true"
        >
          <AlertCircle className="h-4 w-4 stroke-[2.25]" />
        </span>
      );
    case 'on_hold':
      return (
        <span
          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-amber-500 bg-amber-50 text-amber-700"
          aria-hidden="true"
        >
          <Clock className="h-4 w-4 stroke-[2.25]" />
        </span>
      );
    case 'expired':
    case 'closed':
      return (
        <span
          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-rose-400 bg-rose-50 text-rose-700"
          aria-hidden="true"
        >
          <XCircle className="h-4 w-4" />
        </span>
      );
    case 'upcoming':
    default:
      return (
        <span
          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-400"
          aria-hidden="true"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
        </span>
      );
  }
}

function renderStepBadge(step: JourneyStepItem) {
  if (step.state === 'upcoming') {
    return null;
  }
  const badgeStyle =
    step.state === 'completed'
      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
      : step.state === 'current'
      ? 'bg-amber-50 text-amber-800 border border-amber-200'
      : step.state === 'on_hold'
      ? 'bg-amber-100 text-amber-900 border border-amber-300'
      : step.state === 'action_required'
      ? 'bg-amber-100 text-amber-900 border border-amber-300'
      : 'bg-rose-50 text-rose-800 border border-rose-200';

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${badgeStyle}`}
    >
      {step.badgeText}
    </span>
  );
}

export default function ConfirmationJourneySection({
  applicationNumber,
  jobTitle,
  projectName,
  formattedTimestamp,
  journey,
  feeAmount,
  paymentProcessing = false,
  paymentError = null,
  slotBookingError = null,
  onProceedToPayment,
  onBookSlot,
  onGoToDashboard,
  onViewApplications,
  bookedDetailsSlot,
}: ConfirmationJourneySectionProps) {
  const shouldReduceMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const displayAppNumber = applicationNumber || 'PENDING';
  const completedCount = journey.steps.filter(s => s.state === 'completed').length;
  const completedRatio =
    journey.steps.length > 1
      ? Math.min(100, Math.max(0, Math.round((completedCount / journey.steps.length) * 100)))
      : 100;

  const handleCopyApplicationNumber = async () => {
    if (!displayAppNumber || displayAppNumber === 'PENDING') return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(displayAppNumber);
      } else {
        const el = document.createElement('textarea');
        el.value = displayAppNumber;
        el.setAttribute('readonly', '');
        el.style.position = 'absolute';
        el.style.left = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-5 sm:p-8 space-y-7">
      {/* ── 1. SUCCESS CONFIRMATION HEADER ──────────────────────────────────── */}
      <div className="text-center space-y-2.5 pt-1">
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={
            shouldReduceMotion
              ? { duration: 0 }
              : { type: 'spring', stiffness: 260, damping: 22, duration: 0.4 }
          }
          className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mx-auto shadow-2xs"
        >
          <CheckCircle2 className="w-9 h-9 text-emerald-600" aria-hidden="true" />
        </motion.div>

        <h1 className="text-2xl sm:text-[26px] font-bold text-[#102a43] tracking-tight leading-snug">
          Application Submitted Successfully
        </h1>
        <p className="text-sm text-[#486581] max-w-md mx-auto leading-relaxed">
          Your application has been successfully received by Abhinav Bharat Foundation.
        </p>

        <div className="pt-0.5">
          <span
            className={`inline-flex items-center px-3.5 py-1 rounded-full text-[11px] font-bold tracking-wider uppercase ${HEADER_PILL_CLASSES[journey.referenceStatusTone]}`}
          >
            {journey.headerBadgeText}
          </span>
        </div>
      </div>

      {/* ── 2. OFFICIAL APPLICATION REFERENCE CARD (Dark Navy) ──────────────── */}
      <section
        aria-label="Application Reference Details"
        className="bg-[#102a43] text-white rounded-2xl p-5 sm:p-6 shadow-md border border-slate-800 space-y-4"
      >
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300 block mb-1.5">
            Official Application Number
          </span>
          <div className="text-2xl sm:text-3xl font-mono font-extrabold tracking-wider text-white break-all">
            {displayAppNumber}
          </div>
        </div>

        <div className="pt-4 border-t border-slate-700/70 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <span className="text-[11px] text-slate-300 block mb-0.5">Job Title</span>
            <span className="font-bold text-white text-sm sm:text-base leading-snug block">
              {jobTitle}
            </span>
          </div>

          {projectName && (
            <div>
              <span className="text-[11px] text-slate-300 block mb-0.5">Project Name</span>
              <span className="font-bold text-white text-sm sm:text-base leading-snug block">
                {projectName}
              </span>
            </div>
          )}

          <div>
            <span className="text-[11px] text-slate-300 block mb-1">
              Submission Date &amp; Time
            </span>
            <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-300 shrink-0" aria-hidden="true" />
              <span>{formattedTimestamp}</span>
            </span>
            <div className="mt-2">
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${REFERENCE_BADGE_CLASSES[journey.referenceStatusTone]}`}
              >
                {journey.referenceStatusText}
              </span>
            </div>
          </div>

          <div className="flex items-end sm:justify-end">
            <button
              type="button"
              onClick={handleCopyApplicationNumber}
              aria-label={`Copy Application Number ${displayAppNumber}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-100 border border-slate-600/80 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#102a43]"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span aria-live="polite">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-300 shrink-0" aria-hidden="true" />
                  <span>Copy Application Number</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* ── 3. VERTICAL RECRUITMENT PROGRESS STEPPER ────────────────────────── */}
      <section aria-labelledby="selection-journey-heading" className="space-y-5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2
              id="selection-journey-heading"
              className="text-lg sm:text-xl font-bold text-[#102a43]"
            >
              Your Selection Journey
            </h2>
            <span className="text-[11px] font-semibold text-[#486581]">
              {completedCount} of {journey.steps.length} completed
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#486581]">
            Track the progress of your application through the recruitment process.
          </p>

          {/* Subtle one-time progress indicator bar */}
          <div
            className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2"
            aria-hidden="true"
          >
            <motion.div
              className="h-full bg-[#16a34a] rounded-full"
              initial={shouldReduceMotion ? false : { width: '0%' }}
              animate={{ width: `${completedRatio}%` }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.55, ease: 'easeOut' }}
            />
          </div>
        </div>

        <ol className="relative space-y-5" aria-label="Application selection stages">
          {journey.steps.map((step, index) => {
            const isLast = index === journey.steps.length - 1;
            const isCurrent = step.state === 'current' || step.state === 'action_required';
            const isUpcoming = step.state === 'upcoming';
            const isCompleted = step.state === 'completed';

            return (
              <li
                key={step.id}
                aria-current={isCurrent ? 'step' : undefined}
                className="relative flex items-start gap-3.5"
              >
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`absolute left-[13px] top-7 bottom-[-20px] w-0.5 ${
                      isCompleted ? 'bg-emerald-300' : 'bg-slate-200'
                    }`}
                  />
                )}

                {renderStepNode(step)}

                <div className="min-w-0 flex-1 pt-0.5 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3
                      className={`text-sm sm:text-[15px] font-bold leading-snug ${
                        isUpcoming ? 'text-slate-600' : 'text-[#102a43]'
                      }`}
                    >
                      {step.title}
                    </h3>
                  </div>

                  {renderStepBadge(step)}

                  <p
                    className={`text-xs sm:text-[13px] leading-relaxed ${
                      isUpcoming ? 'text-slate-500' : 'text-[#486581]'
                    }`}
                  >
                    {step.description}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* ── 4. BOOKED INTERVIEW DETAILS OR PAYMENT / GUIDANCE PANEL ─────────── */}
      {journey.isBooked && bookedDetailsSlot ? (
        <div>{bookedDetailsSlot}</div>
      ) : (
        <div className="space-y-4">
          {journey.isPaymentPending && (
            <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <span className="text-[11px] font-semibold text-amber-900 block">
                    Application Processing Fee
                  </span>
                  <span className="text-xl font-extrabold text-[#102a43]">
                    ₹{feeAmount.toLocaleString('en-IN')}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300">
                  <Clock className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                  Payment Pending
                </span>
              </div>

              {paymentError && (
                <div
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-bold">Payment Error</p>
                    <p className="mt-0.5">{paymentError}</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {journey.isFeeExempted && (
            <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl flex items-center justify-between text-xs text-purple-900">
              <span className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-purple-600 shrink-0" aria-hidden="true" />
                Application Fee Waived
              </span>
              <span className="text-[11px] font-bold text-purple-800">Exempted</span>
            </div>
          )}

          {journey.isFreeApplication && !journey.isFeeExempted && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs text-slate-800">
              <span className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                No Application Fee
              </span>
              <span className="text-[11px] font-bold text-emerald-700">Free Application</span>
            </div>
          )}

          {journey.isVerificationPending && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs text-amber-900">
              <span className="flex items-center gap-2 font-semibold">
                <Clock className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                Payment Verification Pending (₹{feeAmount.toLocaleString('en-IN')})
              </span>
              <span className="text-[11px] font-bold text-amber-800">Processing</span>
            </div>
          )}

          {!journey.isPaymentPending && !journey.isVerificationPending && feeAmount > 0 && !journey.isFeeExempted && journey.isPaymentVerified && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
              <span className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                Payment Successful (₹{feeAmount.toLocaleString('en-IN')})
                {journey.paymentTransactionRef && (
                  <span className="font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-emerald-200">
                    Ref: {journey.paymentTransactionRef}
                  </span>
                )}
              </span>
              <span className="text-[11px] font-mono text-emerald-800 font-bold">
                {journey.paymentDate
                  ? `Paid ${new Date(journey.paymentDate).toLocaleDateString('en-IN')}`
                  : 'Paid'}
              </span>
            </div>
          )}

          {journey.showPortalUpdateNotice ? (
            <motion.div
              initial={shouldReduceMotion ? false : { opacity: 0.96 }}
              animate={
                shouldReduceMotion
                  ? { opacity: 1 }
                  : {
                      borderColor: ['rgba(59, 130, 246, 0.35)', 'rgba(37, 99, 235, 0.85)', 'rgba(59, 130, 246, 0.35)'],
                      boxShadow: [
                        '0 0 0 0 rgba(37, 99, 235, 0)',
                        '0 0 0 4px rgba(59, 130, 246, 0.14)',
                        '0 0 0 0 rgba(37, 99, 235, 0)',
                      ],
                    }
              }
              transition={
                shouldReduceMotion
                  ? { duration: 0 }
                  : { duration: 3.2, repeat: Infinity, ease: 'easeInOut' }
              }
              className="p-4 sm:p-5 bg-gradient-to-br from-blue-50/90 via-sky-50/60 to-white border-2 border-blue-300 rounded-2xl text-[#102a43] space-y-3 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <motion.span
                    aria-hidden="true"
                    animate={
                      shouldReduceMotion
                        ? undefined
                        : { rotate: [0, -10, 10, -6, 6, 0] }
                    }
                    transition={
                      shouldReduceMotion
                        ? undefined
                        : { duration: 1.1, repeat: Infinity, repeatDelay: 4.5, ease: 'easeInOut' }
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-blue-100 text-blue-700 border border-blue-200 shrink-0"
                  >
                    <Bell className="w-4 h-4" />
                  </motion.span>
                  <h3 className="text-sm sm:text-base font-bold text-[#102a43]">
                    {journey.guidanceTitle}
                  </h3>
                </div>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                  Important
                </span>
              </div>

              <p className="text-xs sm:text-[13px] leading-relaxed text-[#334e68]">
                {journey.guidanceMessage}
              </p>

              <div className="p-3 sm:p-3.5 rounded-xl bg-white/90 border border-blue-200/80 space-y-1.5">
                <p className="text-xs sm:text-[13px] font-extrabold text-[#102a43]">
                  {journey.portalUpdateSubheading || 'Stay Updated on the Recruitment Portal'}
                </p>
                <p className="text-xs sm:text-[13px] leading-relaxed text-[#334e68]">
                  {journey.portalUpdatePrimaryCopy}
                </p>
              </div>

              {journey.portalUpdateResponsibilityCopy && (
                <div className="px-3 py-2 rounded-xl bg-blue-100/70 border border-blue-200/90 text-xs sm:text-[13px] font-bold text-[#102a43] leading-relaxed">
                  {journey.portalUpdateResponsibilityCopy}
                </div>
              )}

              {journey.portalUpdateSecondaryCopy && (
                <p className="text-[11px] sm:text-xs leading-relaxed text-[#486581] flex items-start gap-2 pt-0.5">
                  <Info className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{journey.portalUpdateSecondaryCopy}</span>
                </p>
              )}
            </motion.div>
          ) : (
            <div
              className={`p-4 border rounded-xl space-y-1.5 ${GUIDANCE_BOX_CLASSES[journey.guidanceTone]}`}
            >
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0 opacity-85" aria-hidden="true" />
                <h3 className="text-sm font-bold">{journey.guidanceTitle}</h3>
              </div>
              <p className="text-xs sm:text-[13px] leading-relaxed pl-6 opacity-95">
                {journey.guidanceMessage}
              </p>
            </div>
          )}

          {slotBookingError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800"
            >
              {slotBookingError}
            </div>
          )}
        </div>
      )}

      {/* ── 5. PRIMARY & SECONDARY NAVIGATION ACTIONS ───────────────────────── */}
      <div className="space-y-2.5 pt-1">
        {journey.primaryActionKind === 'pay_fee' && onProceedToPayment && (
          <button
            type="button"
            onClick={onProceedToPayment}
            disabled={paymentProcessing}
            className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-[#16a34a] hover:bg-[#15803d] text-white text-sm font-bold rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a] focus-visible:ring-offset-2"
          >
            {paymentProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Processing Payment...</span>
              </>
            ) : (
              <>
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                <span>
                  {journey.isPaymentFailed
                    ? `Retry Payment (₹${feeAmount.toLocaleString('en-IN')})`
                    : `Proceed to Payment (₹${feeAmount.toLocaleString('en-IN')})`}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </>
            )}
          </button>
        )}

        {journey.primaryActionKind === 'book_slot' && onBookSlot && (
          <button
            type="button"
            onClick={onBookSlot}
            className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-[#16a34a] hover:bg-[#15803d] text-white text-sm font-bold rounded-xl shadow-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a] focus-visible:ring-offset-2"
          >
            <Calendar className="w-4 h-4" aria-hidden="true" />
            <span>Book Your Interview Slot</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        {journey.primaryActionKind === 'dashboard' ? (
          <button
            type="button"
            onClick={onGoToDashboard}
            className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-[#102a43] hover:bg-[#1b3a5b] text-white text-sm font-bold rounded-xl shadow-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102a43] focus-visible:ring-offset-2"
          >
            <span>Go to Candidate Dashboard</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onGoToDashboard}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 bg-white hover:bg-slate-50 text-[#102a43] border border-slate-300 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102a43] focus-visible:ring-offset-2"
          >
            <LayoutDashboard className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <span>Go to Candidate Dashboard</span>
          </button>
        )}

        <button
          type="button"
          onClick={onViewApplications}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 bg-white hover:bg-slate-50 text-[#102a43] border border-slate-300 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102a43] focus-visible:ring-offset-2"
        >
          <FileText className="w-4 h-4 text-slate-500" aria-hidden="true" />
          <span>View My Applications</span>
        </button>
      </div>
    </div>
  );
}
