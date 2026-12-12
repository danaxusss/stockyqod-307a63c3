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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      business_sectors: {
        Row: {
          created_at: string
          id: string
          name: string
          name_ar: string | null
          name_en: string | null
          sort_order: number
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          name_ar?: string | null
          name_en?: string | null
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          name_ar?: string | null
          name_en?: string | null
          sort_order?: number
        }
        Relationships: []
      }
      activity_logs: {
        Row: {
          action: string
          created_at: string
          details: string | null
          entity_id: string | null
          entity_type: string | null
          id: string
          user_id: string | null
          username: string
        }
        Insert: {
          action: string
          created_at?: string
          details?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          user_id?: string | null
          username: string
        }
        Update: {
          action?: string
          created_at?: string
          details?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          user_id?: string | null
          username?: string
        }
        Relationships: []
      }
      app_users: {
        Row: {
          allowed_brands: string[]
          allowed_stock_locations: string[]
          can_create_quote: boolean
          can_edit_products: boolean
          created_at: string
          custom_seller_name: string
          id: string
          is_admin: boolean
          pin: string
          price_display_type: string
          updated_at: string
          username: string
        }
        Insert: {
          allowed_brands?: string[]
          allowed_stock_locations?: string[]
          can_create_quote?: boolean
          can_edit_products?: boolean
          created_at?: string
          custom_seller_name?: string
          id?: string
          is_admin?: boolean
          pin: string
          price_display_type?: string
          updated_at?: string
          username: string
        }
        Update: {
          allowed_brands?: string[]
          allowed_stock_locations?: string[]
          can_create_quote?: boolean
          can_edit_products?: boolean
          created_at?: string
          custom_seller_name?: string
          id?: string
          is_admin?: boolean
          pin?: string
          price_display_type?: string
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      clients: {
        Row: {
          address: string
          city: string
          created_at: string
          email: string
          full_name: string
          ice: string
          id: string
          phone_number: string
          updated_at: string
        }
        Insert: {
          address?: string
          city?: string
          created_at?: string
          email?: string
          full_name?: string
          ice?: string
          id?: string
          phone_number?: string
          updated_at?: string
        }
        Update: {
          address?: string
          city?: string
          created_at?: string
          email?: string
          full_name?: string
          ice?: string
          id?: string
          phone_number?: string
          updated_at?: string
        }
        Relationships: []
      }
      company_settings: {
        Row: {
          address: string
          cnss: string
          company_name: string
          email: string
          ice: string
          id: string
          if_number: string
          logo_size: string
          logo_url: string | null
          patente: string
          payment_terms: string
          phone: string
          phone_dir: string
          phone_gsm: string
          phone2: string
          quote_style: Json
          quote_validity_days: number
          quote_visible_fields: Json
          rc: string
          tva_rate: number
          updated_at: string
          website: string
        }
        Insert: {
          address?: string
          cnss?: string
          company_name?: string
          email?: string
          ice?: string
          id?: string
          if_number?: string
          logo_size?: string
          logo_url?: string | null
          patente?: string
          payment_terms?: string
          phone?: string
          phone_dir?: string
          phone_gsm?: string
          phone2?: string
          quote_style?: Json
          quote_validity_days?: number
          quote_visible_fields?: Json
          rc?: string
          tva_rate?: number
          updated_at?: string
          website?: string
        }
        Update: {
          address?: string
          cnss?: string
          company_name?: string
          email?: string
          ice?: string
          id?: string
          if_number?: string
          logo_size?: string
          logo_url?: string | null
          patente?: string
          payment_terms?: string
          phone?: string
          phone_dir?: string
          phone_gsm?: string
          phone2?: string
          quote_style?: Json
          quote_validity_days?: number
          quote_visible_fields?: Json
          rc?: string
          tva_rate?: number
          updated_at?: string
          website?: string
        }
        Relationships: []
      }
      product_name_overrides: {
        Row: {
          created_at: string
          custom_name: string
          id: string
          original_name: string
          type: string
        }
        Insert: {
          created_at?: string
          custom_name: string
          id?: string
          original_name: string
          type: string
        }
        Update: {
          created_at?: string
          custom_name?: string
          id?: string
          original_name?: string
          type?: string
        }
        Relationships: []
      }
      product_photo_products: {
        Row: {
          barcode: string
          id: string
          photo_id: string
          product_name: string
        }
        Insert: {
          barcode: string
          id?: string
          photo_id: string
          product_name?: string
        }
        Update: {
          barcode?: string
          id?: string
          photo_id?: string
          product_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_photo_products_photo_id_fkey"
            columns: ["photo_id"]
            isOneToOne: false
            referencedRelation: "product_photos"
            referencedColumns: ["id"]
          },
        ]
      }
      product_photos: {
        Row: {
          company_id: string | null
          created_at: string
          created_by: string | null
          file_name: string
          file_size: number | null
          id: string
          storage_path: string
          title: string
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          file_name: string
          file_size?: number | null
          id?: string
          storage_path: string
          title?: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          file_name?: string
          file_size?: number | null
          id?: string
          storage_path?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_photos_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          barcode: string
          brand: string
          buyprice: number
          created_at: string
          image: string | null
          kiosk_category: string | null
          name: string
          price: number
          provider: string
          reseller_price: number
          sector_ids: string[]
          series: string | null
          subcategory: string | null
          stock_levels: Json
          techsheet: string
          updated_at: string
        }
        Insert: {
          barcode: string
          brand?: string
          buyprice?: number
          created_at?: string
          image?: string | null
          kiosk_category?: string | null
          name: string
          price?: number
          provider?: string
          reseller_price?: number
          sector_ids?: string[]
          series?: string | null
          subcategory?: string | null
          stock_levels?: Json
          techsheet?: string
          updated_at?: string
        }
        Update: {
          barcode?: string
          brand?: string
          buyprice?: number
          created_at?: string
          image?: string | null
          kiosk_category?: string | null
          name?: string
          price?: number
          provider?: string
          reseller_price?: number
          sector_ids?: string[]
          series?: string | null
          subcategory?: string | null
          stock_levels?: Json
          techsheet?: string
          updated_at?: string
        }
        Relationships: []
      }
      quote_templates: {
        Row: {
          file_data: string
          file_type: string
          id: string
          is_active: boolean
          name: string
          uploaded_at: string
        }
        Insert: {
          file_data: string
          file_type: string
          id: string
          is_active?: boolean
          name: string
          uploaded_at?: string
        }
        Update: {
          file_data?: string
          file_type?: string
          id?: string
          is_active?: boolean
          name?: string
          uploaded_at?: string
        }
        Relationships: []
      }
      quotes: {
        Row: {
          command_number: string | null
          created_at: string
          customer_info: Json
          id: string
          items: Json
          notes: string | null
          quote_number: string
          status: string
          total_amount: number
          updated_at: string
        }
        Insert: {
          command_number?: string | null
          created_at?: string
          customer_info?: Json
          id: string
          items?: Json
          notes?: string | null
          quote_number: string
          status?: string
          total_amount?: number
          updated_at?: string
        }
        Update: {
          command_number?: string | null
          created_at?: string
          customer_info?: Json
          id?: string
          items?: Json
          notes?: string | null
          quote_number?: string
          status?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: []
      }
      sheet_share_links: {
        Row: {
          created_at: string
          expires_at: string | null
          id: string
          sheet_ids: string[]
          title: string | null
          token: string
          view_count: number
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          id?: string
          sheet_ids?: string[]
          title?: string | null
          token: string
          view_count?: number
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          id?: string
          sheet_ids?: string[]
          title?: string | null
          token?: string
          view_count?: number
        }
        Relationships: []
      }
      technical_sheet_products: {
        Row: {
          created_at: string
          id: string
          product_barcode: string
          sheet_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_barcode: string
          sheet_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_barcode?: string
          sheet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "technical_sheet_products_sheet_id_fkey"
            columns: ["sheet_id"]
            isOneToOne: false
            referencedRelation: "technical_sheets"
            referencedColumns: ["id"]
          },
        ]
      }
      technical_sheets: {
        Row: {
          category: string
          created_at: string
          download_count: number
          file_size: number
          file_type: string
          file_url: string
          id: string
          manufacturer: string
          sector: string
          source_url: string | null
          title: string
          updated_at: string
          view_count: number
        }
        Insert: {
          category?: string
          created_at?: string
          download_count?: number
          file_size?: number
          file_type?: string
          file_url?: string
          id?: string
          manufacturer?: string
          sector?: string
          source_url?: string | null
          title?: string
          updated_at?: string
          view_count?: number
        }
        Update: {
          category?: string
          created_at?: string
          download_count?: number
          file_size?: number
          file_type?: string
          file_url?: string
          id?: string
          manufacturer?: string
          sector?: string
          source_url?: string | null
          title?: string
          updated_at?: string
          view_count?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      delete_business_sector: {
        Args: { p_id: string }
        Returns: undefined
      }
      get_activity_logs_by_user: {
        Args: { p_limit?: number; p_username: string }
        Returns: {
          action: string
          created_at: string
          details: string
          entity_id: string
          entity_type: string
          id: string
          user_id: string
          username: string
        }[]
      }
      get_app_user_by_id_safe: {
        Args: { p_id: string }
        Returns: {
          allowed_brands: string[]
          allowed_stock_locations: string[]
          can_create_quote: boolean
          can_edit_products: boolean
          created_at: string
          custom_seller_name: string
          id: string
          is_admin: boolean
          price_display_type: string
          updated_at: string
          username: string
        }[]
      }
      get_app_user_by_username_safe: {
        Args: { p_username: string }
        Returns: {
          allowed_brands: string[]
          allowed_stock_locations: string[]
          can_create_quote: boolean
          can_edit_products: boolean
          created_at: string
          custom_seller_name: string
          id: string
          is_admin: boolean
          price_display_type: string
          updated_at: string
          username: string
        }[]
      }
      get_app_users_safe: {
        Args: never
        Returns: {
          allowed_brands: string[]
          allowed_stock_locations: string[]
          can_create_quote: boolean
          can_edit_products: boolean
          created_at: string
          custom_seller_name: string
          id: string
          is_admin: boolean
          price_display_type: string
          updated_at: string
          username: string
        }[]
      }
      get_recent_activity_logs: {
        Args: { p_limit?: number }
        Returns: {
          action: string
          created_at: string
          details: string
          entity_id: string
          entity_type: string
          id: string
          user_id: string
          username: string
        }[]
      }
      insert_activity_log: {
        Args: {
          p_action?: string
          p_details?: string
          p_entity_id?: string
          p_entity_type?: string
          p_user_id?: string
          p_username?: string
        }
        Returns: undefined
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
  public: {
    Enums: {},
  },
} as const
