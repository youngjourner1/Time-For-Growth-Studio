export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      api_usage: {
        Row: {
          created_at: string
          id: string
          kind: string
          model: string | null
          project_id: string | null
          provider: string | null
          success: boolean
          units: number
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          kind: string
          model?: string | null
          project_id?: string | null
          provider?: string | null
          success?: boolean
          units?: number
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          model?: string | null
          project_id?: string | null
          provider?: string | null
          success?: boolean
          units?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_usage_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      captions: {
        Row: {
          created_at: string
          id: string
          project_id: string
          srt: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          project_id: string
          srt?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          project_id?: string
          srt?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "captions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      channels: {
        Row: {
          created_at: string
          description: string | null
          dna: Json
          id: string
          is_default: boolean
          name: string
          niche: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          dna?: Json
          id?: string
          is_default?: boolean
          name: string
          niche?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          description?: string | null
          dna?: Json
          id?: string
          is_default?: boolean
          name?: string
          niche?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      characters: {
        Row: {
          canonical_prompt: string | null
          channel_id: string | null
          created_at: string
          description: string | null
          id: string
          is_default: boolean
          name: string
          negative_prompt: string | null
          reference_image_url: string | null
          spec: Json
          user_id: string
        }
        Insert: {
          canonical_prompt?: string | null
          channel_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_default?: boolean
          name: string
          negative_prompt?: string | null
          reference_image_url?: string | null
          spec?: Json
          user_id: string
        }
        Update: {
          canonical_prompt?: string | null
          channel_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_default?: boolean
          name?: string
          negative_prompt?: string | null
          reference_image_url?: string | null
          spec?: Json
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "characters_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      exports: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          project_id: string
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          project_id: string
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          project_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "exports_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      fact_checks: {
        Row: {
          claim: string
          created_at: string
          id: string
          note: string | null
          project_id: string
          source: string | null
          status: string
        }
        Insert: {
          claim: string
          created_at?: string
          id?: string
          note?: string | null
          project_id: string
          source?: string | null
          status?: string
        }
        Update: {
          claim?: string
          created_at?: string
          id?: string
          note?: string | null
          project_id?: string
          source?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "fact_checks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      metadata: {
        Row: {
          chapters: Json
          description: string | null
          hashtags: Json
          id: string
          pinned_comment: string | null
          project_id: string
          selected_title: string | null
          tags: Json
          title_options: Json
          updated_at: string
        }
        Insert: {
          chapters?: Json
          description?: string | null
          hashtags?: Json
          id?: string
          pinned_comment?: string | null
          project_id: string
          selected_title?: string | null
          tags?: Json
          title_options?: Json
          updated_at?: string
        }
        Update: {
          chapters?: Json
          description?: string | null
          hashtags?: Json
          id?: string
          pinned_comment?: string | null
          project_id?: string
          selected_title?: string | null
          tags?: Json
          title_options?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "metadata_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
        }
        Relationships: []
      }
      production_checkpoints: {
        Row: {
          checkpoint_key: string
          created_at: string
          payload: Json
          project_id: string
          stage: string
          updated_at: string
        }
        Insert: {
          checkpoint_key: string
          created_at?: string
          payload: Json
          project_id: string
          stage: string
          updated_at?: string
        }
        Update: {
          checkpoint_key?: string
          created_at?: string
          payload?: Json
          project_id?: string
          stage?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "production_checkpoints_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          bg_attempts: number
          bg_error: string | null
          bg_locked_until: string | null
          bg_lock_token: string | null
          bg_note: string | null
          bg_status: string
          channel_id: string | null
          character_id: string | null
          content_pillar: string | null
          created_at: string
          duration_minutes: number
          id: string
          instructions: string | null
          pipeline: Json
          status: string
          title: string
          topic: string
          updated_at: string
          user_id: string
          visual_style: string | null
        }
        Insert: {
          bg_attempts?: number
          bg_error?: string | null
          bg_locked_until?: string | null
          bg_lock_token?: string | null
          bg_note?: string | null
          bg_status?: string
          channel_id?: string | null
          character_id?: string | null
          content_pillar?: string | null
          created_at?: string
          duration_minutes?: number
          id?: string
          instructions?: string | null
          pipeline?: Json
          status?: string
          title: string
          topic: string
          updated_at?: string
          user_id: string
          visual_style?: string | null
        }
        Update: {
          bg_attempts?: number
          bg_error?: string | null
          bg_locked_until?: string | null
          bg_lock_token?: string | null
          bg_note?: string | null
          bg_status?: string
          channel_id?: string | null
          character_id?: string | null
          content_pillar?: string | null
          created_at?: string
          duration_minutes?: number
          id?: string
          instructions?: string | null
          pipeline?: Json
          status?: string
          title?: string
          topic?: string
          updated_at?: string
          user_id?: string
          visual_style?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "projects_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_character_id_fkey"
            columns: ["character_id"]
            isOneToOne: false
            referencedRelation: "characters"
            referencedColumns: ["id"]
          },
        ]
      }
      quality_checks: {
        Row: {
          created_at: string
          findings: Json
          id: string
          project_id: string
          scope: string
          status: string
        }
        Insert: {
          created_at?: string
          findings?: Json
          id?: string
          project_id: string
          scope: string
          status?: string
        }
        Update: {
          created_at?: string
          findings?: Json
          id?: string
          project_id?: string
          scope?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "quality_checks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      research: {
        Row: {
          angle: string | null
          angle_reason: string | null
          audience: string | null
          audience_problem: string | null
          created_at: string
          findings: Json
          id: string
          project_id: string
          sources: Json
        }
        Insert: {
          angle?: string | null
          angle_reason?: string | null
          audience?: string | null
          audience_problem?: string | null
          created_at?: string
          findings?: Json
          id?: string
          project_id: string
          sources?: Json
        }
        Update: {
          angle?: string | null
          angle_reason?: string | null
          audience?: string | null
          audience_problem?: string | null
          created_at?: string
          findings?: Json
          id?: string
          project_id?: string
          sources?: Json
        }
        Relationships: [
          {
            foreignKeyName: "research_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      scenes: {
        Row: {
          approval_status: string
          camera: string | null
          character_action: string | null
          composition: string | null
          created_at: string
          duration_seconds: number
          emotion: string | null
          end_seconds: number
          environment: string | null
          id: string
          image_prompt: string | null
          image_url: string | null
          lighting: string | null
          metaphor: string | null
          narration: string
          negative_prompt: string | null
          project_id: string
          props: string | null
          qc_note: string | null
          qc_status: string | null
          regeneration_reason: string | null
          retry_count: number
          scene_number: number
          start_seconds: number
          status: string
          visual_goal: string | null
        }
        Insert: {
          approval_status?: string
          camera?: string | null
          character_action?: string | null
          composition?: string | null
          created_at?: string
          duration_seconds?: number
          emotion?: string | null
          end_seconds?: number
          environment?: string | null
          id?: string
          image_prompt?: string | null
          image_url?: string | null
          lighting?: string | null
          metaphor?: string | null
          narration?: string
          negative_prompt?: string | null
          project_id: string
          props?: string | null
          qc_note?: string | null
          qc_status?: string | null
          regeneration_reason?: string | null
          retry_count?: number
          scene_number: number
          start_seconds?: number
          status?: string
          visual_goal?: string | null
        }
        Update: {
          approval_status?: string
          camera?: string | null
          character_action?: string | null
          composition?: string | null
          created_at?: string
          duration_seconds?: number
          emotion?: string | null
          end_seconds?: number
          environment?: string | null
          id?: string
          image_prompt?: string | null
          image_url?: string | null
          lighting?: string | null
          metaphor?: string | null
          narration?: string
          negative_prompt?: string | null
          project_id?: string
          props?: string | null
          qc_note?: string | null
          qc_status?: string | null
          regeneration_reason?: string | null
          retry_count?: number
          scene_number?: number
          start_seconds?: number
          status?: string
          visual_goal?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scenes_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      scripts: {
        Row: {
          body: string
          created_at: string
          id: string
          outline: Json
          project_id: string
          updated_at: string
          version: number
          word_count: number
        }
        Insert: {
          body?: string
          created_at?: string
          id?: string
          outline?: Json
          project_id: string
          updated_at?: string
          version?: number
          word_count?: number
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          outline?: Json
          project_id?: string
          updated_at?: string
          version?: number
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "scripts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      thumbnails: {
        Row: {
          concept: string | null
          created_at: string
          curiosity_angle: string | null
          emotional_angle: string | null
          id: string
          image_url: string | null
          negative_prompt: string | null
          project_id: string
          prompt: string | null
          status: string
          suggested_text: Json
        }
        Insert: {
          concept?: string | null
          created_at?: string
          curiosity_angle?: string | null
          emotional_angle?: string | null
          id?: string
          image_url?: string | null
          negative_prompt?: string | null
          project_id: string
          prompt?: string | null
          status?: string
          suggested_text?: Json
        }
        Update: {
          concept?: string | null
          created_at?: string
          curiosity_angle?: string | null
          emotional_angle?: string | null
          id?: string
          image_url?: string | null
          negative_prompt?: string | null
          project_id?: string
          prompt?: string | null
          status?: string
          suggested_text?: Json
        }
        Relationships: [
          {
            foreignKeyName: "thumbnails_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      user_settings: {
        Row: {
          prefs: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          prefs?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          prefs?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      voiceovers: {
        Row: {
          audio_url: string | null
          created_at: string
          error: string | null
          id: string
          project_id: string
          provider: string | null
          speed: number | null
          status: string
          voice: string | null
        }
        Insert: {
          audio_url?: string | null
          created_at?: string
          error?: string | null
          id?: string
          project_id: string
          provider?: string | null
          speed?: number | null
          status?: string
          voice?: string | null
        }
        Update: {
          audio_url?: string | null
          created_at?: string
          error?: string | null
          id?: string
          project_id?: string
          provider?: string | null
          speed?: number | null
          status?: string
          voice?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "voiceovers_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      owns_project: { Args: { _project_id: string }; Returns: boolean }
      consume_api_rate_limit: {
        Args: { _user_id: string; _action: string; _limit: number; _window_seconds: number }
        Returns: boolean
      }
      update_script_and_invalidate: {
        Args: { _script_id: string; _body: string }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
