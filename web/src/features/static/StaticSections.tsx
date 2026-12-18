/** Markup-only sections, copied from the original index.html. */

export function Topbar() {
  return (
    <header className="topbar">
      <a className="brand" href="#top" aria-label="Alano home">
        <span className="brand-mark" aria-hidden="true">p</span>
        <span>Alano</span>
      </a>
      <span className="top-note">Small acts. Stronger community.</span>
      <nav className="top-nav" aria-label="Main navigation">
        <a className="top-nav-link" href="#companionship">Companionship</a>
        <a className="top-nav-link" href="#community">Community</a>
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
      <div className="art-wrap" aria-label="An illustration celebrating community and kindness" role="img">
        <div className="art-halo" aria-hidden="true"></div>
        <div className="floating-note note-one" aria-hidden="true"><span>☀️</span> Here for each other</div>
        <div className="art-card" aria-hidden="true">
          <div className="heart">♥</div>
          <strong>Good things grow together</strong>
          <p>A kind word, a helping hand, a brighter day.</p>
        </div>
        <div className="floating-note note-two" aria-hidden="true"><span>✦</span> Every bit matters</div>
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
