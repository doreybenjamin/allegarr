/** Text styles that several screens share. They are class lists, not components: each goes on the element that already is the right tag. */

/** The name of a movie, a series or a season. */
export const titleName = 'font-medium tracking-[-0.02em] [overflow-wrap:break-word]';

/** A release name: monospace, one line, cut with an ellipsis. Release names come from outside, so they are only ever shown as text. */
export const releaseName = 'block overflow-hidden font-mono text-body leading-[1.4] text-ellipsis whitespace-nowrap text-foreground';

/** A line that asks for care. */
export const warnText = 'mt-[3px] block text-hint text-warn';

/** The quiet line under a field or a figure. */
export const hint = 'text-hint text-muted-foreground';

/** The sentence under a page title: it sits close to it and says what the page is for. */
export const pageLead = '-mt-4 mb-6 max-w-[64ch] text-muted-foreground [&_strong]:font-semibold [&_strong]:text-foreground';

/** A row of buttons and, beside them, a short word. */
export const actions = 'flex flex-wrap items-center gap-3';

/** Where a result appears after a click: the room is kept so that the form does not jump. */
export const feedback = 'mt-3 min-h-5';

/** The sentence at the head of a form. */
export const lead = 'mb-4 text-muted-foreground';

/** A word about a state: quiet, good, or bad. */
export const stateText = { idle: 'text-muted-foreground', ok: 'text-ok', bad: 'text-bad' } as const;
