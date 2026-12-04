import React, { useState, useEffect, useCallback } from 'react';
import {
  GraduationCap, Plus, Users, Calendar, Award, CheckCircle2, Clock,
  Filter, Search, BookOpen, MapPin, X, AlertCircle, RefreshCw,
  Loader2, UserCheck, AlertTriangle, ChevronRight, Check
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  listAllTrainingBatches,
  createTrainingBatch,
  updateTrainingBatch,
  getBatchAllocations,
  updateAllocationStatus,
  listEligibleCandidatesForTraining,
  allocateCandidateToTrainingBatch,
} from '../lib/api';
import type { RmsTrainingBatch, TrainingStatus } from '../lib/types';
import { useAuth } from '../../lib/auth/AuthContext';

interface AllocationWithDetails {
  id: string;
  application_id: string;
  training_batch_id: string;
  completion_status: TrainingStatus;
  allocated_at: string;
  completed_at?: string | null;
  application?: {
    id: string;
    application_number: string;
    status: string;
    candidate?: {
      id: string;
      candidate_id?: string;
      full_name: string;
      mobile: string;
    };
    job_posting?: {
      id: string;
      title: string;
    };
  };
}

export default function HRTraining() {
  const { user } = useAuth();
  const [batches, setBatches] = useState<RmsTrainingBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('ALL');

  // Create Batch Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [batchTitle, setBatchTitle] = useState('');
  const [batchMode, setBatchMode] = useState<'online' | 'offline' | 'hybrid'>('offline');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [trainerName, setTrainerName] = useState('');
  const [locationOrLink, setLocationOrLink] = useState('');
  const [capacity, setCapacity] = useState('30');

  // Manage Batch Modal State
  const [managedBatch, setManagedBatch] = useState<RmsTrainingBatch | null>(null);
  const [allocations, setAllocations] = useState<AllocationWithDetails[]>([]);
  const [loadingAllocations, setLoadingAllocations] = useState(false);
  const [eligibleCandidates, setEligibleCandidates] = useState<any[]>([]);
  const [selectedCandidateAppId, setSelectedCandidateAppId] = useState('');
  const [allocating, setAllocating] = useState(false);
  const [updatingAllocId, setUpdatingAllocId] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const fetchBatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchErr } = await listAllTrainingBatches({
        status: selectedFilter,
        search: searchTerm,
      });

      if (fetchErr) {
        throw new Error(fetchErr.message || 'Failed to fetch training batches.');
      }
      setBatches(data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load training batches from database.');
    } finally {
      setLoading(false);
    }
  }, [selectedFilter, searchTerm]);

  useEffect(() => {
    fetchBatches();
  }, [fetchBatches]);

  // Open Manage Batch Modal & Fetch Enrolled Allocations
  const handleOpenManage = async (batch: RmsTrainingBatch) => {
    setManagedBatch(batch);
    setLoadingAllocations(true);
    setActionSuccess(null);
    try {
      const [allocRes, eligRes] = await Promise.all([
        getBatchAllocations(batch.id),
        listEligibleCandidatesForTraining(),
      ]);
      setAllocations(allocRes.data || []);
      // Filter out candidates already allocated to this or any batch
      const alreadyAllocated = new Set((allocRes.data || []).map((a: any) => a.application_id));
      const eligible = (eligRes.data || []).filter((e: any) => !alreadyAllocated.has(e.application_id));
      setEligibleCandidates(eligible);
      if (eligible.length > 0) {
        setSelectedCandidateAppId(eligible[0].application_id);
      } else {
        setSelectedCandidateAppId('');
      }
    } catch (err: any) {
      console.error('Failed to load allocations:', err);
    } finally {
      setLoadingAllocations(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchTitle.trim()) {
      setCreateError('Batch Title is required.');
      return;
    }

    setCreateLoading(true);
    setCreateError(null);
    try {
      const { data, error: insErr } = await createTrainingBatch({
        title: batchTitle.trim(),
        mode: batchMode,
        start_date: startDate || null,
        end_date: endDate || null,
        trainer_name: trainerName.trim() || null,
        location_or_link: locationOrLink.trim() || null,
        capacity: parseInt(capacity, 10) || 30,
      });

      if (insErr || !data) {
        throw new Error(insErr?.message || 'Could not create training batch.');
      }

      setShowCreateModal(false);
      setBatchTitle('');
      setStartDate('');
      setEndDate('');
      setTrainerName('');
      setLocationOrLink('');
      fetchBatches();
    } catch (err: any) {
      setCreateError(err?.message || 'Error creating training batch.');
    } finally {
      setCreateLoading(false);
    }
  };

  const handleUpdateBatchStatus = async (newStatus: 'scheduled' | 'in_progress' | 'completed' | 'cancelled') => {
    if (!managedBatch) return;
    try {
      const { data, error: upErr } = await updateTrainingBatch(managedBatch.id, { status: newStatus });
      if (!upErr && data) {
        setManagedBatch(data);
        setActionSuccess(`Batch status updated to ${newStatus}.`);
        fetchBatches();
      }
    } catch (err) {
      console.error('Failed to update batch status:', err);
    }
  };

  const handleUpdateCandidateStatus = async (allocationId: string, newStatus: TrainingStatus) => {
    setUpdatingAllocId(allocationId);
    try {
      const { error: upErr } = await updateAllocationStatus(allocationId, newStatus);
      if (!upErr) {
        setAllocations(prev => prev.map(a => a.id === allocationId ? { ...a, completion_status: newStatus } : a));
        setActionSuccess(`Candidate training status updated to "${newStatus}".`);
      }
    } catch (err) {
      console.error('Failed to update candidate allocation:', err);
    } finally {
      setUpdatingAllocId(null);
    }
  };

  const handleAllocateCandidate = async () => {
    if (!managedBatch || !selectedCandidateAppId) return;
    setAllocating(true);
    try {
      const { error: allocErr } = await allocateCandidateToTrainingBatch(
        selectedCandidateAppId,
        managedBatch.id,
        user?.id
      );

      if (allocErr) {
        throw new Error(allocErr.message || 'Failed to allocate candidate to batch.');
      }

      setActionSuccess('Candidate successfully allocated to this batch!');
      // Refresh allocations list
      const allocRes = await getBatchAllocations(managedBatch.id);
      setAllocations(allocRes.data || []);
      // Remove from eligible list
      setEligibleCandidates(prev => prev.filter(c => c.application_id !== selectedCandidateAppId));
      setSelectedCandidateAppId('');
      fetchBatches();
    } catch (err: any) {
      alert(err.message || 'Error allocating candidate.');
    } finally {
      setAllocating(false);
    }
  };

  // Filter batches client-side for rapid text search
  const filteredBatches = batches.filter(b => {
    const s = searchTerm.toLowerCase();
    const matchesSearch = !s ||
      b.title.toLowerCase().includes(s) ||
      (b.trainer_name ?? '').toLowerCase().includes(s) ||
      (b.location_or_link ?? '').toLowerCase().includes(s);
    const matchesFilter = selectedFilter === 'ALL' || b.status.toUpperCase() === selectedFilter;
    return matchesSearch && matchesFilter;
  });

  // Calculate high-level KPI stats from actual live batches
  const totalBatches = batches.length;
  const activeBatches = batches.filter(b => b.status === 'in_progress').length;
  const totalEnrolled = batches.reduce((acc, b) => acc + (b.enrolled_count || 0), 0);
  const completedBatches = batches.filter(b => b.status === 'completed').length;

  return (
    <div className="space-y-6 font-sans text-slate-900 max-w-7xl mx-auto pb-12">
      {/* ─────────────────────────────────────────────────────────────────────────────
          1. HEADER & ACTION BAR
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-900 text-white flex items-center justify-center shadow-md">
            <GraduationCap className="w-7 h-7 text-emerald-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black text-slate-900">Training & Induction Management</h2>
              <span className="text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full border border-emerald-200">
                Live STAGING
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Manage training batches, candidate allocations, and certify completion for final appointment letters.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchBatches}
            disabled={loading}
            className="flex items-center space-x-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all disabled:opacity-50"
            title="Refresh from Database"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center space-x-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-xs transition-all hover:shadow-md"
          >
            <Plus className="w-4 h-4" />
            <span>Create Training Batch</span>
          </button>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          2. KPI STATS (Calculated from Real Database Data)
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-1.5">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Batches</span>
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-slate-900">{totalBatches}</span>
            <BookOpen className="w-5 h-5 text-emerald-600" />
          </div>
          <span className="text-[11px] text-slate-400 font-medium block">In database</span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-1.5">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">In-Progress Batches</span>
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-blue-700">{activeBatches}</span>
            <Clock className="w-5 h-5 text-blue-600" />
          </div>
          <span className="text-[11px] text-slate-400 font-medium block">Actively conducting training</span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-1.5">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Enrolled Trainees</span>
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-slate-900">{totalEnrolled}</span>
            <Users className="w-5 h-5 text-emerald-600" />
          </div>
          <span className="text-[11px] text-slate-400 font-medium block">Candidates allocated</span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-1.5">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Completed Batches</span>
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-emerald-700">{completedBatches}</span>
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
          </div>
          <span className="text-[11px] text-slate-400 font-medium block">Certified batches</span>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          3. SEARCH & STATUS FILTER BAR
         ───────────────────────────────────────────────────────────────────────────── */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            placeholder="Search by title, trainer or venue..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-50 text-xs pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-emerald-600 focus:bg-white font-medium transition-all"
          />
        </div>

        <div className="flex items-center space-x-2 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
          {['ALL', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map(status => (
            <button
              key={status}
              onClick={() => setSelectedFilter(status)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                selectedFilter === status
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────────
          4. BATCHES LIST (With Loading, Error, Empty & Ready States)
         ───────────────────────────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-28 bg-white animate-pulse rounded-2xl border border-slate-200" />
          ))}
        </div>
      ) : error ? (
        <div className="bg-red-50 border border-red-200 p-8 rounded-3xl text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-red-600 mx-auto" />
          <h3 className="font-bold text-red-900 text-sm">{error}</h3>
          <button
            onClick={fetchBatches}
            className="px-4 py-2 bg-red-600 text-white font-bold text-xs rounded-xl hover:bg-red-700 transition-colors"
          >
            Retry Database Connection
          </button>
        </div>
      ) : filteredBatches.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-3">
          <BookOpen className="w-12 h-12 text-slate-300 mx-auto" />
          <h3 className="font-bold text-slate-800 text-base">No Training Batches Found</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {batches.length === 0
              ? 'No training batches currently exist in the database. Create your first batch to start allocating candidates.'
              : 'No batches match your active search or filter criteria.'}
          </p>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-xl shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" /> Create New Batch
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredBatches.map(batch => (
            <div
              key={batch.id}
              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-600 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex items-center space-x-2 flex-wrap">
                  <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border ${
                    batch.status === 'in_progress' ? 'bg-blue-50 text-blue-800 border-blue-200' :
                    batch.status === 'completed' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
                    batch.status === 'cancelled' ? 'bg-red-50 text-red-800 border-red-200' :
                    'bg-slate-100 text-slate-700 border-slate-200'
                  }`}>
                    {batch.status}
                  </span>
                  <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded uppercase">
                    Mode: {batch.mode}
                  </span>
                  {batch.capacity && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Capacity: {batch.capacity} seats
                    </span>
                  )}
                </div>

                <h3 className="font-extrabold text-slate-900 text-base">{batch.title}</h3>

                <div className="flex flex-wrap items-center gap-y-1 gap-x-4 text-xs text-slate-500 font-medium">
                  {batch.trainer_name && (
                    <span>Trainer / Coordinator: <strong className="text-slate-800">{batch.trainer_name}</strong></span>
                  )}
                  {batch.location_or_link && (
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span className="text-slate-700">{batch.location_or_link}</span>
                    </span>
                  )}
                  {(batch.start_date || batch.end_date) && (
                    <span className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
                      <Calendar className="w-3 h-3 text-slate-400" />
                      {batch.start_date || 'TBD'} to {batch.end_date || 'TBD'}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center space-x-6 border-t md:border-t-0 pt-3 md:pt-0 border-slate-100">
                <div className="text-right space-y-0.5">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Allocated</span>
                  <span className="text-base font-black text-emerald-800">
                    {batch.enrolled_count || 0} / {batch.capacity || '∞'}
                  </span>
                </div>

                <button
                  onClick={() => handleOpenManage(batch)}
                  className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-xs transition-all hover:shadow-md flex items-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Manage Batch</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────────
          5. CREATE TRAINING BATCH MODAL
         ───────────────────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {showCreateModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white rounded-3xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden"
            >
              <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-emerald-400" />
                  <span className="font-extrabold text-sm">Create New Training Batch</span>
                </div>
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateBatch} className="p-6 space-y-4">
                {createError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{createError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Batch Title *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Agri-Operations & Field Training Batch 2026-A"
                    value={batchTitle}
                    onChange={(e) => setBatchTitle(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:border-emerald-600 focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Mode *</label>
                    <select
                      value={batchMode}
                      onChange={(e: any) => setBatchMode(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-emerald-600 focus:bg-white"
                    >
                      <option value="offline">Offline (In-Person)</option>
                      <option value="online">Online (Virtual)</option>
                      <option value="hybrid">Hybrid</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Capacity</label>
                    <input
                      type="number"
                      min="1"
                      value={capacity}
                      onChange={(e) => setCapacity(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:border-emerald-600 focus:bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Start Date</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-600 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">End Date</label>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-600 focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Trainer / Coordinator</label>
                  <input
                    type="text"
                    placeholder="e.g. Dr. S. K. Deshmukh"
                    value={trainerName}
                    onChange={(e) => setTrainerName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:border-emerald-600 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Venue or Meeting Link</label>
                  <input
                    type="text"
                    placeholder="e.g. VANAMATI Regional Training Institute, Nagpur"
                    value={locationOrLink}
                    onChange={(e) => setLocationOrLink(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:border-emerald-600 focus:bg-white"
                  />
                </div>

                <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={createLoading}
                    className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {createLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                    <span>Save Training Batch</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ─────────────────────────────────────────────────────────────────────────────
          6. MANAGE BATCH DRAWER / MODAL (Enrolled Candidates & Status Operations)
         ───────────────────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {managedBatch && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden my-6"
            >
              {/* Modal Top Bar */}
              <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
                <div>
                  <h3 className="font-extrabold text-sm">{managedBatch.title}</h3>
                  <p className="text-[11px] text-slate-400">
                    Mode: {managedBatch.mode} • Venue: {managedBatch.location_or_link || 'TBD'}
                  </p>
                </div>
                <button
                  onClick={() => setManagedBatch(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-6">
                {actionSuccess && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{actionSuccess}</span>
                  </div>
                )}

                {/* Batch Status Switcher */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Batch Status</span>
                    <span className="text-sm font-extrabold text-slate-900 uppercase">{managedBatch.status}</span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(['scheduled', 'in_progress', 'completed', 'cancelled'] as const).map(st => (
                      <button
                        key={st}
                        onClick={() => handleUpdateBatchStatus(st)}
                        disabled={managedBatch.status === st}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          managedBatch.status === st
                            ? 'bg-emerald-700 text-white'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        Set {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Allocate New Candidate Section */}
                <div className="bg-emerald-50/60 p-4 rounded-2xl border border-emerald-200 space-y-2">
                  <span className="text-xs font-bold text-emerald-950 uppercase tracking-wider block">
                    Allocate Eligible Candidate to this Batch
                  </span>
                  <div className="flex flex-col sm:flex-row items-center gap-2.5">
                    <select
                      value={selectedCandidateAppId}
                      onChange={(e) => setSelectedCandidateAppId(e.target.value)}
                      disabled={eligibleCandidates.length === 0}
                      className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-600"
                    >
                      {eligibleCandidates.length === 0 ? (
                        <option value="">No unallocated candidates with signed letter & paid fee</option>
                      ) : (
                        eligibleCandidates.map((c: any) => (
                          <option key={c.application_id} value={c.application_id}>
                            {c.application?.candidate?.full_name || 'Candidate'} (App: #{c.application?.application_number}) - {c.application?.job_posting?.title}
                          </option>
                        ))
                      )}
                    </select>

                    <button
                      onClick={handleAllocateCandidate}
                      disabled={allocating || !selectedCandidateAppId}
                      className="w-full sm:w-auto px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-xl transition-all shadow-xs shrink-0 disabled:opacity-50 flex items-center justify-center gap-1.5"
                    >
                      {allocating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                      <span>Allocate Trainee</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-emerald-800 font-medium">
                    Only candidates who have signed their provisional appointment letter and satisfied their onboarding fee appear in this list.
                  </p>
                </div>

                {/* Candidate Allocations List */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-sm text-slate-900">Enrolled Candidates ({allocations.length})</h4>
                    <span className="text-xs text-slate-500 font-medium">Click status to update completion</span>
                  </div>

                  {loadingAllocations ? (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-emerald-600" />
                      Loading candidate allocations...
                    </div>
                  ) : allocations.length === 0 ? (
                    <div className="p-8 bg-slate-50 border border-slate-200 rounded-2xl text-center text-xs text-slate-500 font-medium">
                      No candidates currently allocated to this training batch.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white max-h-80 overflow-y-auto">
                      {allocations.map(alloc => {
                        const cand = alloc.application?.candidate;
                        const isUpdating = updatingAllocId === alloc.id;
                        return (
                          <div key={alloc.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-xs text-slate-900">
                                  {cand?.full_name || 'Candidate'}
                                </span>
                                {cand?.candidate_id && (
                                  <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                    {cand.candidate_id}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 font-medium">
                                App: #{alloc.application?.application_number} • {alloc.application?.job_posting?.title} • Mobile: {cand?.mobile || 'N/A'}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {(['in_progress', 'completed', 'absent'] as const).map(status => (
                                <button
                                  key={status}
                                  disabled={isUpdating}
                                  onClick={() => handleUpdateCandidateStatus(alloc.id, status)}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all uppercase ${
                                    alloc.completion_status === status
                                      ? status === 'completed'
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : status === 'absent'
                                        ? 'bg-red-600 text-white shadow-xs'
                                        : 'bg-blue-600 text-white shadow-xs'
                                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                  }`}
                                >
                                  {status}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end">
                <button
                  onClick={() => setManagedBatch(null)}
                  className="px-4 py-2 bg-slate-900 text-white font-bold text-xs rounded-xl hover:bg-slate-800 transition-colors"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
