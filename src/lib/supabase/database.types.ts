export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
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
  public: {
    Tables: {
      app_settings: {
        Row: {
          data: Json
          id: boolean
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          data?: Json
          id?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          data?: Json
          id?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: Json
          entity_id: string | null
          entity_type: string
          id: number
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type: string
          id?: never
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type?: string
          id?: never
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      batches: {
        Row: {
          created_at: string
          created_by: string | null
          file_count: number
          id: string
          label: string | null
          primary_extractor: string | null
          requested_doc_type: string | null
          secondary_extractor: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          file_count?: number
          id?: string
          label?: string | null
          primary_extractor?: string | null
          requested_doc_type?: string | null
          secondary_extractor?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          file_count?: number
          id?: string
          label?: string | null
          primary_extractor?: string | null
          requested_doc_type?: string | null
          secondary_extractor?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "batches_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      document_pages: {
        Row: {
          blank: boolean
          created_at: string
          document_id: string
          dpi: number
          height_px: number
          id: string
          image_path: string
          legibility_reason: string | null
          legibility_score: number | null
          legible: boolean | null
          page_number: number
          rotation_applied: number
          rotation_uncertain: boolean
          width_px: number
          words: Json | null
        }
        Insert: {
          blank?: boolean
          created_at?: string
          document_id: string
          dpi: number
          height_px: number
          id?: string
          image_path: string
          legibility_reason?: string | null
          legibility_score?: number | null
          legible?: boolean | null
          page_number: number
          rotation_applied?: number
          rotation_uncertain?: boolean
          width_px: number
          words?: Json | null
        }
        Update: {
          blank?: boolean
          created_at?: string
          document_id?: string
          dpi?: number
          height_px?: number
          id?: string
          image_path?: string
          legibility_reason?: string | null
          legibility_score?: number | null
          legible?: boolean | null
          page_number?: number
          rotation_applied?: number
          rotation_uncertain?: boolean
          width_px?: number
          words?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "document_pages_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          batch_id: string | null
          created_at: string
          currency: string | null
          current_extraction_id: string | null
          current_phase: string
          doc_subtype: string | null
          doc_type: string | null
          doc_type_confidence: number | null
          doc_type_source: string | null
          document_date: string | null
          document_number: string | null
          error_message: string | null
          failed_stage: string | null
          file_hash: string
          gold_set: boolean
          gold_split: string | null
          id: string
          illegible_reason: string | null
          mime_type: string
          obra: string | null
          order_number: string | null
          original_filename: string
          overall_confidence: number | null
          page_count: number | null
          parent_document_id: string | null
          preprocess_meta: Json | null
          requested_doc_type: string | null
          rescan_of_document_id: string | null
          scan_quality: string
          size_bytes: number
          source_page_end: number | null
          source_page_start: number | null
          status: string
          storage_path: string
          supplier_name: string | null
          supplier_nif: string | null
          total_amount: number | null
          updated_at: string
          uploaded_by: string | null
          validated_at: string | null
          validated_by: string | null
          validation_override_reason: string | null
        }
        Insert: {
          batch_id?: string | null
          created_at?: string
          currency?: string | null
          current_extraction_id?: string | null
          current_phase?: string
          doc_subtype?: string | null
          doc_type?: string | null
          doc_type_confidence?: number | null
          doc_type_source?: string | null
          document_date?: string | null
          document_number?: string | null
          error_message?: string | null
          failed_stage?: string | null
          file_hash: string
          gold_set?: boolean
          gold_split?: string | null
          id?: string
          illegible_reason?: string | null
          mime_type: string
          obra?: string | null
          order_number?: string | null
          original_filename: string
          overall_confidence?: number | null
          page_count?: number | null
          parent_document_id?: string | null
          preprocess_meta?: Json | null
          requested_doc_type?: string | null
          rescan_of_document_id?: string | null
          scan_quality?: string
          size_bytes: number
          source_page_end?: number | null
          source_page_start?: number | null
          status?: string
          storage_path: string
          supplier_name?: string | null
          supplier_nif?: string | null
          total_amount?: number | null
          updated_at?: string
          uploaded_by?: string | null
          validated_at?: string | null
          validated_by?: string | null
          validation_override_reason?: string | null
        }
        Update: {
          batch_id?: string | null
          created_at?: string
          currency?: string | null
          current_extraction_id?: string | null
          current_phase?: string
          doc_subtype?: string | null
          doc_type?: string | null
          doc_type_confidence?: number | null
          doc_type_source?: string | null
          document_date?: string | null
          document_number?: string | null
          error_message?: string | null
          failed_stage?: string | null
          file_hash?: string
          gold_set?: boolean
          gold_split?: string | null
          id?: string
          illegible_reason?: string | null
          mime_type?: string
          obra?: string | null
          order_number?: string | null
          original_filename?: string
          overall_confidence?: number | null
          page_count?: number | null
          parent_document_id?: string | null
          preprocess_meta?: Json | null
          requested_doc_type?: string | null
          rescan_of_document_id?: string | null
          scan_quality?: string
          size_bytes?: number
          source_page_end?: number | null
          source_page_start?: number | null
          status?: string
          storage_path?: string
          supplier_name?: string | null
          supplier_nif?: string | null
          total_amount?: number | null
          updated_at?: string
          uploaded_by?: string | null
          validated_at?: string | null
          validated_by?: string | null
          validation_override_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_current_extraction_fk"
            columns: ["current_extraction_id"]
            isOneToOne: false
            referencedRelation: "extractions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_parent_document_id_fkey"
            columns: ["parent_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_rescan_of_document_id_fkey"
            columns: ["rescan_of_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_validated_by_fkey"
            columns: ["validated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      exports: {
        Row: {
          batch_id: string | null
          created_at: string
          created_by: string | null
          document_count: number
          document_id: string | null
          file_path: string
          format: string
          id: string
          options: Json
          scope: string
        }
        Insert: {
          batch_id?: string | null
          created_at?: string
          created_by?: string | null
          document_count?: number
          document_id?: string | null
          file_path: string
          format: string
          id?: string
          options?: Json
          scope: string
        }
        Update: {
          batch_id?: string | null
          created_at?: string
          created_by?: string | null
          document_count?: number
          document_id?: string | null
          file_path?: string
          format?: string
          id?: string
          options?: Json
          scope?: string
        }
        Relationships: [
          {
            foreignKeyName: "exports_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exports_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exports_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      extractions: {
        Row: {
          consensus: Json | null
          cost_currency: string | null
          created_at: string
          created_by: string | null
          data: Json
          data_residency: string | null
          doc_subtype: string | null
          doc_type: string
          document_id: string
          estimated_cost: number | null
          extractor_kind: string
          extractor_profile: string
          id: string
          input_strategy: string | null
          kind: string
          latency_ms: number | null
          model: string | null
          overall_confidence: number | null
          pages_processed: number | null
          prompt_version: string | null
          provider: string | null
          raw_output: Json | null
          review_revision: number
          reviewed_data: Json
          schema_version: string
          source_extraction_ids: string[] | null
          tokens_in: number | null
          tokens_out: number | null
          validation_results: Json
          version: number
        }
        Insert: {
          consensus?: Json | null
          cost_currency?: string | null
          created_at?: string
          created_by?: string | null
          data: Json
          data_residency?: string | null
          doc_subtype?: string | null
          doc_type: string
          document_id: string
          estimated_cost?: number | null
          extractor_kind: string
          extractor_profile: string
          id?: string
          input_strategy?: string | null
          kind?: string
          latency_ms?: number | null
          model?: string | null
          overall_confidence?: number | null
          pages_processed?: number | null
          prompt_version?: string | null
          provider?: string | null
          raw_output?: Json | null
          review_revision?: number
          reviewed_data: Json
          schema_version: string
          source_extraction_ids?: string[] | null
          tokens_in?: number | null
          tokens_out?: number | null
          validation_results?: Json
          version: number
        }
        Update: {
          consensus?: Json | null
          cost_currency?: string | null
          created_at?: string
          created_by?: string | null
          data?: Json
          data_residency?: string | null
          doc_subtype?: string | null
          doc_type?: string
          document_id?: string
          estimated_cost?: number | null
          extractor_kind?: string
          extractor_profile?: string
          id?: string
          input_strategy?: string | null
          kind?: string
          latency_ms?: number | null
          model?: string | null
          overall_confidence?: number | null
          pages_processed?: number | null
          prompt_version?: string | null
          provider?: string | null
          raw_output?: Json | null
          review_revision?: number
          reviewed_data?: Json
          schema_version?: string
          source_extraction_ids?: string[] | null
          tokens_in?: number | null
          tokens_out?: number | null
          validation_results?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "extractions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "extractions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      field_corrections: {
        Row: {
          corrected_at: string
          corrected_by: string | null
          corrected_value: Json | null
          document_id: string
          extraction_id: string
          field_path: string
          id: string
          operation: string
          original_value: Json | null
        }
        Insert: {
          corrected_at?: string
          corrected_by?: string | null
          corrected_value?: Json | null
          document_id: string
          extraction_id: string
          field_path: string
          id?: string
          operation?: string
          original_value?: Json | null
        }
        Update: {
          corrected_at?: string
          corrected_by?: string | null
          corrected_value?: Json | null
          document_id?: string
          extraction_id?: string
          field_path?: string
          id?: string
          operation?: string
          original_value?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "field_corrections_corrected_by_fkey"
            columns: ["corrected_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "field_corrections_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "field_corrections_extraction_id_fkey"
            columns: ["extraction_id"]
            isOneToOne: false
            referencedRelation: "extractions"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          attempts: number
          created_at: string
          document_id: string | null
          finished_at: string | null
          id: string
          last_error: string | null
          lease_expires_at: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          payload: Json
          priority: number
          run_after: string
          status: string
          type: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          created_at?: string
          document_id?: string | null
          finished_at?: string | null
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          locked_at?: string | null
          locked_by?: string | null
          max_attempts?: number
          payload?: Json
          priority?: number
          run_after?: string
          status?: string
          type: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          document_id?: string | null
          finished_at?: string | null
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          locked_at?: string | null
          locked_by?: string | null
          max_attempts?: number
          payload?: Json
          priority?: number
          run_after?: string
          status?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "jobs_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          created_at: string
          email: string
          full_name: string | null
          id: string
          role: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          role?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          role?: string
          updated_at?: string
        }
        Relationships: []
      }
      company_entities: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
          nif: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          name: string
          nif: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
          nif?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_jobs: {
        Args: {
          p_lease_seconds?: number
          p_limit?: number
          p_types?: string[]
          p_worker_id: string
        }
        Returns: {
          attempts: number
          created_at: string
          document_id: string | null
          finished_at: string | null
          id: string
          last_error: string | null
          lease_expires_at: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          payload: Json
          priority: number
          run_after: string
          status: string
          type: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      complete_job: {
        Args: { p_job_id: string; p_worker_id: string }
        Returns: boolean
      }
      dashboard_stats: {
        Args: { p_month: string; p_today: string; p_week: string }
        Returns: Json
      }
      extend_job_lease: {
        Args: {
          p_job_id: string
          p_lease_seconds?: number
          p_worker_id: string
        }
        Returns: boolean
      }
      fail_job: {
        Args: {
          p_delay_seconds?: number
          p_error: string
          p_job_id: string
          p_retry: boolean
          p_worker_id: string
        }
        Returns: {
          attempts: number
          created_at: string
          document_id: string | null
          finished_at: string | null
          id: string
          last_error: string | null
          lease_expires_at: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          payload: Json
          priority: number
          run_after: string
          status: string
          type: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      reap_dead_jobs: {
        Args: never
        Returns: {
          attempts: number
          created_at: string
          document_id: string | null
          finished_at: string | null
          id: string
          last_error: string | null
          lease_expires_at: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          payload: Json
          priority: number
          run_after: string
          status: string
          type: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      save_review: {
        Args: {
          p_actor: string
          p_corrections: Json
          p_expected_revision: number
          p_extraction_id: string
          p_reviewed_data: Json
          p_summary: Json
          p_validation_results: Json
        }
        Returns: number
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

