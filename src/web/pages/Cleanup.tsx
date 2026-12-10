import { CategoryBar } from '../components/CategoryBar.js';
import { useId, useState, type FormEvent } from 'react';
import type { CleanupResponse, CleanupTorrentView, SettingsView } from '../../shared/types.js';
import { api, ApiError } from '../api.js';
import { Checkbox } from '../components/Checkbox.js';
import { ConfirmBlock } from '../components/ConfirmBlock.js';
import { Field } from '../components/Field.js';
import { Link } from '../components/Link.js';
import { PageHeading } from '../components/PageHeading.js';
import { formatBytes, formatNumber, plural } from '../format.js';
import { messageOf, useLoad } from '../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { Alert, AlertText } from '@/components/ui/alert.js';
import { BlockHeader, Card } from '@/components/ui/card.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { pageLead, warnText } from '@/lib/classes.js';

const ratioText = (ratio: number | null) => (ratio === null ? 'unknown ratio' : `ratio ${formatNumber(Math.round(ratio * 100) / 100)}`);

/** One torrent, removed on its own click after a confirmation. Nothing here acts on several. */
function TorrentRow({ torrent, onRemoved }: { torrent: CleanupTorrentView; onRemoved: (hash: string, name: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/cleanup/${torrent.hash}/remove`, { method: 'POST', body: { deleteFiles } });
      onRemoved(torrent.hash, torrent.name);
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-2 border-b border-row-line px-4 py-3 last:border-b-0 max-narrow:grid-cols-[minmax(0,1fr)_auto] max-narrow:[&_[data-slot=button]]:col-span-full max-narrow:[&_[data-slot=button]]:justify-self-start">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="overflow-hidden font-mono text-body text-ellipsis whitespace-nowrap" title={torrent.name}>
          {torrent.name}
        </span>
        <span className="text-hint text-text-dim">
          {[`${plural(torrent.seedingDays, 'day', 'days')} seeding`, ratioText(torrent.ratio), torrent.category, torrent.trackerHost].filter(Boolean).join(' · ')}
        </span>
        {problem && (
          <AlertText variant="error" className="mb-3" role="alert">
            {problem}
          </AlertText>
        )}
      </div>
      <span className="text-right whitespace-nowrap tabular-nums">{formatBytes(torrent.sizeBytes)}</span>
      <Button variant="secondary" size="sm" type="button" disabled={busy || confirming} onClick={() => setConfirming(true)} aria-label={`Remove… ${torrent.name}`}>
        Remove…
      </Button>
      {confirming && (
        <div className="col-span-full">
          <ConfirmBlock
            label={`Confirm removal of ${torrent.name}`}
            confirmLabel="Remove from qBittorrent"
            busy={busy}
            onConfirm={() => void remove()}
            onCancel={() => setConfirming(false)}
          >
            <p>{`qBittorrent stops seeding “${torrent.name}” and removes it from its list.`}</p>
            <Checkbox
              label={`Also delete its files (${formatBytes(torrent.sizeBytes)})`}
              hint="Unchecked, nothing is erased from disk. Check it if Radarr and Sonarr import by hard link or copy: the file in your library stays in place."
              checked={deleteFiles}
              onCheckedChange={(checked) => setDeleteFiles(checked)}
            />
            {deleteFiles && <p className={warnText}>Downloaded files will be erased from disk. This cannot be undone.</p>}
          </ConfirmBlock>
        </div>
      )}
    </li>
  );
}

/** How long a torrent seeds, and which categories Allegarr may look at. Saved on their own. */
function Rules({ current, onSaved }: { current: { seedMinDays: number; categories: string[]; auto: boolean; autoDeleteFiles: boolean }; onSaved: () => void }) {
  const [days, setDays] = useState(String(current.seedMinDays));
  const [categories, setCategories] = useState(current.categories.join(', '));
  const [auto, setAuto] = useState(current.auto);
  const [autoDeleteFiles, setAutoDeleteFiles] = useState(current.autoDeleteFiles);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field?: 'days' | 'categories'; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const list = categories
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  const dirty =
    days.trim() !== String(current.seedMinDays) ||
    list.join(',') !== current.categories.join(',') ||
    auto !== current.auto ||
    (auto && autoDeleteFiles) !== current.autoDeleteFiles;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !dirty) return;
    setProblem(null);
    setSaved(false);
    setBusy(true);
    try {
      await api<SettingsView>('/api/settings', {
        method: 'PATCH',
        body: { seedMinDays: Number(days), cleanupCategories: list, cleanupAuto: auto, cleanupAutoDeleteFiles: auto && autoDeleteFiles },
      });
      setSaved(true);
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.field === 'seedMinDays') setProblem({ field: 'days', message: 'Between 1 and 3650 days, no decimals.' });
      else if (e instanceof ApiError && e.field === 'cleanupCategories') setProblem({ field: 'categories', message: 'At most 20 categories, each at most 100 characters.' });
      else setProblem({ message: messageOf(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mb-8 max-w-[720px]" onSubmit={(e) => void submit(e)} noValidate>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
        <Field
          label="Days seeding before suggesting"
          type="number"
          inputMode="numeric"
          min={1}
          max={3650}
          step={1}
          value={days}
          error={problem?.field === 'days' ? problem.message : undefined}
          onChange={(e) => {
            setSaved(false);
            setDays(e.target.value);
          }}
        />
        <Field
          label="qBittorrent categories"
          hint="Comma-separated. Torrents in other categories are never suggested."
          autoComplete="off"
          spellCheck={false}
          value={categories}
          error={problem?.field === 'categories' ? problem.message : undefined}
          onChange={(e) => {
            setSaved(false);
            setCategories(e.target.value);
          }}
        />
      </div>
      <Checkbox
        label="Remove ready torrents automatically"
        hint="Allegarr runs once per hour and removes eligible torrents from this list on its own, one at a time. Never a replacement download in progress. Each removal is logged in the Log."
        checked={auto}
        onCheckedChange={(checked) => {
          setSaved(false);
          setAuto(checked);
        }}
      />
      {auto && (
        <Checkbox
          label="Also delete their files"
          hint="Check only if Radarr and Sonarr import by hard link or copy: the file in your library then stays in place."
          checked={autoDeleteFiles}
          onCheckedChange={(checked) => {
            setSaved(false);
            setAutoDeleteFiles(checked);
          }}
        />
      )}
      {auto && autoDeleteFiles && <p className={warnText}>Downloaded files will be erased from disk without confirmation. This cannot be undone.</p>}
      {problem && !problem.field && (
        <AlertText variant="error" className="mb-3" role="alert">
          {problem.message}
        </AlertText>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" type="submit" disabled={busy || !dirty}>
          Save
        </Button>
        {saved && !dirty && (
          <p className="text-ok" role="status">
            Saved.
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * The torrents that seeded long enough. Allegarr proposes; each removal is one click on one torrent, confirmed. Nothing is
 * removed on its own.
 */
export function Cleanup() {
  const load = useLoad<CleanupResponse>('/api/cleanup');
  const [notice, setNotice] = useState<string | null>(null);
  const listId = useId();
  const { state } = load;

  let body;
  if (state.status === 'loading') {
    body = (
      <p className="text-muted-foreground" role="status">
        Reading qBittorrent…
      </p>
    );
  } else if (state.status === 'error') {
    body = (
      <div className="flex flex-col items-start gap-2">
        <AlertText variant="error" role="alert">
          {state.message}
        </AlertText>
        <Button variant="secondary" type="button" onClick={load.retry}>
          Try again
        </Button>
      </div>
    );
  } else {
    const data = state.data;
    const rules = <Rules key={`${data.seedMinDays}|${data.categories.join(',')}|${data.auto}|${data.autoDeleteFiles}`} current={data} onSaved={load.refresh} />;
    if (data.status === 'unconfigured' || data.status === 'disabled') {
      body = (
        <Empty>
          <EmptyTitle>{data.status === 'disabled' ? 'qBittorrent is disabled' : 'qBittorrent is not connected'}</EmptyTitle>
          <p>
            To see torrents that seeded long enough, <Link to="/reglages">connect qBittorrent in Settings</Link>.
          </p>
        </Empty>
      );
    } else if (data.status === 'error') {
      body = (
        <>
          {rules}
          <div className="flex flex-col items-start gap-2">
            <AlertText variant="error" role="alert">{`qBittorrent did not return its list: ${data.error ?? 'could not read'}.`}</AlertText>
            <Button variant="secondary" type="button" onClick={load.retry}>
              Try again
            </Button>
          </div>
        </>
      );
    } else {
      const total = data.torrents.reduce((sum, t) => sum + t.sizeBytes, 0);
      body = (
        <>
          {rules}
          <Card variant="block" className="max-w-none" aria-labelledby={listId}>
            <BlockHeader>
              <h2 id={listId}>{data.torrents.length === 0 ? 'Nothing to clean up' : `${plural(data.torrents.length, 'torrent', 'torrents')} to clean up, ${formatBytes(total)}`}</h2>
            </BlockHeader>
            {data.torrents.length === 0 ? (
              <Empty>
                <EmptyTitle>No torrent has seeded for {plural(data.seedMinDays, 'day', 'days')} yet</EmptyTitle>
                <p>
                  {data.categories.length === 0
                    ? 'No category is selected: add Radarr and Sonarr categories above.'
                    : `Categories watched: ${data.categories.join(', ')}.`}
                </p>
              </Empty>
            ) : (
              <>
                <CategoryBar torrents={data.torrents} />
                <ul className="m-0 list-none rounded-lg border border-line p-0">
                  {data.torrents.map((t) => (
                    <TorrentRow
                      key={t.hash}
                      torrent={t}
                      onRemoved={(hash, name) => {
                        setNotice(`Removed from qBittorrent: ${name}`);
                        load.setData({ ...data, torrents: data.torrents.filter((x) => x.hash !== hash) });
                      }}
                    />
                  ))}
                </ul>
              </>
            )}
          </Card>
        </>
      );
    }
  }

  return (
    <>
      <PageHeading>Cleanup</PageHeading>
      <p className={pageLead}>
        {state.status === 'ready' && state.data.auto
          ? `Automatic removal enabled: every hour, Allegarr removes torrents from this list on its own${state.data.autoDeleteFiles ? ', with their files' : ', without touching their files'}. You can also remove one yourself.`
          : 'Torrents that seeded long enough, in Radarr and Sonarr categories. Nothing is removed without your click, one torrent at a time, unless you enable automatic removal.'}
      </p>
      {notice && (
        <Alert className="mb-4 max-w-[720px] px-4 py-3" role="status">
          {notice}
        </Alert>
      )}
      {body}
    </>
  );
}