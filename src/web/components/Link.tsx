import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { navigate, type Route } from '../router.js';

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: Route;
  /** A query for the page, already encoded: `q=Dark`. */
  search?: string;
}

/** A real link that changes route without a page load. Modified clicks keep the browser's behaviour. */
export function Link({ to, search, onClick, ...rest }: LinkProps) {
  function click(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to, search ? { search } : {});
  }
  return <a href={search ? `${to}?${search}` : to} onClick={click} {...rest} />;
}
