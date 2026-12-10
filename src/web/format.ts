const number = new Intl.NumberFormat('en');
const day = new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' });
const shortDay = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });

const validDate = (iso: string): Date | null => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const formatNumber = (n: number): string => number.format(n);

const trackerRatio = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "1.20": the ratio of a tracker always has two decimals. */
export const formatTrackerRatio = (n: number): string => trackerRatio.format(n);

export const formatPercent = (n: number): string => `${number.format(n)}%`;

export const plural = (n: number, one: string, many: string): string => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** Short weekday date and time in the browser's time zone. Empty if the date is not valid. */
export function formatWhen(iso: string): string {
  const date = validDate(iso);
  return date ? `${day.format(date)}, ${time.format(date)}` : '';
}

/** Full date and time in the browser's time zone. Empty if the date is not valid. */
export function formatDateTime(iso: string): string {
  const date = validDate(iso);
  return date ? `${shortDay.format(date)}, ${time.format(date)}` : '';
}

/** Time in the browser's time zone. Empty if the date is not valid. */
export function formatTime(iso: string): string {
  const date = validDate(iso);
  return date ? time.format(date) : '';
}

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const TB = 1024 ** 4;
const oneDecimal = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

/** A size split for display, with GB as the everyday unit, on the same 1024 base as Radarr and Sonarr. */
export function bytesParts(bytes: number): { value: string; unit: string } {
  if (bytes >= TB) return { value: oneDecimal.format(bytes / TB), unit: 'TB' };
  if (bytes >= GB) return { value: oneDecimal.format(bytes / GB), unit: 'GB' };
  if (bytes > 0) return { value: whole.format(bytes / MB), unit: 'MB' };
  return { value: '0', unit: 'GB' };
}

export function formatBytes(bytes: number): string {
  const { value, unit } = bytesParts(bytes);
  return `${value} ${unit}`;
}

/** A gain in bytes; a heavier choice (negative gain) reads "−6 GB" rather than a size that looks like a saving. */
export const formatGain = (bytes: number): string => (bytes < 0 ? `−${formatBytes(-bytes)}` : formatBytes(bytes));

const signed = new Intl.NumberFormat('en', { signDisplay: 'exceptZero' });

/** "+200", or a dash when the score is not known. */
export const formatScore = (score: number | null): string => (score === null ? '—' : signed.format(score));

/** The score of the current file. A season holds several files, so it can be a range. */
export function formatScoreRange({ min, max }: { min: number | null; max: number | null }): string {
  if (min === null || max === null) return formatScore(min ?? max);
  return min === max ? formatScore(min) : `${formatScore(min)} to ${formatScore(max)}`;
}

/** "5 h", "3 d", "4 mo", "2 yr". */
export function formatAge(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 48) return `${whole.format(hours)} h`;
  const days = hours / 24;
  if (days < 60) return `${whole.format(days)} d`;
  if (days < 730) return `${whole.format(days / 30.44)} mo`;
  return `${whole.format(days / 365.25)} yr`;
}

const ratio = new Intl.NumberFormat('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const formatRatio = (value: number): string => `×${ratio.format(value)} the median`;

export const formatMetric = (metric: number, unit: 'gbPerHour' | 'gbPerEpisode'): string =>
  `${ratio.format(metric)} GB/${unit === 'gbPerHour' ? 'h' : 'episode'}`;

export const SERVICE_NAME = { radarr: 'Radarr', sonarr: 'Sonarr' } as const;

/** What a title of each service is, for the small tag beside its name. */
export const SERVICE_KIND = { radarr: 'Movie', sonarr: 'Series' } as const;