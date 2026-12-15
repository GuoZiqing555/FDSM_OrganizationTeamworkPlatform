// Canonical empty organization. Both database drivers use the same SQL.
export const schema = `
CREATE TABLE accounts (
  id uuid NOT NULL,
  username text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL,
  display_name text NOT NULL,
  org_unit text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  identity text NOT NULL DEFAULT '观察员'::text,
  purged_at timestamp with time zone,
  CONSTRAINT accounts_pkey PRIMARY KEY (id),
  CONSTRAINT accounts_username_key UNIQUE (username),
  CONSTRAINT accounts_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'teacher'::text, 'secretary'::text, 'manager'::text, 'staff'::text, 'leader'::text, 'guest'::text])))
);

CREATE TABLE projects (
  id uuid NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'planning'::text,
  owner_org_unit text,
  summary text,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  related_departments jsonb NOT NULL DEFAULT '[]'::jsonb,
  system_key text,
  semester_year integer NOT NULL DEFAULT ((EXTRACT(year FROM (now() AT TIME ZONE 'Asia/Shanghai'::text)))::integer -
CASE
    WHEN (EXTRACT(month FROM (now() AT TIME ZONE 'Asia/Shanghai'::text)) = (1)::numeric) THEN 1
    ELSE 0
END),
  semester_season text NOT NULL DEFAULT
CASE
    WHEN ((EXTRACT(month FROM (now() AT TIME ZONE 'Asia/Shanghai'::text)) >= (2)::numeric) AND (EXTRACT(month FROM (now() AT TIME ZONE 'Asia/Shanghai'::text)) <= (7)::numeric)) THEN 'spring'::text
    ELSE 'autumn'::text
END,
  completion_override boolean,
  owner_department_term_id uuid,
  organization_template_id uuid,
  activity_container boolean NOT NULL DEFAULT false,
  CONSTRAINT projects_pkey PRIMARY KEY (id),
  CONSTRAINT projects_system_key_key UNIQUE (system_key),
  CONSTRAINT projects_semester_year CHECK (((semester_year >= 1900) AND (semester_year <= 2199))),
  CONSTRAINT projects_semester_season CHECK ((semester_season = ANY (ARRAY['spring'::text, 'autumn'::text])))
);
CREATE INDEX projects_semester_idx ON projects (semester_year, semester_season);
CREATE UNIQUE INDEX project_template_semester ON projects (organization_template_id, semester_year, semester_season) WHERE (organization_template_id IS NOT NULL);

CREATE TABLE events (
  id uuid NOT NULL,
  project_id uuid NOT NULL,
  canonical_name text,
  event_type text NOT NULL DEFAULT 'offline_activity'::text,
  time_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  location_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'planning'::text,
  readiness text NOT NULL DEFAULT 'partial'::text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  name_tentative boolean NOT NULL DEFAULT false,
  sort_order integer,
  organization_template_event_id uuid,
  project_assignment_pending boolean NOT NULL DEFAULT false,
  previous_workspace_project_id uuid,
  organization_template_source_id uuid,
  CONSTRAINT events_pkey PRIMARY KEY (id)
);
CREATE INDEX idx_events_project ON events (project_id) WHERE (deleted_at IS NULL);
CREATE INDEX events_pending_project_idx ON events (project_id) WHERE (project_assignment_pending AND (deleted_at IS NULL));

CREATE TABLE event_agenda_items (
  id uuid NOT NULL,
  event_id uuid NOT NULL,
  sequence numeric NOT NULL,
  title text NOT NULL,
  start_time_of_day text,
  duration_min integer,
  duration_max integer,
  notes text,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  deleted_at timestamp with time zone,
  CONSTRAINT event_agenda_items_pkey PRIMARY KEY (id)
);

CREATE TABLE staffing_slots (
  id uuid NOT NULL,
  event_id uuid NOT NULL,
  role_key text NOT NULL,
  display_name text NOT NULL,
  required_count integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'unfilled'::text,
  assignee_account_id uuid,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  deleted_at timestamp with time zone,
  CONSTRAINT staffing_slots_pkey PRIMARY KEY (id)
);

CREATE TABLE tasks (
  id uuid NOT NULL,
  project_id uuid NOT NULL,
  event_id uuid,
  title text NOT NULL,
  task_type text NOT NULL DEFAULT 'action'::text,
  lifecycle_status text NOT NULL DEFAULT 'planned'::text,
  readiness text NOT NULL DEFAULT 'ready'::text,
  deadline_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  assignee_account_id uuid,
  reviewer_account_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  notes text,
  workspace jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT tasks_pkey PRIMARY KEY (id)
);
CREATE INDEX idx_tasks_project ON tasks (project_id) WHERE (deleted_at IS NULL);

CREATE TABLE workflow_instances (
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  current_state text NOT NULL DEFAULT 'todo'::text,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT workflow_instances_pkey PRIMARY KEY (id),
  CONSTRAINT workflow_instances_task_id_key UNIQUE (task_id)
);

CREATE TABLE workflow_history (
  id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  from_state text NOT NULL,
  to_state text NOT NULL,
  actor_id uuid,
  comment text,
  asset_version_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT workflow_history_pkey PRIMARY KEY (id)
);

CREATE TABLE assets (
  id uuid NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft'::text,
  current_version_id uuid,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  share_token text NOT NULL DEFAULT (md5((random())::text) || substr(md5((random())::text), 1, 16)),
  view_policy jsonb NOT NULL DEFAULT '{"mode": "public", "account_ids": [], "departments": []}'::jsonb,
  edit_policy jsonb NOT NULL DEFAULT '{"mode": "authenticated", "account_ids": [], "departments": []}'::jsonb,
  asset_kind text NOT NULL DEFAULT 'file'::text,
  exam_view_override boolean NOT NULL DEFAULT false,
  CONSTRAINT assets_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX assets_share_token ON assets (share_token);
CREATE INDEX assets_kind_idx ON assets (asset_kind);

CREATE TABLE asset_versions (
  id uuid NOT NULL,
  asset_id uuid NOT NULL,
  version_no integer NOT NULL,
  storage_key text NOT NULL,
  sha256 text NOT NULL,
  mime text NOT NULL,
  size_bytes bigint NOT NULL,
  review_status text NOT NULL DEFAULT 'submitted'::text,
  review_comment text,
  gallery_excluded boolean NOT NULL DEFAULT false,
  reviewed_by uuid,
  reviewed_at timestamp with time zone,
  uploaded_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  original_filename text,
  CONSTRAINT asset_versions_pkey PRIMARY KEY (id),
  CONSTRAINT asset_versions_asset_id_version_no_key UNIQUE (asset_id, version_no)
);

CREATE TABLE asset_project_relations (
  asset_id uuid NOT NULL,
  project_id uuid NOT NULL,
  CONSTRAINT asset_project_relations_pkey PRIMARY KEY (asset_id, project_id)
);

CREATE TABLE asset_event_relations (
  asset_id uuid NOT NULL,
  event_id uuid NOT NULL,
  CONSTRAINT asset_event_relations_pkey PRIMARY KEY (asset_id, event_id)
);

CREATE TABLE asset_task_relations (
  asset_id uuid NOT NULL,
  task_id uuid NOT NULL,
  CONSTRAINT asset_task_relations_pkey PRIMARY KEY (asset_id, task_id)
);

CREATE TABLE sources (
  id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  content_text text NOT NULL,
  sha256 text NOT NULL,
  asset_id uuid,
  status text NOT NULL DEFAULT 'ready'::text,
  analysis_mode text,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT sources_pkey PRIMARY KEY (id)
);

CREATE TABLE source_paragraphs (
  source_id uuid NOT NULL,
  anchor text NOT NULL,
  text text NOT NULL,
  CONSTRAINT source_paragraphs_pkey PRIMARY KEY (source_id, anchor)
);

CREATE TABLE source_facts (
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  fact_class text NOT NULL,
  content text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT source_facts_pkey PRIMARY KEY (id)
);

CREATE TABLE ai_runs (
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  model text NOT NULL,
  prompt_version text NOT NULL,
  source_hash text NOT NULL,
  output_hash text,
  status text NOT NULL,
  error text,
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  ended_at timestamp with time zone,
  CONSTRAINT ai_runs_pkey PRIMARY KEY (id)
);

CREATE TABLE proposals (
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text,
  ai_run_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  assistant_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT proposals_pkey PRIMARY KEY (id)
);

CREATE TABLE proposal_items (
  id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  sequence integer NOT NULL,
  kind text NOT NULL,
  label text NOT NULL,
  payload jsonb NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  confidence numeric NOT NULL DEFAULT 1,
  risk_level text NOT NULL DEFAULT 'low'::text,
  depends_on jsonb NOT NULL DEFAULT '[]'::jsonb,
  target_id uuid,
  base_entity_version integer,
  review_status text NOT NULL DEFAULT 'pending'::text,
  execution_status text NOT NULL DEFAULT 'pending'::text,
  reviewer_id uuid,
  reviewed_at timestamp with time zone,
  error text,
  CONSTRAINT proposal_items_pkey PRIMARY KEY (id),
  CONSTRAINT proposal_items_proposal_id_sequence_key UNIQUE (proposal_id, sequence)
);
CREATE INDEX idx_proposal_items_proposal ON proposal_items (proposal_id);

CREATE TABLE calendar_projection (
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  label text NOT NULL,
  event_date date,
  start_time text,
  location text,
  version integer NOT NULL,
  CONSTRAINT calendar_projection_pkey PRIMARY KEY (source_type, source_id)
);

CREATE TABLE outbox_events (
  id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  processed_at timestamp with time zone,
  attempts integer NOT NULL DEFAULT 0,
  CONSTRAINT outbox_events_pkey PRIMARY KEY (id)
);
CREATE INDEX idx_outbox_pending ON outbox_events (created_at) WHERE (processed_at IS NULL);

CREATE TABLE audit_logs (
  id uuid NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  before_data jsonb,
  after_data jsonb,
  source_id uuid,
  proposal_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_pkey PRIMARY KEY (id)
);
CREATE INDEX audit_logs_activity_idx ON audit_logs (created_at) WHERE (actor_id IS NOT NULL);

CREATE TABLE idempotency_keys (
  key text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT idempotency_keys_pkey PRIMARY KEY (key)
);

CREATE TABLE persons (
  id uuid NOT NULL,
  display_name text NOT NULL,
  student_no text,
  org_unit text,
  status text NOT NULL DEFAULT 'active'::text,
  version integer NOT NULL DEFAULT 1,
  account_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  identity text NOT NULL DEFAULT '观察员'::text,
  enrollment_year integer,
  CONSTRAINT persons_pkey PRIMARY KEY (id),
  CONSTRAINT persons_account_id_key UNIQUE (account_id),
  CONSTRAINT persons_enrollment_year_check CHECK (((enrollment_year >= 1900) AND (enrollment_year <= 2199)))
);
CREATE UNIQUE INDEX idx_persons_student_no ON persons (student_no) WHERE ((student_no IS NOT NULL) AND (deleted_at IS NULL));

CREATE TABLE tags (
  id uuid NOT NULL,
  name text NOT NULL,
  tag_type text NOT NULL DEFAULT 'business'::text,
  archived_at timestamp with time zone,
  CONSTRAINT tags_pkey PRIMARY KEY (id),
  CONSTRAINT tags_name_key UNIQUE (name)
);

CREATE TABLE person_tags (
  person_id uuid NOT NULL,
  tag_id uuid NOT NULL,
  CONSTRAINT person_tags_pkey PRIMARY KEY (person_id, tag_id)
);

CREATE TABLE notifications (
  id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  source_event_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  href text NOT NULL,
  read_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT notifications_source_event_id_recipient_id_key UNIQUE (source_event_id, recipient_id)
);
CREATE INDEX idx_notifications_recipient ON notifications (recipient_id, created_at DESC);
CREATE INDEX notification_created ON notifications (created_at DESC, id);

CREATE TABLE ai_workspace_runs (
  id uuid NOT NULL,
  actor_id uuid NOT NULL,
  input jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  progress jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposal_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  conversation_id text,
  turn_index integer NOT NULL DEFAULT 0,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  login_session text,
  parent_run_id uuid,
  resume_key text,
  lease_until timestamp with time zone,
  attempt integer NOT NULL DEFAULT 0,
  CONSTRAINT ai_workspace_runs_pkey PRIMARY KEY (id),
  CONSTRAINT ai_workspace_runs_resume_key_key UNIQUE (resume_key)
);
CREATE INDEX ai_workspace_runs_conversation_idx ON ai_workspace_runs (actor_id, conversation_id, created_at DESC);
CREATE INDEX assistant_pending_runs ON ai_workspace_runs (status, created_at);

CREATE TABLE assignment_records (
  id uuid NOT NULL,
  project_id uuid,
  task_id uuid,
  component_id text,
  actor_id uuid,
  before_ids jsonb NOT NULL,
  after_ids jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  component_label text,
  CONSTRAINT assignment_records_pkey PRIMARY KEY (id)
);

CREATE TABLE media_library (
  id uuid NOT NULL,
  task_id uuid,
  asset_id uuid,
  version_id uuid,
  uploader_id uuid,
  kind text NOT NULL,
  entry_name text NOT NULL,
  storage_key text NOT NULL,
  mime text NOT NULL,
  removed_at timestamp with time zone,
  removed_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  size_bytes bigint NOT NULL DEFAULT 0,
  CONSTRAINT media_library_pkey PRIMARY KEY (id),
  CONSTRAINT media_library_version_id_entry_name_key UNIQUE (version_id, entry_name)
);
CREATE INDEX media_library_active_idx ON media_library (removed_at) WHERE (removed_at IS NULL);

CREATE TABLE workday_overrides (
  day date NOT NULL,
  is_workday boolean NOT NULL,
  CONSTRAINT workday_overrides_pkey PRIMARY KEY (day)
);

CREATE TABLE task_upload_records (
  task_id uuid NOT NULL,
  version_id uuid NOT NULL,
  component_id text,
  CONSTRAINT task_upload_records_pkey PRIMARY KEY (task_id, version_id)
);

CREATE TABLE task_review_rounds (
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  component_id text NOT NULL,
  submitted_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  undo_snapshot jsonb NOT NULL,
  CHECK (status IN ('pending','completed')),
  CONSTRAINT task_review_rounds_pkey PRIMARY KEY (id)
);
CREATE INDEX task_review_task_idx ON task_review_rounds (task_id, created_at);

CREATE TABLE task_review_recipients (
  round_id uuid NOT NULL,
  account_id uuid NOT NULL,
  decision text NOT NULL DEFAULT 'pending'::text,
  comment text NOT NULL DEFAULT ''::text,
  CHECK (decision IN ('pending','commented')),
  CONSTRAINT task_review_recipients_pkey PRIMARY KEY (round_id, account_id)
);
CREATE INDEX task_review_recipient_idx ON task_review_recipients (account_id, decision);

CREATE TABLE task_review_records (
  id uuid NOT NULL,
  round_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL,
  comment text NOT NULL DEFAULT ''::text,
  recipient_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT task_review_records_pkey PRIMARY KEY (id)
);

CREATE TABLE department_terms (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  semester_year integer NOT NULL,
  semester_season text NOT NULL,
  CONSTRAINT department_terms_semester_year_check CHECK (((semester_year >= 1900) AND (semester_year <= 2199))),
  CONSTRAINT department_terms_semester_season_check CHECK ((semester_season = ANY (ARRAY['spring'::text, 'autumn'::text]))),
  CONSTRAINT department_terms_pkey PRIMARY KEY (id),
  CONSTRAINT department_terms_name_semester_year_semester_season_key UNIQUE (name, semester_year, semester_season)
);

CREATE TABLE person_appointments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  department_term_id uuid NOT NULL,
  "position" text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT person_appointments_pkey PRIMARY KEY (id),
  CONSTRAINT person_appointments_person_id_department_term_id_position_key UNIQUE (person_id, department_term_id, "position")
);
CREATE INDEX person_appointments_person_idx ON person_appointments (person_id);

CREATE TABLE ai_login_sessions (
  id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  closed_at timestamp with time zone,
  CONSTRAINT ai_login_sessions_pkey PRIMARY KEY (id)
);

CREATE TABLE ai_run_trace (
  id bigserial,
  run_id uuid NOT NULL,
  kind text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_trace_pkey PRIMARY KEY (id)
);
CREATE INDEX ai_run_trace_run_idx ON ai_run_trace (run_id, id);

CREATE TABLE ai_settings (
  id integer NOT NULL,
  base_url text NOT NULL,
  api_key_encrypted text NOT NULL,
  model text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_settings_id_check CHECK ((id = 1)),
  CONSTRAINT ai_settings_pkey PRIMARY KEY (id)
);

CREATE TABLE ai_token_usage (
  id uuid NOT NULL,
  actor_id uuid,
  purpose text NOT NULL,
  model text NOT NULL,
  input_tokens bigint,
  output_tokens bigint,
  total_tokens bigint,
  cached_tokens bigint,
  status text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_token_usage_pkey PRIMARY KEY (id)
);
CREATE INDEX ai_usage_actor_time ON ai_token_usage (actor_id, created_at);

CREATE TABLE person_contacts (
  person_id uuid NOT NULL,
  wechat text,
  phone text,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT person_contacts_pkey PRIMARY KEY (person_id)
);

CREATE TABLE online_documents (
  id uuid NOT NULL,
  title text NOT NULL,
  kind text NOT NULL,
  created_by uuid NOT NULL,
  task_id uuid,
  component_id text,
  state text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  share_token text NOT NULL,
  published boolean NOT NULL DEFAULT false,
  published_schema jsonb,
  publication integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  source_survey_id uuid,
  source_event_id uuid,
  view_policy jsonb NOT NULL DEFAULT '{"mode": "public", "account_ids": [], "departments": []}'::jsonb,
  edit_policy jsonb NOT NULL DEFAULT '{"mode": "authenticated", "account_ids": [], "departments": []}'::jsonb,
  source_exam_asset_id uuid,
  CONSTRAINT online_documents_kind_check CHECK ((kind = ANY (ARRAY['word'::text, 'sheet'::text, 'survey'::text]))),
  CONSTRAINT online_documents_pkey PRIMARY KEY (id),
  CONSTRAINT online_documents_share_token_key UNIQUE (share_token)
);
CREATE INDEX online_documents_task ON online_documents (task_id, component_id);
CREATE INDEX online_documents_updated ON online_documents (updated_at DESC);
CREATE UNIQUE INDEX online_document_survey_result ON online_documents (source_survey_id) WHERE ((source_survey_id IS NOT NULL) AND (deleted_at IS NULL));
CREATE UNIQUE INDEX online_document_event_sheet ON online_documents (source_event_id) WHERE ((source_event_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE TABLE document_presence (
  document_id uuid NOT NULL,
  session_id uuid NOT NULL,
  actor_id uuid,
  seen_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT document_presence_pkey PRIMARY KEY (document_id, session_id)
);

CREATE TABLE survey_responses (
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  publication integer NOT NULL,
  schema_snapshot jsonb NOT NULL,
  answers jsonb NOT NULL,
  submitted_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT survey_responses_pkey PRIMARY KEY (id),
  CONSTRAINT survey_responses_document_id_id_key UNIQUE (document_id, id)
);
CREATE INDEX survey_responses_document ON survey_responses (document_id, submitted_at DESC);

CREATE TABLE proposal_revisions (
  proposal_id uuid NOT NULL,
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  actor_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT proposal_revisions_pkey PRIMARY KEY (proposal_id, revision)
);

CREATE TABLE ai_asset_read_cache (
  version_id uuid NOT NULL,
  result jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_asset_read_cache_pkey PRIMARY KEY (version_id)
);

CREATE TABLE file_purge_jobs (
  storage_key text NOT NULL,
  next_attempt timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT file_purge_jobs_pkey PRIMARY KEY (storage_key)
);

CREATE TABLE asset_retained_task_rules (
  asset_id uuid NOT NULL,
  task_id uuid NOT NULL,
  allowed_tags jsonb NOT NULL,
  exam_scope jsonb,
  CONSTRAINT asset_retained_task_rules_pkey PRIMARY KEY (asset_id, task_id)
);

CREATE TABLE foreground_activity (
  bucket timestamp with time zone NOT NULL,
  actor_id uuid NOT NULL,
  CONSTRAINT foreground_activity_pkey PRIMARY KEY (bucket, actor_id)
);

CREATE TABLE deployment_activation (
  id integer NOT NULL,
  activated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT deployment_activation_id_check CHECK ((id = 1)),
  CONSTRAINT deployment_activation_pkey PRIMARY KEY (id)
);

CREATE TABLE deployment_members (
  origin_organization uuid NOT NULL,
  origin_account uuid NOT NULL,
  account_id uuid NOT NULL,
  CONSTRAINT deployment_members_pkey PRIMARY KEY (origin_organization, origin_account)
);

CREATE TABLE deployment_creations (
  grant_id uuid NOT NULL,
  request_id uuid NOT NULL,
  origin_organization uuid NOT NULL,
  origin_account uuid NOT NULL,
  result_id uuid NOT NULL,
  CONSTRAINT deployment_creations_pkey PRIMARY KEY (grant_id, request_id, origin_organization, origin_account)
);

CREATE TABLE reminder_settings (
  id integer NOT NULL,
  rules jsonb NOT NULL DEFAULT '{"key_deadline": true, "push_deadline": true, "event_followup": true, "event_approaching": true}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT reminder_settings_id_check CHECK ((id = 1)),
  CONSTRAINT reminder_settings_pkey PRIMARY KEY (id)
);

CREATE TABLE wechat_bindings (
  account_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  app_id text NOT NULL,
  open_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  subscribed boolean NOT NULL DEFAULT true,
  bound_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT wechat_bindings_binding_id_key UNIQUE (binding_id),
  CONSTRAINT wechat_bindings_app_id_open_id_key UNIQUE (app_id, open_id),
  CONSTRAINT wechat_bindings_pkey PRIMARY KEY (account_id, app_id)
);

CREATE TABLE wechat_binding_requests (
  account_id uuid NOT NULL,
  session_id uuid NOT NULL,
  app_id text NOT NULL,
  scene text NOT NULL,
  ticket text NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  candidate text,
  attempts integer NOT NULL DEFAULT 0,
  CONSTRAINT wechat_binding_requests_scene_key UNIQUE (scene),
  CONSTRAINT wechat_binding_requests_pkey PRIMARY KEY (account_id, app_id)
);

CREATE TABLE wechat_receipts (
  app_id text NOT NULL,
  message_id text NOT NULL,
  delivered boolean NOT NULL,
  received_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT wechat_receipts_pkey PRIMARY KEY (app_id, message_id)
);

CREATE TABLE task_card_messages (
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  sender_id uuid,
  sender_name text NOT NULL,
  body text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  component_id text,
  CONSTRAINT task_card_messages_pkey PRIMARY KEY (id),
  CONSTRAINT task_card_messages_seq_key UNIQUE (seq)
);
CREATE INDEX task_card_message_order ON task_card_messages (task_id, seq DESC);
CREATE INDEX task_card_message_board_order ON task_card_messages (task_id, component_id, seq DESC);

CREATE TABLE task_card_reminders (
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  sender_id uuid,
  sender_name text NOT NULL,
  recipient_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  handled_at timestamp with time zone,
  CONSTRAINT task_card_reminders_pkey PRIMARY KEY (id)
);
CREATE INDEX task_card_reminder_inbox ON task_card_reminders (recipient_id, created_at DESC) WHERE (handled_at IS NULL);

CREATE TABLE organization_templates (
  id uuid NOT NULL,
  name text NOT NULL,
  events jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT organization_templates_pkey PRIMARY KEY (id)
);

CREATE TABLE organization_posters (
  id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  draft jsonb NOT NULL DEFAULT '{}'::jsonb,
  publication jsonb,
  token text,
  published_at timestamp with time zone,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT organization_showcase_token_key UNIQUE (token),
  CONSTRAINT organization_showcase_pkey PRIMARY KEY (id)
);

CREATE TABLE organization_poster_renders (
  id uuid NOT NULL,
  version_id uuid NOT NULL,
  source_key text NOT NULL,
  image bytea NOT NULL,
  CONSTRAINT organization_poster_renders_pkey PRIMARY KEY (id),
  CONSTRAINT organization_poster_renders_source_key_key UNIQUE (source_key)
);
CREATE INDEX organization_poster_renders_version ON organization_poster_renders (version_id);

CREATE TABLE wechat_subscriptions (
  app_id text NOT NULL,
  open_id text NOT NULL,
  template_id text NOT NULL,
  credits integer NOT NULL,
  granted boolean NOT NULL,
  occurred_at bigint NOT NULL,
  CONSTRAINT wechat_subscriptions_pkey PRIMARY KEY (app_id, open_id, template_id)
);

CREATE TABLE notification_channel_bindings (
  account_id uuid NOT NULL,
  channel text NOT NULL,
  provider_key text NOT NULL,
  destination text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  bound_at timestamp with time zone NOT NULL DEFAULT now(),
  sealed_destination text,
  CONSTRAINT notification_channel_bindings_pkey PRIMARY KEY (account_id, channel),
  CONSTRAINT notification_channel_bindings_channel_provider_key_destinat_key UNIQUE (channel, provider_key, destination)
);

CREATE TABLE notification_channel_challenges (
  account_id uuid NOT NULL,
  channel text NOT NULL,
  provider_key text NOT NULL,
  destination text NOT NULL,
  code_hash text NOT NULL,
  session_id uuid NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone NOT NULL,
  sealed_destination text,
  CONSTRAINT notification_channel_challenges_pkey PRIMARY KEY (account_id, channel)
);
CREATE INDEX notification_challenge_target ON notification_channel_challenges (channel, provider_key, destination, created_at);

CREATE TABLE notification_channel_deliveries (
  notification_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'pending'::text,
  channel text,
  attempts integer NOT NULL DEFAULT 0,
  result_code text,
  app_id text,
  message_id text,
  available_at timestamp with time zone NOT NULL DEFAULT now(),
  changed_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT notification_channel_deliveries_pkey PRIMARY KEY (notification_id)
);
CREATE INDEX notification_channel_due ON notification_channel_deliveries (state, available_at);

CREATE TABLE shared_file_transfers (
  id uuid NOT NULL,
  grant_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  task_id uuid NOT NULL,
  component_id text,
  asset_name text NOT NULL,
  total bigint NOT NULL,
  received bigint NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'uploading'::text,
  result jsonb,
  expires_at timestamp with time zone NOT NULL,
  CONSTRAINT shared_file_transfers_pkey PRIMARY KEY (id)
);

CREATE TABLE semester_structures (
  semester_year integer NOT NULL,
  semester_season text NOT NULL,
  structure jsonb NOT NULL,
  CONSTRAINT semester_structures_semester_season_check CHECK ((semester_season = ANY (ARRAY['spring'::text, 'autumn'::text]))),
  CONSTRAINT semester_structures_pkey PRIMARY KEY (semester_year, semester_season)
);

CREATE TABLE organization_permission_config (
  id integer NOT NULL,
  rules jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  CONSTRAINT organization_permission_config_id_check CHECK ((id = 1)),
  CONSTRAINT organization_permission_config_pkey PRIMARY KEY (id)
);

CREATE TABLE organization_appearance (
  id integer NOT NULL,
  version integer NOT NULL DEFAULT 0,
  style text NOT NULL DEFAULT 'classic'::text,
  colors jsonb NOT NULL DEFAULT '{}'::jsonb,
  motion_level text NOT NULL DEFAULT 'full'::text,
  allow_personal boolean NOT NULL DEFAULT false,
  CONSTRAINT organization_appearance_id_check CHECK ((id = 1)),
  CONSTRAINT organization_appearance_pkey PRIMARY KEY (id),
  CONSTRAINT organization_appearance_motion_level_check CHECK ((motion_level = ANY (ARRAY['off'::text, 'subtle'::text, 'standard'::text, 'full'::text])))
);

CREATE TABLE organization_announcement (
  id integer NOT NULL,
  version integer NOT NULL DEFAULT 0,
  heading text,
  content text,
  CONSTRAINT organization_announcement_id_check CHECK ((id = 1)),
  CONSTRAINT organization_announcement_pkey PRIMARY KEY (id)
);

CREATE TABLE account_appearance (
  account_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 0,
  style text,
  colors jsonb NOT NULL DEFAULT '{}'::jsonb,
  motion_level text,
  CONSTRAINT account_appearance_motion_level_check CHECK ((motion_level = ANY (ARRAY['off'::text, 'subtle'::text, 'standard'::text, 'full'::text]))),
  CONSTRAINT account_appearance_pkey PRIMARY KEY (account_id)
);

-- Relationships between domains
ALTER TABLE projects ADD CONSTRAINT projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);
ALTER TABLE projects ADD CONSTRAINT projects_owner_department_term_id_fkey FOREIGN KEY (owner_department_term_id) REFERENCES department_terms(id);
ALTER TABLE projects ADD CONSTRAINT projects_organization_template_id_fkey FOREIGN KEY (organization_template_id) REFERENCES organization_templates(id);
ALTER TABLE events ADD CONSTRAINT events_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE events ADD CONSTRAINT events_organization_template_source_id_fkey FOREIGN KEY (organization_template_source_id) REFERENCES organization_templates(id);
ALTER TABLE event_agenda_items ADD CONSTRAINT event_agenda_items_event_id_fkey FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE;
ALTER TABLE staffing_slots ADD CONSTRAINT staffing_slots_assignee_account_id_fkey FOREIGN KEY (assignee_account_id) REFERENCES accounts(id);
ALTER TABLE staffing_slots ADD CONSTRAINT staffing_slots_event_id_fkey FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD CONSTRAINT tasks_assignee_account_id_fkey FOREIGN KEY (assignee_account_id) REFERENCES accounts(id);
ALTER TABLE tasks ADD CONSTRAINT tasks_reviewer_account_id_fkey FOREIGN KEY (reviewer_account_id) REFERENCES accounts(id);
ALTER TABLE tasks ADD CONSTRAINT tasks_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD CONSTRAINT tasks_event_id_fkey FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE;
ALTER TABLE workflow_instances ADD CONSTRAINT workflow_instances_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE workflow_history ADD CONSTRAINT workflow_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE workflow_history ADD CONSTRAINT workflow_history_workflow_id_fkey FOREIGN KEY (workflow_id) REFERENCES workflow_instances(id) ON DELETE CASCADE;
ALTER TABLE assets ADD CONSTRAINT assets_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);
ALTER TABLE asset_versions ADD CONSTRAINT asset_versions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES accounts(id);
ALTER TABLE asset_versions ADD CONSTRAINT asset_versions_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES accounts(id);
ALTER TABLE asset_versions ADD CONSTRAINT asset_versions_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE asset_project_relations ADD CONSTRAINT asset_project_relations_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE asset_project_relations ADD CONSTRAINT asset_project_relations_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE asset_event_relations ADD CONSTRAINT asset_event_relations_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE asset_event_relations ADD CONSTRAINT asset_event_relations_event_id_fkey FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE;
ALTER TABLE asset_task_relations ADD CONSTRAINT asset_task_relations_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE asset_task_relations ADD CONSTRAINT asset_task_relations_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE sources ADD CONSTRAINT sources_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);
ALTER TABLE sources ADD CONSTRAINT sources_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL;
ALTER TABLE source_paragraphs ADD CONSTRAINT source_paragraphs_source_id_fkey FOREIGN KEY (source_id) REFERENCES sources(id);
ALTER TABLE source_facts ADD CONSTRAINT source_facts_source_id_fkey FOREIGN KEY (source_id) REFERENCES sources(id);
ALTER TABLE ai_runs ADD CONSTRAINT ai_runs_source_id_fkey FOREIGN KEY (source_id) REFERENCES sources(id);
ALTER TABLE proposals ADD CONSTRAINT proposals_source_id_fkey FOREIGN KEY (source_id) REFERENCES sources(id);
ALTER TABLE proposals ADD CONSTRAINT proposals_ai_run_id_fkey FOREIGN KEY (ai_run_id) REFERENCES ai_runs(id);
ALTER TABLE proposal_items ADD CONSTRAINT proposal_items_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES proposals(id);
ALTER TABLE proposal_items ADD CONSTRAINT proposal_items_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES accounts(id);
ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE persons ADD CONSTRAINT persons_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE person_tags ADD CONSTRAINT person_tags_person_id_fkey FOREIGN KEY (person_id) REFERENCES persons(id);
ALTER TABLE person_tags ADD CONSTRAINT person_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES tags(id);
ALTER TABLE notifications ADD CONSTRAINT notifications_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES accounts(id);
ALTER TABLE notifications ADD CONSTRAINT notifications_source_event_id_fkey FOREIGN KEY (source_event_id) REFERENCES outbox_events(id);
ALTER TABLE ai_workspace_runs ADD CONSTRAINT ai_workspace_runs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE ai_workspace_runs ADD CONSTRAINT ai_workspace_runs_parent_run_id_fkey FOREIGN KEY (parent_run_id) REFERENCES ai_workspace_runs(id);
ALTER TABLE assignment_records ADD CONSTRAINT assignment_records_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE assignment_records ADD CONSTRAINT assignment_records_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE assignment_records ADD CONSTRAINT assignment_records_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE media_library ADD CONSTRAINT media_library_uploader_id_fkey FOREIGN KEY (uploader_id) REFERENCES accounts(id);
ALTER TABLE media_library ADD CONSTRAINT media_library_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES accounts(id);
ALTER TABLE media_library ADD CONSTRAINT media_library_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE media_library ADD CONSTRAINT media_library_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE media_library ADD CONSTRAINT media_library_version_id_fkey FOREIGN KEY (version_id) REFERENCES asset_versions(id) ON DELETE CASCADE;
ALTER TABLE task_upload_records ADD CONSTRAINT task_upload_records_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE task_upload_records ADD CONSTRAINT task_upload_records_version_id_fkey FOREIGN KEY (version_id) REFERENCES asset_versions(id) ON DELETE CASCADE;
ALTER TABLE task_review_rounds ADD CONSTRAINT task_review_rounds_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES accounts(id);
ALTER TABLE task_review_rounds ADD CONSTRAINT task_review_rounds_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE task_review_recipients ADD CONSTRAINT task_review_recipients_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE task_review_recipients ADD CONSTRAINT task_review_recipients_round_id_fkey FOREIGN KEY (round_id) REFERENCES task_review_rounds(id) ON DELETE CASCADE;
ALTER TABLE task_review_records ADD CONSTRAINT task_review_records_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE task_review_records ADD CONSTRAINT task_review_records_round_id_fkey FOREIGN KEY (round_id) REFERENCES task_review_rounds(id) ON DELETE CASCADE;
ALTER TABLE person_appointments ADD CONSTRAINT person_appointments_person_id_fkey FOREIGN KEY (person_id) REFERENCES persons(id);
ALTER TABLE person_appointments ADD CONSTRAINT person_appointments_department_term_id_fkey FOREIGN KEY (department_term_id) REFERENCES department_terms(id);
ALTER TABLE ai_login_sessions ADD CONSTRAINT ai_login_sessions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE ai_run_trace ADD CONSTRAINT ai_run_trace_run_id_fkey FOREIGN KEY (run_id) REFERENCES ai_workspace_runs(id);
ALTER TABLE ai_token_usage ADD CONSTRAINT ai_token_usage_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE person_contacts ADD CONSTRAINT person_contacts_person_id_fkey FOREIGN KEY (person_id) REFERENCES persons(id);
ALTER TABLE online_documents ADD CONSTRAINT online_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);
ALTER TABLE online_documents ADD CONSTRAINT online_documents_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE online_documents ADD CONSTRAINT online_documents_source_event_id_fkey FOREIGN KEY (source_event_id) REFERENCES events(id) ON DELETE CASCADE;
ALTER TABLE online_documents ADD CONSTRAINT online_documents_source_survey_id_fkey FOREIGN KEY (source_survey_id) REFERENCES online_documents(id) ON DELETE CASCADE;
ALTER TABLE document_presence ADD CONSTRAINT document_presence_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE document_presence ADD CONSTRAINT document_presence_document_id_fkey FOREIGN KEY (document_id) REFERENCES online_documents(id) ON DELETE CASCADE;
ALTER TABLE survey_responses ADD CONSTRAINT survey_responses_document_id_fkey FOREIGN KEY (document_id) REFERENCES online_documents(id) ON DELETE CASCADE;
ALTER TABLE proposal_revisions ADD CONSTRAINT proposal_revisions_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES proposals(id);
ALTER TABLE proposal_revisions ADD CONSTRAINT proposal_revisions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE ai_asset_read_cache ADD CONSTRAINT ai_asset_read_cache_version_id_fkey FOREIGN KEY (version_id) REFERENCES asset_versions(id) ON DELETE CASCADE;
ALTER TABLE asset_retained_task_rules ADD CONSTRAINT asset_retained_task_rules_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE foreground_activity ADD CONSTRAINT foreground_activity_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE deployment_members ADD CONSTRAINT deployment_members_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE wechat_bindings ADD CONSTRAINT wechat_bindings_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE wechat_binding_requests ADD CONSTRAINT wechat_binding_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE task_card_messages ADD CONSTRAINT task_card_messages_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE task_card_messages ADD CONSTRAINT task_card_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE task_card_reminders ADD CONSTRAINT task_card_reminders_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE task_card_reminders ADD CONSTRAINT task_card_reminders_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE task_card_reminders ADD CONSTRAINT task_card_reminders_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE organization_templates ADD CONSTRAINT organization_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE organization_poster_renders ADD CONSTRAINT organization_poster_renders_version_id_fkey FOREIGN KEY (version_id) REFERENCES asset_versions(id) ON DELETE CASCADE;
ALTER TABLE notification_channel_bindings ADD CONSTRAINT notification_channel_bindings_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE notification_channel_challenges ADD CONSTRAINT notification_channel_challenges_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE notification_channel_deliveries ADD CONSTRAINT notification_channel_deliveries_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE;
ALTER TABLE shared_file_transfers ADD CONSTRAINT shared_file_transfers_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);
ALTER TABLE shared_file_transfers ADD CONSTRAINT shared_file_transfers_task_id_fkey FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE account_appearance ADD CONSTRAINT account_appearance_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

CREATE FUNCTION bind_project_department_term() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NULLIF(NEW.owner_org_unit,'') IS NULL THEN NEW.owner_department_term_id := NULL;
 ELSE
  INSERT INTO department_terms(name,semester_year,semester_season) VALUES(NEW.owner_org_unit,NEW.semester_year,NEW.semester_season) ON CONFLICT DO NOTHING;
  SELECT id INTO NEW.owner_department_term_id FROM department_terms WHERE name=NEW.owner_org_unit AND semester_year=NEW.semester_year AND semester_season=NEW.semester_season;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER project_department_term BEFORE INSERT OR UPDATE OF owner_org_unit,semester_year,semester_season,owner_department_term_id ON projects FOR EACH ROW EXECUTE FUNCTION bind_project_department_term();
CREATE VIEW exam_file_scopes AS
WITH exam_tasks AS (
 SELECT t.id,t.workspace,jsonb_build_object('semester_year',p.semester_year,'semester_season',p.semester_season,
  'departments',p.related_departments || jsonb_build_array(p.owner_org_unit)) AS scope
 FROM tasks t JOIN projects p ON p.id=t.project_id
 WHERE t.workspace->>'template_key'='material-exam' OR btrim(t.title)='试卷'
)
SELECT r.asset_id,t.id AS task_id,t.scope FROM exam_tasks t JOIN asset_task_relations r ON r.task_id=t.id
UNION
SELECT a.id,t.id,t.scope FROM exam_tasks t
 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)
  || CASE WHEN jsonb_typeof(t.workspace->'removed_components')='array' THEN t.workspace->'removed_components' ELSE '[]'::jsonb END) c
 CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(c->'asset_ids','[]'::jsonb)) ref(id)
 JOIN assets a ON a.id::text=ref.id
 WHERE c->>'type'='download'
UNION
SELECT asset_id,task_id,exam_scope FROM asset_retained_task_rules WHERE exam_scope IS NOT NULL;
INSERT INTO tags(id,name,tag_type) VALUES(gen_random_uuid(),'志愿者','business');
INSERT INTO reminder_settings(id) VALUES(1);
INSERT INTO organization_appearance(id) VALUES(1);
INSERT INTO organization_announcement(id) VALUES(1);
`;
