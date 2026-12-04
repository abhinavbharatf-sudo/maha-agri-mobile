import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  GraduationCap, Calendar, Award, CheckCircle, Clock, PlayCircle, Download,
  Lock, ShieldAlert, ArrowRight, AlertTriangle, RefreshCw, FileText
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import {
  getMyApplications,
  getMyPayments,
  getMyInterviewBookings,
  getMyDocuments,
  getMyAllAppointmentLetters,
  getMyTraining,
} from '../lib/api';
import type {
  RmsApplicationWithDetails,
  RmsPayment,
  RmsInterviewBooking,
  RmsCandidateDocument,
  RmsAppointmentLetter,
  RmsTrainingAllocation,
  RmsTrainingBatch,
  RmsInterviewSlot,
} from '../lib/types';
import {
  evaluateApplicationRecruitmentJourney,
  type ApplicationRecruitmentJourney,
  PREREQUISITE_LOCK_MESSAGES,
} from '../lib/recruitmentLifecycle';

export default function CandidateTraining() {
  const { profile } = useCandidateAuth();
  const navigate = useNavigate();

  const [applications, setApplications] = useState<RmsApplicationWithDetails[]>([]);
  const [selectedAppId, setSelectedAppId] = useState<string>('');
  const [trainingAllocations, setTrainingAllocations] = useState<Record<string, (RmsTrainingAllocation & { batch?: RmsTrainingBatch }) | null>>({});
  const [journeys, setJourneys] = useState<Record<string, ApplicationRecruitmentJourney>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) return;
    loadTrainingData();
  }, [profile]);

  const loadTrainingData = async () => {
    if (!profile) return;
    try {
      setLoading(true);
      const [appsRes, paymentsRes, bookingsRes, docsRes, lettersRes] = await Promise.all([
        getMyApplications(profile.id),
        getMyPayments(profile.id),
        getMyInterviewBookings(profile.id),
        getMyDocuments(profile.id),
        getMyAllAppointmentLetters(profile.id),
      ]);

      const appsList = appsRes.data ?? [];
      const paymentsList = paymentsRes.data ?? [];
      const bookingsList = (bookingsRes.data ?? []) as (RmsInterviewBooking & { slot?: RmsInterviewSlot })[];
      const docsList = docsRes.data ?? [];
      const lettersList = lettersRes.data ?? [];

      // Only submitted applications enter the Stage 8 Training lifecycle
      const submittedApps = appsList.filter(a => a.status !== 'draft');
      const activeAppsList = submittedApps.length > 0 ? submittedApps : appsList;
      setApplications(activeAppsList);

      const trMap: Record<string, (RmsTrainingAllocation & { batch?: RmsTrainingBatch }) | null> = {};
      const jMap: Record<string, ApplicationRecruitmentJourney> = {};

      await Promise.all(
        activeAppsList.map(async (app) => {
          try {
            const tr = await getMyTraining(app.id);
            trMap[app.id] = tr.data ?? null;
          } catch {
            trMap[app.id] = null;
          }

          const booking = bookingsList.find(b => b.application_id === app.id) || null;
          jMap[app.id] = evaluateApplicationRecruitmentJourney({
            application: app,
            payments: paymentsList,
            interviewBooking: booking,
            documents: docsList,
            appointmentLetters: lettersList,
            trainingAllocation: trMap[app.id],
          });
        })
      );

      setTrainingAllocations(trMap);
      setJourneys(jMap);

      if (appsList.length > 0 && !selectedAppId) {
        // Prefer an app that has stage 8 unlocked or in_progress
        const unlockedApp = appsList.find(a => {
          const j = jMap[a.id];
          const st = j?.stages.find(s => s.id === 'training');
          return st && !st.isLocked;
        });
        setSelectedAppId(unlockedApp ? unlockedApp.id : appsList[0].id);
      }
    } catch (err) {
      console.error('Failed to load candidate training data:', err);
    } finally {
      setLoading(false);
    }
  };

  const selectedApp = applications.find(a => a.id === selectedAppId) || applications[0];
  const activeJourney = selectedApp ? journeys[selectedApp.id] : null;
  const trainingStage = activeJourney?.stages.find(s => s.id === 'training');
  const isStageLocked = !trainingStage || trainingStage.isLocked;
  const currentAllocation = selectedApp ? trainingAllocations[selectedApp.id] : null;

  if (loading) {
    return (
      <div className="space-y-4 max-w-5xl mx-auto p-4">
        <div className="animate-pulse bg-white rounded-2xl h-24 border border-slate-200" />
        <div className="animate-pulse bg-white rounded-2xl h-64 border border-slate-200" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto font-sans text-slate-900 pb-12">
      {/* Back to Dashboard */}
      <div className="flex items-center justify-between">
        <Link
          to="/candidate/dashboard"
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
        >
          ← Back to Dashboard
        </Link>
      </div>
      {/* Header */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-800 text-white flex items-center justify-center shadow-xs">
            <GraduationCap className="w-6 h-6 text-emerald-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded border border-emerald-200">
                Stage 8
              </span>
              <h2 className="text-base font-black text-slate-900">Training & EDP Induction Center</h2>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Authoritative batch allocation, attendance tracking, and completion certification.
            </p>
          </div>
        </div>

        {applications.length > 1 && (
          <div className="flex items-center flex-wrap gap-2 max-w-full">
            {applications.map((app) => {
              const j = journeys[app.id];
              const st = j?.stages.find(s => s.id === 'training');
              const isSelected = app.id === selectedAppId;
              return (
                <button
                  key={app.id}
                  onClick={() => setSelectedAppId(app.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                    isSelected
                      ? 'bg-emerald-800 text-white border-emerald-800'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span className="truncate max-w-[160px] sm:max-w-[200px] inline-block align-bottom">{app.job_posting?.title || 'Application'}</span>
                  {st?.isLocked && <Lock className="w-2.5 h-2.5 inline-block ml-1 opacity-60" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          STRICT SEQUENTIAL WORKFLOW ENFORCEMENT GUARD
         ───────────────────────────────────────────────────────────────────────────── */}
      {isStageLocked ? (
        <div className="bg-white rounded-3xl border-2 border-amber-200 p-8 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-3 py-1 rounded-full">
              Sequential Workflow Locked
            </span>
            <h3 className="text-lg font-black text-slate-900 pt-2">
              Stage 8: Training & Induction is Locked
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed font-medium">
              {trainingStage?.lockReason ||
                PREREQUISITE_LOCK_MESSAGES.training ||
                'Onboarding Fee payment must be completed to unlock Training & Induction.'}
            </p>
          </div>

          <div className="pt-3 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/candidate/dashboard"
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors"
            >
              Return to Journey Dashboard
            </Link>
            {activeJourney?.nextAction && (
              <Link
                to={activeJourney.nextAction.targetUrl}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-all shadow-xs"
              >
                Go to Active Step: {activeJourney.nextAction.title?.replace(/^(Action Required:\s*|In Progress:\s*)/i, '') || activeJourney.nextAction.stageId.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())} <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>
      ) : !currentAllocation ? (
        /* Unlocked but no batch allocated yet */
        <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center mx-auto border border-blue-200">
            <Clock className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <span className="text-xs font-bold uppercase tracking-wider text-blue-800 bg-blue-100 px-3 py-1 rounded-full">
              Eligible & Awaiting Batch
            </span>
            <h3 className="text-lg font-black text-slate-900 pt-2">
              Batch Allocation in Progress
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed font-medium">
              You have completed your onboarding requirements! HR is currently allocating you to the upcoming EDP training batch for {selectedApp?.job_posting?.title || 'your position'}.
            </p>
          </div>
          <div className="pt-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 bg-slate-50 px-3 py-1 rounded-md border border-slate-200">
              <Clock className="w-3.5 h-3.5 text-slate-400" /> Batch schedule will appear here automatically upon assignment.
            </span>
          </div>
        </div>
      ) : (
        /* Real Batch Data Rendered */
        <div className="space-y-4">
          <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded border border-emerald-200 font-mono">
                    Batch: {currentAllocation.batch?.batch_code || currentAllocation.batch_id}
                  </span>
                  <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                    currentAllocation.completion_status === 'completed'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-blue-100 text-blue-800'
                  }`}>
                    {currentAllocation.completion_status === 'completed' ? 'Completed' : 'In Progress'}
                  </span>
                </div>
                <h3 className="font-bold text-slate-900 text-base">
                  {currentAllocation.batch?.course_name || `${selectedApp?.job_posting?.title} Induction & Training`}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  {currentAllocation.batch?.start_date && (
                    <span>
                      Duration: {new Date(currentAllocation.batch.start_date).toLocaleDateString('en-IN')} -{' '}
                      {currentAllocation.batch.end_date ? new Date(currentAllocation.batch.end_date).toLocaleDateString('en-IN') : 'Ongoing'}
                    </span>
                  )}
                  {currentAllocation.batch?.venue && <span> • Venue: {currentAllocation.batch.venue}</span>}
                </p>
              </div>

              {currentAllocation.completion_status === 'completed' && currentAllocation.certificate_url && (
                <a
                  href={currentAllocation.certificate_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1.5 bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-xl hover:bg-emerald-800 transition-colors shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Verified Certificate</span>
                </a>
              )}
            </div>

            {/* Attendance Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span className="text-slate-600">Training Attendance Record</span>
                <span className="text-emerald-800">{currentAllocation.attendance_percentage ?? 0}%</span>
              </div>
              <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                <div
                  className="bg-emerald-600 h-full rounded-full transition-all duration-500"
                  style={{ width: `${currentAllocation.attendance_percentage ?? 0}%` }}
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2 text-xs text-slate-500">
              <span className="flex items-center space-x-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>Status: {currentAllocation.completion_status === 'completed' ? 'Training successfully finished' : 'Active training sessions in progress'}</span>
              </span>

              {currentAllocation.completion_status !== 'completed' && (
                <span className="text-blue-700 font-bold bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
                  Attendance Required: Minimum 80% to qualify for Final Joining Letter
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
