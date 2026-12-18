import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../app/AuthProvider";

/** Sign up / sign in / sign out. Ported from #auth-section in the original page. */
export function AuthSection() {
  const { ready, user, sessionError } = useAuth();
  const [status, setStatus] = useState("Sign in or create an account to get started.");
  const [busy, setBusy] = useState(false);
  const signupPassword = useRef<HTMLInputElement>(null);
  const signinPassword = useRef<HTMLInputElement>(null);
  const [signupEmail, setSignupEmail] = useState("");
  const [signinEmail, setSigninEmail] = useState("");

  // Default status for the current account, as refreshAuthStatus() set it.
  useEffect(() => {
    if (!ready) return;
    if (sessionError) setStatus("Could not check your session: " + sessionError);
    else if (user) setStatus("Signed in as " + user.email);
    else setStatus("Sign in or create an account to get started.");
  }, [ready, user, sessionError]);

  const clearPasswords = () => {
    if (signupPassword.current) signupPassword.current.value = "";
    if (signinPassword.current) signinPassword.current.value = "";
  };

  const onSignup = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("Creating your account...");
    try {
      let result;
      try {
        result = await supabase.auth.signUp({
          email: signupEmail.trim(),
          password: signupPassword.current?.value ?? "",
          // BASE_URL keeps the /Alano/ path on GitHub Pages.
          options: { emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).href }
        });
      } finally {
        if (signupPassword.current) signupPassword.current.value = "";
      }
      if (result.error) setStatus("Sign-up failed: " + result.error.message);
      else if (result.data.session) setStatus("Account created successfully. You are signed in.");
      else setStatus("Account request submitted. Check your email to confirm your account before signing in.");
    } catch {
      setStatus("Sign-up couldn’t be completed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const onSignin = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("Signing in...");
    try {
      let result;
      try {
        result = await supabase.auth.signInWithPassword({
          email: signinEmail.trim(),
          password: signinPassword.current?.value ?? ""
        });
      } finally {
        if (signinPassword.current) signinPassword.current.value = "";
      }
      if (result.error) setStatus("Sign-in failed: " + result.error.message);
      else setStatus("Signed in as " + result.data.user?.email);
    } catch {
      setStatus("Sign-in couldn’t be completed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const onSignout = async () => {
    if (busy) return;
    setBusy(true);
    setStatus("Signing out...");
    try {
      let result;
      try {
        result = await supabase.auth.signOut();
      } finally {
        clearPasswords();
      }
      if (result.error) setStatus("Sign-out failed: " + result.error.message);
      else setStatus("Sign in or create an account to get started.");
    } catch {
      setStatus("Sign-out couldn’t be completed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const signedIn = Boolean(user);

  return (
    <section id="auth-section" className="auth-section">
      <h2>Welcome to Alano</h2>
      <p id="auth-status">{status}</p>

      <form id="signup-form" hidden={signedIn} onSubmit={onSignup}>
        <h3>Create account</h3>
        <label htmlFor="signup-email">Email</label>
        <input id="signup-email" name="email" type="email" autoComplete="email" required
          value={signupEmail} onChange={(e) => setSignupEmail(e.target.value)} />
        <label htmlFor="signup-password">Password</label>
        <input ref={signupPassword} id="signup-password" name="password" type="password"
          autoComplete="new-password" minLength={8} required />
        <button type="submit" disabled={busy}>Create account</button>
      </form>

      <hr />

      <form id="signin-form" hidden={signedIn} onSubmit={onSignin}>
        <h3>Already a member?</h3>
        <label htmlFor="signin-email">Email</label>
        <input id="signin-email" name="email" type="email" autoComplete="email" required
          value={signinEmail} onChange={(e) => setSigninEmail(e.target.value)} />
        <label htmlFor="signin-password">Password</label>
        <input ref={signinPassword} id="signin-password" name="password" type="password"
          autoComplete="current-password" required />
        <button type="submit" disabled={busy}>Sign in</button>
      </form>

      <button id="signout-button" type="button" hidden={!signedIn} disabled={busy} onClick={onSignout}>
        Sign out
      </button>
    </section>
  );
}
