import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isAuthSessionMissingError, type User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { errorMessage } from "../lib/events";

type AuthState = {
  /** False until the first session check finishes. Features wait for it before loading. */
  ready: boolean;
  user: User | null;
  /** Set when the session could not be checked. */
  sessionError: string | null;
};

const AuthContext = createContext<AuthState>({ ready: false, user: null, sessionError: null });

/**
 * Replaces the original page's refreshAuthStatus + onAuthStateChange wiring.
 * Each feature reacts to `user?.id` changing (load, or clear and reload) in its
 * own effect, instead of one global handler clearing every section by hand.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ ready: false, user: null, sessionError: null });

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(
      ({ data, error }) => {
        if (cancelled) return;
        if (error) setState({ ready: true, user: null, sessionError: errorMessage(error, "Please try again.") });
        else setState({ ready: true, user: data.session?.user ?? null, sessionError: null });
      },
      (error: unknown) => {
        if (!cancelled) setState({ ready: true, user: null, sessionError: errorMessage(error, "Please try again.") });
      }
    );
    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      // Keep the same User object when only the token refreshed, so effects keyed on
      // the user id do not refire.
      setState((previous) => {
        const nextUser = session?.user ?? null;
        if (previous.ready && previous.user?.id === nextUser?.id && previous.user?.email === nextUser?.email && !previous.sessionError) {
          return previous;
        }
        return { ready: true, user: nextUser, sessionError: null };
      });
    });
    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}

/** The signed-in user's id, or null. Use as an effect dependency to reload per account. */
export function useUserId() {
  return useContext(AuthContext).user?.id ?? null;
}

/**
 * Re-checks the signed-in user right before or after an async step, as the original
 * code did with supabase.auth.getUser(), so a result is never shown to another account.
 *
 * Signed out, supabase.auth.getUser() returns { user: null } together with an
 * AuthSessionMissingError. The original page threw that error, so signed-out
 * visitors saw "Auth session missing!" panels instead of "Sign in to …". Here a
 * missing session is simply "no user"; any other error still throws.
 */
export async function getVerifiedUser(): Promise<User | null> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error && !isAuthSessionMissingError(error)) throw error;
  return user ?? null;
}

/**
 * Drop-in for supabase.auth.getUser() with the same { data: { user }, error } shape,
 * except that a missing session is reported as { user: null, error: null }.
 */
export async function getAuthUser(): Promise<{ data: { user: User | null }; error: Error | null }> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error && isAuthSessionMissingError(error)) return { data: { user: null }, error: null };
  return { data: { user: user ?? null }, error };
}
