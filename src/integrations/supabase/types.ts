export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type TypedTable<Row, Required extends keyof Row = never> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Omit<Row, Required>>;
  Update: Partial<Row>;
  Relationships: [];
};

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17";
  };
  public: {
    Tables: {
      asset_rights: TypedTable<
        {
          asset_id: string;
          id: string;
          ai_commercial_use_allowed: boolean | null;
          ai_model: string | null;
          ai_prompt_hash: string | null;
          ai_provider: string | null;
          ai_provider_terms_url: string | null;
          attribution_text: string | null;
          commercial_use_allowed: boolean | null;
          copyright_holder: string | null;
          copyright_status: string;
          created_at: string;
          defamation_status: string;
          evidence_storage_path: string | null;
          evidence_url: string | null;
          excluded_territories: string[];
          expires_at: string | null;
          license_name: string | null;
          license_url: string | null;
          license_version: string | null;
          likeness_consent_status: string;
          modification_allowed: boolean | null;
          permitted_platforms: string[];
          permitted_territories: string[];
          permitted_use: string | null;
          privacy_status: string;
          reviewer_id: string | null;
          reviewer_note: string | null;
          reviewed_at: string | null;
          review_status: string;
          rights_class: string;
          trademark_status: string;
          updated_at: string;
          music_master_rights_status: string;
          music_sync_rights_status: string;
        },
        "asset_id"
      >;
      audit_events: TypedTable<
        {
          actor_id: string | null;
          created_at: string;
          details: Json;
          entity_id: string;
          entity_type: string;
          event_name: string;
          id: number;
          project_id: string | null;
          user_id: string;
        },
        "entity_id" | "entity_type" | "event_name" | "user_id"
      >;
      asset_usage: TypedTable<
        {
          asset_id: string;
          created_at: string;
          id: string;
          project_id: string;
          render_manifest_id: string | null;
          required: boolean;
          role: string;
          scene_id: string | null;
        },
        "asset_id" | "project_id" | "render_manifest_id" | "role"
      >;
      concat_edit_projects: TypedTable<
        {
          asset_manifest: Json;
          created_at: string;
          id: string;
          last_opened_at: string | null;
          last_saved_at: string | null;
          name: string;
          production_project_id: string;
          status: string;
          updated_at: string;
          user_id: string;
        },
        "name" | "production_project_id" | "user_id"
      >;
      claims: TypedTable<
        {
          claim_hash: string;
          claim_text: string;
          claim_type: string;
          created_at: string;
          first_seen_at: string;
          id: string;
          importance: string;
          last_checked_at: string;
          normalized_claim: string;
          project_id: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          reviewer_note: string | null;
          status: string;
          updated_at: string;
        },
        "claim_hash" | "claim_text" | "normalized_claim" | "project_id"
      >;
      channel_strategy_profiles: TypedTable<
        {
          channel_id: string;
          created_at: string;
          created_by: string;
          id: string;
          profile: Json;
          user_id: string;
          version: number;
        },
        "channel_id" | "created_by" | "profile" | "user_id" | "version"
      >;
      claim_evidence: TypedTable<
        {
          checked_at: string | null;
          claim_id: string;
          confidence: string;
          created_at: string;
          id: string;
          location: string | null;
          project_id: string;
          quotation: string | null;
          reviewer_decision: string;
          reviewer_id: string | null;
          reviewer_note: string | null;
          source_id: string | null;
          source_snapshot_id: string | null;
          support_position: string;
          updated_at: string;
        },
        "claim_id" | "project_id"
      >;
      content_policy_reviews: TypedTable<
        {
          created_at: string;
          findings: Json;
          id: string;
          input_hash: string | null;
          outcome: string;
          project_id: string;
          review_kind: string;
          run_id: string | null;
          user_id: string;
        },
        "outcome" | "project_id" | "user_id"
      >;
      mcp_oauth_clients: TypedTable<
        {
          client_id: string;
          client_name: string;
          client_secret_hash: string | null;
          created_at: string;
          grant_types: string[];
          id: string;
          redirect_uris: string[];
          token_endpoint_auth_method: string;
        },
        "client_id"
      >;
      mcp_oauth_codes: TypedTable<
        {
          client_id: string;
          code_challenge: string;
          code_challenge_method: string;
          code_hash: string;
          consumed_at: string | null;
          created_at: string;
          expires_at: string;
          redirect_uri: string;
          resource: string | null;
          scope: string;
          user_id: string;
        },
        "client_id" | "code_challenge" | "code_hash" | "expires_at" | "redirect_uri" | "user_id"
      >;
      mcp_oauth_tokens: TypedTable<
        {
          client_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          last_used_at: string | null;
          refresh_expires_at: string | null;
          refresh_token_hash: string | null;
          resource: string | null;
          revoked_at: string | null;
          scope: string;
          token_hash: string;
          user_id: string;
        },
        "client_id" | "expires_at" | "token_hash" | "user_id"
      >;
      media_assets: TypedTable<
        {
          approval_status: string;
          checksum_sha256: string | null;
          created_at: string;
          creation_prompt: string | null;
          duration_seconds: number | null;
          height: number | null;
          id: string;
          metadata: Json;
          mime_type: string | null;
          original_url: string | null;
          project_id: string;
          provider: string | null;
          provider_asset_id: string | null;
          rights_status: string;
          source_id: string | null;
          storage_path: string | null;
          asset_type: string;
          updated_at: string;
          user_id: string;
          width: number | null;
        },
        "asset_type" | "project_id" | "user_id"
      >;
      publish_attempts: TypedTable<
        {
          approved_at: string;
          approved_by: string;
          attempt_number: number;
          channel_id: string;
          completed_at: string | null;
          created_at: string;
          error_code: string | null;
          error_message: string | null;
          id: string;
          idempotency_key: string;
          metadata_hash: string;
          metadata_asset_ids: string[];
          metadata_manifest: Json;
          platform: string;
          platform_operation_id: string | null;
          project_id: string;
          render_manifest_id: string;
          rights_manifest_hash: string;
          status: string;
        },
        | "approved_by"
        | "channel_id"
        | "idempotency_key"
        | "metadata_hash"
        | "project_id"
        | "render_manifest_id"
        | "rights_manifest_hash"
      >;
      youtube_analytics_snapshots: TypedTable<
        {
          average_view_duration_seconds: number | null;
          comments: number | null;
          estimated_minutes_watched: number | null;
          id: string;
          impressions: number | null;
          impressions_ctr: number | null;
          likes: number | null;
          period_end: string;
          period_start: string;
          published_at: string | null;
          raw_report: Json;
          report_date: string;
          retention_points: Json;
          sampled_at: string;
          snapshot_key: string;
          subscriber_change: number | null;
          thumbnail_version_hash: string | null;
          title_version_hash: string | null;
          traffic_sources: Json;
          user_id: string;
          video_id: string | null;
          views: number | null;
          youtube_channel_id: string;
        },
        | "period_end"
        | "period_start"
        | "report_date"
        | "snapshot_key"
        | "user_id"
        | "youtube_channel_id"
      >;
      render_manifest_items: TypedTable<
        {
          asset_id: string;
          checksum_sha256: string;
          created_at: string;
          id: string;
          project_id: string;
          render_manifest_id: string;
          required: boolean;
          role: string;
          scene_id: string | null;
        },
        "asset_id" | "checksum_sha256" | "project_id" | "render_manifest_id" | "role"
      >;
      render_manifests: TypedTable<
        {
          completed_at: string | null;
          created_at: string;
          id: string;
          input_hash: string;
          input_manifest: Json;
          job_id: string;
          output_hash: string | null;
          output_path: string | null;
          project_id: string;
          rights_check_result: Json;
          status: string;
          technical_qc_status: string | null;
        },
        "input_hash" | "job_id" | "project_id"
      >;
      research_sources: TypedTable<
        {
          attribution_required: boolean;
          author: string | null;
          canonical_url: string | null;
          citation_text: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          license_name: string | null;
          license_url: string | null;
          project_id: string;
          provider: string | null;
          published_at: string | null;
          publisher: string | null;
          raw_metadata: Json;
          retrieved_at: string;
          source_type: string;
          source_url: string | null;
          territory: string[];
          title: string | null;
          updated_at: string;
          verification_status: string;
        },
        "project_id"
      >;
      source_snapshots: TypedTable<
        {
          captured_at: string;
          capture_status: string;
          checksum_sha256: string | null;
          created_at: string;
          final_url: string | null;
          id: string;
          mime_type: string | null;
          normalized_text: string | null;
          parser_version: string | null;
          project_id: string;
          raw_metadata: Json;
          source_id: string;
          source_url: string | null;
          storage_path: string | null;
        },
        "project_id" | "source_id"
      >;
      api_usage: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          model: string | null;
          project_id: string | null;
          provider: string | null;
          success: boolean;
          units: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          model?: string | null;
          project_id?: string | null;
          provider?: string | null;
          success?: boolean;
          units?: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          model?: string | null;
          project_id?: string | null;
          provider?: string | null;
          success?: boolean;
          units?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "api_usage_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      captions: {
        Row: {
          created_at: string;
          id: string;
          project_id: string;
          srt: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          project_id: string;
          srt?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          project_id?: string;
          srt?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "captions_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      channels: {
        Row: {
          created_at: string;
          description: string | null;
          dna: Json;
          id: string;
          is_default: boolean;
          name: string;
          niche: string | null;
          niche_pack_id: string;
          research_settings: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          dna?: Json;
          id?: string;
          is_default?: boolean;
          name: string;
          niche?: string | null;
          niche_pack_id?: string;
          research_settings?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          dna?: Json;
          id?: string;
          is_default?: boolean;
          name?: string;
          niche?: string | null;
          niche_pack_id?: string;
          research_settings?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      characters: {
        Row: {
          canonical_prompt: string | null;
          channel_id: string | null;
          created_at: string;
          description: string | null;
          id: string;
          is_default: boolean;
          name: string;
          negative_prompt: string | null;
          reference_image_url: string | null;
          spec: Json;
          user_id: string;
        };
        Insert: {
          canonical_prompt?: string | null;
          channel_id?: string | null;
          created_at?: string;
          description?: string | null;
          id?: string;
          is_default?: boolean;
          name: string;
          negative_prompt?: string | null;
          reference_image_url?: string | null;
          spec?: Json;
          user_id: string;
        };
        Update: {
          canonical_prompt?: string | null;
          channel_id?: string | null;
          created_at?: string;
          description?: string | null;
          id?: string;
          is_default?: boolean;
          name?: string;
          negative_prompt?: string | null;
          reference_image_url?: string | null;
          spec?: Json;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "characters_channel_id_fkey";
            columns: ["channel_id"];
            isOneToOne: false;
            referencedRelation: "channels";
            referencedColumns: ["id"];
          },
        ];
      };
      exports: {
        Row: {
          created_at: string;
          id: string;
          notes: string | null;
          project_id: string;
          status: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          notes?: string | null;
          project_id: string;
          status?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          notes?: string | null;
          project_id?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "exports_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      fact_checks: {
        Row: {
          claim: string;
          created_at: string;
          id: string;
          note: string | null;
          project_id: string;
          source: string | null;
          status: string;
        };
        Insert: {
          claim: string;
          created_at?: string;
          id?: string;
          note?: string | null;
          project_id: string;
          source?: string | null;
          status?: string;
        };
        Update: {
          claim?: string;
          created_at?: string;
          id?: string;
          note?: string | null;
          project_id?: string;
          source?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fact_checks_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      metadata: {
        Row: {
          chapters: Json;
          description: string | null;
          hashtags: Json;
          id: string;
          pinned_comment: string | null;
          project_id: string;
          selected_title: string | null;
          tags: Json;
          title_options: Json;
          updated_at: string;
        };
        Insert: {
          chapters?: Json;
          description?: string | null;
          hashtags?: Json;
          id?: string;
          pinned_comment?: string | null;
          project_id: string;
          selected_title?: string | null;
          tags?: Json;
          title_options?: Json;
          updated_at?: string;
        };
        Update: {
          chapters?: Json;
          description?: string | null;
          hashtags?: Json;
          id?: string;
          pinned_comment?: string | null;
          project_id?: string;
          selected_title?: string | null;
          tags?: Json;
          title_options?: Json;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "metadata_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: true;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string | null;
          email: string | null;
          id: string;
        };
        Insert: {
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id: string;
        };
        Update: {
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id?: string;
        };
        Relationships: [];
      };
      production_checkpoints: {
        Row: {
          checkpoint_key: string;
          created_at: string;
          payload: Json;
          project_id: string;
          stage: string;
          updated_at: string;
        };
        Insert: {
          checkpoint_key: string;
          created_at?: string;
          payload: Json;
          project_id: string;
          stage: string;
          updated_at?: string;
        };
        Update: {
          checkpoint_key?: string;
          created_at?: string;
          payload?: Json;
          project_id?: string;
          stage?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "production_checkpoints_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      content_missions: TypedTable<
        {
          channel_id: string | null;
          config: Json;
          created_at: string;
          id: string;
          intent: string;
          project_id: string;
          status: string;
          title: string;
          updated_at: string;
          user_id: string;
        },
        "user_id" | "project_id" | "title"
      >;
      calendar_slots: TypedTable<
        {
          channel_id: string | null;
          created_at: string;
          enabled: boolean;
          grace_minutes: number;
          id: string;
          last_processed_local_date: string | null;
          late_policy: string;
          local_time: string;
          mission_template: Json;
          recurrence: Json;
          timezone: string;
          updated_at: string;
          user_id: string;
        },
        "user_id" | "local_time" | "timezone" | "mission_template"
      >;
      calendar_occurrences: TypedTable<
        {
          created_at: string;
          dst_resolution: string;
          error_message: string | null;
          failure_notified_at: string | null;
          id: string;
          job_id: string | null;
          mission_id: string | null;
          occurrence_key: string;
          processed_at: string | null;
          scheduled_at: string | null;
          scheduled_local_date: string;
          scheduled_local_time: string;
          slot_id: string;
          status: string;
          timezone: string;
        },
        | "slot_id"
        | "occurrence_key"
        | "scheduled_local_date"
        | "scheduled_local_time"
        | "timezone"
        | "dst_resolution"
      >;
      notifications: TypedTable<
        {
          created_at: string;
          id: string;
          job_id: string | null;
          kind: string;
          mission_id: string | null;
          payload: Json;
          project_id: string | null;
          read_at: string | null;
          user_id: string;
        },
        "user_id" | "kind"
      >;
      job_attempts: TypedTable<
        {
          ended_at: string | null;
          error_class: string | null;
          error_message: string | null;
          id: string;
          job_id: string;
          attempt_number: number;
          started_at: string;
          status: string;
          worker_id: string;
        },
        "job_id" | "attempt_number" | "worker_id"
      >;
      production_job_events: TypedTable<
        {
          attempt_id: string | null;
          cost_usd: number | null;
          created_at: string;
          details: Json;
          duration_ms: number | null;
          error_class: string | null;
          event_key: string;
          event_name: string;
          id: number;
          input_hash: string | null;
          job_id: string;
          model: string | null;
          output_hash: string | null;
          project_id: string;
          provider: string | null;
          request_id: string | null;
          retry_count: number;
          run_id: string;
          stage: string | null;
          user_id: string;
        },
        "event_key" | "event_name" | "job_id" | "project_id" | "run_id" | "user_id"
      >;
      production_runs: TypedTable<
        {
          completed_at: string | null;
          created_at: string;
          id: string;
          input_hash: string;
          input_manifest: Json;
          mission_id: string;
          project_id: string;
          run_kind: string;
          run_number: number;
          started_at: string | null;
          status: string;
        },
        "mission_id" | "project_id" | "input_manifest" | "input_hash"
      >;
      production_jobs: TypedTable<
        {
          attempt_count: number;
          available_at: string;
          completed_at: string | null;
          created_at: string;
          error_class: string | null;
          error_message: string | null;
          heartbeat_at: string | null;
          id: string;
          idempotency_key: string;
          input_hash: string;
          input_manifest: Json;
          job_type: string;
          lease_until: string | null;
          max_attempts: number;
          output_manifest: Json | null;
          progress: Json;
          project_id: string;
          retry_policy: Json;
          run_id: string;
          started_at: string | null;
          status: string;
          updated_at: string;
          worker_id: string | null;
        },
        "run_id" | "project_id" | "job_type" | "idempotency_key" | "input_manifest" | "input_hash"
      >;
      stage_outputs: TypedTable<
        {
          created_at: string;
          id: string;
          idempotency_key: string;
          input_hash: string;
          output_manifest: Json;
          run_id: string;
          stage: string;
        },
        "run_id" | "stage" | "idempotency_key" | "input_hash" | "output_manifest"
      >;
      projects: {
        Row: {
          bg_attempts: number;
          bg_error: string | null;
          bg_locked_until: string | null;
          bg_lock_token: string | null;
          bg_note: string | null;
          bg_status: string;
          channel_id: string | null;
          character_id: string | null;
          content_pillar: string | null;
          created_at: string;
          duration_minutes: number;
          id: string;
          instructions: string | null;
          niche_pack_id: string;
          pipeline: Json;
          status: string;
          title: string;
          topic: string;
          updated_at: string;
          user_id: string;
          visual_style: string | null;
        };
        Insert: {
          bg_attempts?: number;
          bg_error?: string | null;
          bg_locked_until?: string | null;
          bg_lock_token?: string | null;
          bg_note?: string | null;
          bg_status?: string;
          channel_id?: string | null;
          character_id?: string | null;
          content_pillar?: string | null;
          created_at?: string;
          duration_minutes?: number;
          id?: string;
          instructions?: string | null;
          niche_pack_id?: string;
          pipeline?: Json;
          status?: string;
          title: string;
          topic: string;
          updated_at?: string;
          user_id: string;
          visual_style?: string | null;
        };
        Update: {
          bg_attempts?: number;
          bg_error?: string | null;
          bg_locked_until?: string | null;
          bg_lock_token?: string | null;
          bg_note?: string | null;
          bg_status?: string;
          channel_id?: string | null;
          character_id?: string | null;
          content_pillar?: string | null;
          created_at?: string;
          duration_minutes?: number;
          id?: string;
          instructions?: string | null;
          niche_pack_id?: string;
          pipeline?: Json;
          status?: string;
          title?: string;
          topic?: string;
          updated_at?: string;
          user_id?: string;
          visual_style?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "projects_channel_id_fkey";
            columns: ["channel_id"];
            isOneToOne: false;
            referencedRelation: "channels";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "projects_character_id_fkey";
            columns: ["character_id"];
            isOneToOne: false;
            referencedRelation: "characters";
            referencedColumns: ["id"];
          },
        ];
      };
      quality_checks: {
        Row: {
          created_at: string;
          findings: Json;
          id: string;
          project_id: string;
          scope: string;
          status: string;
        };
        Insert: {
          created_at?: string;
          findings?: Json;
          id?: string;
          project_id: string;
          scope: string;
          status?: string;
        };
        Update: {
          created_at?: string;
          findings?: Json;
          id?: string;
          project_id?: string;
          scope?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quality_checks_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      research: {
        Row: {
          angle: string | null;
          angle_reason: string | null;
          audience: string | null;
          audience_problem: string | null;
          created_at: string;
          findings: Json;
          id: string;
          niche_pack_id: string;
          project_id: string;
          provider: string | null;
          request_hash: string | null;
          research_settings: Json;
          review_status: string;
          completeness_score: number | null;
          primary_source_ratio: number;
          research_questions: Json;
          unresolved_questions: Json;
          source_ids: string[];
          claim_ids: string[];
          reviewed_by: string | null;
          reviewed_at: string | null;
          sources: Json;
        };
        Insert: {
          angle?: string | null;
          angle_reason?: string | null;
          audience?: string | null;
          audience_problem?: string | null;
          created_at?: string;
          findings?: Json;
          id?: string;
          niche_pack_id?: string;
          project_id: string;
          provider?: string | null;
          request_hash?: string | null;
          research_settings?: Json;
          review_status?: string;
          completeness_score?: number | null;
          primary_source_ratio?: number;
          research_questions?: Json;
          unresolved_questions?: Json;
          source_ids?: string[];
          claim_ids?: string[];
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          sources?: Json;
        };
        Update: {
          angle?: string | null;
          angle_reason?: string | null;
          audience?: string | null;
          audience_problem?: string | null;
          created_at?: string;
          findings?: Json;
          id?: string;
          niche_pack_id?: string;
          project_id?: string;
          provider?: string | null;
          request_hash?: string | null;
          research_settings?: Json;
          review_status?: string;
          completeness_score?: number | null;
          primary_source_ratio?: number;
          research_questions?: Json;
          unresolved_questions?: Json;
          source_ids?: string[];
          claim_ids?: string[];
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          sources?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "research_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      scenes: {
        Row: {
          approval_status: string;
          camera: string | null;
          character_action: string | null;
          composition: string | null;
          created_at: string;
          duration_seconds: number;
          emotion: string | null;
          end_seconds: number;
          environment: string | null;
          id: string;
          image_prompt: string | null;
          image_url: string | null;
          lighting: string | null;
          metaphor: string | null;
          narration: string;
          negative_prompt: string | null;
          project_id: string;
          props: string | null;
          qc_note: string | null;
          qc_status: string | null;
          regeneration_reason: string | null;
          retry_count: number;
          scene_number: number;
          start_seconds: number;
          status: string;
          visual_goal: string | null;
        };
        Insert: {
          approval_status?: string;
          camera?: string | null;
          character_action?: string | null;
          composition?: string | null;
          created_at?: string;
          duration_seconds?: number;
          emotion?: string | null;
          end_seconds?: number;
          environment?: string | null;
          id?: string;
          image_prompt?: string | null;
          image_url?: string | null;
          lighting?: string | null;
          metaphor?: string | null;
          narration?: string;
          negative_prompt?: string | null;
          project_id: string;
          props?: string | null;
          qc_note?: string | null;
          qc_status?: string | null;
          regeneration_reason?: string | null;
          retry_count?: number;
          scene_number: number;
          start_seconds?: number;
          status?: string;
          visual_goal?: string | null;
        };
        Update: {
          approval_status?: string;
          camera?: string | null;
          character_action?: string | null;
          composition?: string | null;
          created_at?: string;
          duration_seconds?: number;
          emotion?: string | null;
          end_seconds?: number;
          environment?: string | null;
          id?: string;
          image_prompt?: string | null;
          image_url?: string | null;
          lighting?: string | null;
          metaphor?: string | null;
          narration?: string;
          negative_prompt?: string | null;
          project_id?: string;
          props?: string | null;
          qc_note?: string | null;
          qc_status?: string | null;
          regeneration_reason?: string | null;
          retry_count?: number;
          scene_number?: number;
          start_seconds?: number;
          status?: string;
          visual_goal?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "scenes_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      scripts: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          outline: Json;
          project_id: string;
          updated_at: string;
          version: number;
          word_count: number;
        };
        Insert: {
          body?: string;
          created_at?: string;
          id?: string;
          outline?: Json;
          project_id: string;
          updated_at?: string;
          version?: number;
          word_count?: number;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          outline?: Json;
          project_id?: string;
          updated_at?: string;
          version?: number;
          word_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: "scripts_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      thumbnails: {
        Row: {
          concept: string | null;
          created_at: string;
          curiosity_angle: string | null;
          emotional_angle: string | null;
          id: string;
          image_url: string | null;
          negative_prompt: string | null;
          project_id: string;
          prompt: string | null;
          status: string;
          suggested_text: Json;
        };
        Insert: {
          concept?: string | null;
          created_at?: string;
          curiosity_angle?: string | null;
          emotional_angle?: string | null;
          id?: string;
          image_url?: string | null;
          negative_prompt?: string | null;
          project_id: string;
          prompt?: string | null;
          status?: string;
          suggested_text?: Json;
        };
        Update: {
          concept?: string | null;
          created_at?: string;
          curiosity_angle?: string | null;
          emotional_angle?: string | null;
          id?: string;
          image_url?: string | null;
          negative_prompt?: string | null;
          project_id?: string;
          prompt?: string | null;
          status?: string;
          suggested_text?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "thumbnails_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      user_settings: {
        Row: {
          prefs: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          prefs?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          prefs?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      voiceovers: {
        Row: {
          audio_url: string | null;
          created_at: string;
          error: string | null;
          id: string;
          project_id: string;
          provider: string | null;
          speed: number | null;
          status: string;
          voice: string | null;
        };
        Insert: {
          audio_url?: string | null;
          created_at?: string;
          error?: string | null;
          id?: string;
          project_id: string;
          provider?: string | null;
          speed?: number | null;
          status?: string;
          voice?: string | null;
        };
        Update: {
          audio_url?: string | null;
          created_at?: string;
          error?: string | null;
          id?: string;
          project_id?: string;
          provider?: string | null;
          speed?: number | null;
          status?: string;
          voice?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "voiceovers_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      owns_project: { Args: { _project_id: string }; Returns: boolean };
      get_project_publish_blockers: {
        Args: {
          _project_id: string;
          _render_manifest_id?: string | null;
          _additional_asset_ids?: string[];
        };
        Returns: Array<{ category: string; blocker_count: number; details: string }>;
      };
      consume_api_rate_limit: {
        Args: { _user_id: string; _action: string; _limit: number; _window_seconds: number };
        Returns: boolean;
      };
      queue_project_production: {
        Args: {
          _idempotency_key: string;
          _input_hash: string;
          _input_manifest: Json;
          _job_type: string;
          _project_id: string;
        };
        Returns: Json;
      };
      materialize_calendar_occurrence: {
        Args: {
          _dst_resolution: string;
          _input_hash: string;
          _input_manifest: Json;
          _local_date: string;
          _local_time: string;
          _now?: string;
          _occurrence_key: string;
          _scheduled_at: string | null;
          _slot_id: string;
          _timezone: string;
        };
        Returns: Json;
      };
      record_calendar_occurrence_failure: {
        Args: {
          _dst_resolution: string;
          _error_message: string;
          _local_date: string;
          _local_time: string;
          _occurrence_key: string;
          _scheduled_at: string | null;
          _slot_id: string;
          _timezone: string;
        };
        Returns: undefined;
      };
      claim_production_job: {
        Args: {
          _lease_seconds?: number;
          _project_id: string;
          _worker_id: string;
        };
        Returns: Json;
      };
      claim_render_production_job: {
        Args: {
          _lease_seconds?: number;
          _worker_id: string;
        };
        Returns: Json;
      };
      queue_render_production_job: {
        Args: {
          _job_id: string;
          _manifest_id: string;
        };
        Returns: Json;
      };
      cancel_render_production_job: {
        Args: {
          _job_id: string;
          _user_id: string;
        };
        Returns: boolean;
      };
      complete_production_job: {
        Args: {
          _attempt_id: string;
          _job_id: string;
          _output_manifest: Json;
          _run_id: string;
          _worker_id: string;
        };
        Returns: undefined;
      };
      fail_exhausted_production_job: {
        Args: {
          _project_id: string;
        };
        Returns: boolean;
      };
      record_production_job_failure: {
        Args: {
          _attempt_id: string;
          _available_at: string;
          _error_class: string;
          _error_message: string;
          _job_id: string;
          _run_id: string;
          _status: string;
          _worker_id: string;
        };
        Returns: undefined;
      };
      record_production_stage_output: {
        Args: {
          _idempotency_key: string;
          _input_hash: string;
          _output_manifest: Json;
          _run_id: string;
          _stage: string;
        };
        Returns: undefined;
      };
      update_script_and_invalidate: {
        Args: { _script_id: string; _body: string };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
