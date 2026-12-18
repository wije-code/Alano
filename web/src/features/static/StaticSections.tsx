import { useAuth } from "../../app/AuthProvider";
import { ACCOUNT_HREF, HOME_HREF, type Route } from "../../lib/route";

/** Markup-only sections of the home redesign. */

function UserIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4"></circle><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"></path>
    </svg>
  );
}

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <>
      <span className={small ? "brand-mark brand-mark-small" : "brand-mark"} aria-hidden="true">A</span>
      <span>Alano</span>
    </>
  );
}

export function Topbar({ route }: { route: Route }) {
  const { user } = useAuth();
  const onAccount = route === "account";
  return (
    <header className="topbar">
      <a className="brand" href={HOME_HREF} aria-label="Alano home"><Brand /></a>
      <span className="top-note">Small acts. Stronger community.</span>
      <nav className="top-nav" aria-label="Main navigation">
        {onAccount ? (
          <a className="top-nav-link" href={HOME_HREF}>Back to home</a>
        ) : (
          <>
            <a className="top-nav-link" href="#companionship">Companionship</a>
            <a className="top-nav-link" href="#community">Community</a>
            <a className="top-nav-account" href={ACCOUNT_HREF}
              aria-label={user ? "Your account" : "Log in or create an account"}
              title={user ? `Signed in as ${user.email}` : "Log in or create an account"}>
              <UserIcon />
            </a>
          </>
        )}
      </nav>
    </header>
  );
}

const sunIcon = (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path>
  </svg>
);
const starIcon = (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l2.2 6.8H21l-5.5 4 2.1 6.7L12 16.4l-5.6 4.1 2.1-6.7L3 9.8h6.8z"></path>
  </svg>
);

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="pill-eyebrow">A community that cares</p>
        <h1 id="hero-title">A little help can go <span>a long way.</span></h1>
        <p className="intro">Some days we need a hand. Other days, we can lend one. Alano brings people together to make both feel a little easier.</p>
        <div className="actions">
          <a className="button button-primary" href="#request-help">Get Help <span className="button-arrow" aria-hidden="true">→</span></a>
          <a className="button button-outline" href="#request-feed">Offer Help <span className="button-arrow" aria-hidden="true">↗</span></a>
        </div>
        <p className="trust-note"><span aria-hidden="true">♥</span> Kindness starts right where you are.</p>
      </div>
      <div className="hero-tiles" role="img" aria-label="An illustration celebrating community and kindness">
        <div className="hero-tile hero-tile-main" aria-hidden="true">
          <span className="hero-tile-heart">♥</span>
          <strong>Good things grow together</strong>
          <span>A kind word, a helping hand, a brighter day.</span>
        </div>
        <div className="hero-tile hero-tile-rose" aria-hidden="true">
          {sunIcon}
          <strong>Here for each other</strong>
        </div>
        <div className="hero-tile hero-tile-ink" aria-hidden="true">
          {starIcon}
          <strong>Every bit matters</strong>
        </div>
      </div>
    </section>
  );
}

export function FeedHeading() {
  return (
    <div className="section-row-heading">
      <div>
        <p className="eyebrow">A little kindness goes a long way</p>
        <h2 id="feed-title">Help requests from the community</h2>
      </div>
      <p>Saved requests from the community appear here. Visibility follows your Supabase access policies.</p>
    </div>
  );
}

export function HelpOptions() {
  return (
    <section className="help-options" aria-labelledby="options-title">
      <div className="help-options-heading">
        <h2 id="options-title">There’s room for everyone.</h2>
        <p>Start wherever you are. We’re glad you’re here.</p>
      </div>
      <article className="option" id="get-help">
        <span className="option-icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 17l2 2a1.4 1.4 0 0 0 2-2"></path><path d="M14 14l2.5 2.5a1.4 1.4 0 0 0 2-2l-3.9-3.9a3 3 0 0 0-4.2 0l-.9.9a1.4 1.4 0 0 1-2-2l2.8-2.8a5.8 5.8 0 0 1 7 .9L21 10"></path><path d="M3 10l3.5-3.5"></path></svg>
        </span>
        <div>
          <h3>Get the support you need</h3>
          <p>Reach out, share what would help, and let your community show up for you.</p>
        </div>
      </article>
      <article className="option" id="offer-help">
        <span className="option-icon option-icon-soft" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"></path></svg>
        </span>
        <div>
          <h3>Share what you can</h3>
          <p>Offer your time, skills, or a little encouragement. Every gesture counts.</p>
        </div>
      </article>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <span className="footer-brand"><Brand small /></span>
      <span>Made with care, for one another <span className="footer-heart" aria-hidden="true">♥</span></span>
    </footer>
  );
}
