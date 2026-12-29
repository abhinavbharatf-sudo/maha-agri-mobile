/**
 * Generated-compatible database types.
 *
 * These mirror the schema created in migration 0001. They are intentionally
 * hand-maintained so the foundation compiles without a codegen step, but they
 * can be replaced by `supabase gen types` output later without breaking callers.
 */

import type {
  InterviewWorkflowMode,
  RmsApplication,
  RmsApplicationNote,
  RmsApplicationScreeningLog,
  RmsApplicationStatusLog,
  RmsApplicationWorkflowState,
  RmsAppointmentLetter,
  RmsAppointmentTemplate,
  RmsCampaign,
  RmsCandidateDocument,
  RmsCandidateProfile,
  RmsInterviewBooking,
  RmsInterviewEvaluation,
  RmsInterviewInvitation,
  RmsInterviewSlot,
  RmsInterviewer,
  RmsInterviewerOverride,
  RmsInterviewerSchedule,
  RmsJobAnalytics,
  RmsJobBadge,
  RmsJobFaq,
  RmsJobPosting,
  RmsJobRecruitmentModeAudit,
  RmsJobStats,
  RmsNotificationTemplate,
  RmsOrganizationSignature,
  RmsPayment,
  RmsRecruitmentDrive,
  RmsRecruitmentStep,
  RmsRescheduleRequest,
  RmsTrainingAllocation,
  RmsTrainingBatch,
  RmsVacancy,
  RmsWorkflowTemplate,
  ScreeningStatus,
  InterviewInvitationStatus,
} from '../../careers/lib/types';

export type RoleKey =
  | 'ROOT_SUPER_ADMIN'
  | 'STATE_ADMIN'
  | 'DISTRICT_COORDINATOR'
  | 'TALUKA_COORDINATOR'
  | 'MAHA_AGRIDOOT'
  | 'EDP_AGRI_ENTREPRENEUR'
  | 'DRONE_ENTREPRENEUR'
  | 'FARMER'
  | 'super_admin'
  | 'admin'
  | 'hr_manager'
  | 'hr_executive'
  | 'crm_manager'
  | 'team_leader'
  | 'telecaller'
  | 'editor'
  | 'staff'
  | 'volunteer'
  | 'member';

export type CmsStatus = 'draft' | 'review' | 'published' | 'archived';
export type NotificationType = 'info' | 'success' | 'warning' | 'error';

export interface RbacRole {
  id: string;
  key: RoleKey;
  name: string;
  description: string | null;
  is_system: boolean;
  created_at: string;
}

export interface RbacPermission {
  id: string;
  key: string;
  description: string | null;
  created_at: string;
}

export interface RbacRolePermission {
  role_id: string;
  permission_id: string;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  role_id: string | null;
  is_active: boolean;
  is_first_login?: boolean;
  designation?: string | null;
  department?: string | null;
  mobile?: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProfileWithRole extends Profile {
  role?: RbacRole | null;
}

export interface AuditLogEntry {
  id: number;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  user_id: string;
  title: string;
  body: string | null;
  type: NotificationType;
  link: string | null;
  is_read: boolean;
  created_at: string;
}

export interface CmsContentType {
  id: string;
  key: string;
  name: string;
  schema_definition: Record<string, unknown>;
  created_at: string;
}

export interface CmsContent {
  id: string;
  content_type_id: string;
  title: string;
  slug: string;
  body: Record<string, unknown>;
  status: CmsStatus;
  author_id: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FeatureFlag {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_enabled: boolean;
  rollout_percentage: number;
  created_at: string;
  updated_at: string;
}

export interface FileMetadata {
  id: string;
  owner_id: string | null;
  storage_bucket: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
}

export interface ActivityTimelineEntry {
  id: string;
  actor_id: string | null;
  entity_type: string;
  entity_id: string | null;
  action: string;
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SearchIndexEntry {
  id: string;
  entity_type: string;
  entity_id: string;
  title: string;
  body: string | null;
  created_at: string;
}

type Mapped<T> = { [K in keyof T]: T[K] };

export type RpcResultEnvelope = {
  success: boolean;
  code?: string;
  error: string | null;
  message?: string;
};

export type RmsNoShowRequestRow = {
  id: string;
  application_id: string;
  booking_id: string;
  reason: string;
  status: string;
  admin_remarks: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at?: string;
};

export type RmsGenericMetadataRow = {
  id: string;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
};

export interface CrmLeadRow {
  id: string;
  internal_candidate_id: string;
  mobile_number: string;
  alternate_mobile_number?: string | null;
  email?: string | null;
  first_name: string | null;
  last_name: string | null;
  district: string | null;
  state: string;
  lead_source: string;
  lead_owner_id: string | null;
  priority: string;
  otp_verified_at: string | null;
  lead_score: number;
  is_blacklisted: boolean;
  created_at: string;
  updated_at: string;
}

export interface CrmActivityLogRow {
  id: string;
  lead_id: string;
  activity_type: string;
  description: string;
  actor_id: string | null;
  actor_type: string;
  metadata: Record<string, any>;
  created_at: string;
}

export interface CrmLeadCommentRow {
  id: string;
  lead_id: string;
  user_id: string | null;
  comment_text: string;
  created_at: string;
}

export interface CrmCallHistoryRow {
  id: string;
  lead_id: string;
  telecaller_id: string | null;
  call_status: string;
  disposition: string;
  notes: string | null;
  recording_ref?: string | null;
  created_at: string;
}

export interface CrmWhatsappLogRow {
  id: string;
  lead_id: string;
  template_name: string;
  provider_response: unknown;
  status: string;
  error_message?: string | null;
  delivery_timestamp?: string | null;
  created_at: string;
}

export interface CrmLeadInterestedJobRow {
  id: string;
  lead_id: string;
  job_posting_id: string;
  application_id: string | null;
  current_stage: string;
  current_status?: string | null;
  viewed_date: string;
  last_activity: string;
  created_at?: string;
  updated_at?: string;
}

export interface CrmFollowupReminderRow {
  id: string;
  lead_id: string;
  creator_id: string | null;
  assigned_to: string | null;
  followup_date: string;
  followup_type: string;
  notes: string | null;
  status: string;
  is_recurring: boolean;
  recurrence_pattern: string | null;
  snoozed_count: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

type TableDef<Row, Insert = Partial<Mapped<Row>>, Update = Partial<Mapped<Row>>> = {
  Row: Mapped<Row>;
  Insert: Mapped<Insert>;
  Update: Mapped<Update>;
  Relationships: [];
};

export interface Database {
  public: {
    Tables: {
      rbac_roles: TableDef<RbacRole>;
      rbac_permissions: TableDef<RbacPermission>;
      rbac_role_permissions: TableDef<RbacRolePermission, RbacRolePermission>;
      profiles: TableDef<Profile>;
      audit_log: TableDef<AuditLogEntry>;
      notifications: TableDef<Notification>;
      cms_content_types: TableDef<CmsContentType>;
      cms_contents: TableDef<CmsContent>;
      feature_flags: TableDef<FeatureFlag>;
      file_metadata: TableDef<FileMetadata>;
      activity_timeline: TableDef<ActivityTimelineEntry>;
      search_index: TableDef<SearchIndexEntry>;

      // ── RMS Careers Module Tables ──────────────────────────────────────────
      rms_job_postings: TableDef<RmsJobPosting>;
      rms_job_recruitment_mode_audit: TableDef<RmsJobRecruitmentModeAudit>;
      rms_applications: TableDef<RmsApplication>;
      rms_application_screening_logs: TableDef<RmsApplicationScreeningLog>;
      rms_application_notes: TableDef<RmsApplicationNote>;
      rms_application_status_log: TableDef<RmsApplicationStatusLog>;
      rms_application_workflow_state: TableDef<RmsApplicationWorkflowState>;
      rms_interview_invitations: TableDef<RmsInterviewInvitation>;
      rms_interview_slots: TableDef<RmsInterviewSlot>;
      rms_interview_bookings: TableDef<RmsInterviewBooking>;
      rms_interviewers: TableDef<RmsInterviewer>;
      rms_interviewer_schedules: TableDef<RmsInterviewerSchedule>;
      rms_interviewer_overrides: TableDef<RmsInterviewerOverride>;
      rms_interview_evaluations: TableDef<RmsInterviewEvaluation>;
      rms_reschedule_requests: TableDef<RmsRescheduleRequest>;
      rms_no_show_requests: TableDef<RmsNoShowRequestRow>;
      rms_candidate_profiles: TableDef<RmsCandidateProfile>;
      rms_candidate_documents: TableDef<RmsCandidateDocument>;
      rms_campaigns: TableDef<RmsCampaign>;
      rms_payments: TableDef<RmsPayment>;
      rms_training_batches: TableDef<RmsTrainingBatch>;
      rms_training_allocations: TableDef<RmsTrainingAllocation>;
      rms_appointment_letters: TableDef<RmsAppointmentLetter>;
      rms_appointment_templates: TableDef<RmsAppointmentTemplate>;
      rms_organization_signatures: TableDef<RmsOrganizationSignature>;
      rms_notification_templates: TableDef<RmsNotificationTemplate>;
      rms_job_badges: TableDef<RmsJobBadge>;
      rms_job_faqs: TableDef<RmsJobFaq>;
      rms_job_analytics: TableDef<RmsJobAnalytics>;
      rms_recruitment_drives: TableDef<RmsRecruitmentDrive>;
      rms_recruitment_steps: TableDef<RmsRecruitmentStep>;
      rms_vacancies: TableDef<RmsVacancy>;
      rms_workflow_templates: TableDef<RmsWorkflowTemplate>;
      rms_interview_sessions: TableDef<RmsGenericMetadataRow>;
      rms_interview_rounds: TableDef<RmsGenericMetadataRow>;
      rms_evaluation_criteria: TableDef<RmsGenericMetadataRow>;
      rms_evaluation_templates: TableDef<RmsGenericMetadataRow>;
      rms_technical_interruptions: TableDef<RmsGenericMetadataRow>;
      security_audit_logs: TableDef<RmsGenericMetadataRow>;
      whatsapp_message_logs: TableDef<RmsGenericMetadataRow>;
      crm_leads: TableDef<CrmLeadRow>;
      crm_activity_logs: TableDef<CrmActivityLogRow>;
      crm_lead_comments: TableDef<CrmLeadCommentRow>;
      crm_call_history: TableDef<CrmCallHistoryRow>;
      crm_whatsapp_logs: TableDef<CrmWhatsappLogRow>;
      crm_lead_interested_jobs: TableDef<CrmLeadInterestedJobRow>;
      crm_followup_reminders: TableDef<CrmFollowupReminderRow>;
    };
    Views: Record<string, never>;
    Functions: {
      search_entities: {
        Args: { q: string; result_limit?: number };
        Returns: SearchResultRow[];
      };

      // ── HR-Controlled Interview Workflow RPCs ──────────────────────────────
      rms_lookup_job_workflow_mode: {
        Args: { p_job_posting_id: string };
        Returns: InterviewWorkflowMode;
      };
      rms_change_job_recruitment_mode: {
        Args: {
          p_job_posting_id: string;
          p_new_mode: InterviewWorkflowMode;
          p_apply_scope: 'new_only' | 'new_and_eligible_unprocessed';
          p_reason: string;
        };
        Returns: RpcResultEnvelope & {
          old_mode?: InterviewWorkflowMode;
          new_mode?: InterviewWorkflowMode;
          apply_scope?: string;
          affected_applications?: number;
        };
      };
      rms_screen_application: {
        Args: {
          p_application_id: string;
          p_action: 'shortlist' | 'reject' | 'request_more_info' | 'internal_remark';
          p_remarks?: string | null;
        };
        Returns: RpcResultEnvelope & {
          screening_status?: ScreeningStatus;
          status?: string;
          action?: string;
        };
      };
      rms_submit_more_info_response: {
        Args: {
          p_application_id: string;
          p_response_note: string;
          p_additional_data?: Record<string, unknown> | null;
        };
        Returns: RpcResultEnvelope & {
          screening_status?: ScreeningStatus;
        };
      };
      rms_send_interview_invitation: {
        Args: {
          p_application_id: string;
          p_notes?: string | null;
        };
        Returns: RpcResultEnvelope & {
          invitation_id?: string;
          invite_token?: string;
          candidate_name?: string;
          candidate_mobile?: string;
          job_title?: string;
          status?: string;
        };
      };
      rms_confirm_interview_invitation_delivery: {
        Args: {
          p_invitation_id: string;
          p_whatsapp_message_id?: string | null;
          p_delivered?: boolean;
          p_error?: string | null;
        };
        Returns: RpcResultEnvelope & {
          status?: string;
          expires_at?: string | null;
          idempotent?: boolean;
        };
      };
      rms_resolve_candidate_application: {
        Args: {
          p_job_id: string;
          p_candidate_mobile: string;
        };
        Returns: RpcResultEnvelope & {
          application_id?: string;
          application_number?: string;
          status?: string;
          candidate_id?: string;
          submitted_at?: string | null;
          effective_workflow_mode?: InterviewWorkflowMode;
          screening_status?: ScreeningStatus;
          screening_remarks?: string | null;
          more_info_request_note?: string | null;
          interview_invitation_status?: InterviewInvitationStatus;
          interview_invitation_expires_at?: string | null;
        };
      };
      rms_submit_application: {
        Args: {
          p_job_posting_id: string;
          p_preferred_district: string;
          p_preferred_taluka: string;
          p_master_profile: Record<string, unknown>;
          p_job_specific: Record<string, unknown>;
          p_declaration: Record<string, unknown>;
        };
        Returns: RpcResultEnvelope & {
          already_submitted?: boolean;
          application_id?: string;
          application_number?: string;
          status?: string;
          submitted_at?: string | null;
          workflow_mode?: InterviewWorkflowMode;
        };
      };
      rms_submit_candidate_application: {
        Args: {
          p_candidate_id: string;
          p_job_id: string;
          p_application_data?: Record<string, unknown>;
          p_preferred_district?: string | null;
          p_preferred_taluka?: string | null;
          p_declaration?: Record<string, unknown> | null;
        };
        Returns: RpcResultEnvelope & {
          already_submitted?: boolean;
          is_duplicate?: boolean;
          application_id?: string;
          application_number?: string;
          status?: string;
          submitted_at?: string | null;
          workflow_mode?: InterviewWorkflowMode;
        };
      };
      rms_book_interview_slot: {
        Args: {
          p_application_id: string;
          p_slot_id: string;
          p_candidate_mobile?: string | null;
        };
        Returns: RpcResultEnvelope & {
          booking_id?: string;
          slot_id?: string;
          round_number?: number;
          slot_date?: string;
          slot_time?: string;
          mode?: string;
          google_meet_link?: string | null;
          interviewer_allocated?: boolean;
          booking?: Record<string, unknown>;
          slot?: Record<string, unknown>;
        };
      };
      rms_book_interview_slot_atomic: {
        Args: {
          p_application_id: string;
          p_slot_id: string;
        };
        Returns: RpcResultEnvelope & {
          booking_id?: string;
          slot_id?: string;
        };
      };

      // ── Existing RMS Operations RPCs ───────────────────────────────────────
      rms_auto_update_job_statuses: {
        Args: Record<string, never>;
        Returns: unknown;
      };
      rms_bulk_job_status: {
        Args: { p_ids: string[]; p_status: string };
        Returns: unknown;
      };
      rms_bulk_archive_jobs: {
        Args: { p_ids: string[] };
        Returns: unknown;
      };
      rms_bulk_restore_jobs: {
        Args: { p_ids: string[] };
        Returns: unknown;
      };
      rms_job_stats: {
        Args: { p_job_id: string };
        Returns: RmsJobStats[];
      };
      rms_increment_job_views: {
        Args: { p_job_id: string };
        Returns: unknown;
      };
      rms_increment_apply_clicks: {
        Args: { p_job_id: string };
        Returns: unknown;
      };
      rms_permanently_delete_application: {
        Args: { p_application_id: string };
        Returns: RpcResultEnvelope;
      };
      rms_get_candidate_storage_info: {
        Args: { p_candidate_id: string | null; p_mobile: string | null };
        Returns: RpcResultEnvelope & { storage_paths?: string[] };
      };
      rms_permanently_delete_candidate: {
        Args: {
          p_candidate_id: string | null;
          p_mobile: string | null;
          p_confirmation: string;
          p_storage_files_deleted: boolean;
          p_force_ignore_storage: boolean;
        };
        Returns: RpcResultEnvelope;
      };
      rms_list_staff_directory: {
        Args: {
          p_search: string | null;
          p_department: string | null;
          p_designation: string | null;
          p_status: string | null;
          p_role_id?: string | null;
          p_is_active?: boolean | null;
          p_limit?: number | null;
          p_offset?: number | null;
        };
        Returns: unknown[];
      };
      rms_update_staff_profile: {
        Args: {
          p_user_id: string;
          p_full_name: string;
          p_designation: string;
          p_department: string;
          p_role_key: string | null;
          p_assigned_state: string;
          p_assigned_district: string | null;
          p_assigned_taluka?: string | null;
          p_assigned_location?: string | null;
          p_phone?: string | null;
          p_employee_code?: string | null;
        };
        Returns: RpcResultEnvelope;
      };
      rms_toggle_staff_status: {
        Args: { p_user_id: string; p_is_active: boolean; p_reason: string | null };
        Returns: RpcResultEnvelope;
      };
      rms_authorize_interviewer: {
        Args: { p_user_id: string; p_default_meet_link: string | null };
        Returns: RpcResultEnvelope & { interviewer_id?: string };
      };
      rms_toggle_interviewer_status: {
        Args: { p_interviewer_id: string; p_is_active: boolean; p_reason: string | null };
        Returns: RpcResultEnvelope;
      };
      rms_get_interviewer_audit_history: {
        Args: { p_interviewer_id: string };
        Returns: unknown[];
      };
      rms_submit_reschedule_request: {
        Args: { p_application_id: string; p_requested_slot_id: string; p_reason: string };
        Returns: RpcResultEnvelope;
      };
      rms_review_reschedule_request: {
        Args: { p_request_id: string; p_action: string; p_admin_remarks: string };
        Returns: RpcResultEnvelope;
      };
      rms_record_no_show: {
        Args: { p_booking_id: string; p_notes: string };
        Returns: RpcResultEnvelope;
      };
      rms_approve_no_show_reattempt: {
        Args: { p_booking_id: string; p_admin_remarks: string };
        Returns: RpcResultEnvelope;
      };
      rms_submit_interview_evaluation: {
        Args: {
          p_application_id: string;
          p_score_communication: number;
          p_score_subject_knowledge: number;
          p_score_experience: number;
          p_score_practical_knowledge: number;
          p_score_overall_rating: number;
          p_criterion_comments: Record<string, string>;
          p_overall_observations: string;
          p_recommendation: 'selected' | 'wait_list' | 'rejected' | 'hold';
        };
        Returns: RpcResultEnvelope;
      };
      rms_record_final_selection: {
        Args: {
          p_application_id: string;
          p_decision: 'selected' | 'wait_list' | 'rejected' | 'on_hold';
          p_remarks: string;
        };
        Returns: RpcResultEnvelope;
      };
      rms_generate_provisional_appointment_letter: {
        Args: {
          p_application_id: string;
          p_joining_date: string;
          p_joining_venue: string;
          p_template_id: string | null;
          p_org_sig_id: string | null;
        };
        Returns: RpcResultEnvelope & { letter?: Mapped<RmsAppointmentLetter> };
      };
      rms_sign_provisional_appointment_letter: {
        Args: {
          p_letter_id: string;
          p_legal_name: string;
          p_signature_data: string;
          p_otp_code: string;
          p_challenge_id: string | null;
        };
        Returns: RpcResultEnvelope;
      };
      rms_issue_final_appointment_letter: {
        Args: { p_application_id: string };
        Returns: RpcResultEnvelope;
      };
      rms_update_booking_meet_link: {
        Args: { p_booking_id: string; p_meet_link: string };
        Returns: RpcResultEnvelope;
      };
      rms_process_notification_batch: {
        Args: { p_batch_size: number };
        Returns: RpcResultEnvelope;
      };
      rms_request_reschedule: {
        Args: { p_booking_id: string; p_new_slot_id: string; p_reason: string };
        Returns: RpcResultEnvelope & { booking?: Record<string, unknown> };
      };
      rms_submit_no_show_reattempt_request: {
        Args: { p_booking_id: string; p_reason: string };
        Returns: RpcResultEnvelope;
      };
    };
  };
}

interface SearchResultRow {
  id: string;
  entity_type: string;
  entity_id: string;
  title: string;
  body: string | null;
  rank: number;
}
