// Single source of truth: the domain modules at the repo root, which the
// existing node tests cover. Re-exported here with explicit types.
import type { SupabaseClient } from "@supabase/supabase-js";
import * as ui from "../../../ui-domain.mjs";
import * as safety from "../../../safety-domain.mjs";

type Client = SupabaseClient;
type UserScope = { expectedUserId?: string | null };

export type HelpRequestText = { title: string; description: string };
export type HelpRequestValidation =
  | { valid: false; field: "title" | "description" }
  | { valid: true; value: HelpRequestText };
export type CommunityPostCursor = { created_at: string; id: string };

export const COMMUNITY_POST_PAGE_SIZE: number = ui.COMMUNITY_POST_PAGE_SIZE;
export const validateHelpRequestText = ui.validateHelpRequestText as (title: unknown, description: unknown) => HelpRequestValidation;
export const submitValidatedHelpRequest = ui.submitValidatedHelpRequest as <T>(
  title: unknown, description: unknown, submit: (value: HelpRequestText) => T
) => { valid: false; field: "title" | "description" } | { valid: true; result: T };
export const communityPostCursorFilter = ui.communityPostCursorFilter as (cursor: CommunityPostCursor | null) => string | null;
export const splitCommunityPostPage = ui.splitCommunityPostPage as <T extends { created_at: string; id: string }>(
  page: T[] | null | undefined, pageSize?: number
) => { rows: T[]; hasMore: boolean; cursor: CommunityPostCursor | null };
export const mergeCommunityPostPages = ui.mergeCommunityPostPages as <T extends { created_at: string; id: string }>(
  existing: T[], incoming: T[]
) => T[];
export const createSingleFlightByKey = ui.createSingleFlightByKey as <K, R>(run: (key: K) => Promise<R> | R) => (key: K) => Promise<R>;

export const SAFETY_REPORT_REASONS = safety.SAFETY_REPORT_REASONS as readonly string[];
export const SAFETY_REPORT_TARGETS = safety.SAFETY_REPORT_TARGETS as readonly string[];
export const submitSafetyReport = safety.submitSafetyReport as (
  client: Client,
  input: { targetType: string; targetId: string; reason: string; details?: string },
  scope?: UserScope
) => Promise<unknown>;
export const confirmBlockSafetyUser = safety.confirmBlockSafetyUser as (
  client: Client, blockedUserId: string,
  options?: { confirmBlock?: () => boolean; onBlocked?: (blockedUserId: string) => void }
) => Promise<boolean>;
export const listBlockedSafetyUsers = safety.listBlockedSafetyUsers as (client: Client, scope?: UserScope) => Promise<Array<{ blocked_user_id: string }>>;
export const unblockSafetyUser = safety.unblockSafetyUser as (client: Client, blockedUserId: string, scope?: UserScope) => Promise<unknown>;
