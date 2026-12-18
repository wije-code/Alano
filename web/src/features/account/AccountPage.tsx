import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../app/AuthProvider";
import { goHome } from "../../lib/route";

type Mode = "signin" | "signup";
type Status = { message: string; isError: boolean };

const idle: Status = { message: "", isError: false };

/** #/account: log in, create an account, or (signed in) sign out and edit the profile. */
export function AccountPage() {
  const { ready, user, sessionError } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [status, setStatus] = useState<Status>(idle);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const password = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (sessionError) setStatus({ message: "Could not check your session: " + sessionError, isError: true });
  }, [sessionError]);

  const switchMode = (next: Mode) => {
    if (busy) return;
    setMode(next);
    setStatus(idle);
    if (password.current) password.current.value = "";
  };

  const onSignup = async () => {
    setStatus({ message: "Creating your account...", isError: false });
    try {
      let result;
      try {
        result = await supabase.auth.signUp({
          email: email.trim(),
          password: password.current?.value ?? "",
          // BASE_URL keeps the /Alano/ path on GitHub Pages.
          options: { emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).href }
        });
      } finally {
        if (password.current) password.current.value = "";
      }
      if (result.error) setStatus({ message: "Sign-up failed: " + result.error.message, isError: true });
      else if (result.data.session) setStatus({ message: "Account created successfully. You are signed in.", isError: false });
      else {
        setStatus({ message: "Account request submitted. Check your email to confirm your account, then log in.", isError: false });
        setMode("signin");
      }
    } catch {
      setStatus({ message: "Sign-up couldn’t be completed. Check your connection and try again.", isError: true });
    }
  };

  const onSignin = async () => {
    setStatus({ message: "Signing in...", isError: false });
    try {
      let result;
      try {
        result = await supabase.auth.signInWithPassword({ email: email.trim(), password: password.current?.value ?? "" });
      } finally {
        if (password.current) password.current.value = "";
      }
      if (result.error) setStatus({ message: "Sign-in failed: " + result.error.message, isError: true });
      else {
        setStatus(idle);
        goHome();
      }
    } catch {
      setStatus({ message: "Sign-in couldn’t be completed. Check your connection and try again.", isError: true });
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await (mode === "signin" ? onSignin() : onSignup());
    } finally {
      setBusy(false);
    }
  };

  const onSignout = async () => {
    if (busy) return;
    setBusy(true);
    setStatus({ message: "Signing out...", isError: false });
    try {
      const result = await supabase.auth.signOut();
      if (result.error) setStatus({ message: "Sign-out failed: " + result.error.message, isError: true });
      else {
        setStatus({ message: "You have signed out.", isError: false });
        setMode("signin");
      }
    } catch {
      setStatus({ message: "Sign-out couldn’t be completed. Check your connection and try again.", isError: true });
    } finally {
      setBusy(false);
    }
  };

  const signin = mode === "signin";
  const statusLine = status.message && (
    <p className={"auth-status" + (status.isError ? " is-error" : "")} id="auth-status" role="status" aria-live="polite">{status.message}</p>
  );

  return (
    <main className="account-page" id="top">
      <section className="account-aside" aria-label="Why join Alano">
        <div className="account-aside-copy">
          <p className="eyebrow">A community that cares</p>
          <h2>Small acts.<br /><span>Stronger community.</span></h2>
          <p>Ask for a hand when you need one, and lend one when you can. One account does both.</p>
        </div>
        <div className="account-perks">
          <div className="account-perk">
            <span className="account-perk-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"></path></svg>
            </span>
            <div><strong>Get help</strong><span>Share what would make a difference.</span></div>
          </div>
          <div className="account-perk">
            <span className="account-perk-icon is-ink" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.9"></path><path d="M16 3.1a4 4 0 0 1 0 7.8"></path></svg>
            </span>
            <div><strong>Offer help &amp; companionship</strong><span>Time, skills or a friendly hello.</span></div>
          </div>
        </div>
      </section>

      <section className="account-card" aria-labelledby="auth-title">
        {!ready ? (
          <p className="auth-status" role="status">Checking your sign-in…</p>
        ) : user ? (
          <>
            <div className="account-card-heading">
              <h1 id="auth-title" ref={titleRef} tabIndex={-1}>Your account</h1>
              <p>Signed in as <strong>{user.email}</strong></p>
            </div>
            {statusLine}
            <div className="account-actions">
              <a className="button button-primary" href="#top">Go to home <span className="button-arrow" aria-hidden="true">→</span></a>
              <a className="button button-secondary" href="#profile-section">Edit your profile</a>
              <button className="button button-secondary" id="signout-button" type="button" disabled={busy} onClick={onSignout}>Sign out</button>
            </div>
          </>
        ) : (
          <>
            <div className="auth-tabs" role="tablist" aria-label="Account">
              <button className="auth-tab" type="button" role="tab" id="auth-tab-signin" aria-selected={signin}
                aria-controls="auth-form" onClick={() => switchMode("signin")}>Log in</button>
              <button className="auth-tab" type="button" role="tab" id="auth-tab-signup" aria-selected={!signin}
                aria-controls="auth-form" onClick={() => switchMode("signup")}>Create account</button>
            </div>
            <div className="account-card-heading">
              <h1 id="auth-title" ref={titleRef} tabIndex={-1}>{signin ? "Welcome back" : "Join Alano"}</h1>
              <p>{signin ? "Sign in to see requests, your activity and messages." : "Create an account to ask for help or offer it."}</p>
            </div>
            <form className="auth-form" id="auth-form" role="tabpanel" aria-labelledby={signin ? "auth-tab-signin" : "auth-tab-signup"} onSubmit={onSubmit}>
              <div className="field">
                <label htmlFor="auth-email">Email</label>
                <input id="auth-email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required
                  value={email} onChange={(event) => setEmail(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="auth-password">Password</label>
                <input ref={password} id="auth-password" name="password" type="password" required
                  key={mode}
                  autoComplete={signin ? "current-password" : "new-password"}
                  minLength={signin ? undefined : 8}
                  placeholder={signin ? "Your password" : "At least 8 characters"} />
              </div>
              {!signin && <p className="field-hint">We’ll email you a link to confirm your account before you sign in.</p>}
              {statusLine}
              <button className="button button-primary button-block" type="submit" disabled={busy}>
                {signin ? "Log in" : "Create account"} <span className="button-arrow" aria-hidden="true">→</span>
              </button>
            </form>
            <p className="auth-switch">
              {signin ? "New to Alano? " : "Already a member? "}
              <button className="link-button" type="button" onClick={() => { switchMode(signin ? "signup" : "signin"); titleRef.current?.focus(); }}>
                {signin ? "Create an account" : "Log in"}
              </button>
            </p>
          </>
        )}
      </section>
    </main>
  );
}
