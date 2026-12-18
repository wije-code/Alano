import { useCallback, useRef, useState, type MutableRefObject } from "react";

export const companionshipListingColumns = "id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at";
export const companionshipConnectionColumns = "id, listing_id, requester_id, recipient_id, status, created_at, updated_at, responded_at";
export const companionshipMessageColumns = "id, connection_id, sender_id, body, created_at";

export type ListingRow = {
  id: string;
  user_id: string;
  display_name: string;
  role: string;
  introduction: string;
  interests: string[] | null;
  virtual_formats: string[] | null;
  is_active: boolean;
  created_at: string;
};

export type ConnectionRow = {
  id: string;
  listing_id: string;
  requester_id: string;
  recipient_id: string;
  /** pending | accepted | declined | cancelled */
  status: string;
  created_at: string;
  updated_at: string | null;
  responded_at: string | null;
};

export type MessageRow = {
  id: string;
  connection_id: string;
  sender_id: string;
  body: string;
  created_at: string;
};

export type CompanionProfile = {
  id: string;
  userId: string;
  name: string;
  initials: string;
  role: string;
  introduction: string;
  interests: string[];
  formats: string[];
  isActive: boolean;
};

export type ConnectionDirection = "incoming" | "outgoing" | "accepted" | "closed";

export type ListingFormValues = {
  name: string;
  role: string;
  introduction: string;
  interests: string;
  formats: string[];
  consent: boolean;
};

/** form.reset(): the markup's default values. */
export const EMPTY_LISTING_FORM: ListingFormValues = {
  name: "", role: "seeking", introduction: "", interests: "", formats: [], consent: false
};

/** The virtual format checkboxes in document order. */
export const VIRTUAL_FORMAT_OPTIONS: Array<[string, string]> = [["text", "Text chat"], ["voice", "Voice call"]];

export function initialsForDisplayName(name: string | null | undefined) {
  return String(name || "Member")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "M";
}

export function profileFromCompanionshipRow(row: ListingRow): CompanionProfile {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.display_name,
    initials: initialsForDisplayName(row.display_name),
    role: row.role === "seeking" ? "Seeking companionship" : "Offering companionship",
    introduction: row.introduction,
    interests: Array.isArray(row.interests) ? row.interests : [],
    formats: (Array.isArray(row.virtual_formats) ? row.virtual_formats : [])
      .map((format) => format === "voice" ? "Voice call" : "Text chat"),
    isActive: row.is_active === true
  };
}

/** The RPCs may return a row or a one-row array. */
export function firstRow<T>(data: unknown): T | null {
  return ((Array.isArray(data) ? data[0] : data) ?? null) as T | null;
}

/**
 * State that async handlers must also read synchronously (the original's module
 * variables): the setter updates the ref immediately and schedules a render.
 */
export function useRefState<T>(initial: T): [T, (value: T) => void, MutableRefObject<T>] {
  const [value, setValue] = useState(initial);
  const ref = useRef(initial);
  const set = useCallback((next: T) => {
    ref.current = next;
    setValue(next);
  }, []);
  return [value, set, ref];
}
