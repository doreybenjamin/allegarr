import { useId, useRef, useState } from 'react';
import { AUDIT_CATEGORIES, AUDIT_EVENTS, type AuditCategory } from '../../shared/audit-events.js';
import type { AuditEntry, AuditResponse } from '../../shared/types.js';
import { Await } from '../components/Await.js';
import { PageHeading } from '../components/PageHeading.js';
import { Pager } from '../components/Pager.js';
import { formatBytes, formatDateTime, formatNumber, plural } from '../format.js';
import { usePolled } from '../usePolled.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { Label } from '@/components/ui/label.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table.js';

const PAGE_SIZE = 50;
const REFRESH_MS = 30_000;

type Filter = AuditCategory | 'all';

const labelOf = (event: string): string => (event in AUDIT_EVENTS ? AUDIT_EVENTS[event as keyof typeof AUDIT_EVENTS].label : event);

const num = (v: unknown): v is number => typeof v === 'number';

const DETAIL_LABEL: Record<string, string> = {
  ip: 'address',
  indexer: 'indexer',
  fields: 'fields',
  reason: 'reason',
  service: 'service',
  planned: 'planned',
  note: 'note',
  username: 'account',
  kind: 'type',
  deleteFiles: 'files',
  addImportExclusion: 'import exclusion',
  profile: 'profile',
  arr: 'suite',
};

/** A title key in words (`radarr:903`, `radarr:movie:1`, `sonarr:season:166:2`), for an event that carries no name. Anything else stays as it is. */
function titleKeyWords(key: string): string {
  const film = /^radarr:(?:movie:)?(\d+)$/.exec(key);
  if (film) return `movie no. ${film[1]}`;
  const season = /^sonarr:season:(\d+):(\d+)$/.exec(key);
  if (season) return `series no. ${season[1]}, season ${season[2]}`;
  return key;
}

const detailPart = (key: string, value: unknown): string => {
  if (key === 'title') return String(value);
  if (key === 'titleKey') return titleKeyWords(String(value));
  if ((key === 'oldSizeBytes' || key === 'newSizeBytes') && num(value)) return formatBytes(value);
  if (key === 'indexer') return `indexer ${String(value)}`;
  return `${DETAIL_LABEL[key] ?? key}: ${String(value)}`;
};

/** Names and values come from the server and are shown as plain text, never as HTML. */
function detailsOf(e: AuditEntry): string {
  const d = e.details;
  const batch = d.batch === 'night' ? 'Night scan' : d.batch === 'manual' ? 'Manual scan' : null;
  if (batch && num(d.processed) && num(d.planned)) {
    const counts = [`${formatNumber(d.processed)} / ${formatNumber(d.planned)} titles`];
    if (e.event === 'scan_batch_finished' && num(d.found) && num(d.errors)) counts.push(plural(d.found, 'found', 'found'), plural(d.errors, 'error', 'errors'));
    return `${batch} : ${counts.join(', ')}`;
  }
  const parts = Object.entries(d)
    // The name of a title says more than its key. A successful sign-in does not repeat the address.
    .filter(([k]) => !(k === 'titleKey' && 'title' in d) && !(e.event === 'login_success' && k === 'ip'))
    .map(([k, v]) => detailPart(k, v));
  return parts.join(' · ') || '—';
}

/** Everything the application did or was asked to do, newest first: the scan, the replacements, the account and the settings. */
export function Journal() {
  const [filter, setFilter] = useState<Filter>('all');
  const [offset, setOffset] = useState(0);
  const selectId = useId();
  const head = useRef<HTMLHeadingElement>(null);
  const query = `limit=${PAGE_SIZE}&offset=${offset}${filter === 'all' ? '' : `&category=${filter}`}`;
  // New actions land while the page is open: it reads again on its own.
  const load = usePolled<AuditResponse>(`/api/audit?${query}`, () => REFRESH_MS);

  const go = (next: number) => {
    setOffset(next);
    head.current?.focus();
    head.current?.scrollIntoView?.({ block: 'start' });
  };

  return (
    <>
      <PageHeading>Log</PageHeading>
      <p className="mb-2 max-w-none text-body text-muted-foreground">Everything that happened: scans, replacements, connections, and settings.</p>
      <div className="mt-3 mb-4 flex max-w-none items-center gap-2">
        <Label htmlFor={selectId} className="font-medium text-muted-foreground">Category</Label>
        <NativeSelect
          id={selectId}
          className="min-h-10 border-line-strong"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as Filter);
            setOffset(0);
          }}
        >
          <option value="all">All</option>
          {AUDIT_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <section aria-labelledby="journal-title">
        <h2 className="sr-only" id="journal-title" ref={head} tabIndex={-1}>
          Events
        </h2>
        <Await load={load}>
          {({ events, total }) =>
            events.length === 0 ? (
              <Empty>
                <EmptyTitle>No events recorded</EmptyTitle>
                <p>{filter === 'all' ? 'Scans, replacements, connections, and settings changes will appear here.' : 'Nothing in this category for now.'}</p>
              </Empty>
            ) : (
              <>
                <div className="relative overflow-x-auto rounded-lg border border-line bg-panel" role="region" aria-label="Log scroll region" tabIndex={0}>
                  <Table aria-label="Log">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Event</TableHead>
                        <TableHead>Details</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {events.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(e.at)}</TableCell>
                          <TableCell className="min-w-[150px] font-medium">{labelOf(e.event)}</TableCell>
                          <TableCell className="min-w-[220px] text-muted-foreground [overflow-wrap:anywhere]">{detailsOf(e)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <Pager
                  label="Log pages"
                  from={offset + 1}
                  to={offset + events.length}
                  total={total}
                  canPrev={offset > 0}
                  canNext={offset + PAGE_SIZE < total}
                  onPrev={() => go(Math.max(0, offset - PAGE_SIZE))}
                  onNext={() => go(offset + PAGE_SIZE)}
                />
              </>
            )
          }
        </Await>
      </section>
    </>
  );
}
