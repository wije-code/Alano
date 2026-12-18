import { useEffect, useRef, useState } from "react";

/**
 * Two screens: the home page and the account (log in / create account) page.
 * The account page lives at "#/account" so it works on GitHub Pages without
 * server rewrites. Other hashes (#companionship, Supabase's #access_token=…)
 * belong to the home page.
 */
export type Route = "home" | "account";

export const ACCOUNT_HREF = "#/account";
export const HOME_HREF = "#top";

function routeFromHash(hash: string): Route {
  return hash.startsWith("#/account") ? "account" : "home";
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => routeFromHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(routeFromHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  // On switching screens, start at the top, or at the #section the link named once
  // the new screen has rendered (the browser looked for it before it existed).
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    const id = window.location.hash.slice(1);
    const target = route === "home" && /^[A-Za-z][\w-]*$/.test(id) ? document.getElementById(id) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [route]);
  return route;
}

/** Leave the account page for the home page. */
export function goHome() {
  window.location.hash = HOME_HREF;
}
