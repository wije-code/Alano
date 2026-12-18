import { useEffect, useRef, type PointerEvent } from "react";

type Quote = { text: string; name: string };

/** Member quotes from the Main artboard on the design canvas. */
const QUOTES: Quote[] = [
  { text: "“A neighbour helped me with groceries during a tough month. I didn’t feel alone.”", name: "Sarah Mitchell" },
  { text: "“Offering a little of my time each week has become the best part of my week.”", name: "James Okafor" },
  { text: "“The companionship chats brighten my evenings. Such a kind community.”", name: "Priya Kapoor" }
];

const GAP = 14;
const COUNT = QUOTES.length;
// One copy of the last card before the real ones and copies of the first two after,
// so the strip can loop: scrolling onto a copy jumps to the real card it repeats.
const SLIDES = [
  { quote: QUOTES[COUNT - 1], clone: true },
  ...QUOTES.map((quote) => ({ quote, clone: false })),
  { quote: QUOTES[0], clone: true },
  { quote: QUOTES[1], clone: true }
];

function prefersReducedMotion() {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

/** The swipeable "Member reviews" strip in the hero. */
export function HeroCarousel() {
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number; id: number; active: boolean } | null>(null);
  const wrapTimer = useRef<number | undefined>(undefined);

  const cardWidth = () => {
    const strip = stripRef.current;
    const card = strip?.firstElementChild;
    if (!strip) return 0;
    return card ? card.getBoundingClientRect().width + GAP : strip.clientWidth * 0.86;
  };

  const wrap = () => {
    const strip = stripRef.current;
    if (!strip || drag.current) return;
    const width = cardWidth();
    if (!width) return;
    const index = Math.round(strip.scrollLeft / width);
    if (index <= 0) strip.scrollLeft = (index + COUNT) * width;
    else if (index >= COUNT + 1) strip.scrollLeft = (index - COUNT) * width;
  };

  const step = (direction: 1 | -1) => {
    const strip = stripRef.current;
    if (!strip) return;
    wrap();
    const width = cardWidth();
    const to = Math.round(strip.scrollLeft / width) * width + direction * width;
    strip.scrollTo({ left: to, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const frame = requestAnimationFrame(() => { strip.scrollLeft = cardWidth(); });
    const onScroll = () => {
      window.clearTimeout(wrapTimer.current);
      wrapTimer.current = window.setTimeout(wrap, 120);
    };
    // Keep the current card in place when the strip changes width.
    const onResize = () => {
      const width = cardWidth();
      if (width) strip.scrollLeft = Math.round(strip.scrollLeft / width) * width;
    };
    strip.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(wrapTimer.current);
      strip.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // Mouse dragging; touch and trackpads scroll natively.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const strip = stripRef.current;
    if (event.pointerType !== "mouse" || !strip) return;
    wrap();
    drag.current = { x: event.clientX, left: strip.scrollLeft, id: event.pointerId, active: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const strip = stripRef.current;
    const state = drag.current;
    if (!state || !strip) return;
    const dx = event.clientX - state.x;
    if (!state.active) {
      if (Math.abs(dx) < 8) return;
      state.active = true;
      strip.classList.add("is-dragging");
      try { strip.setPointerCapture(state.id); } catch { /* pointer already released */ }
    }
    strip.scrollLeft = state.left - dx;
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const strip = stripRef.current;
    const state = drag.current;
    if (!state || !strip) return;
    drag.current = null;
    if (!state.active) return;
    const moved = event.clientX - state.x;
    strip.scrollLeft = state.left;
    strip.classList.remove("is-dragging");
    if (Math.abs(moved) > 40) step(moved < 0 ? 1 : -1);
  };

  return (
    <>
      <div className="hero-swipe" role="region" aria-label="Member reviews, swipe to see more" tabIndex={0} ref={stripRef}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
        {SLIDES.map(({ quote, clone }, index) => (
          <figure className="swipe-main" key={index} aria-hidden={clone || undefined}>
            <blockquote><p>{quote.text}</p></blockquote>
            <figcaption><strong>{quote.name}</strong></figcaption>
          </figure>
        ))}
      </div>
      <div className="hero-swipe-controls">
        <button type="button" className="hero-swipe-button" aria-label="Previous card" onClick={() => step(-1)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"></path></svg>
        </button>
        <button type="button" className="hero-swipe-button is-dark" aria-label="Next card" onClick={() => step(1)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"></path></svg>
        </button>
      </div>
    </>
  );
}
