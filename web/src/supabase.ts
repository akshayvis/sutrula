import { createClient } from '@supabase/supabase-js';

export type TripFields = {
  title: string;
  destination: string;
  starts_on: string;
  ends_on: string;
};

export type Trip = TripFields & {
  id: string;
  owner_id: string;
  created_at: string;
};

export type ItineraryFields = {
  planned_date: string;
  title: string;
  type: 'place' | 'activity';
  start_time: string | null;
  end_time: string | null;
  planning_notes: string;
  google_place_id: string | null;
  time_locked: boolean;
};

export type ItineraryItem = ItineraryFields & {
  id: string;
  trip_id: string;
  position: number;
  wishlist_item_id?: string | null;
};
export type SharedTrip = Pick<Trip, 'id' | 'title' | 'destination' | 'starts_on' | 'ends_on'>;
export type WishlistItem = { id: string; trip_id: string; title: string; type: 'place' | 'activity'; notes: string; created_at: string; added: boolean };
export type HistoryItem = Partial<ItineraryItem> & { id: string; title: string; notes?: string };
export type TripHistory = {
  id: number;
  actor_email: string;
  action: string;
  item_title: string;
  created_at: string;
  before_items: HistoryItem[];
  after_items: HistoryItem[];
};

type Database = {
  public: {
    Tables: {
      trips: {
        Row: Trip;
        Insert: TripFields;
        Update: Record<string, never>;
        Relationships: [];
      };
      itinerary_items: {
        Row: ItineraryItem;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [{
          foreignKeyName: 'itinerary_items_trip_id_fkey';
          columns: ['trip_id'];
          isOneToOne: false;
          referencedRelation: 'trips';
          referencedColumns: ['id'];
        }];
      };
    };
    Views: Record<string, never>;
    Functions: {
      list_trip_wishlist: { Args: { p_trip_id: string }; Returns: WishlistItem[] };
      save_wishlist_item: { Args: { p_trip_id: string; p_id: string | null; p_title: string; p_type: WishlistItem['type']; p_notes: string }; Returns: string };
      delete_wishlist_item: { Args: { p_trip_id: string; p_id: string }; Returns: undefined };
      schedule_wishlist_item: { Args: { p_trip_id: string; p_id: string; p_date: string; p_start: string | null; p_end: string | null }; Returns: string };
      list_trip_collaborators: { Args: { p_trip_id: string }; Returns: { email: string; added_at: string }[] };
      add_trip_collaborator: { Args: { p_trip_id: string; p_email: string }; Returns: undefined };
      remove_trip_collaborator: { Args: { p_trip_id: string; p_email: string }; Returns: undefined };
      list_trip_history: { Args: { p_trip_id: string }; Returns: TripHistory[] };
      revert_trip_edit: { Args: { p_trip_id: string; p_history_id: number }; Returns: undefined };
      get_trip_share: { Args: { p_trip_id: string }; Returns: string | null };
      enable_trip_share: { Args: { p_trip_id: string }; Returns: string };
      disable_trip_share: { Args: { p_trip_id: string }; Returns: undefined };
      read_shared_trip: { Args: { p_token: string }; Returns: { trip: SharedTrip; items: ItineraryItem[] } | null };
      save_itinerary_item: {
        Args: {
          p_trip_id: string;
          p_item_id: string | null;
          p_planned_date: string;
          p_title: string;
          p_type: ItineraryFields['type'];
          p_start_time: string | null;
          p_end_time: string | null;
          p_planning_notes: string;
          p_google_place_id: string | null;
          p_time_locked: boolean;
          p_shift_following: boolean;
        };
        Returns: string;
      };
      reorder_itinerary_item: {
        Args: { p_trip_id: string; p_item_id: string; p_direction: -1 | 1 };
        Returns: undefined;
      };
      delete_itinerary_item: {
        Args: { p_trip_id: string; p_item_id: string };
        Returns: undefined;
      };
    };
  };
};

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase = url && key ? createClient<Database>(url, key) : null;

export async function signInWithGoogle() {
  if (!supabase) throw new Error('Connect Supabase to sign in.');

  const response = await fetch(new URL('/auth/v1/settings', url), {
    headers: { apikey: key },
  });
  if (!response.ok) throw new Error('Could not connect to the sign-in service. Try again.');
  const settings: { external?: { google?: boolean } } = await response.json();
  if (!settings.external?.google) {
    throw new Error('Google sign-in is awaiting its OAuth configuration. Email sign-in is available.');
  }

  const path = window.location.pathname;
  const returnPath = /^\/trips\/[0-9a-f-]+\/?$/i.test(path) ? path : '/';
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: new URL(returnPath, window.location.origin).href },
  });
  if (error) throw error;
}
