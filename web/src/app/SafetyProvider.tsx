import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { SAFETY_REPORTING_RELEASED } from "../lib/flags";
import { confirmBlockSafetyUser, listBlockedSafetyUsers, submitSafetyReport, unblockSafetyUser } from "../lib/domain";
import { Dialog } from "../lib/Dialog";
import { emitAppEvent, errorMessage } from "../lib/events";
import { getVerifiedUser, useUserId } from "./AuthProvider";

export type SafetyTargetType =
  | "user"
  | "community_post"
  | "companionship_listing"
  | "companionship_message"
  | "help_request"
  | "help_request_message";

type SafetyApi = {
  openSafetyReport: (targetType: SafetyTargetType, targetId: string) => void;
  /** Asks for confirmation, blocks, and emits "alano-blocked". Resolves to the domain result. */
  confirmAndBlockSafetyUser: (userId: string, label?: string) => Promise<boolean>;
  openBlockedAccounts: () => void;
};

const SafetyContext = createContext<SafetyApi | null>(null);

export function useSafety(): SafetyApi {
  const value = useContext(SafetyContext);
  if (!value) throw new Error("useSafety must be used inside SafetyProvider");
  return value;
}

type ReportRequest = { targetType: SafetyTargetType; targetId: string; expectedUserId: string | null };

const REASONS: Array<[string, string]> = [
  ["harassment", "Harassment"], ["spam", "Spam"], ["threats", "Threats"],
  ["sexual_content", "Sexual content"], ["other", "Other"]
];

export function SafetyProvider({ children }: { children: ReactNode }) {
  const userId = useUserId();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportStatus, setReportStatus] = useState("");
  const [reportSubmitDisabled, setReportSubmitDisabled] = useState(true);
  const [reason, setReason] = useState("harassment");
  const [details, setDetails] = useState("");
  const pendingReport = useRef<ReportRequest | null>(null);

  const [blocksOpen, setBlocksOpen] = useState(false);
  const blocksOpenRef = useRef(false);
  blocksOpenRef.current = blocksOpen;
  const [blocksStatus, setBlocksStatus] = useState("");
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const blockedListOwner = useRef<string | null>(null);

  const resetReportForm = () => { setReason("harassment"); setDetails(""); };

  // On any account change, drop pending reports and close both dialogs (original onAuthStateChange).
  useEffect(() => {
    pendingReport.current = null;
    setReportSubmitDisabled(!SAFETY_REPORTING_RELEASED);
    resetReportForm();
    setReportOpen(false);
    setBlocksOpen(false);
    setBlockedIds([]);
    setBlocksStatus("");
  }, [userId]);

  const openSafetyReport = useCallback((targetType: SafetyTargetType, targetId: string) => {
    resetReportForm();
    setReportSubmitDisabled(true);
    setReportOpen(true);
    if (!SAFETY_REPORTING_RELEASED) {
      pendingReport.current = null;
      setReportStatus("Reporting is temporarily unavailable while the private moderation workflow is being verified.");
      return;
    }
    const request: ReportRequest = { targetType, targetId, expectedUserId: null };
    pendingReport.current = request;
    setReportStatus("Checking your account…");
    void (async () => {
      try {
        const user = await getVerifiedUser();
        if (pendingReport.current !== request) return;
        if (!user) throw new Error("Sign in to submit a report.");
        request.expectedUserId = user.id;
        setReportStatus("Reports are private. Do not include sensitive information.");
      } catch (error) {
        if (pendingReport.current === request) setReportStatus(errorMessage(error, "Your account could not be verified."));
      } finally {
        if (pendingReport.current === request) setReportSubmitDisabled(!SAFETY_REPORTING_RELEASED || !request.expectedUserId);
      }
    })();
  }, []);

  const submitReport = async (event: FormEvent) => {
    event.preventDefault();
    const request = pendingReport.current;
    if (!SAFETY_REPORTING_RELEASED || !request?.expectedUserId || reportSubmitDisabled) return;
    setReportSubmitDisabled(true);
    setReportStatus("Submitting report…");
    try {
      await submitSafetyReport(supabase, { ...request, reason, details }, { expectedUserId: request.expectedUserId });
      setReportStatus("Report submitted. Thank you for helping keep Alano safe.");
      pendingReport.current = null;
      resetReportForm();
    } catch (error) {
      setReportStatus(errorMessage(error, "The report could not be submitted."));
    } finally {
      setReportSubmitDisabled(!SAFETY_REPORTING_RELEASED);
    }
  };

  const confirmAndBlockSafetyUser = useCallback((blockUserId: string, label = "this member") =>
    confirmBlockSafetyUser(supabase, blockUserId, {
      confirmBlock: () => Boolean(blockUserId) && window.confirm(`Block ${label}? This ends existing conversations where supported.`),
      onBlocked: (blockedUserId: string) => emitAppEvent("alano-blocked", { blockedUserId })
    }), []);

  const loadBlockList = useCallback(async () => {
    setBlockedIds([]);
    setBlocksStatus("Loading blocked accounts…");
    try {
      const user = await getVerifiedUser();
      if (!user) throw new Error("Sign in to view blocked accounts.");
      const blocked = (await listBlockedSafetyUsers(supabase, { expectedUserId: user.id })) as Array<{ blocked_user_id: string }>;
      if (!blocksOpenRef.current) return;
      blockedListOwner.current = user.id;
      setBlocksStatus(blocked.length ? "Only you can view this list." : "You have not blocked any accounts.");
      setBlockedIds(blocked.map((row) => row.blocked_user_id));
    } catch (error) {
      if (!blocksOpenRef.current) return;
      setBlocksStatus(errorMessage(error, "Blocked accounts could not be loaded."));
    }
  }, []);

  const openBlockedAccounts = useCallback(() => {
    blocksOpenRef.current = true;
    setBlocksOpen(true);
    void loadBlockList();
  }, [loadBlockList]);

  const unblock = async (blockedUserId: string) => {
    const owner = blockedListOwner.current;
    if (!owner) return;
    setUnblockingId(blockedUserId);
    try {
      await unblockSafetyUser(supabase, blockedUserId, { expectedUserId: owner });
      await loadBlockList();
      emitAppEvent("alano-blocked", { blockedUserId });
    } catch (error) {
      setBlocksStatus(errorMessage(error, "The account could not be unblocked."));
    } finally {
      setUnblockingId(null);
    }
  };

  const api: SafetyApi = { openSafetyReport, confirmAndBlockSafetyUser, openBlockedAccounts };

  return (
    <SafetyContext.Provider value={api}>
      {children}
      <Dialog open={reportOpen} onClose={() => setReportOpen(false)} id="safety-report-dialog" labelledBy="safety-report-title">
        <div className="detail-panel">
          <button className="detail-back" id="safety-report-close" type="button" onClick={() => setReportOpen(false)}>Close</button>
          <h2 id="safety-report-title">Report a safety concern</h2>
          <form id="safety-report-form" onSubmit={submitReport}>
            <label htmlFor="safety-report-reason">Reason</label>
            <select id="safety-report-reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
              {REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <label htmlFor="safety-report-details">Details (optional)</label>
            <textarea id="safety-report-details" maxLength={1000} rows={4} value={details} onChange={(e) => setDetails(e.target.value)} />
            <button className="button button-primary" id="safety-report-submit" type="submit" disabled={reportSubmitDisabled}>Submit report</button>
          </form>
          <p id="safety-report-status" role="status" aria-live="polite">{reportStatus}</p>
        </div>
      </Dialog>
      <Dialog open={blocksOpen} onClose={() => setBlocksOpen(false)} id="safety-blocks-dialog" labelledBy="safety-blocks-title">
        <div className="detail-panel">
          <button className="detail-back" id="safety-blocks-close" type="button" onClick={() => setBlocksOpen(false)}>Close</button>
          <h2 id="safety-blocks-title">Blocked accounts</h2>
          <p id="safety-blocks-status" role="status" aria-live="polite">{blocksStatus}</p>
          <ul id="safety-blocks-list">
            {blockedIds.map((id) => (
              <li key={id}>
                <span>Account {id}</span>
                <button type="button" disabled={unblockingId === id} onClick={() => void unblock(id)}>Unblock</button>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    </SafetyContext.Provider>
  );
}
