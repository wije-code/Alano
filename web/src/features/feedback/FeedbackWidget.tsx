import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { supabase } from "../../lib/supabase";

type Phase = "form" | "sending" | "sent";

const MAX_MESSAGE = 1000;

/** The floating "Feedback" button and panel. Saves to public.site_feedback (insert only).
 *  Not mounted yet: add `{route === "home" && <FeedbackWidget />}` after <Footer /> in App.tsx
 *  once supabase/migrations/202612180001_create_site_feedback.sql is applied. */
export function FeedbackWidget() {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("form");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const fabRef = useRef<HTMLButtonElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) messageRef.current?.focus();
    else if (wasOpen.current) fabRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const close = () => {
    setOpen(false);
    if (phase === "sent") {
      setPhase("form");
      setMessage("");
      setEmail("");
    }
    setError("");
  };

  const toggle = () => (open ? close() : setOpen(true));

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (phase === "sending") return;
    const text = message.trim();
    if (!text) {
      messageRef.current?.setCustomValidity("Write a little feedback first.");
      messageRef.current?.reportValidity();
      return;
    }
    setPhase("sending");
    setError("");
    try {
      // No .select(): feedback is insert-only and cannot be read back.
      const { error: insertError } = await supabase.from("site_feedback").insert({
        message: text,
        email: email.trim() || null,
        page_path: window.location.pathname.slice(0, 300)
      });
      if (insertError) throw insertError;
      setPhase("sent");
    } catch {
      setPhase("form");
      setError("Your feedback couldn’t be sent. Check your connection and try again.");
    }
  };

  return (
    <div className="feedback-dock" onKeyDown={onKeyDown}>
      {open && (
        <section className="feedback-panel" id="feedback-panel" role="dialog" aria-labelledby="feedback-title">
          <div className="feedback-panel-heading">
            <div>
              <h2 id="feedback-title">Share your feedback</h2>
              <p>Tell us what’s working and what could be better.</p>
            </div>
            <button className="feedback-close" type="button" aria-label="Close feedback" onClick={close}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"></path></svg>
            </button>
          </div>
          {phase === "sent" ? (
            <p className="feedback-thanks" role="status">Thank you, your feedback helps Alano grow.</p>
          ) : (
            <form className="feedback-form" onSubmit={onSubmit}>
              <div className="feedback-field">
                <label htmlFor="feedback-message">Your feedback</label>
                <textarea className="feedback-input" id="feedback-message" ref={messageRef} maxLength={MAX_MESSAGE} required
                  placeholder="What would make Alano better for you?" value={message}
                  onChange={(event) => { event.target.setCustomValidity(""); setMessage(event.target.value); }} />
              </div>
              <div className="feedback-field">
                <label htmlFor="feedback-email">Email (optional)</label>
                <input className="feedback-input" id="feedback-email" type="email" autoComplete="email" maxLength={254}
                  placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} />
              </div>
              {error && <p className="feedback-error" role="alert">{error}</p>}
              <button className="button button-primary" type="submit" disabled={phase === "sending"}>
                {phase === "sending" ? "Sending…" : "Send feedback"} <span className="button-arrow" aria-hidden="true">→</span>
              </button>
            </form>
          )}
        </section>
      )}
      <button className="feedback-fab" type="button" ref={fabRef} aria-expanded={open} aria-controls="feedback-panel" onClick={toggle}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
        Feedback
      </button>
    </div>
  );
}
