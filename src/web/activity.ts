import type { ScanBatchView, ScanEntryView } from '../shared/types.js';
import { plural } from './format.js';

/** A result of the replacement history, as the filter of the Activity page names it. */
export type ActivityResult = 'all' | 'replaced' | 'failed' | 'abandoned' | 'active';

/** Which tab of the Activity page the next visit opens, and with which result: set by the links of the overview, read once. */
let requestedTab: 'scans' | 'remplacements' | null = null;
let requestedResult: ActivityResult | null = null;
export const requestActivityTab = (tab: 'scans' | 'remplacements', result: ActivityResult | null = null): void => {
  requestedTab = tab;
  requestedResult = result;
};
export function takeRequestedActivityTab(): 'scans' | 'remplacements' | null {
  const tab = requestedTab;
  requestedTab = null;
  return tab;
}
export function takeRequestedActivityResult(): ActivityResult | null {
  const result = requestedResult;
  requestedResult = null;
  return result;
}

/** "Night scan", "Manual movie scan". */
export function batchLabel(batch: ScanBatchView): string {
  if (batch.kind === 'night') return 'Night scan';
  return batch.service === 'sonarr' ? 'Manual series scan' : batch.service === 'radarr' ? 'Manual movie scan' : 'Manual movie and series scan';
}

/** What the scan did with a title, in the words of the screens. The reason of an error is text of the scanner. */
export function entrySentence(entry: ScanEntryView): string {
  switch (entry.result) {
    case 'found':
      return plural(entry.candidates, 'suggestion', 'suggestions');
    case 'none':
      return 'no lighter release';
    case 'error':
      return `error: ${entry.message ?? 'Unknown reason'}`;
    case 'gone':
      return 'Removed from the library';
  }
}