import React, { useState, useEffect } from 'react';
import {
  Building2,
  Users,
  Search,
  Filter,
  CheckCircle2,
  XCircle,
  Clock,
  Calendar,
  Award,
  FileCheck,
  CreditCard,
  GraduationCap,
  Sparkles,
  RefreshCw,
  Eye,
  Sliders,
  AlertCircle
} from 'lucide-react';
import {
  getAllPartnerApplications,
  updateScreeningStatus,
  getAllMeetingSlotsAdmin,
  createMeetingSlotAdmin,
  submitEvaluation,
  issueProvisionalSelection,
  getApplicationDocuments,
  verifyPartnerDocument,
  finalizeAllDocumentsVerified,
  issueFinalSelection,
  getOnboardingTasks,
  completeOnboardingTaskAdmin,
  activateOfficialPartner,
  getDistrictCapacities,
  updateDistrictCapacity,
} from '../api';
import type {
  EdbpApplication,
  EdbpMeetingSlot,
  EdbpDocument,
  EdbpOnboardingTask,
  EdbpDistrictCapacity,
} from '../types';

export default function PartnerAdminManagement() {
  const [activeSection, setActiveSection] = useState<'applications' | 'slots' | 'evaluations' | 'capacity'>('applications');
  const [loading, setLoading] = useState(false);
  const [applications, setApplications] = useState<EdbpApplication[]>([]);
  const [selectedApp, setSelectedApp] = useState<EdbpApplication | null>(null);
  const [slots, setSlots] = useState<EdbpMeetingSlot[]>([]);
  const [capacities, setCapacities] = useState<EdbpDistrictCapacity[]>([]);
  const [appDocs, setAppDocs] = useState<EdbpDocument[]>([]);
  const [appTasks, setAppTasks] = useState<EdbpOnboardingTask[]>([]);

  // Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Action states
  const [screeningRemarks, setScreeningRemarks] = useState('');
  const [evalScores, setEvalScores] = useState({
    business_experience_score: 12,
    financial_capacity_score: 18,
    agri_knowledge_score: 13,
    district_network_score: 14,
    infrastructure_score: 9,
    business_plan_score: 13,
    leadership_score: 9,
    recommendation_band: 'highly_recommended' as const,
    meeting_observations: 'Strong local agribusiness background with active rural network.',
  });

  // New Slot Form State
  const [newSlot, setNewSlot] = useState({
    slot_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    start_time: '11:00',
    end_time: '11:30',
    duration_minutes: 30,
    meeting_mode: 'online' as const,
    meeting_link: 'https://meet.google.com/abf-maha-agri-edbp',
  });

  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const { data: apps } = await getAllPartnerApplications();
      setApplications(apps);
      if (apps.length > 0 && !selectedApp) {
        setSelectedApp(apps[0]);
      }

      const { data: s } = await getAllMeetingSlotsAdmin();
      setSlots(s);

      const { data: caps } = await getDistrictCapacities();
      setCapacities(caps);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (selectedApp) {
      getApplicationDocuments(selectedApp.id).then(({ data }) => setAppDocs(data));
      getOnboardingTasks(selectedApp.id).then(({ data }) => setAppTasks(data));
    }
  }, [selectedApp]);

  // Actions
  const handleScreening = async (status: 'eligible' | 'not_eligible' | 'clarification_required') => {
    if (!selectedApp) return;
    const { data } = await updateScreeningStatus(selectedApp.id, status, screeningRemarks || 'Screening evaluated by State Admin');
    setFeedbackMsg(`Application marked as ${status.toUpperCase()}`);
    loadData();
    setSelectedApp(data);
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    await createMeetingSlotAdmin(newSlot);
    setFeedbackMsg('New meeting slot created successfully.');
    loadData();
  };

  const handleSubmitEval = async () => {
    if (!selectedApp) return;
    await submitEvaluation(selectedApp.id, evalScores);
    setFeedbackMsg('Evaluation submitted and score recorded.');
    loadData();
  };

  const handleProvisionalSelect = async () => {
    if (!selectedApp) return;
    const { data } = await issueProvisionalSelection(selectedApp.id);
    setFeedbackMsg('Provisional Selection issued to applicant.');
    loadData();
    setSelectedApp(data);
  };

  const handleVerifyDoc = async (docId: string, status: 'verified' | 'rejected') => {
    await verifyPartnerDocument(docId, status);
    setFeedbackMsg(`Document status updated to ${status}`);
    if (selectedApp) {
      const { data } = await getApplicationDocuments(selectedApp.id);
      setAppDocs(data);
    }
  };

  const handleFinalizeAllDocs = async () => {
    if (!selectedApp) return;
    const { data } = await finalizeAllDocumentsVerified(selectedApp.id);
    setFeedbackMsg('All documents verified successfully.');
    loadData();
    setSelectedApp(data);
  };

  const handleFinalSelection = async (decision: 'selected' | 'waitlisted' | 'rejected') => {
    if (!selectedApp) return;
    const { data } = await issueFinalSelection(selectedApp.id, decision, 'Approved by Management');
    setFeedbackMsg(`Final Selection decision: ${decision.toUpperCase()}`);
    loadData();
    setSelectedApp(data);
  };

  const handleCompleteTask = async (taskId: string) => {
    await completeOnboardingTaskAdmin(taskId);
    setFeedbackMsg('Onboarding task approved.');
    if (selectedApp) {
      const { data } = await getOnboardingTasks(selectedApp.id);
      setAppTasks(data);
    }
  };

  const handleActivatePartner = async () => {
    if (!selectedApp) return;
    const { data } = await activateOfficialPartner(selectedApp.id, selectedApp.preferred_district);
    setFeedbackMsg(`Partner successfully activated! Official Partner ID: ${data?.partner_id}`);
    loadData();
    setSelectedApp(data);
  };

  const handleCapacityChange = async (capId: string, newSeats: number) => {
    await updateDistrictCapacity(capId, newSeats, 'open');
    setFeedbackMsg('District partner capacity updated.');
    loadData();
  };

  const filteredApps = applications.filter((a) => {
    const matchSearch =
      a.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.application_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.mobile.includes(searchQuery);
    const matchDist = districtFilter ? a.preferred_district === districtFilter : true;
    const matchStatus = statusFilter ? a.status === statusFilter : true;
    return matchSearch && matchDist && matchStatus;
  });

  return (
    <div className="min-h-screen bg-slate-100 p-4 sm:p-6 lg:p-8 space-y-6 text-slate-800">
      {/* Top Banner */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-600" />
            District Business Partner Management Console
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            MAHA-AGRI State Admin • 12-Stage Evaluation, Approval & Allocation Hub
          </p>
        </div>
        <div className="flex items-center gap-2">
          {[
            { id: 'applications', label: 'Applications Queue' },
            { id: 'slots', label: 'Meeting Slots' },
            { id: 'capacity', label: 'District Quota' },
          ].map((sec) => (
            <button
              key={sec.id}
              onClick={() => setActiveSection(sec.id as any)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSection === sec.id
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {sec.label}
            </button>
          ))}
        </div>
      </div>

      {feedbackMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{feedbackMsg}</span>
          </div>
          <button onClick={() => setFeedbackMsg(null)} className="text-emerald-700 font-bold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* SECTION 1: APPLICATIONS & WORKFLOW PROCESSING */}
      {activeSection === 'applications' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Applications Left Column (5 Cols) */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-4 space-y-4 shadow-sm flex flex-col h-[750px]">
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by name, app no, or phone..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 outline-none focus:border-emerald-600"
                />
              </div>
              <div className="flex gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-full px-2 py-1.5 text-[11px] rounded-lg border border-slate-200 outline-none"
                >
                  <option value="">All Statuses</option>
                  <option value="submitted">Submitted</option>
                  <option value="eligible_for_meeting">Eligible for Meeting</option>
                  <option value="meeting_scheduled">Meeting Scheduled</option>
                  <option value="provisionally_selected">Provisionally Selected</option>
                  <option value="documents_verified">Documents Verified</option>
                  <option value="finally_selected">Finally Selected</option>
                  <option value="official_district_partner">Official Partner</option>
                </select>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 space-y-2 pr-1">
              {filteredApps.map((a) => (
                <div
                  key={a.id}
                  onClick={() => setSelectedApp(a)}
                  className={`p-3 rounded-xl border text-xs cursor-pointer transition-all ${
                    selectedApp?.id === a.id
                      ? 'border-emerald-600 bg-emerald-50/50 shadow-xs'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono font-bold text-slate-800">{a.application_number}</span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                      {a.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900">{a.full_name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    District: <strong>{a.preferred_district}</strong> • Phone: {a.mobile}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Application Detail & Actions Right Column (7 Cols) */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm overflow-y-auto h-[750px] space-y-6">
            {selectedApp ? (
              <>
                <div className="border-b pb-4 flex items-start justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">{selectedApp.full_name}</h2>
                    <p className="text-xs text-slate-500 font-mono">
                      {selectedApp.application_number} • {selectedApp.preferred_district} District
                    </p>
                  </div>
                  <span className="text-xs font-bold font-mono bg-emerald-50 text-emerald-800 px-3 py-1 rounded-lg border border-emerald-200">
                    {selectedApp.status.toUpperCase()}
                  </span>
                </div>

                {/* Screening Action Block */}
                <div className="p-4 bg-slate-50 rounded-xl border space-y-3">
                  <h3 className="font-bold text-xs text-slate-800 uppercase tracking-wider">
                    Stage 4: Admin Screening Decision
                  </h3>
                  <textarea
                    rows={2}
                    value={screeningRemarks}
                    onChange={(e) => setScreeningRemarks(e.target.value)}
                    placeholder="Enter screening review observations..."
                    className="w-full p-2 text-xs border rounded-lg bg-white outline-none"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleScreening('eligible')}
                      className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                    >
                      Mark Eligible for Meeting
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScreening('not_eligible')}
                      className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                    >
                      Mark Not Eligible
                    </button>
                  </div>
                </div>

                {/* 100-Point Final Evaluation Block */}
                <div className="p-4 bg-slate-50 rounded-xl border space-y-3">
                  <h3 className="font-bold text-xs text-slate-800 uppercase tracking-wider">
                    Stage 6: 100-Point Evaluation Sheet
                  </h3>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-[11px] text-slate-600">Business Experience (Max 15)</label>
                      <input
                        type="number"
                        max={15}
                        min={0}
                        value={evalScores.business_experience_score}
                        onChange={(e) => setEvalScores({ ...evalScores, business_experience_score: parseInt(e.target.value) || 0 })}
                        className="w-full p-1.5 border rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600">Financial Capacity (Max 20)</label>
                      <input
                        type="number"
                        max={20}
                        min={0}
                        value={evalScores.financial_capacity_score}
                        onChange={(e) => setEvalScores({ ...evalScores, financial_capacity_score: parseInt(e.target.value) || 0 })}
                        className="w-full p-1.5 border rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600">Agri Knowledge (Max 15)</label>
                      <input
                        type="number"
                        max={15}
                        min={0}
                        value={evalScores.agri_knowledge_score}
                        onChange={(e) => setEvalScores({ ...evalScores, agri_knowledge_score: parseInt(e.target.value) || 0 })}
                        className="w-full p-1.5 border rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600">District Network (Max 15)</label>
                      <input
                        type="number"
                        max={15}
                        min={0}
                        value={evalScores.district_network_score}
                        onChange={(e) => setEvalScores({ ...evalScores, district_network_score: parseInt(e.target.value) || 0 })}
                        className="w-full p-1.5 border rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600">Infrastructure (Max 10)</label>
                      <input
                        type="number"
                        max={10}
                        min={0}
                        value={evalScores.infrastructure_score}
                        onChange={(e) => setEvalScores({ ...evalScores, infrastructure_score: parseInt(e.target.value) || 0 })}
                        className="w-full p-1.5 border rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600">Business Plan (Max 15)</label>
                      <input
                        type="number"
                        max={15}
                        min={0}
                        value={evalScores.business_plan_score}
                        onChange={(e) => setEvalScores({ ...evalScores, business_plan_score: parseInt(e.target.value) || 0 })}
                        className="w-full p-1.5 border rounded-lg bg-white font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleSubmitEval}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg cursor-pointer"
                  >
                    Save & Submit Evaluation Scores
                  </button>
                </div>

                {/* Provisional Selection Action */}
                <div className="p-4 bg-slate-50 rounded-xl border flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-xs text-slate-800">Stage 7: Issue Provisional Selection</h3>
                    <p className="text-[11px] text-slate-500">Unlocks KYC document upload stage for candidate.</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleProvisionalSelect}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg cursor-pointer"
                  >
                    Issue Provisional Selection
                  </button>
                </div>

                {/* Document Verification Block */}
                <div className="p-4 bg-slate-50 rounded-xl border space-y-3">
                  <h3 className="font-bold text-xs text-slate-800 uppercase tracking-wider">
                    Stage 8: Uploaded Document Verification
                  </h3>
                  {appDocs.length === 0 ? (
                    <p className="text-xs text-slate-400">No documents submitted yet by applicant.</p>
                  ) : (
                    <div className="space-y-2">
                      {appDocs.map((doc) => (
                        <div key={doc.id} className="p-2.5 bg-white rounded-lg border flex items-center justify-between text-xs">
                          <div>
                            <span className="font-bold text-slate-800 block">{doc.document_name}</span>
                            <span className="text-[10px] text-slate-400 uppercase">{doc.verification_status}</span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleVerifyDoc(doc.id, 'verified')}
                              className="px-2.5 py-1 bg-emerald-50 text-emerald-800 rounded font-bold hover:bg-emerald-100"
                            >
                              Verify
                            </button>
                            <button
                              onClick={() => handleVerifyDoc(doc.id, 'rejected')}
                              className="px-2.5 py-1 bg-rose-50 text-rose-800 rounded font-bold hover:bg-rose-100"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={handleFinalizeAllDocs}
                        className="px-4 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer mt-2"
                      >
                        Finalize All Documents Verified
                      </button>
                    </div>
                  )}
                </div>

                {/* Final Selection Action */}
                <div className="p-4 bg-slate-50 rounded-xl border flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-xs text-slate-800">Stage 9: Final Selection Confirmation</h3>
                    <p className="text-[11px] text-slate-500">Authorizes onboarding payment collection.</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleFinalSelection('selected')}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg cursor-pointer"
                    >
                      Finally Select
                    </button>
                    <button
                      type="button"
                      onClick={() => handleFinalSelection('waitlisted')}
                      className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg cursor-pointer"
                    >
                      Waitlist
                    </button>
                  </div>
                </div>

                {/* Onboarding Checklist Verification */}
                <div className="p-4 bg-slate-50 rounded-xl border space-y-3">
                  <h3 className="font-bold text-xs text-slate-800 uppercase tracking-wider">
                    Stage 11: Onboarding Checklist Verification
                  </h3>
                  {appTasks.length === 0 ? (
                    <p className="text-xs text-slate-400">Onboarding checklist unlocks after payment.</p>
                  ) : (
                    <div className="space-y-2">
                      {appTasks.map((t) => (
                        <div key={t.id} className="p-2.5 bg-white rounded-lg border flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800">{t.title}</span>
                          {t.status === 'verified' ? (
                            <span className="text-emerald-700 font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                            </span>
                          ) : (
                            <button
                              onClick={() => handleCompleteTask(t.id)}
                              className="px-3 py-1 bg-emerald-600 text-white font-bold text-[11px] rounded"
                            >
                              Approve Task
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Final Official Partner Activation */}
                <div className="p-5 bg-gradient-to-r from-emerald-900 to-slate-900 text-white rounded-xl flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-sm">Stage 12: Activate Official District Partner</h3>
                    <p className="text-xs text-slate-300">Generates formal partner credential and reserves quota seat.</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleActivatePartner}
                    className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs rounded-xl cursor-pointer"
                  >
                    Activate Official Partner
                  </button>
                </div>
              </>
            ) : (
              <div className="text-center py-20 text-slate-400 text-xs">Select an application from the queue.</div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: MEETING SLOTS MANAGEMENT */}
      {activeSection === 'slots' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 bg-white rounded-2xl border p-5 space-y-4 shadow-sm">
            <h3 className="font-bold text-sm text-slate-900 border-b pb-2">Create Meeting Slot</h3>
            <form onSubmit={handleCreateSlot} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  value={newSlot.slot_date}
                  onChange={(e) => setNewSlot({ ...newSlot, slot_date: e.target.value })}
                  className="w-full p-2 border rounded-lg"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Start Time</label>
                  <input
                    type="time"
                    value={newSlot.start_time}
                    onChange={(e) => setNewSlot({ ...newSlot, start_time: e.target.value })}
                    className="w-full p-2 border rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">End Time</label>
                  <input
                    type="time"
                    value={newSlot.end_time}
                    onChange={(e) => setNewSlot({ ...newSlot, end_time: e.target.value })}
                    className="w-full p-2 border rounded-lg"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Meeting Link</label>
                <input
                  type="text"
                  value={newSlot.meeting_link}
                  onChange={(e) => setNewSlot({ ...newSlot, meeting_link: e.target.value })}
                  className="w-full p-2 border rounded-lg font-mono text-[11px]"
                  required
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl cursor-pointer"
              >
                Create Slot
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 bg-white rounded-2xl border p-5 shadow-sm space-y-3">
            <h3 className="font-bold text-sm text-slate-900 border-b pb-2">Existing Meeting Slots</h3>
            <div className="space-y-2">
              {slots.map((s) => (
                <div key={s.id} className="p-3 bg-slate-50 border rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <span className="font-bold text-slate-800">{s.slot_date}</span> • {s.start_time} to {s.end_time} ({s.duration_minutes}m)
                    <span className="text-[11px] text-slate-500 block font-mono">{s.meeting_link}</span>
                  </div>
                  <span className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase ${
                    s.status === 'available' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {s.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: DISTRICT QUOTA / CAPACITY */}
      {activeSection === 'capacity' && (
        <div className="bg-white rounded-2xl border p-6 shadow-sm space-y-4">
          <h3 className="font-bold text-sm text-slate-900 border-b pb-2">District Partner Quota & Seat Allocation</h3>
          <p className="text-xs text-slate-500">
            Management-controlled partner allocation per district across Maharashtra:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {capacities.map((cap) => (
              <div key={cap.id} className="p-3.5 bg-slate-50 rounded-xl border flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-slate-800 block">{cap.district_name}</span>
                  <span className="text-[11px] text-slate-500">
                    Occupied: <strong>{cap.occupied_seats}</strong> of <strong>{cap.allocated_seats}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={10}
                    defaultValue={cap.allocated_seats}
                    onBlur={(e) => handleCapacityChange(cap.id, parseInt(e.target.value) || 2)}
                    className="w-12 p-1 border rounded text-center font-bold bg-white"
                  />
                  <span className="text-[10px] text-slate-400">seats</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
