import { useEffect, useRef } from "react";
import { Dialog } from "../../lib/Dialog";
import { RequestFeedProvider, useRequestFeed } from "./RequestFeedProvider";
import { formatRequestAmount, type ActivityEntry, type CardEntry } from "./types";

export { RequestFeedProvider };

const activityLabels: Record<string, string> = {
  available: "",
  offered: "Interest offered · not confirmed",
  passed: "Passed",
  withdrawn: "Interest withdrawn"
};

function RequestCard({ card }: { card: CardEntry }) {
  const feed = useRequestFeed();
  const { request, key } = card;
  const status = feed.entries.find((entry) => entry.id === request.id)?.action || "available";
  const requestIsOpen = request.status.toLowerCase() === "open";
  const actionPending = feed.pendingIds.has(request.id) || !feed.activityReady;
  const actionsDisabled = status === "offered" || !requestIsOpen || actionPending;
  const swipe = feed.drag[key];
  const dragging = key in feed.drag;

  const className = ["sample-card",
    card.saving && "is-saving",
    dragging && "is-dragging",
    dragging && swipe === "right" && "swipe-right",
    dragging && swipe === "left" && "swipe-left",
    card.exit,
    card.removing && "is-removing"].filter(Boolean).join(" ");
  const badgeClass = ["sample-badge",
    status === "offered" && "is-potential",
    status === "passed" && "is-passed",
    status === "withdrawn" && "is-withdrawn"].filter(Boolean).join(" ");

  return (
    <article
      className={className}
      data-request-id={request.id}
      data-activity-action={status}
      ref={(element) => {
        if (element) feed.cardElements.current.set(key, element);
        else feed.cardElements.current.delete(key);
      }}
      onPointerDown={(event) => feed.onCardPointerDown(event, key)}
      onClick={(event) => feed.onCardClick(event, key)}
      onTransitionEnd={(event) => feed.onCardTransitionEnd(event, key)}
    >
      <div className="sample-meta">
        <span className="sample-category">Financial help</span>
        <span className={badgeClass}>{[request.status || "Status unavailable", activityLabels[status]].filter(Boolean).join(" · ")}</span>
      </div>
      <h3>{request.title}</h3>
      <p className="sample-description">{request.description}</p>
      <div className="sample-bottom">
        <div className="sample-amount">{formatRequestAmount(request)}{" "}<span>needed</span></div>
        <div className="sample-actions">
          <button className="offer-button" type="button" disabled={actionsDisabled}
            title={requestIsOpen ? undefined : "This request is not marked open"}
            onClick={() => feed.onOffer(key)}>
            {status === "offered" ? "Interest recorded" : "Offer Help"}
          </button>
          <button className="pass-button" type="button" disabled={actionsDisabled}
            title={status === "offered" ? "Withdraw this offer from the request details" : "Pass on this request"}
            onClick={() => feed.onPass(key)}>
            Pass
          </button>
          <button className="details-button" type="button" aria-label={`View details for ${request.title}`}
            ref={(element) => {
              if (element) feed.detailsButtons.current.set(key, element);
              else feed.detailsButtons.current.delete(key);
            }}
            onClick={(event) => feed.onDetails(key, event.currentTarget)}>
            View details
          </button>
        </div>
      </div>
    </article>
  );
}

function RequestDetailDialog() {
  const feed = useRequestFeed();
  const view = feed.detailView;
  const cancelWithdrawRef = useRef<HTMLButtonElement>(null);
  const withdrawRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!feed.withdrawFocus) return;
    (feed.withdrawFocus.target === "cancel" ? cancelWithdrawRef : withdrawRef).current?.focus();
  }, [feed.withdrawFocus]);

  return (
    <Dialog open={feed.detailOpen} onClose={feed.onDetailDialogClose} id="request-detail" labelledBy="detail-title" closeOnBackdrop>
      <div className="detail-panel">
        <button className="detail-back" id="detail-back" type="button" onClick={feed.onReturnToFeed}><span aria-hidden="true">←</span> Back to requests</button>
        <p className="detail-label">Community request</p>
        <h2 id="detail-title">{view?.title}</h2>
        <p className="detail-description" id="detail-description">{view?.description}</p>
        <span className="detail-category" id="detail-category">{view ? "Financial assistance" : ""}</span>
        <div className="detail-amount">
          <span>Amount needed</span>
          <strong id="detail-amount">{view?.amount}</strong>
        </div>
        <p className={"detail-status" + (view?.statusNeutral ? " is-neutral" : "")} id="detail-status" role="status">{feed.detailStatus}</p>
        <div className="fictional-profile" hidden={Boolean(view)}>
          <div className="profile-avatar" id="profile-initials" aria-hidden="true"></div>
          <div>
            <p className="profile-name" id="profile-name"></p>
            <p className="profile-note" id="profile-note"></p>
          </div>
        </div>
        <p className="detail-demo-note">Offer Help records interest only. This is not a confirmed match; no one is contacted and no money is transferred.</p>
        <div className="detail-actions">
          <button className="button button-primary" id="detail-offer" type="button"
            hidden={view?.offerHidden} disabled={view?.offerDisabled} onClick={feed.onDetailOffer}>Offer Help</button>
          <button className="button button-secondary" id="detail-withdraw" type="button" ref={withdrawRef}
            hidden={feed.detailWithdrawHidden} onClick={feed.onDetailWithdraw}>Withdraw offer</button>
          <button className="button button-secondary" id="detail-report-request" type="button"
            hidden={view?.reportHidden} onClick={feed.onDetailReport}>Report request</button>
          <button className="button button-secondary" id="detail-block-requester" type="button"
            hidden={view?.blockHidden} disabled={feed.blockDisabled} onClick={feed.onDetailBlock}>Block requester</button>
          <button className="button button-secondary" id="detail-close" type="button" onClick={feed.onReturnToFeed}>Back to requests</button>
        </div>
        <div className="withdraw-confirm" id="withdraw-confirm" hidden={feed.withdrawConfirmHidden}>
          <p><strong>Withdraw your interest?</strong> This updates your saved request action. It does not contact anyone or transfer money.</p>
          <div className="withdraw-confirm-actions">
            <button id="cancel-withdraw" type="button" ref={cancelWithdrawRef} onClick={feed.onCancelWithdraw}>Keep offer</button>
            <button className="confirm-withdraw" id="confirm-withdraw" type="button" onClick={feed.onConfirmWithdraw}>Yes, withdraw</button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** The community swipe feed (from `.demo-feed-heading` to `#feed-empty`) and the `#request-detail` dialog. */
export function CommunityRequestFeed() {
  const feed = useRequestFeed();

  // After a withdrawal, focus the card's "View details" button (original setTimeout focus).
  useEffect(() => {
    if (feed.focusRequest) feed.detailsButtons.current.get(feed.focusRequest.key)?.focus();
  }, [feed.focusRequest, feed.detailsButtons]);

  return (
    <>
      <div className="demo-feed-heading">
        <h3 id="browse-title">Browse community requests</h3>
        <p>These requests come from other community members. Offer Help records interest only; it is not a confirmed match and does not contact anyone or transfer money.</p>
      </div>
      <p className={"feed-status" + (feed.feedStatus.tone ? " " + feed.feedStatus.tone : "")} id="feed-status" role="status" aria-live="polite">{feed.feedStatus.text}</p>
      <p className="feed-counter" id="feed-counter" aria-live="polite">{feed.counter}</p>
      <p className="saved-feed-loading" id="request-feed-loading" role="status" aria-live="polite" hidden={feed.loadingHidden}>Loading community requests…</p>
      <div className="request-grid" id="request-feed"
        onPointerMove={feed.onFeedPointerMove}
        onPointerUp={feed.onFeedPointerUp}
        onPointerCancel={feed.onFeedPointerCancel}>
        {feed.cards.map((card) => <RequestCard key={card.key} card={card} />)}
      </div>
      <div className="feed-empty saved-feed-error" id="request-feed-error" role="alert" hidden={feed.errorHidden}>
        <p id="request-feed-error-message">{feed.errorText}</p>
        <button className="button button-secondary" id="request-feed-retry" type="button" onClick={feed.onFeedRetry}>Try again</button>
      </div>
      <div className="feed-empty" id="feed-empty" hidden={feed.emptyHidden}>
        <p id="feed-empty-message">{feed.emptyMessage}</p>
        <button className="button button-secondary" id="restore-requests" type="button" hidden={feed.restoreHidden} onClick={feed.onRestore}>See requests again</button>
        <a className="button button-secondary" id="manage-matches" href="#my-activity" hidden={feed.manageHidden}>Review saved activity</a>
      </div>
      <RequestDetailDialog />
    </>
  );
}

const accessibleStatuses: Record<string, string> = {
  offered: "interest offered, not a confirmed match",
  passed: "passed on this request",
  withdrawn: "interest withdrawn"
};
const itemStatuses: Record<string, string> = {
  offered: "Interest offered · not a confirmed match",
  passed: "Passed on this request",
  withdrawn: "Interest withdrawn"
};

function ActivityList({ action, entries }: { action: string; entries: ActivityEntry[] }) {
  const feed = useRequestFeed();
  return (
    <>
      {entries.filter((entry) => entry.action === action).map((entry) => {
        const request = feed.requestsById.get(entry.id) || entry.request;
        const responseSuffix = entry.requesterResponse === "accepted"
          ? ", accepted by the requester; private conversation available"
          : entry.requesterResponse === "declined" ? ", declined by the requester" : "";
        const amount = formatRequestAmount(request);
        return (
          <button key={entry.id} className="activity-item" type="button" data-activity-id={request.id}
            aria-label={`View ${request.title}, ${amount}, ${accessibleStatuses[entry.action]}${responseSuffix}`}
            onClick={(event) => feed.onActivityItemClick(request.id, event.currentTarget)}>
            <span className="activity-item-copy">
              <span className="activity-item-title">{request.title}</span>
              <span className="activity-item-status">
                {entry.requesterResponse === "accepted"
                  ? "Interest accepted · private conversation available"
                  : entry.requesterResponse === "declined"
                    ? "Requester declined this offer"
                    : itemStatuses[entry.action]}
              </span>
            </span>
            <span className="activity-item-amount">{amount}</span>
          </button>
        );
      })}
    </>
  );
}

function ActivityGroup({ action, title, titleId, countId, listId, emptyId, emptyText }: {
  action: string; title: string; titleId: string; countId: string; listId: string; emptyId: string; emptyText: string;
}) {
  const feed = useRequestFeed();
  const count = feed.entries.filter((entry) => entry.action === action).length;
  return (
    <section className="activity-group" aria-labelledby={titleId}>
      <div className="activity-group-heading">
        <h3 id={titleId}>{title}</h3>
        <span className="activity-count" id={countId} aria-live="polite">{String(count)}</span>
      </div>
      <div className="activity-list" id={listId}><ActivityList action={action} entries={feed.entries} /></div>
      <div className="activity-empty" id={emptyId} hidden={count > 0 || !feed.activityReady}>{emptyText}</div>
    </section>
  );
}

/** `#my-activity`: saved Offer Help / Pass / withdrawn actions. */
export function ActivitySection() {
  const feed = useRequestFeed();
  return (
    <section className="activity-section" id="my-activity" aria-labelledby="activity-title">
      <div className="activity-heading">
        <div>
          <p className="eyebrow">Your Alano journey</p>
          <h2 id="activity-title">My Activity</h2>
          <p>Select an activity item to revisit its request. Your Offer Help and Pass actions are saved to your account. An offer records interest only; no one is contacted and no money is transferred.</p>
        </div>
        <a className="button button-light activity-browse" href="#request-feed">Browse requests <span className="button-arrow" aria-hidden="true">↑</span></a>
      </div>
      <p className={"profile-feedback" + (feed.activityStatus.isError ? " is-error" : "")} id="activity-status" role="status" aria-live="polite">{feed.activityStatus.message}</p>
      <button className="button button-secondary" id="activity-retry" type="button" hidden={!feed.activityStatus.showRetry} onClick={feed.onActivityRetry}>Retry loading activity</button>
      <div className="activity-columns">
        <ActivityGroup action="offered" title="Offers of help · interest only" titleId="offered-title" countId="offered-count"
          listId="offered-list" emptyId="offered-empty" emptyText="No offers of help recorded yet." />
        <ActivityGroup action="passed" title="Requests I passed on" titleId="passed-title" countId="passed-count"
          listId="passed-list" emptyId="passed-empty" emptyText="No passed requests yet." />
        <ActivityGroup action="withdrawn" title="Withdrawn offers" titleId="withdrawn-title" countId="withdrawn-count"
          listId="withdrawn-list" emptyId="withdrawn-empty" emptyText="Withdrawn offers will appear here." />
      </div>
    </section>
  );
}
