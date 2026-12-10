import { useSyncExternalStore } from 'react';

export const ROUTES = ['/', '/remplacements', '/en-cours', '/termines', '/nettoyage', '/bibliotheque', '/completion', '/completion/selection', '/activite', '/journal', '/reglages', '/connexion', '/configuration'] as const;
export type Route = (typeof ROUTES)[number];

const CHANGE = 'allegarr:navigate';

export function isRoute(path: string): path is Route {
  return (ROUTES as readonly string[]).includes(path);
}

/** The current path, with a trailing slash removed, or '/' for anything that is not a known route. */
export function currentRoute(): Route {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return isRoute(path) ? path : '/';
}

/** Moves to a route without reloading, with an optional query (`q=…`, already encoded). Does nothing if the URL is already there. */
export function navigate(path: Route, options: { replace?: boolean; search?: string } = {}): void {
  const query = options.search ? `?${options.search}` : '';
  if (window.location.pathname === path && window.location.search === query) return;
  if (options.replace) window.history.replaceState(null, '', path + query);
  else window.history.pushState(null, '', path + query);
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(CHANGE, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(CHANGE, listener);
  };
}

export const useRoute = (): Route => useSyncExternalStore(subscribe, currentRoute);
