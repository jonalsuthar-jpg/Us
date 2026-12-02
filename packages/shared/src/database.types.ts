/**
 * Database types for the Phase 1–2 schema (supabase/migrations/*foundation.sql).
 *
 * Hand-maintained in the shape `supabase gen types typescript` produces, so it
 * can be swapped for generated output (`npm run db:types`) at any time.
 * Phase 3 tables without a UI yet (letters, fights, jokes) are omitted.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

/** audio / video calls. listen / watch are retired session kinds, kept for older call-log rows. */
export type CallMedia = 'audio' | 'video' | 'listen' | 'watch';
/** image / audio live in our chat folder, video in R2 (see chat-video); gif / sticker are GIPHY links (media_meta.url). */
export type MediaKind = 'image' | 'audio' | 'video' | 'gif' | 'sticker';
/** Plan: what a shared cost was for (expenses.category). */
export type ExpenseCategory = 'food' | 'groceries' | 'rent' | 'travel' | 'fun' | 'bills' | 'other';
/** Plan: what sort of plan a calendar event is (calendar_events.kind). */
export type EventKind = 'date' | 'trip' | 'birthday' | 'errand' | 'other';
/** Small, optional hints for rendering before the file loads. */
export interface MediaMeta {
  width?: number;
  height?: number;
  duration_ms?: number;
  /** GIFs and stickers: the GIPHY media URL. */
  url?: string;
  [key: string]: number | string | undefined;
}
export type ListName = 'groceries' | 'bucket' | 'watch' | 'read';
/** An item's list: a built-in one by name, or 'custom' with its list_id. */
export type ItemList = ListName | 'custom';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'declined';
export type MessageKind = 'text' | 'call';
export type MessageStatus = 'sent' | 'delivered' | 'read';
export type AccessStatusEnum = 'pending' | 'approved' | 'rejected' | 'suspended';
export type QuizKindEnum = 'know_me' | 'this_or_that' | 'most_likely' | 'rate_it';
export type MemoryKind ='moment' | 'trip' | 'date';
export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          display_name: string;
          avatar_url: string | null;
          /** Shared "how I am right now" status, shown on Home (fades after 24h). */
          status_emoji: string | null;
          status_text: string | null;
          status_at: string | null;
          /** The device's IANA zone; partner A's sets the couple's "today" for the plant. */
          timezone: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: {
          display_name?: string;
          avatar_url?: string | null;
          status_emoji?: string | null;
          status_text?: string | null;
          status_at?: string | null;
          timezone?: string | null;
        };
        Relationships: [];
      };
      couples: {
        Row: {
          id: string;
          user_a_id: string;
          user_b_id: string;
          paired_at: string;
          /** "Photo of us": a key in the private memories bucket, under the couple's folder. */
          photo_path: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      invites: {
        Row: {
          code: string;
          created_by: string;
          created_at: string;
          expires_at: string;
          redeemed_by: string | null;
          redeemed_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      calls: {
        Row: {
          id: string;
          couple_id: string;
          caller_id: string;
          callee_id: string;
          media: CallMedia;
          status: CallStatus;
          created_at: string;
          answered_at: string | null;
          ended_at: string | null;
          /** Which of the callee's devices answered (see answer_call). */
          answered_device: string | null;
        };
        Insert: {
          id?: string;
          couple_id: string;
          caller_id: string;
          callee_id: string;
          media?: CallMedia;
          status?: 'ringing';
        };
        Update: never;
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          couple_id: string;
          sender_id: string;
          kind: MessageKind;
          body: string | null;
          call_id: string | null;
          status: MessageStatus;
          delivered_at: string | null;
          read_at: string | null;
          created_at: string;
          reply_to: string | null;
          /** "<couple_id>/<uuid>.<ext>" in the private chat bucket. */
          media_path: string | null;
          media_kind: MediaKind | null;
          media_meta: MediaMeta | null;
          /** One reaction per person: { [userId]: emoji }. Set via react_to_message(). */
          reactions: Record<string, string>;
          pinned_at: string | null;
          pinned_by: string | null;
          /** A reply to one of our snaps (kept after the snap itself is gone). */
          snap_id: string | null;
          /** Encrypted body + media_meta (base64); body and media_meta are null when set. */
          ciphertext: string | null;
          /** Which chat key `ciphertext` is under. */
          key_version: number | null;
          /** Deleted for everyone (its content wiped). Set via delete_message(). */
          deleted_at: string | null;
          /** Who deleted it just for themselves. */
          hidden_for: string[];
          /** When I last edited it. Set via edit_message(). */
          edited_at: string | null;
          /** Came from a time capsule sealed at this moment. */
          capsule_sealed_at: string | null;
        };
        Insert: {
          id?: string;
          couple_id: string;
          sender_id: string;
          kind?: 'text';
          body?: string | null;
          created_at?: string;
          reply_to?: string | null;
          media_path?: string | null;
          media_kind?: MediaKind | null;
          media_meta?: MediaMeta | null;
          snap_id?: string | null;
          ciphertext?: string | null;
          key_version?: number | null;
        };
        Update: never;
        Relationships: [
          {
            foreignKeyName: 'messages_call_id_fkey';
            columns: ['call_id'];
            isOneToOne: true;
            referencedRelation: 'calls';
            referencedColumns: ['id'];
          },
        ];
      };
      // ------------------------------------------------------------ Phase 4
      calendar_events: {
        Row: {
          id: string;
          couple_id: string;
          created_by: string;
          title: string;
          starts_at: string;
          ends_at: string | null;
          all_day: boolean;
          notes: string | null;
          kind: EventKind | null;
          /** none | weekly | monthly | yearly, on the calendar of repeat_tz. */
          repeat: 'none' | 'weekly' | 'monthly' | 'yearly';
          repeat_tz: string | null;
          /** Occurrences taken out, as local dates. */
          skip_dates: string[];
          /** Remind us this many minutes before (0, 15, 60, 1440), or not. */
          remind_before: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          created_by: string;
          title: string;
          starts_at: string;
          repeat?: 'none' | 'weekly' | 'monthly' | 'yearly';
          repeat_tz?: string | null;
          skip_dates?: string[];
          remind_before?: number | null;
          ends_at?: string | null;
          all_day?: boolean;
          notes?: string | null;
          kind?: EventKind | null;
        };
        Update: {
          title?: string;
          starts_at?: string;
          ends_at?: string | null;
          all_day?: boolean;
          notes?: string | null;
          kind?: EventKind | null;
          repeat?: 'none' | 'weekly' | 'monthly' | 'yearly';
          repeat_tz?: string | null;
          skip_dates?: string[];
          remind_before?: number | null;
        };
        Relationships: [];
      };
      decision_options: {
        Row: {
          id: string;
          couple_id: string;
          category: string;
          label: string;
          weight: number;
          times_picked: number;
          last_picked_at: string | null;
          created_at: string;
        };
        Insert: { id?: string; couple_id: string; category: string; label: string; weight?: number };
        Update: { category?: string; label?: string; weight?: number };
        Relationships: [];
      };
      labor_entries: {
        Row: {
          id: string;
          couple_id: string;
          done_by: string;
          task: string;
          effort: number;
          done_on: string;
          thanked_at: string | null;
          created_at: string;
        };
        Insert: { id?: string; couple_id: string; done_by: string; task: string; effort?: number; done_on?: string };
        Update: { done_by?: string; task?: string; effort?: number; done_on?: string; thanked_at?: string | null };
        Relationships: [];
      };
      expenses: {
        Row: {
          id: string;
          couple_id: string;
          paid_by: string;
          description: string;
          amount_cents: number;
          currency: string;
          split_a_pct: number;
          spent_on: string;
          is_settlement: boolean;
          category: ExpenseCategory | null;
          /** Exact share for partner A; wins over split_a_pct when set. */
          a_share_cents: number | null;
          /** A photo of the receipt: "<couple_id>/receipts/<uuid>.jpg" in the memories bucket. */
          receipt_path: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          paid_by: string;
          description: string;
          amount_cents: number;
          currency?: string;
          split_a_pct?: number;
          spent_on?: string;
          is_settlement?: boolean;
          category?: ExpenseCategory | null;
          a_share_cents?: number | null;
          receipt_path?: string | null;
        };
        Update: {
          paid_by?: string;
          description?: string;
          amount_cents?: number;
          currency?: string;
          split_a_pct?: number;
          spent_on?: string;
          category?: ExpenseCategory | null;
          a_share_cents?: number | null;
          receipt_path?: string | null;
        };
        Relationships: [];
      };
      // ------------------------------------------------------------ Phase 5
      memories: {
        Row: {
          id: string;
          couple_id: string;
          created_by: string;
          title: string;
          body: string | null;
          happened_on: string;
          /** The cover: always photo_paths[0] when there are photos. */
          photo_path: string | null;
          /** Every photo, in order (up to 10). Older rows may have only photo_path. */
          photo_paths: string[];
          /** One short video: "<couple_id>/video/<uuid>.<ext>". */
          video_path: string | null;
          video_meta: { width?: number; height?: number; duration_ms?: number } | null;
          /** A cover chosen by us; else the first photo, else the video's still (see memoryCover). */
          cover_path: string | null;
          /** A still from the video, made when it was added. */
          video_poster_path: string | null;
          kind: MemoryKind;
          created_at: string;
          /** The snap this memory was kept from. */
          from_snap: string | null;
        };
        Insert: {
          id?: string;
          couple_id: string;
          created_by: string;
          title: string;
          body?: string | null;
          happened_on: string;
          photo_path?: string | null;
          photo_paths?: string[];
          video_path?: string | null;
          video_meta?: { width?: number; height?: number; duration_ms?: number } | null;
          cover_path?: string | null;
          video_poster_path?: string | null;
          kind?: MemoryKind;
          from_snap?: string | null;
        };
        Update: {
          title?: string;
          body?: string | null;
          happened_on?: string;
          photo_path?: string | null;
          photo_paths?: string[];
          video_path?: string | null;
          video_meta?: { width?: number; height?: number; duration_ms?: number } | null;
          cover_path?: string | null;
          video_poster_path?: string | null;
          kind?: MemoryKind;
        };
        Relationships: [];
      };
      time_capsules: {
        Row: { id: string; couple_id: string; sender_id: string; ciphertext: string; key_version: number; deliver_at: string; created_at: string; delivered_at: string | null };
        Insert: { id?: string; couple_id: string; sender_id: string; ciphertext: string; key_version: number; deliver_at: string };
        Update: { ciphertext?: string; key_version?: number; deliver_at?: string };
        Relationships: [];
      };
      saved_messages: {
        Row: { owner_id: string; message_id: string; saved_at: string };
        Insert: { owner_id: string; message_id: string; saved_at?: string };
        Update: never;
        Relationships: [];
      };
      chat_settings: {
        Row: { owner_id: string; partner_nickname: string | null; updated_at: string };
        Insert: { owner_id: string; partner_nickname?: string | null; updated_at?: string };
        Update: { partner_nickname?: string | null; updated_at?: string };
        Relationships: [];
      };
      chat_themes: {
        Row: { couple_id: string; theme: 'paper' | 'rose' | 'teal' | 'sage' | 'gold' | 'night'; updated_by: string | null; updated_at: string };
        Insert: { couple_id: string; theme: 'paper' | 'rose' | 'teal' | 'sage' | 'gold' | 'night'; updated_by: string; updated_at?: string };
        Update: { theme?: 'paper' | 'rose' | 'teal' | 'sage' | 'gold' | 'night'; updated_by?: string; updated_at?: string };
        Relationships: [];
      };
      notification_prefs: {
        Row: { user_id: string; off: string[]; quiet_start: number | null; quiet_end: number | null; hide_preview: boolean; updated_at: string };
        Insert: { user_id: string; off?: string[]; quiet_start?: number | null; quiet_end?: number | null; hide_preview?: boolean; updated_at?: string };
        Update: { off?: string[]; quiet_start?: number | null; quiet_end?: number | null; hide_preview?: boolean; updated_at?: string };
        Relationships: [];
      };
      memory_ratings: {
        Row: { memory_id: string; owner_id: string; rating: number | null; note: string | null };
        Insert: { memory_id: string; owner_id: string; rating?: number | null; note?: string | null };
        Update: { rating?: number | null; note?: string | null };
        Relationships: [];
      };
      // ------------------------------------------------------------ Phase 3
      daily_questions: {
        Row: { id: string; couple_id: string; prompt: string; for_date: string };
        /** Created by todays_question() only. */
        Insert: never;
        Update: never;
        Relationships: [];
      };
      daily_answers: {
        Row: { question_id: string; owner_id: string; answer: string; created_at: string };
        Insert: { question_id: string; owner_id: string; answer: string };
        /** Answers are sealed once sent. */
        Update: never;
        Relationships: [];
      };
      // --------------------------------------------------------- Together
      countdowns: {
        Row: { id: string; couple_id: string; created_by: string; title: string; emoji: string | null; on_date: string; yearly: boolean; created_at: string };
        Insert: { id?: string; couple_id: string; created_by: string; title: string; emoji?: string | null; on_date: string; yearly?: boolean };
        Update: { title?: string; emoji?: string | null; on_date?: string; yearly?: boolean };
        Relationships: [];
      };
      list_items: {
        Row: {
          id: string;
          couple_id: string;
          list: ItemList;
          /** One of our own lists (with list 'custom'). */
          list_id: string | null;
          text: string;
          note: string | null;
          added_by: string;
          done_at: string | null;
          done_by: string | null;
          created_at: string;
        };
        Insert: { id?: string; couple_id: string; list: ItemList; list_id?: string | null; text: string; note?: string | null; added_by: string };
        Update: { text?: string; note?: string | null; done_at?: string | null; done_by?: string | null };
        Relationships: [];
      };
      lists: {
        Row: { id: string; couple_id: string; name: string; emoji: string | null; created_by: string; created_at: string };
        Insert: { id?: string; couple_id: string; name: string; emoji?: string | null; created_by: string };
        Update: { name?: string; emoji?: string | null };
        Relationships: [];
      };
      taps: {
        Row: { id: string; couple_id: string; from_id: string; created_at: string };
        Insert: { id?: string; couple_id: string; from_id: string };
        Update: never;
        Relationships: [];
      };
      snaps: {
        Row: {
          id: string;
          couple_id: string;
          author_id: string;
          /** "<couple_id>/<uuid>.<ext>" in the private snaps bucket. */
          photo_path: string;
          caption: string | null;
          created_at: string;
          /** Unreadable for both of us from then on; cleaned up hourly. */
          expires_at: string;
          seen_at: string | null;
          reaction: string | null;
          reacted_at: string | null;
          /** Encrypted caption (base64); caption is null when set. */
          caption_ct: string | null;
          key_version: number | null;
        };
        Insert: {
          id?: string;
          couple_id: string;
          author_id: string;
          photo_path: string;
          caption?: string | null;
          caption_ct?: string | null;
          key_version?: number | null;
        };
        Update: never;
        Relationships: [];
      };
      plant_days: {
        /** When each of us first did something for the other that day. Written by triggers only. */
        Row: { couple_id: string; day: string; a_at: string | null; b_at: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      location_shares: {
        Row: {
          owner_id: string;
          couple_id: string;
          lat: number | null;
          lng: number | null;
          accuracy_m: number | null;
          updated_at: string | null;
          sharing_until: string | null;
        };
        Insert: {
          owner_id: string;
          couple_id: string;
          lat?: number | null;
          lng?: number | null;
          accuracy_m?: number | null;
          sharing_until?: string | null;
        };
        Update: { lat?: number | null; lng?: number | null; accuracy_m?: number | null; sharing_until?: string | null };
        Relationships: [];
      };
      arrival_checks: {
        Row: {
          id: string;
          couple_id: string;
          requested_by: string;
          traveller_id: string;
          label: string;
          created_at: string;
          arrived_at: string | null;
          cancelled_at: string | null;
        };
        Insert: { id?: string; couple_id: string; requested_by: string; traveller_id: string; label?: string };
        Update: never;
        Relationships: [];
      };
      features: {
        Row: { key: string; label: string; module: string; sort: number; enabled: boolean; disabled_message: string | null; stopped: boolean; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      plans: {
        Row: { id: string; name: string; features: string[]; is_default: boolean; price_note: string | null; sort: number; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      user_access: {
        Row: {
          user_id: string;
          status: AccessStatusEnum;
          is_admin: boolean;
          protected: boolean;
          plan_id: string | null;
          features: string[];
          reason: string | null;
          note: string | null;
          requested_at: string;
          decided_at: string | null;
          decided_by: string | null;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      stickers: {
        Row: { id: string; couple_id: string; created_by: string; path: string; width: number; height: number; created_at: string };
        Insert: { id?: string; couple_id: string; created_by: string; path: string; width?: number; height?: number };
        Update: never;
        Relationships: [];
      };
      // ------------------------------------------------------ Encrypted chat
      chat_devices: {
        Row: { id: string; user_id: string; public_key: string; label: string; created_at: string; revoked_at: string | null };
        Insert: { id?: string; user_id?: string; public_key: string; label: string };
        Update: never;
        Relationships: [];
      };
      chat_keys: {
        Row: { couple_id: string; key_version: number; created_by: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      chat_key_wraps: {
        Row: { couple_id: string; key_version: number; device_id: string; wrapped_key: string; wrapped_by: string | null; created_at: string };
        Insert: { couple_id: string; key_version: number; device_id: string; wrapped_key: string; wrapped_by: string };
        Update: never;
        Relationships: [];
      };
      chat_key_backups: {
        Row: { user_id: string; couple_id: string; key_version: number; salt: string; params: Json; wrapped_key: string; updated_at: string };
        Insert: { user_id?: string; couple_id: string; key_version: number; salt: string; params: Json; wrapped_key: string; updated_at?: string };
        Update: { salt?: string; params?: Json; wrapped_key?: string; updated_at?: string };
        Relationships: [];
      };
      // ------------------------------------------------------- Draw together
      drawings: {
        Row: {
          id: string;
          couple_id: string;
          created_by: string;
          kind: 'canvas' | 'doodle' | 'guess' | 'daily';
          title: string | null;
          note: string | null;
          strokes_path: string;
          png_path: string;
          width: number;
          height: number;
          stroke_count: number;
          artists: string[];
          for_user: string | null;
          seen_at: string | null;
          memory_id: string | null;
          day: string | null;
          prompt: string | null;
          game_id: string | null;
          round: number | null;
          meta: Json;
          answered_at: string | null;
          solved: boolean | null;
          answer_ms: number | null;
          points: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          created_by: string;
          kind?: 'canvas' | 'doodle' | 'guess' | 'daily';
          title?: string | null;
          note?: string | null;
          strokes_path: string;
          png_path: string;
          width?: number;
          height?: number;
          stroke_count?: number;
          artists?: string[];
          for_user?: string | null;
          day?: string | null;
          prompt?: string | null;
          game_id?: string | null;
          round?: number | null;
          meta?: Json;
        };
        Update: { title?: string | null; memory_id?: string | null };
        Relationships: [];
      };
      draw_words: {
        Row: { id: string; couple_id: string; word: string; added_by: string; created_at: string };
        Insert: { id?: string; couple_id: string; word: string; added_by: string };
        Update: never;
        Relationships: [];
      };
      house_items: {
        Row: { couple_id: string; item_key: string; state: Json; version: number; updated_by: string | null; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      isle_games: {
        Row: {
          id: string;
          couple_id: string;
          state: Json;
          version: number;
          status: 'playing' | 'over' | 'abandoned';
          /** Null for the game the two of us share; set for one person's game alone. */
          owner: string | null;
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      draw_secrets: {
        Row: { drawing_id: string; couple_id: string; word: string };
        Insert: { drawing_id: string; couple_id: string; word: string };
        Update: never;
        Relationships: [];
      };
      draw_games: {
        Row: {
          id: string;
          couple_id: string;
          started_by: string;
          mode: 'live' | 'turns';
          packs: string[];
          rounds: number;
          draw_ms: number;
          hints: number;
          choices: number;
          played: number;
          score: number;
          solved: number;
          best_word: string | null;
          best_ms: number | null;
          finished_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: { id?: string; couple_id: string; started_by: string; mode?: 'live' | 'turns'; packs?: string[]; rounds?: number; draw_ms?: number; hints?: number; choices?: number };
        Update: never;
        Relationships: [];
      };
      quiz_rounds: {
        Row: { id: string; couple_id: string; kind: QuizKindEnum; created_by: string; subject_id: string | null; questions: string[]; for_date: string | null; created_at: string };
        /** Created by todays_quizzes() only. */
        Insert: never;
        Update: never;
        Relationships: [];
      };
      quiz_answers: {
        Row: { round_id: string; user_id: string; answers: number[]; created_at: string };
        Insert: { round_id: string; user_id?: string; answers: number[] };
        Update: never;
        Relationships: [];
      };
      birthday_rooms: {
        Row: {
          id: string;
          couple_id: string;
          from_id: string;
          for_id: string;
          name: string;
          unlock_at: string;
          ends_at: string;
          content: Json;
          opened_at: string | null;
          notified_at: string | null;
          marks: Json;
          memory_id: string | null;
          created_at: string;
        };
        Insert: never;
        /** Only the maker, and only the story. */
        Update: { content?: Json };
        Relationships: [];
      };
      announcements: {
        Row: { id: string; body: string; tone: 'note' | 'warning'; starts_at: string; ends_at: string | null; created_by: string | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      app_config: {
        Row: { key: string; value: Json; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      wallets: {
        Row: { couple_id: string; balance: number; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      wallet_ledger: {
        Row: { id: number; couple_id: string; user_id: string | null; delta: number; reason: string; ref: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      create_invite: { Args: Record<PropertyKey, never>; Returns: Database['public']['Tables']['invites']['Row'] };
      redeem_invite: { Args: { invite_code: string }; Returns: Database['public']['Tables']['couples']['Row'] };
      ack_messages: { Args: { p_status: MessageStatus; p_ids?: string[] | null }; Returns: number };
      touch_topic: { Args: { p_topic: string }; Returns: undefined };
      changed_topics: { Args: { p_since: string | null }; Returns: { cursor: string; topics: string[] } };
      set_call_status: {
        Args: { p_call_id: string; p_status: CallStatus };
        Returns: Database['public']['Tables']['calls']['Row'];
      };
      answer_call: { Args: { p_call_id: string; p_device: string }; Returns: Database['public']['Tables']['calls']['Row'] };
      expire_stale_calls: { Args: Record<PropertyKey, never>; Returns: number };
      current_couple_id: { Args: Record<PropertyKey, never>; Returns: string | null };
      current_partner_id: { Args: Record<PropertyKey, never>; Returns: string | null };
      set_couple_photo: { Args: { p_path: string | null }; Returns: Database['public']['Tables']['couples']['Row'] };
      set_house_item: { Args: { p_key: string; p_state: Json | null; p_version: number }; Returns: number };
      start_isle: { Args: { p_state: Json; p_solo?: boolean }; Returns: string };
      save_isle: { Args: { p_id: string; p_state: Json }; Returns: number };
      create_isle_room: { Args: { p_name: string; p_pid: string; p_key: string; p_face?: string | null }; Returns: Json };
      join_isle_room: { Args: { p_code: string; p_name: string; p_pid: string; p_key: string; p_face?: string | null }; Returns: Json };
      get_isle_room: { Args: { p_code: string }; Returns: Json };
      start_isle_room: { Args: { p_code: string; p_pid: string; p_key: string; p_state: Json }; Returns: string };
      save_isle_room: { Args: { p_code: string; p_pid: string; p_key: string; p_game: string; p_state: Json }; Returns: number };
      pick_decision: {
        Args: { p_category: string };
        Returns: Database['public']['Tables']['decision_options']['Row'];
      };
      todays_question: {
        Args: { p_date?: string | null };
        Returns: Database['public']['Tables']['daily_questions']['Row'];
      };
      daily_history: {
        Args: { p_limit?: number };
        Returns: {
          question_id: string;
          prompt: string;
          for_date: string;
          my_answer: string | null;
          my_answered_at: string | null;
          partner_answered: boolean;
          /** Only once both of us have answered. */
          partner_answer: string | null;
        }[];
      };
      unpair: { Args: Record<PropertyKey, never>; Returns: undefined };
      mark_arrived: { Args: { p_id: string }; Returns: Database['public']['Tables']['arrival_checks']['Row'] };
      cancel_arrival: { Args: { p_id: string }; Returns: Database['public']['Tables']['arrival_checks']['Row'] };
      claim_chat_key: { Args: { p_version: number; p_device_id: string; p_wrapped_key: string }; Returns: boolean };
      revoke_chat_device: { Args: { p_id: string }; Returns: undefined };
      encrypt_legacy_message: {
        Args: { p_id: string; p_ciphertext: string; p_key_version: number; p_reactions: Record<string, string> };
        Returns: Database['public']['Tables']['messages']['Row'];
      };
      delete_message: { Args: { p_id: string; p_for_everyone: boolean }; Returns: Database['public']['Tables']['messages']['Row'] };
      capsules_waiting_for_me: { Args: Record<PropertyKey, never>; Returns: { waiting: number; next_at: string | null }[] };
      open_capsule_now: { Args: { p_id: string }; Returns: Database['public']['Tables']['messages']['Row'] };
      edit_message: { Args: { p_id: string; p_ciphertext: string; p_key_version: number }; Returns: Database['public']['Tables']['messages']['Row'] };
      react_to_message: { Args: { p_id: string; p_emoji: string | null }; Returns: Database['public']['Tables']['messages']['Row'] };
      pin_message: { Args: { p_id: string; p_pinned: boolean }; Returns: Database['public']['Tables']['messages']['Row'] };
      mark_snap_seen: { Args: { p_id: string }; Returns: Database['public']['Tables']['snaps']['Row'] };
      react_to_snap: { Args: { p_id: string; p_emoji: string | null }; Returns: Database['public']['Tables']['snaps']['Row'] };
      my_access: { Args: Record<PropertyKey, never>; Returns: Json };
      has_feature: { Args: { p_feature: string }; Returns: boolean };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
      admin_stats: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_people: { Args: { p_status?: AccessStatusEnum | null; p_search?: string | null }; Returns: Json[] };
      admin_decide: {
        Args: { p_user: string; p_status: AccessStatusEnum; p_plan?: string | null; p_features?: string[] | null; p_reason?: string | null };
        Returns: Database['public']['Tables']['user_access']['Row'];
      };
      admin_set_couple_features: { Args: { p_couple: string; p_plan?: string | null; p_features?: string[] | null }; Returns: undefined };
      admin_set_note: { Args: { p_user: string; p_note: string }; Returns: undefined };
      admin_set_admin: { Args: { p_user: string; p_admin: boolean }; Returns: undefined };
      admin_set_feature: { Args: { p_key: string; p_enabled: boolean; p_message?: string | null }; Returns: Database['public']['Tables']['features']['Row'] };
      earn: { Args: { p_reason: string; p_ref: string }; Returns: Json };
      spend: { Args: { p_item: string; p_ref: string }; Returns: Json };
      admin_set_config: { Args: { p_key: string; p_value: Json }; Returns: Database['public']['Tables']['app_config']['Row'] };
      admin_stop_feature: { Args: { p_key: string; p_stopped: boolean; p_message?: string | null }; Returns: Database['public']['Tables']['features']['Row'] };
      admin_save_plan: {
        Args: { p_id: string; p_name: string; p_features: string[]; p_default?: boolean; p_price_note?: string | null };
        Returns: Database['public']['Tables']['plans']['Row'];
      };
      admin_delete_plan: { Args: { p_id: string }; Returns: undefined };
      admin_post_announcement: {
        Args: { p_body: string; p_tone?: string; p_ends_at?: string | null };
        Returns: Database['public']['Tables']['announcements']['Row'];
      };
      admin_end_announcement: { Args: { p_id: string }; Returns: undefined };
      admin_audit_log: { Args: { p_limit?: number }; Returns: Json[] };
      mark_doodle_seen: { Args: { p_id: string }; Returns: Database['public']['Tables']['drawings']['Row'] };
      drew_daily: { Args: { p_day: string }; Returns: boolean };
      daily_doodle_status: { Args: { p_day: string }; Returns: { mine: boolean; partner: boolean }[] };
      finish_draw_game: {
        Args: { p_id: string; p_played: number; p_score: number; p_solved: number; p_best_word: string | null; p_best_ms: number | null };
        Returns: Database['public']['Tables']['draw_games']['Row'];
      };
      todays_quizzes: { Args: { p_date?: string | null }; Returns: Database['public']['Functions']['quiz_history']['Returns'] };
      quiz_history: {
        Args: { p_limit?: number; p_date?: string | null };
        Returns: {
          id: string;
          kind: QuizKindEnum;
          created_by: string;
          subject_id: string | null;
          questions: string[];
          /** The day of a daily round (older rounds: null). */
          for_date: string | null;
          /** The questions, in order. */
          items: { id: string; prompt: string | null; options: string[] }[];
          created_at: string;
          my_answers: number[] | null;
          partner_done: boolean;
          /** Only once both of us have answered. */
          partner_answers: number[] | null;
        }[];
      };
      birthday_totals: { Args: Record<PropertyKey, never>; Returns: Json };
      answer_guess: {
        Args: { p_drawing: string; p_solved: boolean; p_ms: number; p_points: number };
        Returns: Database['public']['Tables']['draw_games']['Row'];
      };
    };
    Enums: {
      call_media: CallMedia;
      call_status: CallStatus;
      message_kind: MessageKind;
      message_status: MessageStatus;
      access_status: AccessStatusEnum;
    };
    CompositeTypes: { [_ in never]: never };
  };
};

type Tables = Database['public']['Tables'];
export type Profile = Tables['profiles']['Row'];
export type Couple = Tables['couples']['Row'];
export type Invite = Tables['invites']['Row'];
export type Call = Tables['calls']['Row'];
export type MessageRow = Tables['messages']['Row'];
export type CalendarEvent = Tables['calendar_events']['Row'];
export type DecisionOption = Tables['decision_options']['Row'];
export type LaborEntry = Tables['labor_entries']['Row'];
export type Expense = Tables['expenses']['Row'];
export type Memory = Tables['memories']['Row'];
export type MemoryRating = Tables['memory_ratings']['Row'];
export type DailyQuestion = Tables['daily_questions']['Row'];
export type Countdown = Tables['countdowns']['Row'];
export type ListItem = Tables['list_items']['Row'];
export type CustomList = Tables['lists']['Row'];
export type Tap = Tables['taps']['Row'];
export type SnapRow = Tables['snaps']['Row'];
export type PlantDay = Tables['plant_days']['Row'];
export type LocationShare = Tables['location_shares']['Row'];
export type ArrivalCheck = Tables['arrival_checks']['Row'];
export type Drawing = Tables['drawings']['Row'];
export type Sticker = Tables['stickers']['Row'];
export type DrawWord = Tables['draw_words']['Row'];
export type HouseItemRow = Tables['house_items']['Row'];
export type ChatDevice = Tables['chat_devices']['Row'];
export type ChatKeyWrap = Tables['chat_key_wraps']['Row'];
export type DrawGame = Tables['draw_games']['Row'];
export type QuizRound = Database['public']['Functions']['quiz_history']['Returns'][number];
export type DailyEntry = Database['public']['Functions']['daily_history']['Returns'][number];

/** A message as rendered in the thread: call log entries carry their call. */
export type Message = MessageRow & {
  call?: Call | null;
  /** Client-only: optimistic message not yet confirmed by the server. */
  pending?: boolean;
  /** Client-only: send failed; can be retried. */
  failed?: boolean;
  /** Client-only: a local preview (object URL / file URI) while media uploads. */
  localUri?: string;
  /** Client-only: the file still to upload, kept so a failed send can retry. */
  upload?: { body: Blob | ArrayBuffer | Uint8Array; contentType: string };
  /** Client-only: a new sticker, to keep in Ours once it's sent. */
  keep?: boolean;
  /**
   * Client-only, encrypted rows: 'ok' once opened (body and media_meta filled
   * in), 'opening' while this device is still finding its key, 'locked' when
   * it has none, 'failed' when it doesn't open (tampered, or under a key we
   * don't have).
   */
  e2ee?: 'ok' | 'opening' | 'locked' | 'failed';
  /** Client-only: the media file's real type, from inside the ciphertext. */
  mime?: string | null;
};
