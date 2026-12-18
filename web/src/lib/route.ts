import { useEffect, useState } from "react";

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
    const onChange = () => {
      const next = routeFromHash(window.location.hash);
      setRoute((previous) => {
        if (previous !== next) window.scrollTo(0, 0);
        return next;
      });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

/** Leave the account page for the home page. */
export function goHome() {
  window.location.hash = HOME_HREF;
}
