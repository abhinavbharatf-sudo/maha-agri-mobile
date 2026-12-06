/**
 * MAHA-AGRI Recruitment Management System (RMS)
 * Dedicated Typed API Module for Interview Sessions, Calendar, and Evaluations.
 *
 * Provides typed TypeScript functions interfacing with Supabase RPCs and tables
 * for Candidate Interview Scheduling, Live Interview Workspace Cockpit, Technical
 * Interruption Handling, No-Show Reattempts, and Evaluator Rubrics.
 */

import { supabase, candidateSupabase } from '../../lib/supabase/client';

// ============================================================================
// TypeScript Interfaces & Types
// ============================================================================

export interface PauseEvent {
  paused_at: string;
  resumed_at?: string | null;
  duration_ms?: number | null;
  reason?: string | null;
}

export interface InterviewSession {
  id: string;
  booking_id: string;
  scheduled_start?: string | null;
  actual_start?: string | null;
  actual_end?: string | null;
  status: 'scheduled' | 'in_progress' | 'paused' | 'interrupted' | 'completed' | 'cancelled';
  pause_events?: PauseEvent[] | null;
  total_pause_ms?: number | null;
  interruption_reason?: string | null;
  interviewer_joined_at?: string | null;
  candidate_joined_at?: string | null;
  meeting_link?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  interruptions?: TechnicalInterruption[];
  booking?: any;
}

export interface TechnicalInterruption {
  id: string;
  booking_id: string;
  session_id?: string | null;
  reported_by?: string | null;
  interruption_type: string;
  started_at: string;
  resolved_at?: string | null;
  duration_ms?: number;
  elapsed_interview_ms?: number;
  notes?: string | null;
  created_at: string;
}

export interface NoShowRequest {
  id: string;
  booking_id: string;
  candidate_profile_id?: string | null;
  application_id?: string | null;
  no_show_at: string;
  reason?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_notes?: string | null;
  expiry_date?: string | null;
  reattempt_booking_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvaluationTemplate {
  id: string;
  job_posting_id?: string | null;
  name: string;
  round_number: number;
  is_active: boolean;
  scoring_method: string;
  total_marks: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvaluationCriterion {
  id: string;
  template_id: string;
  name: string;
  max_marks: number;
  weight: number;
  sort_order: number;
  created_at: string;
}

export interface InterviewRound {
  id: string;
  job_posting_id?: string | null;
  round_number: number;
  round_name: string;
  evaluation_template_id?: string | null;
  pass_minimum_marks: number;
  is_active: boolean;
  created_at: string;
}

export interface AvailableCalendarSlot {
  id: string;
  job_posting_id: string;
  slot_date: string;
  slot_time: string;
  mode: 'online' | 'offline' | 'hybrid' | string;
  location_or_link?: string | null;
  meeting_link?: string | null;
  capacity: number;
  booked_count: number;
  status: string;
  round_number?: number;
  interviewer_name?: string | null;
  created_at: string;
}

// ============================================================================
// Internal Client Resolver
// ============================================================================

/**
 * Resolves the appropriate Supabase client.
 * Prioritizes candidateSupabase if a candidate session is active,
 * otherwise falls back to the default staff Supabase client.
 */
async function getClient() {
  try {
    const candidateSession = (await candidateSupabase.auth.getSession()).data.session;
    if (candidateSession) {
      return candidateSupabase;
    }
  } catch {
    // Proceed with primary client
  }
  return supabase;
}

// ============================================================================
// API Functions
// ============================================================================

/**
 * 1. Fetch available interview slots for a given job posting and calendar month.
 * Calls the `rms_get_available_interview_slots` RPC with fallback to table query.
 */
export async function getAvailableCalendarSlots(
  jobPostingId: string,
  monthYear: string
): Promise<AvailableCalendarSlot[]> {
  const client = await getClient();

  try {
    const { data, error } = await (client.rpc as any)('rms_get_available_interview_slots', {
      p_job_posting_id: jobPostingId || null,
      p_month_year: monthYear || null,
    });

    if (!error && Array.isArray(data)) {
      return data as AvailableCalendarSlot[];
    }

    if (error) {
      console.warn('[interviewSessionsApi] RPC rms_get_available_interview_slots error, trying fallback:', error.message);
    }
  } catch (err) {
    console.warn('[interviewSessionsApi] RPC call failed, using fallback query:', err);
  }

  // Fallback direct table query
  try {
    let query = (client.from('rms_interview_slots') as any)
      .select('id, job_posting_id, slot_date, slot_time, mode, location_or_link, meeting_link, capacity, booked_count, status, round_number, interviewer_name, created_at')
      .in('status', ['open', 'available', 'live'])
      .gte('slot_date', new Date().toISOString().slice(0, 10))
      .order('slot_date', { ascending: true })
      .order('slot_time', { ascending: true });

    if (jobPostingId) {
      query = query.eq('job_posting_id', jobPostingId);
    }

    if (monthYear) {
      const [yearStr, monthStr] = monthYear.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      if (!isNaN(year) && !isNaN(month)) {
        const startDate = `${monthYear}-01`;
        const nextMonth = month === 12 ? 1 : month + 1;
        const nextYear = month === 12 ? year + 1 : year;
        const endDate = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
        query = query.gte('slot_date', startDate).lt('slot_date', endDate);
      }
    }

    const { data: fallbackData, error: fallbackError } = await query;
    if (fallbackError) {
      console.error('[interviewSessionsApi] Fallback slots query error:', fallbackError);
      return [];
    }

    return (fallbackData || []).filter((s: any) => (s.booked_count ?? 0) < (s.capacity ?? 1)) as AvailableCalendarSlot[];
  } catch (fallbackEx) {
    console.error('[interviewSessionsApi] Critical error fetching slots:', fallbackEx);
    return [];
  }
}

/**
 * 2. Request candidate interview reschedule to another available slot.
 * Calls `rms_request_reschedule` RPC.
 */
export async function requestCandidateReschedule(
  bookingId: string,
  newSlotId: string,
  reason: string
): Promise<{ success: boolean; new_booking_id?: string; requires_approval?: boolean; message?: string }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_request_reschedule', {
      p_booking_id: bookingId,
      p_new_slot_id: newSlotId,
      p_reason: reason || 'Candidate requested reschedule',
    });

    if (error) {
      return {
        success: false,
        message: error.message || 'Failed to submit reschedule request',
      };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
      new_booking_id: result.request_id || result.new_booking_id,
      requires_approval: result.requires_approval === true || result.auto_approved === false,
      message: result.message || (result.success ? 'Reschedule request processed successfully' : result.error || 'Failed to reschedule'),
    };
  } catch (err: any) {
    console.error('[interviewSessionsApi] Reschedule request exception:', err);
    return {
      success: false,
      message: err.message || 'An unexpected error occurred while requesting reschedule',
    };
  }
}

/**
 * 3. Mark candidate booking as No-Show.
 * Calls `rms_mark_no_show` RPC.
 */
export async function markBookingNoShow(
  bookingId: string,
  notes?: string
): Promise<{ success: boolean; request_id?: string }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_mark_no_show', {
      p_booking_id: bookingId,
      p_notes: notes || null,
    });

    if (error) {
      console.error('[interviewSessionsApi] Error marking no-show:', error);
      return { success: false };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
      request_id: result.no_show_request_id || result.request_id,
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception marking no-show:', err);
    return { success: false };
  }
}

/**
 * 4. Submit explanation / reattempt request for a No-Show interview.
 * Calls `rms_submit_no_show_reattempt_request` RPC.
 */
export async function submitNoShowReattemptRequest(
  bookingId: string,
  reason: string
): Promise<{ success: boolean; request_id?: string; message?: string }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_submit_no_show_reattempt_request', {
      p_booking_id: bookingId,
      p_reason: reason,
    });

    if (error) {
      console.error('[interviewSessionsApi] Error submitting no-show reattempt:', error);
      return { success: false, message: error.message };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
      request_id: result.request_id,
      message: result.message || result.error,
    };
  } catch (err: any) {
    console.error('[interviewSessionsApi] Exception submitting no-show reattempt:', err);
    return { success: false, message: err?.message || 'Failed to submit reattempt appeal' };
  }
}

/**
 * 5. Start live interview session.
 * Calls `rms_start_interview_session` RPC.
 */
export async function startInterviewSession(
  bookingId: string
): Promise<{ success: boolean; session_id?: string }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_start_interview_session', {
      p_booking_id: bookingId,
    });

    if (error) {
      console.error('[interviewSessionsApi] Error starting interview session:', error);
      return { success: false };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
      session_id: result.session_id,
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception starting interview session:', err);
    return { success: false };
  }
}

/**
 * 6. End live interview session.
 * Calls `rms_end_interview_session` RPC.
 */
export async function endInterviewSession(
  sessionId: string,
  notes?: string
): Promise<{ success: boolean; session_id?: string }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_end_interview_session', {
      p_session_id: sessionId,
      p_notes: notes || null,
    });

    if (error) {
      console.error('[interviewSessionsApi] Error ending interview session:', error);
      return { success: false };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
      session_id: result.session_id || sessionId,
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception ending interview session:', err);
    return { success: false };
  }
}

/**
 * 7. Report technical interruption during live interview session.
 * Inserts record into `rms_technical_interruptions`.
 */
export async function reportTechnicalInterruption(payload: {
  sessionId: string;
  bookingId: string;
  interruptionType: string;
  startedAt: string;
  resolvedAt?: string;
  durationMs?: number;
  elapsedInterviewMs?: number;
  notes?: string;
}): Promise<{ success: boolean; interruption_id?: string }> {
  try {
    const client = await getClient();
    let reportedBy: string | null = null;
    try {
      const userRes = await client.auth.getUser();
      reportedBy = userRes.data.user?.id || null;
    } catch {}

    const insertData: any = {
      booking_id: payload.bookingId,
      session_id: payload.sessionId || null,
      interruption_type: payload.interruptionType,
      started_at: payload.startedAt,
      resolved_at: payload.resolvedAt || null,
      duration_ms: payload.durationMs ?? 0,
      elapsed_interview_ms: payload.elapsedInterviewMs ?? 0,
      notes: payload.notes || null,
      reported_by: reportedBy,
    };

    const { data, error } = await (client.from('rms_technical_interruptions') as any)
      .insert([insertData])
      .select('id')
      .single();

    if (error) {
      console.error('[interviewSessionsApi] Error reporting technical interruption:', error);
      return { success: false };
    }

    // Update status on interview session if applicable
    if (payload.sessionId) {
      try {
        await (client.from('rms_interview_sessions') as any)
          .update({
            status: 'interrupted',
            interruption_reason: payload.interruptionType + (payload.notes ? `: ${payload.notes}` : ''),
            updated_at: new Date().toISOString(),
          })
          .eq('id', payload.sessionId);
      } catch {}
    }

    return {
      success: true,
      interruption_id: data?.id,
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception reporting technical interruption:', err);
    return { success: false };
  }
}

/**
 * 8. Save evaluation draft scores and notes.
 * Calls `rms_save_evaluation_draft` RPC.
 */
export async function saveEvaluationDraft(
  bookingId: string,
  criteriaScores: Record<string, number>,
  strengths: string,
  improvements: string,
  recommendation: string,
  observations: string
): Promise<{ success: boolean; evaluation_id?: string }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_save_evaluation_draft', {
      p_booking_id: bookingId,
      p_criteria_scores: criteriaScores,
      p_strengths: strengths || null,
      p_improvements: improvements || null,
      p_recommendation: recommendation || null,
      p_observations: observations || null,
    });

    if (error) {
      console.error('[interviewSessionsApi] Error saving evaluation draft:', error);
      return { success: false };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
      evaluation_id: result.evaluation_id,
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception saving evaluation draft:', err);
    return { success: false };
  }
}

/**
 * 9. Submit and lock final evaluation.
 * Calls `rms_submit_final_evaluation` RPC.
 */
export async function submitFinalEvaluation(
  evaluationId: string
): Promise<{ success: boolean }> {
  try {
    const client = await getClient();
    const { data, error } = await (client.rpc as any)('rms_submit_final_evaluation', {
      p_evaluation_id: evaluationId,
    });

    if (error) {
      console.error('[interviewSessionsApi] Error submitting final evaluation:', error);
      return { success: false };
    }

    const result = typeof data === 'object' && data !== null ? data : {};
    return {
      success: result.success === true,
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception submitting final evaluation:', err);
    return { success: false };
  }
}

/**
 * 10. Fetch evaluation template and scoring criteria for a job posting.
 * Falls back to default active template if job-specific template is not configured.
 */
export async function getEvaluationTemplateForJob(
  jobPostingId?: string
): Promise<{ template: EvaluationTemplate | null; criteria: EvaluationCriterion[] }> {
  try {
    const client = await getClient();
    let template: EvaluationTemplate | null = null;

    if (jobPostingId) {
      const { data: jobTemplate } = await (client.from('rms_evaluation_templates') as any)
        .select('*')
        .eq('job_posting_id', jobPostingId)
        .eq('is_active', true)
        .order('round_number', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (jobTemplate) {
        template = jobTemplate as EvaluationTemplate;
      }
    }

    if (!template) {
      const { data: defaultTemplate } = await (client.from('rms_evaluation_templates') as any)
        .select('*')
        .is('job_posting_id', null)
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (defaultTemplate) {
        template = defaultTemplate as EvaluationTemplate;
      } else {
        const { data: anyTemplate } = await (client.from('rms_evaluation_templates') as any)
          .select('*')
          .eq('is_active', true)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (anyTemplate) {
          template = anyTemplate as EvaluationTemplate;
        }
      }
    }

    if (!template) {
      return { template: null, criteria: [] };
    }

    const { data: criteriaData, error: criteriaErr } = await (client.from('rms_evaluation_criteria') as any)
      .select('*')
      .eq('template_id', template.id)
      .order('sort_order', { ascending: true });

    if (criteriaErr) {
      console.error('[interviewSessionsApi] Error fetching criteria:', criteriaErr);
      return { template, criteria: [] };
    }

    return {
      template,
      criteria: (criteriaData || []) as EvaluationCriterion[],
    };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception fetching evaluation template:', err);
    return { template: null, criteria: [] };
  }
}

/**
 * 11. Fetch bookings assigned to an interviewer.
 * Joins candidate profile, application details, slot information, session and evaluation state.
 */
export async function getInterviewerAssignedBookings(
  interviewerUserId: string
): Promise<any[]> {
  try {
    const client = await getClient();
    const interviewerIds: string[] = [];

    if (interviewerUserId && interviewerUserId !== 'all') {
      interviewerIds.push(interviewerUserId);
      try {
        const { data: rec } = await (client.from('rms_interviewers') as any)
          .select('id')
          .eq('user_id', interviewerUserId)
          .maybeSingle();
        if (rec?.id && !interviewerIds.includes(rec.id)) {
          interviewerIds.push(rec.id);
        }
      } catch {}
    }

    let query = (client.from('rms_interview_bookings') as any)
      .select(`
        *,
        slot:rms_interview_slots(*),
        application:rms_applications(
          id,
          application_number,
          status,
          created_at,
          job_posting:rms_job_postings(id, title, slug),
          candidate:rms_candidate_profiles(*),
          evaluations:rms_interview_evaluations(*)
        ),
        sessions:rms_interview_sessions(*)
      `);

    if (interviewerIds.length > 0) {
      query = query.in('interviewer_id', interviewerIds);
    }

    let { data, error } = await query.order('booked_at', { ascending: false });

    // Resilient fallback: if evaluations relation fails or schema cache differs, query without nested evaluations
    if (error) {
      console.warn('[interviewSessionsApi] Retrying bookings query with safe fallback:', error.message);
      const fallbackQuery = (client.from('rms_interview_bookings') as any)
        .select(`
          *,
          slot:rms_interview_slots(*),
          application:rms_applications(
            id,
            application_number,
            status,
            created_at,
            job_posting:rms_job_postings(id, title, slug),
            candidate:rms_candidate_profiles(*)
          ),
          sessions:rms_interview_sessions(*)
        `);
      const fallbackRes = interviewerIds.length > 0
        ? await fallbackQuery.in('interviewer_id', interviewerIds).order('booked_at', { ascending: false })
        : await fallbackQuery.order('booked_at', { ascending: false });

      if (fallbackRes.error) {
        console.error('[interviewSessionsApi] Error in fallback bookings query:', fallbackRes.error);
        return [];
      }
      data = fallbackRes.data;
    }

    return (data || []).map((b: any) => {
      const appEvaluations = b.application?.evaluations;
      const evaluationRec = Array.isArray(appEvaluations) && appEvaluations.length > 0 ? appEvaluations[0] : null;
      return {
        ...b,
        session: Array.isArray(b.sessions) && b.sessions.length > 0 ? b.sessions[0] : null,
        evaluation: evaluationRec,
      };
    });
  } catch (err) {
    console.error('[interviewSessionsApi] Exception fetching interviewer bookings:', err);
    return [];
  }
}

/**
 * 12. Fetch current interview session record for a booking.
 * Includes associated technical interruptions.
 */
export async function getBookingSession(
  bookingId: string
): Promise<InterviewSession | null> {
  try {
    const client = await getClient();
    const { data, error } = await (client.from('rms_interview_sessions') as any)
      .select(`
        *,
        interruptions:rms_technical_interruptions(*)
      `)
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[interviewSessionsApi] Error fetching booking session:', error);
      return null;
    }

    return data as InterviewSession | null;
  } catch (err) {
    console.error('[interviewSessionsApi] Exception fetching booking session:', err);
    return null;
  }
}

// ============================================================================
// Extended Workspace Helpers
// ============================================================================

/**
 * Pause live interview session and log pause event.
 */
export async function pauseInterviewSession(
  sessionId: string,
  reason?: string
): Promise<{ success: boolean }> {
  try {
    const client = await getClient();
    const { data: session, error: fetchErr } = await (client.from('rms_interview_sessions') as any)
      .select('*')
      .eq('id', sessionId)
      .single();

    if (fetchErr || !session) {
      console.error('[interviewSessionsApi] Failed to find session to pause:', fetchErr);
      return { success: false };
    }

    const currentPauses: PauseEvent[] = Array.isArray(session.pause_events) ? session.pause_events : [];
    currentPauses.push({
      paused_at: new Date().toISOString(),
      reason: reason || 'Interviewer paused session',
    });

    const { error: updateErr } = await (client.from('rms_interview_sessions') as any)
      .update({
        status: 'paused',
        pause_events: currentPauses,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sessionId);

    if (updateErr) {
      console.error('[interviewSessionsApi] Error pausing session:', updateErr);
      return { success: false };
    }

    return { success: true };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception pausing session:', err);
    return { success: false };
  }
}

/**
 * Resume paused interview session, computing total pause duration.
 */
export async function resumeInterviewSession(
  sessionId: string
): Promise<{ success: boolean }> {
  try {
    const client = await getClient();
    const { data: session, error: fetchErr } = await (client.from('rms_interview_sessions') as any)
      .select('*')
      .eq('id', sessionId)
      .single();

    if (fetchErr || !session) {
      console.error('[interviewSessionsApi] Failed to find session to resume:', fetchErr);
      return { success: false };
    }

    const currentPauses: PauseEvent[] = Array.isArray(session.pause_events) ? [...session.pause_events] : [];
    let addedPauseMs = 0;

    if (currentPauses.length > 0) {
      const last = currentPauses[currentPauses.length - 1];
      if (!last.resumed_at) {
        const resumedAt = new Date().toISOString();
        last.resumed_at = resumedAt;
        const diff = new Date(resumedAt).getTime() - new Date(last.paused_at).getTime();
        last.duration_ms = Math.max(0, diff);
        addedPauseMs = last.duration_ms;
      }
    }

    const totalPauseMs = (session.total_pause_ms || 0) + addedPauseMs;

    const { error: updateErr } = await (client.from('rms_interview_sessions') as any)
      .update({
        status: 'in_progress',
        pause_events: currentPauses,
        total_pause_ms: totalPauseMs,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sessionId);

    if (updateErr) {
      console.error('[interviewSessionsApi] Error resuming session:', updateErr);
      return { success: false };
    }

    return { success: true };
  } catch (err) {
    console.error('[interviewSessionsApi] Exception resuming session:', err);
    return { success: false };
  }
}

/**
 * Fetch configured interview rounds for a job posting.
 */
export async function getInterviewRounds(
  jobPostingId?: string
): Promise<InterviewRound[]> {
  try {
    const client = await getClient();
    let query = (client.from('rms_interview_rounds') as any)
      .select('*')
      .eq('is_active', true)
      .order('round_number', { ascending: true });

    if (jobPostingId) {
      query = query.or(`job_posting_id.eq.${jobPostingId},job_posting_id.is.null`);
    }

    const { data, error } = await query;
    if (error) {
      console.error('[interviewSessionsApi] Error fetching interview rounds:', error);
      return [];
    }
    return (data || []) as InterviewRound[];
  } catch (err) {
    console.error('[interviewSessionsApi] Exception fetching interview rounds:', err);
    return [];
  }
}
