import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Loader2, AlertCircle } from 'lucide-react';
import { getApplication, getMyInterviewBooking, getMyPayments } from '../lib/api';
import { isInterviewBookingUnlockedForApplication } from '../lib/recruitmentLifecycle';
import { buildCandidateConfirmationJourney } from '../lib/confirmationJourney';
import ConfirmationJourneySection from '../components/ConfirmationJourneySection';
import ConfirmedInterviewCard from '../components/ConfirmedInterviewCard';
import type { RmsApplicationWithDetails, RmsInterviewBooking, RmsInterviewSlot, RmsPayment } from '../lib/types';

function resolveCleanProjectName(department?: string | null): string | null {
  if (!department || typeof department !== 'string') return null;
  const trimmed = department.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === 'n/a' || lower === 'no project' || lower === 'none' || lower === 'null') {
    return null;
  }
  return trimmed;
}

export default function ApplicationSuccess() {
  const { applicationId } = useParams<{ applicationId: string }>();
  const navigate = useNavigate();

  const [app, setApp] = useState<RmsApplicationWithDetails | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [interviewBooking, setInterviewBooking] = useState<
    (RmsInterviewBooking & { slot?: RmsInterviewSlot }) | null
  >(null);
  const [hasVerifiedPayment, setHasVerifiedPayment] = useState<boolean>(false);
  const [latestFeePayment, setLatestFeePayment] = useState<RmsPayment | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!applicationId) {
        setLoadError('Application reference could not be located.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);
      try {
        const [{ data: appData, error: appErr }, { data: bookingData }] = await Promise.all([
          getApplication(applicationId),
          getMyInterviewBooking(applicationId),
        ]);
        if (!active) return;
        if (appErr || !appData) {
          setLoadError('Unable to load your application details right now.');
          setLoading(false);
          return;
        }
        setApp(appData);
        if (bookingData) setInterviewBooking(bookingData);

        const fee = Number(appData.job_posting?.application_fee_amount ?? 0);
        if (fee > 0 && appData.candidate_id) {
          try {
            const payRes = await getMyPayments(appData.candidate_id);
            const appPays = (payRes.data || []).filter(
              p =>
                (p.application_id === appData.id || (p.application as any)?.id === appData.id) &&
                (!p.payment_type || p.payment_type === 'application_fee')
            );
            const matched =
              appPays.find(p => p.status === 'success' || p.status === 'waived') ||
              appPays[0] ||
              null;
            if (active && matched) {
              setLatestFeePayment(matched);
              if (matched.status === 'success' || matched.status === 'waived') {
                setHasVerifiedPayment(true);
              }
            }
          } catch {
            // Fall back cleanly to application status
          }
        }
      } catch {
        if (active) {
          setLoadError('Unable to load your application details right now.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [applicationId]);

  const paidOrSubmittedStatuses = useMemo(
    () =>
      new Set([
        'submitted',
        'payment_successful',
        'under_review',
        'interview_slot_pending',
        'interview_scheduled',
        'interview_completed',
        'documents_pending',
        'documents_verified',
        'selected',
        'wait_list',
        'appointment_issued',
        'onboarding_pending',
        'completed',
      ]),
    []
  );

  const feeAmount = Number(app?.job_posting?.application_fee_amount ?? 0);
  const isPaymentVerified =
    feeAmount === 0 ||
    hasVerifiedPayment ||
    Boolean(app?.status && app.status !== 'payment_pending' && paidOrSubmittedStatuses.has(app.status));

  const bookingGate = useMemo(
    () =>
      app
        ? isInterviewBookingUnlockedForApplication(app, app.job_posting, 'hr_screening')
        : null,
    [app]
  );

  const journey = useMemo(
    () =>
      app
        ? buildCandidateConfirmationJourney({
            application: app,
            job: app.job_posting,
            isPaymentVerified,
            latestFeePayment,
            interviewBooking,
          })
        : null,
    [app, isPaymentVerified, latestFeePayment, interviewBooking]
  );

  const canBookInterviewDirectly = Boolean(
    journey && bookingGate && journey.canBookInterview && bookingGate.unlocked
  );

  const formattedTimestamp = useMemo(() => {
    const raw = app?.submitted_at || app?.created_at;
    if (!raw) {
      return new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    }
    return new Date(raw).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }, [app?.submitted_at, app?.created_at]);

  const projectName = resolveCleanProjectName(app?.job_posting?.department);

  return (
    <div className="min-h-screen bg-[#f0f4f8] py-8 sm:py-10 px-4 sm:px-6">
      <div className="max-w-xl mx-auto">
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-10 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin text-emerald-600 mx-auto" />
            <p className="text-sm font-semibold text-[#102a43]">
              Loading your application confirmation...
            </p>
          </div>
        ) : loadError || !app || !journey ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-bold text-[#102a43]">
              Application Details Unavailable
            </h1>
            <p className="text-xs sm:text-sm text-[#486581]">
              {loadError || 'We could not retrieve this application summary right now.'}
            </p>
            <div className="flex flex-col gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => navigate('/candidate/dashboard')}
                className="w-full py-3 bg-[#102a43] hover:bg-[#1b3a5b] text-white text-sm font-bold rounded-xl transition-colors cursor-pointer"
              >
                Go to Candidate Dashboard
              </button>
              <button
                type="button"
                onClick={() => navigate('/candidate/applications')}
                className="w-full py-2.5 border border-slate-300 text-[#102a43] text-sm font-semibold rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
              >
                View My Applications
              </button>
            </div>
          </div>
        ) : (
          <ConfirmationJourneySection
            applicationNumber={app.application_number || 'PENDING'}
            jobTitle={app.job_posting?.title || 'Position Application'}
            projectName={projectName}
            formattedTimestamp={formattedTimestamp}
            journey={journey}
            feeAmount={feeAmount}
            onProceedToPayment={() => navigate('/candidate/payments')}
            onBookSlot={
              canBookInterviewDirectly
                ? () => navigate('/candidate/interviews')
                : undefined
            }
            onGoToDashboard={() => navigate('/candidate/dashboard')}
            onViewApplications={() => navigate('/candidate/applications')}
            bookedDetailsSlot={
              interviewBooking ? (
                <ConfirmedInterviewCard
                  booking={interviewBooking}
                  jobTitle={app.job_posting?.title || 'Position Application'}
                  applicationNumber={app.application_number || 'PENDING'}
                />
              ) : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
