import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { submitValidatedHelpRequest, validateHelpRequestText } from "../../lib/domain";
import { emitAppEvent, errorMessage } from "../../lib/events";
import { useUserId, getAuthUser } from "../../app/AuthProvider";
import type { HelpRequestRow } from "./types";

type SavedResult = { title: string; description: string; amountText: string };

/** #request-help: the "Write a help request" form and its #request-results card. */
export function RequestHelpSection() {
  const userId = useUserId();
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const resultsUserId = useRef<string | null>(null);
  const authVersion = useRef(0);
  const submissionVersionRef = useRef(0);
  const submissionPending = useRef(false);
  const [result, setResult] = useState<SavedResult | null>(null);
  const [submitDisabled, setSubmitDisabled] = useState(false);

  const clearRequestResultsForAuthUser = (nextId: string | null, releaseSubmit = true) => {
    const nextUserId = nextId || null;
    if (nextUserId && nextUserId === resultsUserId.current) return;
    resultsUserId.current = nextUserId;
    authVersion.current += 1;
    submissionVersionRef.current += 1;
    submissionPending.current = false;
    setResult(null);
    if (releaseSubmit) setSubmitDisabled(false);
  };

  useEffect(() => {
    clearRequestResultsForAuthUser(userId);
  }, [userId]);

  useEffect(() => {
    if (result) cardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [result]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = formRef.current;
    const titleInput = titleRef.current;
    const descriptionInput = descriptionRef.current;
    if (!form || !titleInput || !descriptionInput) return;

    if (submissionPending.current) return;

    const formData = new FormData(form);
    const textValidation = validateHelpRequestText(formData.get("title"), formData.get("description"));
    titleInput.setCustomValidity(textValidation.valid || textValidation.field !== "title" ? "" : "Enter a request title.");
    descriptionInput.setCustomValidity(
      textValidation.valid || textValidation.field !== "description" ? "" : "Describe the help you need."
    );
    if (!textValidation.valid) {
      const firstInvalidField = textValidation.field === "title" ? titleInput : descriptionInput;
      firstInvalidField.focus();
      firstInvalidField.reportValidity();
      return;
    }
    if (!form.reportValidity()) return;

    submissionPending.current = true;
    setSubmitDisabled(true);
    let submissionVersion = ++submissionVersionRef.current;
    let submissionAuthVersion = authVersion.current;
    let submissionUserId: string | null = null;

    try {
      const { title, description } = textValidation.value;
      const amount = Number(formData.get("amount"));
      const currency = String(formData.get("currency") || "GBP");
      if (!Number.isFinite(amount) || amount <= 0) return;

      const { data: { user }, error: authError } = await getAuthUser();
      if (submissionVersion !== submissionVersionRef.current || submissionAuthVersion !== authVersion.current) return;
      if (authError) throw authError;
      if (!user) throw new Error("Please sign in before submitting a request.");
      submissionUserId = user.id;
      if (resultsUserId.current && resultsUserId.current !== user.id) return;
      if (resultsUserId.current !== user.id) {
        clearRequestResultsForAuthUser(user.id, false);
        submissionVersion = ++submissionVersionRef.current;
        submissionAuthVersion = authVersion.current;
      }

      const insertion = submitValidatedHelpRequest(title, description, (validatedText) =>
        supabase
          .from("help_requests")
          .insert({
            user_id: user.id,
            ...validatedText,
            amount_requested: amount,
            currency,
            status: "open"
          })
          .select()
          .single()
      );
      if (!insertion.valid) {
        const invalidField = insertion.field === "title" ? titleInput : descriptionInput;
        invalidField.setCustomValidity(insertion.field === "title" ? "Enter a request title." : "Describe the help you need.");
        invalidField.focus();
        invalidField.reportValidity();
        return;
      }
      const { data: inserted, error } = await insertion.result;

      if (error) throw error;
      const data = inserted as HelpRequestRow;

      const { data: { user: currentUser }, error: currentAuthError } = await getAuthUser();
      if (currentAuthError) throw currentAuthError;
      if (submissionVersion !== submissionVersionRef.current
        || submissionAuthVersion !== authVersion.current
        || !currentUser
        || currentUser.id !== submissionUserId
        || resultsUserId.current !== submissionUserId) return;

      const amountText = new Intl.NumberFormat(undefined, { style: "currency", currency: data.currency ?? undefined })
        .format(Number(data.amount_requested));
      setResult({ title: String(data.title ?? ""), description: String(data.description ?? ""), amountText });
      // The original reloaded the saved feed and "Your requests" here.
      emitAppEvent("help-requests-changed", {});
    } catch (error) {
      if (submissionVersion !== submissionVersionRef.current || submissionAuthVersion !== authVersion.current) return;
      console.error("Could not save help request:", error);
      alert("Your request could not be saved. " + errorMessage(error, "Please try again."));
    } finally {
      if (submissionVersion === submissionVersionRef.current) {
        submissionPending.current = false;
        setSubmitDisabled(false);
      }
    }
  };

  const onReset = () => {
    titleRef.current?.setCustomValidity("");
    descriptionRef.current?.setCustomValidity("");
    setResult(null);
  };

  return (
    <section className="request-section" id="request-help" aria-labelledby="request-heading">
      <div className="request-layout">
        <div className="request-intro">
          <p className="eyebrow">You don’t have to do it alone</p>
          <h2 id="request-heading">Ask for the help you need.</h2>
          <p>Tell your community what’s going on and what would make a difference. Share only what feels comfortable.</p>
          <div className="privacy-note">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
            <p><strong>Your request is saved to Alano</strong>Requests are stored in Supabase and may appear in the community feed for signed-in members. Please avoid including bank details or other sensitive information.</p>
          </div>
        </div>

        <div className="request-form-wrap">
          <form className="request-panel" id="assistance-form" ref={formRef} onSubmit={onSubmit} onReset={onReset}>
            <h3>Write a help request</h3>
            <div className="field">
              <label htmlFor="request-title">Request title</label>
              <input id="request-title" name="title" type="text" maxLength={80} placeholder="e.g. Help with this month’s groceries" required
                ref={titleRef} onInput={() => titleRef.current?.setCustomValidity("")} />
            </div>
            <div className="field">
              <label htmlFor="request-description">What do you need help with?</label>
              <textarea id="request-description" name="description" maxLength={600} placeholder="Share a little context so people understand how they can help…" required
                ref={descriptionRef} onInput={() => descriptionRef.current?.setCustomValidity("")}></textarea>
              <p className="field-hint">Please avoid sharing bank details or other sensitive information.</p>
            </div>
            <div className="field">
              <label htmlFor="request-amount">Amount needed</label>
              <div className="amount-row">
                <input id="request-amount" name="amount" type="number" min="0.01" max="1000000" step="0.01" inputMode="decimal" placeholder="0.00" required />
                <select id="request-currency" name="currency" aria-label="Currency" defaultValue="GBP">
                  <option value="GBP">GBP (£)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="CAD">CAD ($)</option>
                  <option value="AUD">AUD ($)</option>
                </select>
              </div>
              <p className="field-hint">Choose the currency that fits your request.</p>
            </div>
            <div className="form-actions">
              <button className="button button-primary" type="submit" disabled={submitDisabled}>Submit request <span className="button-arrow" aria-hidden="true">→</span></button>
              <button className="reset-button" type="reset">Clear form</button>
            </div>
            <div className="request-results" id="request-results" aria-live="polite" aria-atomic="true">
              {result && (
                <article className="result-card" ref={cardRef}>
                  <div className="result-topline">
                    <div>
                      <p className="result-label">Request saved</p>
                      <h4>{result.title}</h4>
                    </div>
                    <div className="result-amount">{result.amountText}</div>
                  </div>
                  <p>{result.description}</p>
                  <p className="result-status">Your request has been saved successfully.</p>
                </article>
              )}
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
