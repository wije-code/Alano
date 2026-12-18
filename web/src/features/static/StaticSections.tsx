import { useAuth } from "../../app/AuthProvider";
import { ACCOUNT_HREF, HOME_HREF, type Route } from "../../lib/route";
import { HeroCarousel } from "./HeroCarousel";

/** Markup-only sections of the home page (Main artboard). */

export function Topbar({ route }: { route: Route }) {
  const { user } = useAuth();
  return (
    <header className="topbar">
      <a className="brand" href={HOME_HREF} aria-label="Alano home">
        <span className="brand-mark" aria-hidden="true">A</span>
        <span>Alano</span>
      </a>
      <span className="top-note">Small acts. Stronger community.</span>
      <nav className="top-nav" aria-label="Main navigation">
        {route === "account" ? (
          <a className="top-nav-link" href={HOME_HREF}>Back to home</a>
        ) : (
          <>
            <a className="top-nav-link" href="#companionship">Companionship</a>
            <a className="top-nav-link" href="#community">Community</a>
            <a className="top-nav-link top-nav-account" href={ACCOUNT_HREF}
              aria-label={user ? "Your account" : "Log in or create an account"}
              title={user ? `Signed in as ${user.email}` : undefined}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="4"></circle><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"></path>
              </svg>
            </a>
          </>
        )}
      </nav>
    </header>
  );
}

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="eyebrow">A community that cares</p>
        <h1 id="hero-title">A little help can go <span>a long way.</span></h1>
        <p className="intro">Some days we need a hand. Other days, we can lend one. Alano brings people together to make both feel a little easier.</p>
        <div className="actions">
          <a className="button button-primary" href="#request-help">Get Help <span className="button-arrow" aria-hidden="true">→</span></a>
          <a className="button button-secondary" href="#request-feed">Offer Help <span className="button-arrow" aria-hidden="true">↗</span></a>
        </div>
        <p className="trust-note"><span aria-hidden="true">♥</span> Kindness starts right where you are.</p>
      </div>
      <div className="art-wrap">
        <HeroCarousel />
      </div>
    </section>
  );
}

export function FeedHeading() {
  return (
    <div className="feed-heading">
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
      <div className="section-heading">
        <h2 id="options-title">There’s room for everyone.</h2>
        <p>Start wherever you are. We’re glad you’re here.</p>
      </div>
      <div className="option-grid">
        <article className="option" id="get-help">
          <div className="option-icon" aria-hidden="true">🤝</div>
          <h3>Get the support you need</h3>
          <p>Reach out, share what would help, and let your community show up for you.</p>
        </article>
        <article className="option" id="offer-help">
          <div className="option-icon" aria-hidden="true">💗</div>
          <h3>Share what you can</h3>
          <p>Offer your time, skills, or a little encouragement. Every gesture counts.</p>
        </article>
      </div>
    </section>
  );
}

export function Footer() {
  return <footer>Made with care, for one another <span aria-hidden="true">♥</span></footer>;
}
