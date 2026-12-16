import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  FolderOpen, Upload, ExternalLink, CheckCircle2, AlertTriangle, Clock, X,
  Loader2, Lock, ShieldAlert, ArrowRight
} from 'lucide-react';
import { useCandidateAuth } from '../lib/CandidateAuthContext';
import { validateDocumentUpload } from '../../lib/utils/security';
import {
  getMyApplications,
  getMyDocuments,
  getMyPayments,
  getMyInterviewBookings,
  getMyAllAppointmentLetters,
  uploadCandidateDocument,
  getCandidateDocumentSignedUrl,
} from '../lib/api';
import type {
  RmsApplicationWithDetails,
  RmsCandidateDocument,
  RmsPayment,
  RmsInterviewBooking,
  RmsAppointmentLetter,
  RmsInterviewSlot,
  RmsJobPosting,
} from '../lib/types';
import {
  evaluateApplicationRecruitmentJourney,
  type ApplicationRecruitmentJourney,
  PREREQUISITE_LOCK_MESSAGES,
} from '../lib/recruitmentLifecycle';

interface NormalizedRequiredDoc {
  type: string;
  label: string;
  mandatory?: boolean;
}

const DOC_STATUS: Record<string, { label: string; icon: React.ElementType; color: string; bg: string }> = {
  pending:             { label: 'Pending Upload',   icon: Clock,          color: 'text-amber-700',  bg: 'bg-amber-50' },
  uploaded:            { label: 'Under Review',     icon: Clock,          color: 'text-blue-700',   bg: 'bg-blue-50' },
  verified:            { label: 'Verified',         icon: CheckCircle2,   color: 'text-green-700',  bg: 'bg-green-50' },
  rejected:            { label: 'Rejected',         icon: X,              color: 'text-red-700',    bg: 'bg-red-50' },
  correction_required: { label: 'Needs Correction', icon: AlertTriangle,  color: 'text-orange-700', bg: 'bg-orange-50' },
};

// Fallback required docs for jobs without explicit configuration
const FALLBACK_REQUIRED_DOCS: NormalizedRequiredDoc[] = [
  { type: 'photo',         label: 'Passport Photo',                  mandatory: true },
  { type: 'aadhaar',       label: 'Aadhaar Card',                    mandatory: true },
  { type: 'qualification', label: 'Educational Certificate',         mandatory: true },
  { type: 'caste',         label: 'Caste Certificate (if applicable)', mandatory: false },
];

// Extract dynamic required documents from job_posting.required_documents
function getRequiredDocs(job: RmsJobPosting | undefined): NormalizedRequiredDoc[] {
  const reqDocs = job?.required_documents;
  if (!Array.isArray(reqDocs) || reqDocs.length === 0) return FALLBACK_REQUIRED_DOCS;

  const docs: NormalizedRequiredDoc[] = reqDocs.map((doc: any) => {
    if (typeof doc === 'string') {
      return { type: doc, label: doc.charAt(0).toUpperCase() + doc.slice(1), mandatory: true };
    }
    return {
      type: doc.key || doc.type || doc.label,
      label: doc.label || doc.type || doc.key || 'Document',
      mandatory: doc.mandatory !== false && doc.required !== false,
    };
  });

  return docs.length > 0 ? docs : FALLBACK_REQUIRED_DOCS;
}

export default function CandidateDocuments() {
  const { user, profile } = useCandidateAuth();
  const [applications, setApplications] = useState<RmsApplicationWithDetails[]>([]);
  const [documents, setDocuments] = useState<RmsCandidateDocument[]>([]);
  const [journeys, setJourneys] = useState<Record<string, ApplicationRecruitmentJourney>>({});
  const [selectedApp, setSelectedApp] = useState<string>('');
  const [uploading, setUploading] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) return;
    loadData();
  }, [profile]);

  const loadData = async () => {
    if (!profile) return;
    try {
      const [appsRes, docsRes, paymentsRes, bookingsRes, lettersRes] = await Promise.all([
        getMyApplications(profile.id),
        getMyDocuments(profile.id),
        getMyPayments(profile.id),
        getMyInterviewBookings(profile.id),
        getMyAllAppointmentLetters(profile.id),
      ]);

      const activeApps = (appsRes.data ?? []).filter(a => !['draft', 'withdrawn'].includes(a.status));
      const docsList = docsRes.data ?? [];
      const paymentsList = paymentsRes.data ?? [];
      const bookingsList = (bookingsRes.data ?? []) as (RmsInterviewBooking & { slot?: RmsInterviewSlot })[];
      const lettersList = lettersRes.data ?? [];

      setApplications(activeApps);
      setDocuments(docsList);

      const jMap: Record<string, ApplicationRecruitmentJourney> = {};
      activeApps.forEach(app => {
        const booking = bookingsList.find(b => b.application_id === app.id) || null;
        jMap[app.id] = evaluateApplicationRecruitmentJourney({
          application: app,
          payments: paymentsList,
          interviewBooking: booking,
          documents: docsList,
          appointmentLetters: lettersList,
        });
      });
      setJourneys(jMap);

      if (activeApps.length > 0 && !selectedApp) {
        // Prefer an app where doc verification is unlocked
        const unlockedApp = activeApps.find(a => {
          const j = jMap[a.id];
          const st = j?.stages.find(s => s.id === 'document_verification');
          return st && !st.isLocked;
        });
        setSelectedApp(unlockedApp ? unlockedApp.id : activeApps[0].id);
      }
    } finally {
      setLoading(false);
    }
  };

  const selectedAppData = applications.find(a => a.id === selectedApp);
  const activeJourney = selectedAppData ? journeys[selectedAppData.id] : null;
  const docStage = activeJourney?.stages.find(s => s.id === 'document_verification');
  const isDocStageLocked = !docStage || docStage.isLocked;
  // Unconditional top-level hook (avoids Rules-of-Hooks crash on loading/empty transitions)
  const requiredDocs = useMemo(
    () => getRequiredDocs(selectedAppData?.job_posting),
    [selectedAppData?.job_posting]
  );

  const appDocs = documents.filter(d => d.application_id === selectedApp);
  const uploadedTypes = new Set(appDocs.map(d => d.document_type));

  const [docViewError, setDocViewError] = useState<string | null>(null);

  const handleOpenDocument = async (storagePath?: string | null) => {
    if (!storagePath) return;
    setDocViewError(null);
    const { url, error } = await getCandidateDocumentSignedUrl(storagePath, 300, 'candidate');
    if (error || !url) {
      setDocViewError(error || 'Unable to generate secure document link. Please refresh and try again.');
      return;
    }
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      setDocViewError('Pop-up blocked by browser. Please allow pop-ups to view your document.');
    }
  };

  const handleUpload = async (docType: string, docLabel: string, file: File) => {
    if (!user || !profile || !selectedApp || isDocStageLocked) return;
    setDocViewError(null);
    const check = validateDocumentUpload(file);
    if (!check.valid) {
      setDocViewError(check.error || 'Invalid document file.');
      return;
    }
    setUploading(docType);
    const { error } = await uploadCandidateDocument(user.id, profile.id, selectedApp, file, docType, docLabel);
    if (error) {
      setDocViewError(error.message || 'Document upload failed. Please try again.');
      setUploading(null);
      return;
    }
    const { data } = await getMyDocuments(profile.id);
    setDocuments(data ?? []);
    setUploading(null);
  };

  if (loading) {
    return <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-16 bg-white animate-pulse rounded-xl border border-primary-100" />)}</div>;
  }

  if (applications.length === 0) {
    return (
      <div className="space-y-4 max-w-5xl mx-auto">
        <div className="flex items-center justify-between">
          <Link
            to="/candidate/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-all duration-200 hover:-translate-x-0.5 group"
          >
            <span className="transition-transform duration-200 group-hover:-translate-x-1">←</span> Back to Dashboard
          </Link>
        </div>
        <div className="bg-white rounded-2xl border border-primary-100 p-6 sm:p-8 text-center">
          <FolderOpen className="w-10 h-10 text-primary-200 mx-auto mb-2.5" />
          <p className="font-bold text-primary-600 text-base sm:text-lg mb-1.5">No Active Applications</p>
          <p className="text-primary-500 text-xs sm:text-sm">Documents will appear here after you submit an application.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-5xl mx-auto pb-12 font-sans text-slate-900">
      {/* Back to Dashboard */}
      <div className="flex items-center justify-between">
        <Link
          to="/candidate/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-all duration-200 hover:-translate-x-0.5 group"
        >
          <span className="transition-transform duration-200 group-hover:-translate-x-1">←</span> Back to Dashboard
        </Link>
      </div>

      {docViewError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          <span>{docViewError}</span>
          <button
            type="button"
            onClick={() => setDocViewError(null)}
            className="text-red-500 hover:text-red-700 shrink-0"
            aria-label="Dismiss document error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Application selector */}
      {applications.length > 1 && (
        <div>
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Select Application</p>
          <div className="flex flex-wrap gap-2">
            {applications.map(a => {
              const j = journeys[a.id];
              const st = j?.stages.find(s => s.id === 'document_verification');
              const isSelected = selectedApp === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => setSelectedApp(a.id)}
                  className={`text-xs font-semibold px-4 py-2 rounded-xl border transition-all ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <span className="truncate max-w-[140px] inline-block align-bottom">{a.job_posting?.title ?? a.application_number}</span>
                  {st?.isLocked && <Lock className="w-2.5 h-2.5 inline-block ml-1 opacity-60 text-amber-500" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Current application context */}
      {selectedAppData && (
        <div className="bg-slate-50 rounded-2xl border border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
          <div>
            <span className="font-bold text-slate-900">{selectedAppData.job_posting?.title}</span>
            <span className="mx-2 text-slate-300">·</span>
            <span className="font-mono text-xs text-slate-500">{selectedAppData.application_number}</span>
          </div>
          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 self-start sm:self-auto">
            Stage 5: Document Verification
          </span>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────────
          STRICT SEQUENTIAL WORKFLOW ENFORCEMENT GUARD FOR DOCUMENTS
         ───────────────────────────────────────────────────────────────────────────── */}
      {isDocStageLocked ? (
        <div className="bg-white rounded-3xl border-2 border-amber-200 p-8 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-3 py-1 rounded-full">
              Sequential Workflow Locked
            </span>
            <h3 className="text-lg font-black text-slate-900 pt-2">
              Stage 5: Document Verification is Locked
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed font-medium">
              {docStage?.lockReason ||
                PREREQUISITE_LOCK_MESSAGES.document_verification ||
                'Document Verification will unlock after the interview process is completed and the candidate is selected.'}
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
      ) : (
        /* Document upload list */
        <div className="space-y-3">
          {requiredDocs.map((req, idx) => {
            const uploaded = appDocs.find(d => d.document_type === req.type);
            const cfg = DOC_STATUS[uploaded?.status ?? 'pending'];
            const Icon = cfg.icon;
            const isMandatory = req.mandatory !== false;
            return (
              <motion.div key={req.type}
                initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.06 }}
                className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs"
              >
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl ${cfg.bg} flex items-center justify-center shrink-0`}>
                    <Icon className={`w-5 h-5 ${cfg.color}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-slate-900 text-sm">{req.label} {isMandatory && <span className="text-red-500 ml-1">*</span>}</p>
                    <p className={`text-xs font-semibold mt-0.5 ${cfg.color}`}>{cfg.label}</p>
                    {uploaded?.file_name && (
                      <p className="text-xs text-slate-400 truncate mt-0.5">{uploaded.file_name}</p>
                    )}
                    {uploaded?.rejection_reason && (
                      <p className="text-xs text-red-600 mt-1">{uploaded.rejection_reason}</p>
                    )}
                  </div>
                  <div className="shrink-0 flex items-center gap-2">
                    {uploaded?.storage_path && (
                      <button
                        type="button"
                        onClick={() => handleOpenDocument(uploaded.storage_path)}
                        title="Open document securely"
                        className="p-2 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-600 transition-colors"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </button>
                    )}
                    {(!uploaded || uploaded.status === 'pending' || uploaded.status === 'correction_required' || uploaded.status === 'rejected') && (
                      <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all ${
                        uploading === req.type
                          ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                          : 'bg-emerald-800 text-white hover:bg-emerald-700'
                      }`}>
                        {uploading === req.type
                          ? <Loader2 className="w-3 h-3 animate-spin" />
                          : <Upload className="w-3 h-3" />}
                        {uploadedTypes.has(req.type) ? 'Re-upload' : 'Upload'}
                        <input type="file" className="hidden"
                          accept="application/pdf,image/jpeg,image/png,image/webp"
                          disabled={uploading !== null}
                          onChange={e => {
                            const file = e.target.files?.[0];
                            if (file) handleUpload(req.type, req.label, file);
                            e.target.value = '';
                          }} />
                      </label>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
          <p className="text-xs text-slate-400 text-center pt-2">
            Accepted formats: PDF, JPEG, PNG, WEBP — Max 10MB per file
          </p>
        </div>
      )}
    </div>
  );
}
