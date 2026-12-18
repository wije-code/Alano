import { useEffect, useRef } from "react";

// Cross-feature signals that replace the original page's direct calls between
// sections (e.g. the help request form reloading the swipe feed).
export type AppEvents = {
  /** A user was blocked or unblocked. Every feature showing other users' content reloads. */
  "alano-blocked": { blockedUserId: string };
  /** Help requests changed (created, edited, deleted, offer answered). Saved feed, your requests,
   *  help conversations and the community swipe feed reload. */
  "help-requests-changed": Record<string, never>;
};

export function emitAppEvent<K extends keyof AppEvents>(name: K, detail: AppEvents[K]) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function useAppEvent<K extends keyof AppEvents>(name: K, handler: (detail: AppEvents[K]) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const listener = (event: Event) => ref.current((event as CustomEvent<AppEvents[K]>).detail);
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
  }, [name]);
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message) {
    return error.message;
  }
  return fallback;
}
