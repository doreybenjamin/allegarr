import { useCallback, useEffect, useRef, useState } from 'react';
import type { CandidateChoiceView, CandidateTitleView, ReplacementStartedResponse, ReplacementView } from '../shared/types.js';
import { api } from './api.js';
import { formatBytes, formatPercent, SERVICE_NAME } from './format.js';
import { messageOf } from './useLoad.js';
import { usePolled } from './usePolled.js';

const ACTIVE_POLL_MS = 10_000;

/** What the announced score is, short enough for one line above a table. */
export const ANNOUNCED_SHORT = 'The announced score comes from the release name: the file received may score lower.';


export const isActive = (r: ReplacementView): boolean => r.state === 'downloading' || r.state === 'importing' || r.state === 'needs_confirmation';

/** Current state of a replacement, in the words of the screens. */
export function stateSentence(r: ReplacementView): string {
  switch (r.state) {
    case 'downloading':
      return r.progress === null ? 'Downloading' : `Downloading ${formatPercent(Math.floor(r.progress * 100))}`;
    case 'importing':
      return 'Importing; the file may be unavailable for a few minutes';
    case 'needs_confirmation':
      return 'Needs confirmation: Allegarr did not force the import on its own';
    case 'replaced':
      return r.gainBytes !== null && r.gainBytes > 0 ? `Replaced, ${formatBytes(r.gainBytes)} saved` : 'Replaced';
    case 'failed':
      return r.reason ? `Error: ${r.reason}` : 'Error';
    case 'abandoned':
      return 'Abandoned';
  }
}

export const redownloadWarning = (service: ReplacementView['service']): string =>
  `${SERVICE_NAME[service]} may download a heavier version later if the title stays monitored.`;

/** Label and help of the choice to stop monitoring a title once replaced. */
export const stopMonitoringLabel = (service: ReplacementView['service']): string => `Stop monitoring this title in ${SERVICE_NAME[service]} after replacement`;
export const stopMonitoringHint = (service: ReplacementView['service']): string =>
  service === 'sonarr'
    ? 'Only replaced episodes stop being monitored: the series and future episodes stay monitored. You can monitor them again in Sonarr.'
    : 'The movie is no longer searched or upgraded. You can monitor it again in Radarr.';

/** What the confirmation of a replacement asked for, beside the release itself. */
export interface ReplaceOptions {
  stopMonitoring: boolean;
  /** A freeleech replacement: the old torrent leaves qBittorrent once replaced. */
  removeOldTorrent: boolean;
  /** With it, its downloaded files. */
  removeOldFiles: boolean;
}

/** What became of the old torrent of a replaced title, or null when it was not asked. */
export function oldTorrentNote(r: ReplacementView): string | null {
  switch (r.oldTorrent) {
    case 'removed':
      return 'The old torrent was removed from qBittorrent.';
    case 'pending':
      return 'Removing the old torrent from qBittorrent in progress.';
    case 'not_found':
      return 'The old torrent was not found in qBittorrent: nothing was removed.';
    case 'failed':
      return 'The old torrent could not be removed: remove it yourself in qBittorrent.';
    default:
      return null;
  }
}

/** What became of the choice to stop monitoring a replaced title, or null when it was not asked. */
export function monitoringNote(r: ReplacementView): string | null {
  const name = SERVICE_NAME[r.service];
  switch (r.monitoring) {
    case 'stopped':
      return `${name} no longer monitors this title.`;
    case 'pending':
      return `Stopping monitoring in ${name} in progress.`;
    case 'failed':
      return `Monitoring could not be stopped: disable it yourself in ${name}.`;
    default:
      return null;
  }
}

export const abandonNote = (service: ReplacementView['service']): string =>
  `The download stays in the client and in the ${SERVICE_NAME[service]} queue.`;

/** The replacements, read again while one is active. `onActiveChange` runs when the set of active ones changes. */
export function useReplacements(onActiveChange: () => void) {
  const load = usePolled<ReplacementView[]>('/api/replacements?limit=200', (data) => (data?.some(isActive) ? ACTIVE_POLL_MS : null));
  const list = load.state.status === 'ready' ? load.state.data : null;
  const activeIds = list ? list.filter(isActive).map((r) => r.id).join(',') : null;
  const previous = useRef(activeIds);
  const callback = useRef(onActiveChange);
  callback.current = onActiveChange;

  // A title under replacement leaves the candidates, and may come back when it ends.
  useEffect(() => {
    if (previous.current !== null && activeIds !== null && previous.current !== activeIds) callback.current();
    if (activeIds !== null) previous.current = activeIds;
  }, [activeIds]);

  return load;
}

/** Ids seen active, so that a replacement followed on this page stays in its section once finished. */
export function useFollowed(list: ReplacementView[] | null): ReadonlySet<number> {
  const [followed, setFollowed] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    const active = list?.filter(isActive) ?? [];
    setFollowed((current) => (active.every((r) => current.has(r.id)) ? current : new Set([...current, ...active.map((r) => r.id)])));
  }, [list]);
  return followed;
}

/**
 * What an action says once its row has gone: a message in a live region outside the list, and the focus on the page
 * heading, which stays. `head` goes on the h1, `notice` in an ActionNotice.
 */
export function useActionNotice() {
  const [notice, setNotice] = useState<string | null>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const tell = useCallback((message: string) => {
    setNotice(message);
    head.current?.focus();
  }, []);
  const clear = useCallback(() => setNotice(null), []);
  return { notice, head, tell, clear };
}

export type ChoiceStatus = 'sending' | 'started';

export interface ReplaceProblem {
  titleKey: string;
  title: string;
  message: string;
}

/**
 * Starts replacements. A choice stays blocked once started, until the list has been read again: the server then leaves its
 * title out. `reads` is how many times the candidates screen's list has been answered, whether or not it changed.
 * `replace` keeps the same identity from one render to the next, so that memoised rows keep theirs.
 */
export function useReplace(reads: number, onChanged: () => void, actionNotice: ReturnType<typeof useActionNotice>) {
  const { head, tell, clear } = actionNotice;
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const [status, setStatus] = useState<ReadonlyMap<number, ChoiceStatus>>(new Map());
  const [problem, setProblem] = useState<ReplaceProblem | null>(null);
  const refused = useRef(false);

  useEffect(() => {
    // A refused start can remove its row at the next read: the focus must not fall out of the page with it.
    if (refused.current && document.activeElement === document.body) head.current?.focus();
    refused.current = false;
    setStatus((current) => {
      if (![...current.values()].includes('started')) return current;
      return new Map([...current].filter(([, s]) => s !== 'started'));
    });
  }, [reads, head]);

  const replace = useCallback(
    async (title: CandidateTitleView, choice: CandidateChoiceView, options: ReplaceOptions) => {
      const { stopMonitoring, removeOldTorrent, removeOldFiles } = options;
      setProblem(null);
      clear();
      setStatus((current) => new Map(current).set(choice.id, 'sending'));
      try {
        await api<ReplacementStartedResponse>(`/api/candidates/${choice.id}/replace`, { method: 'POST', body: { confirmLowerScore: choice.lowerScore, ...(stopMonitoring ? { stopMonitoring } : {}), ...(removeOldTorrent ? { removeOldTorrent, removeOldFiles } : {}), expected: { releaseTitle: choice.releaseTitle, sizeBytes: choice.sizeBytes } },
        });
        setStatus((current) => new Map(current).set(choice.id, 'started'));
        tell(`Replacement started: ${title.title}`);
      } catch (e) {
        refused.current = true;
        setProblem({ titleKey: title.key, title: title.title, message: messageOf(e) });
        setStatus((current) => {
          const next = new Map(current);
          next.delete(choice.id);
          return next;
        });
      }
      changed.current();
    },
    [tell, clear],
  );
  const clearProblem = useCallback(() => setProblem(null), []);

  return { status, problem, replace, clearProblem };
}