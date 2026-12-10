import { useId, useState, type FormEvent } from 'react';
import type { TrackersSyncResponse, TrackerView } from '../../../shared/types.js';
import { api, ApiError } from '../../api.js';
import { Await } from '../../components/Await.js';
import { Checkbox } from '../../components/Checkbox.js';
import { Field } from '../../components/Field.js';
import { formatDateTime, plural } from '../../format.js';
import { RATIO_STALE_DAYS } from '../../../shared/ratio.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Card, CardHeader, CardSubtitle, CardTitle } from '@/components/ui/card.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { Label } from '@/components/ui/label.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { actions, hint, lead, stateText } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

type Privacy = TrackerView['privacy'];

const PRIVACIES: { id: Privacy; label: string }[] = [
  { id: 'private', label: 'Private' },
  { id: 'semiPrivate', label: 'Semi-private' },
  { id: 'public', label: 'Public' },
  { id: 'unknown', label: 'I do not know' },
];

function PrivacySelect({ value, onChange, label }: { value: Privacy; onChange: (p: Privacy) => void; label: string }) {
  const id = useId();
  return (
    <div className="mb-3 flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value as Privacy)}>
        {PRIVACIES.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** An ISO date as a `datetime-local` value, in the browser's time zone; empty for none. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` value, read in the browser's time zone, as an ISO date; null for none or unreadable. */
function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** What the freeleech of a tracker is doing now, in words: on, planned, over. null when it is off. */
function freeleechState(t: TrackerView): { badge: string; detail: string | null } | null {
  if (!t.fullFreeleech) return null;
  const until = t.freeleechUntil ? formatDateTime(t.freeleechUntil) : null;
  const from = t.freeleechFrom ? formatDateTime(t.freeleechFrom) : null;
  if (t.freeleechActive) return { badge: 'Freeleech total', detail: until ? `Until ${until}.` : 'No end date: uncheck when it ends.' };
  if (t.freeleechFrom && Date.parse(t.freeleechFrom) > Date.now()) return { badge: 'Freeleech planned', detail: `From ${from}${until ? `, until ${until}` : ''}.` };
  return { badge: 'Freeleech ended', detail: until ? `Ended on ${until}.` : null };
}

/** A number as the field shows it: empty for none. */
const numberText = (n: number | null): string => (n === null ? '' : String(n));

/** A decimal typed by a French user ("1,2") or an English one ("1.2"); NaN when it is not a plain positive number. */
const readNumber = (text: string): number => (/^\s*\d+([.,]\d+)?\s*$/.test(text) ? Number(text.trim().replace(',', '.')) : Number.NaN);

/** The ratio fields as the API takes them: both or neither, or what is wrong in words. */
function readRatioEntry(ratio: string, downloaded: string, minRatio: string): { ratio: number | null; downloadedGb: number | null; minRatio: number } | { problem: string } {
  const min = readNumber(minRatio);
  if (!(min > 0)) return { problem: 'The minimum ratio must be a number greater than 0.' };
  if (ratio.trim() === '' && downloaded.trim() === '') return { ratio: null, downloadedGb: null, minRatio: min };
  if (ratio.trim() === '' || downloaded.trim() === '') return { problem: 'Ratio and downloaded volume go together: fill in both, or neither.' };
  const r = readNumber(ratio);
  const gb = readNumber(downloaded);
  if (!(r > 0) || !(gb > 0)) return { problem: 'Ratio and volume must be numbers greater than 0.' };
  return { ratio: r, downloadedGb: gb, minRatio: min };
}

/** One tracker, saved on its own: nothing here acts on several at once. */
function TrackerRow({ tracker, onSaved }: { tracker: TrackerView; onSaved: (t: TrackerView) => void }) {
  const headingId = useId();
  const [name, setName] = useState(tracker.name);
  const [privacy, setPrivacy] = useState(tracker.privacy);
  const [enabled, setEnabled] = useState(tracker.enabled);
  const [fullFreeleech, setFullFreeleech] = useState(tracker.fullFreeleech);
  const [from, setFrom] = useState(toLocalInput(tracker.freeleechFrom));
  const [until, setUntil] = useState(toLocalInput(tracker.freeleechUntil));
  const [ratio, setRatio] = useState(numberText(tracker.ratio));
  const [downloaded, setDownloaded] = useState(numberText(tracker.downloadedGb));
  const [minRatio, setMinRatio] = useState(numberText(tracker.minRatio));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field?: 'name' | 'dates' | 'ratio' } | null>(null);
  const [saved, setSaved] = useState(false);
  const dirty =
    name.trim() !== tracker.name ||
    privacy !== tracker.privacy ||
    enabled !== tracker.enabled ||
    fullFreeleech !== tracker.fullFreeleech ||
    from !== toLocalInput(tracker.freeleechFrom) ||
    until !== toLocalInput(tracker.freeleechUntil) ||
    ratio !== numberText(tracker.ratio) ||
    downloaded !== numberText(tracker.downloadedGb) ||
    minRatio !== numberText(tracker.minRatio);
  const state = freeleechState(tracker);

  const edited = () => {
    setSaved(false);
    setProblem(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !dirty) return;
    edited();
    const freeleechFrom = fromLocalInput(from);
    const freeleechUntil = fromLocalInput(until);
    if (freeleechFrom && freeleechUntil && freeleechUntil <= freeleechFrom) {
      setProblem({ field: 'dates', message: 'Freeleech end must come after its start.' });
      return;
    }
    // The ratio fields travel only once they were touched: a plain save leaves the entry, and its date, alone.
    const ratioTouched = ratio !== numberText(tracker.ratio) || downloaded !== numberText(tracker.downloadedGb) || minRatio !== numberText(tracker.minRatio);
    const entry = ratioTouched ? readRatioEntry(ratio, downloaded, minRatio) : null;
    if (entry && 'problem' in entry) {
      setProblem({ field: 'ratio', message: entry.problem });
      return;
    }
    setBusy(true);
    try {
      const view = await api<TrackerView>(`/api/trackers/${tracker.id}`, {
        method: 'PATCH',
        body: { name: name.trim(), privacy, enabled, fullFreeleech, freeleechFrom, freeleechUntil, ...(entry ?? {}) },
      });
      setName(view.name);
      setRatio(numberText(view.ratio));
      setDownloaded(numberText(view.downloadedGb));
      setMinRatio(numberText(view.minRatio));
      setFrom(toLocalInput(view.freeleechFrom));
      setUntil(toLocalInput(view.freeleechUntil));
      setSaved(true);
      onSaved(view);
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'NAME_TAKEN' || e.code === 'NAME_REQUIRED')) setProblem({ message: e.message, field: 'name' });
      else if (e instanceof ApiError && e.code === 'INVALID_DATES') setProblem({ message: e.message, field: 'dates' });
      else if (e instanceof ApiError && e.code === 'INVALID_RATIO') setProblem({ message: e.message, field: 'ratio' });
      else setProblem({ message: messageOf(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="border-b border-line py-4" aria-labelledby={headingId}>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <CardSubtitle id={headingId} className="m-0 mr-2 [overflow-wrap:anywhere]">{tracker.name}</CardSubtitle>
          <Badge variant={tracker.enabled ? 'on' : 'default'}>{tracker.enabled ? 'Tracked' : 'Ignored'}</Badge>
          {tracker.enabled && state && <Badge variant={tracker.freeleechActive ? 'free' : 'default'}>{state.badge}</Badge>}
        </div>
        {tracker.enabled && state?.detail && <p className="-mt-2 mb-3 text-body text-role-gain">{state.detail}</p>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
          <Field
            label="Name"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            value={name}
            error={problem?.field === 'name' ? problem.message : undefined}
            onChange={(e) => {
              edited();
              setName(e.target.value);
            }}
          />
          <PrivacySelect
            label="Access"
            value={privacy}
            onChange={(p) => {
              edited();
              setPrivacy(p);
            }}
          />
        </div>
        <Checkbox
          className="mb-2"
          label="Track this tracker"
          checked={enabled}
          onCheckedChange={(checked) => {
            edited();
            setEnabled(checked);
          }}
        />
        <Checkbox
          className="mb-2"
          label="Freeleech on the whole tracker"
          checked={fullFreeleech}
          onCheckedChange={(checked) => {
            edited();
            setFullFreeleech(checked);
          }}
        />
        {fullFreeleech && (
          <fieldset className="mb-2 ml-[30px] min-w-0">
            <legend className="mb-1 text-body font-semibold">Freeleech dates (optional)</legend>
            <p className={cn(hint, 'mb-3')}>With no start date, it counts right away; with no end date, until you uncheck the box. In your browser’s time zone.</p>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
              <Field
                label="Start"
                type="datetime-local"
                value={from}
                error={problem?.field === 'dates' ? problem.message : undefined}
                onChange={(e) => {
                  edited();
                  setFrom(e.target.value);
                }}
              />
              <Field
                label="End"
                type="datetime-local"
                value={until}
                onChange={(e) => {
                  edited();
                  setUntil(e.target.value);
                }}
              />
            </div>
          </fieldset>
        )}
        {tracker.privacy !== 'public' && (
          <fieldset className="mb-2 min-w-0">
            <legend className="mb-1 text-body font-semibold">Your ratio on this tracker (optional)</legend>
            <p className={cn(hint, 'mb-3')}>
              Copy what your profile shows. Allegarr does not read it: on each replacement you start, it only adds what is downloaded, and the ratio drops accordingly. Uploads in between are missed: correct these values here when they drift from your profile. It uses them to show what your ratio becomes after a replacement.
            </p>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,160px),1fr))] gap-x-4">
              <Field label="Current ratio" inputMode="decimal" autoComplete="off" value={ratio} error={problem?.field === 'ratio' ? problem.message : undefined} onChange={(e) => { edited(); setRatio(e.target.value); }} />
              <Field label="Downloaded volume (GB)" inputMode="decimal" autoComplete="off" value={downloaded} onChange={(e) => { edited(); setDownloaded(e.target.value); }} />
              <Field label="Minimum ratio to keep" inputMode="decimal" autoComplete="off" value={minRatio} onChange={(e) => { edited(); setMinRatio(e.target.value); }} />
            </div>
            {tracker.ratioEnteredAt && (
              <p className={cn(hint, 'mb-3')}>
                {`Entered on ${formatDateTime(tracker.ratioEnteredAt)}.`}
                {Date.now() - Date.parse(tracker.ratioEnteredAt) > RATIO_STALE_DAYS * 86_400_000 && <span className="ml-1 text-warn">Worth checking: this entry is over {RATIO_STALE_DAYS} days old.</span>}
              </p>
            )}
          </fieldset>
        )}
        {problem && !problem.field && (
          <AlertText variant="error" className="mb-3" role="alert">
            {problem.message}
          </AlertText>
        )}
        <div className={actions}>
          <Button variant="secondary" type="submit" disabled={busy || !dirty}>
            Save
          </Button>
          {saved && !dirty && (
            <p className={stateText.ok} role="status">
              Saved.
            </p>
          )}
        </div>
      </form>
    </li>
  );
}

function AddTracker({ onAdded }: { onAdded: (t: TrackerView) => void }) {
  const [name, setName] = useState('');
  const [privacy, setPrivacy] = useState<Privacy>('private');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      onAdded(await api<TrackerView>('/api/trackers', { method: 'POST', body: { name: name.trim(), privacy } }));
      setName('');
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-6 flex flex-col" onSubmit={(e) => void submit(e)} noValidate>
      <CardSubtitle className="mb-3">Add a tracker manually</CardSubtitle>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
        <Field label="Name" autoComplete="off" spellCheck={false} maxLength={100} value={name} error={problem ?? undefined} onChange={(e) => setName(e.target.value)} />
        <PrivacySelect label="Access" value={privacy} onChange={setPrivacy} />
      </div>
      <div className={actions}>
        <Button variant="secondary" type="submit" disabled={busy}>
          Add
        </Button>
      </div>
    </form>
  );
}

/**
 * The trackers, as the user describes them: what a download costs there, and whether everything is free for now. Prowlarr
 * only proposes the list; a tracker already there keeps what the user set.
 */
export function TrackersSection() {
  const load = useLoad<TrackerView[]>('/api/trackers');
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function sync(list: TrackerView[]) {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await api<TrackersSyncResponse>('/api/trackers/sync', { method: 'POST', body: {} });
      load.setData(res.trackers);
      setSyncResult({ ok: true, text: res.added === 0 ? 'No new trackers in Prowlarr.' : `${plural(res.added, 'tracker added', 'trackers added')}.` });
    } catch (e) {
      load.setData(list);
      setSyncResult({ ok: false, text: messageOf(e) });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Card aria-labelledby="trackers-heading">
      <CardHeader>
        <CardTitle id="trackers-heading">Trackers</CardTitle>
      </CardHeader>
      <p className={lead}>
        Allegarr shows what a replacement counts as download on your tracker, and spots freeleech. It does not read your ratio: it only shows what a download adds there.
      </p>
      <ul className="mb-4 pl-[1.1em] text-body text-muted-foreground [&>li+li]:mt-1">
        <li>The name must match the indexer in Radarr and Sonarr; a trailing “ (Prowlarr)” is ignored.</li>
        <li>An untracked tracker no longer shows any cost.</li>
        <li>“Freeleech on the whole tracker” is for a site-wide freeleech. Give it an end date: it stops on its own then.</li>
      </ul>
      <Await load={load}>
        {(list) => (
          <>
            <div className={actions}>
              <Button variant="secondary" type="button" disabled={syncing} onClick={() => void sync(list)}>
                {syncing ? 'Reading Prowlarr…' : 'Refresh from Prowlarr'}
              </Button>
              {syncResult && (
                <p className={syncResult.ok ? stateText.ok : stateText.bad} role="status">
                  {syncResult.text}
                </p>
              )}
            </div>
            {list.length === 0 ? (
              <Empty className="mt-4">
                <EmptyTitle>No trackers</EmptyTitle>
                <p>Refresh the list from Prowlarr, or add a tracker manually. Without trackers, Allegarr only shows freeleech announced by each release.</p>
              </Empty>
            ) : (
              <ul className="mt-4 list-none border-t border-line p-0">
                {list.map((tracker) => (
                  <TrackerRow key={tracker.id} tracker={tracker} onSaved={(saved) => load.setData(list.map((t) => (t.id === saved.id ? saved : t)))} />
                ))}
              </ul>
            )}
            <AddTracker onAdded={(added) => load.setData([...list, added].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })))} />
          </>
        )}
      </Await>
    </Card>
  );
}