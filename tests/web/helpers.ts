import { vi } from 'vitest';

export type Reply = { status?: number; body?: unknown };
export type Handler = Reply | ((init: RequestInit | undefined) => Reply);

/** Replaces fetch with a table of "METHOD /path" handlers. Anything not in the table fails the test. */
export function mockFetch(routes: Record<string, Handler>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input)}`;
    // Settings always reads whether an update token is saved. Tests override this by naming the route.
    const handler = routes[key] ?? (key === 'GET /api/registry' ? { body: { configured: false, source: 'none' } } : undefined);
    if (!handler) throw new Error(`Unexpected request: ${key}`);
    const reply = typeof handler === 'function' ? handler(init) : handler;
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

/**
 * Elements carrying a style attribute. There must be none: the CSP would drop it.
 * Three Radix cases are left out, and only these: the hidden input a Checkbox or a Switch adds inside a form, the
 * `animation-duration: 0s` of the first tab panel, and the `outline: none` of the tab list (jsdom writes it `medium`).
 * Radix sets them from script (element.style), which the CSP does not block: the inline styles it refuses are the
 * ones written in the markup. Checked in a browser against the real CSP.
 */
export function styleAttributes(root: Element = document.body): string[] {
  const style = (el: Element) => (el.getAttribute('style') ?? '').replace(/\s/g, '');
  const fromRadixScript = (el: Element) =>
    el.matches('input[aria-hidden="true"][tabindex="-1"]') ||
    (el.getAttribute('role') === 'tabpanel' && style(el) === 'animation-duration:0s;') ||
    (el.getAttribute('role') === 'tablist' && /^outline:(none|medium);$/.test(style(el)));
  return [...root.querySelectorAll('[style]')].filter((el) => !fromRadixScript(el)).map((el) => el.outerHTML.slice(0, 120));
}

/** Whether a checkbox or a switch is on. A Radix control is a button: it carries aria-checked, not a checked property. */
export function isChecked(el: Element): boolean {
  return el.getAttribute('aria-checked') === 'true';
}

export const apiError =(code: string, message: string, extra: { field?: string; retryAfterSeconds?: number } = {}) => ({
  error: { code, message, ...extra },
});
