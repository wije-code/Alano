import { useState } from "react";
import { errorMessage } from "../../lib/events";
import type { CompanionProfile, ConnectionDirection, ConnectionRow, MessageRow } from "./types";

/** One discoverable listing in #companion-grid. */
export function CompanionCard({ profile, onView }: { profile: CompanionProfile; onView: (profileId: string) => void }) {
  return (
    <article className="companion-card">
      <div className="companion-card-header">
        <span className="companion-avatar" aria-hidden="true">{profile.initials}</span>
        <div>
          <h3>{profile.name}</h3>
          <span className="companion-role">{profile.role}</span>
        </div>
      </div>
      <p className="companion-demo-label">Member-created listing</p>
      <p className="companion-intro">{profile.introduction}</p>
      <div className="companion-card-meta">
        <p className="companion-meta-line"><strong>Interests: </strong>{profile.interests.join(" · ")}</p>
        <p className="companion-meta-line"><strong>Virtual formats: </strong>{profile.formats.join(" · ")}</p>
      </div>
      <button className="button button-secondary" type="button" data-profile-id={profile.id} onClick={() => onView(profile.id)}>
        View Listing
      </button>
    </article>
  );
}

function connectionLabel(row: ConnectionRow, direction: ConnectionDirection, profileName: string | undefined) {
  if (row.status === "accepted") return `Accepted connection · ${profileName || "Alano member"}`;
  if (row.status === "pending") {
    return `Pending connection · ${profileName || (direction === "incoming" ? "your listing" : "Alano member")}`;
  }
  return `${row.status[0].toUpperCase()}${row.status.slice(1)} connection · ${profileName || "Alano member"}`;
}

/** One row in the Received / Sent / Accepted / Closed connection lists. */
export function ConnectionItem({ row, direction, profileName, connectionUserId, busy, onReportUser, onBlockUser, onBlockError, onTransition, onOpenChat }: {
  row: ConnectionRow;
  direction: ConnectionDirection;
  profileName: string | undefined;
  connectionUserId: string | null;
  busy: boolean;
  onReportUser: (userId: string) => void;
  onBlockUser: (userId: string) => Promise<boolean>;
  onBlockError: (message: string) => void;
  onTransition: (connectionId: string, nextStatus: string) => void;
  onOpenChat: (connection: ConnectionRow) => void;
}) {
  const [blocking, setBlocking] = useState(false);
  const otherUserId = row.requester_id === connectionUserId ? row.recipient_id : row.requester_id;

  const block = async () => {
    setBlocking(true);
    try { await onBlockUser(otherUserId); }
    catch (error) { onBlockError(errorMessage(error, "This account could not be blocked.")); }
    finally { setBlocking(false); }
  };

  const action = (nextStatus: string, text: string) => (
    <button type="button" data-connection-id={row.id} data-connection-action={nextStatus} disabled={busy}
      onClick={() => onTransition(row.id, nextStatus)}>{text}</button>
  );

  return (
    <article className="companion-connection-item">
      <p>{connectionLabel(row, direction, profileName)}</p>
      <button type="button" onClick={() => onReportUser(otherUserId)}>Report member</button>
      <button type="button" disabled={blocking} onClick={() => void block()}>Block member</button>
      {row.status === "pending" && direction === "incoming" && <>{action("accepted", "Accept")}{action("declined", "Decline")}</>}
      {row.status === "pending" && direction === "outgoing" && action("cancelled", "Cancel request")}
      {row.status === "accepted" && (
        <button type="button" data-connection-chat-id={row.id} onClick={() => onOpenChat(row)}>Open conversation</button>
      )}
    </article>
  );
}

/** One bubble in the companionship chat log. */
export function ChatMessage({ message, isYou, onReport, onBlock, onBlockError }: {
  message: MessageRow;
  isYou: boolean;
  onReport: (messageId: string) => void;
  onBlock: (userId: string) => Promise<boolean>;
  onBlockError: (message: string) => void;
}) {
  const block = async () => {
    try { await onBlock(message.sender_id); }
    catch (error) { onBlockError(errorMessage(error, "This account could not be blocked.")); }
  };
  return (
    <div className={`companion-chat-message${isYou ? " is-you" : ""}`}>
      <span className="companion-chat-sender">{isYou ? "You" : "Connection member"}</span>
      <p>{message.body}</p>
      {!isYou && (
        <>
          <button type="button" onClick={() => onReport(message.id)}>Report message</button>
          <button type="button" onClick={() => void block()}>Block member</button>
        </>
      )}
    </div>
  );
}
