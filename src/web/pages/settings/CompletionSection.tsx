import { useState, type FormEvent } from 'react';
import type { SettingsView, SonderState } from '../../../shared/types.js';
import { TMDB_LANGUAGES } from '../../../shared/tmdb-languages.js';
import { TMDB_REGIONS } from '../../../shared/tmdb-regions.js';
import { api, ApiError } from '../../api.js';
import { Await } from '../../components/Await.js';
import { Checkbox } from '../../components/Checkbox.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { Label } from '@/components/ui/label.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { actions, hint, lead, stateText } from '@/lib/classes.js';

interface Loaded {
  settings: SettingsView;
  state: SonderState;
}

/** The networks Completion follows: each one gets a completion figure and the space it takes. */
export function CompletionSection() {
  const settings = useLoad<SettingsView>('/api/settings');
  const state = useLoad<SonderState>('/api/sonder');
  return (
    <>
      <p className={lead}>
        Choose the networks to follow. The Completion page shows, for each one, how much of its catalogue your library holds and how much space it uses.
      </p>
      <Await load={settings}>
        {(s) => (
          <Await load={state}>{(st) => <Form data={{ settings: s, state: st }} onSaved={settings.setData} />}</Await>
        )}
      </Await>
    </>
  );
}

function Form({ data, onSaved }: { data: Loaded; onSaved: (s: SettingsView) => void }) {
  const { settings, state } = data;
  const [followed, setFollowed] = useState<string[]>(settings.completionNetworks);
  const [seedCopy, setSeedCopy] = useState(settings.completionSeedCopy);
  const [language, setLanguage] = useState(settings.tmdbLanguage);
  const [region, setRegion] = useState(settings.completionRegion);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    followed.length !== settings.completionNetworks.length ||
    followed.some((id) => !settings.completionNetworks.includes(id)) ||
    seedCopy !== settings.completionSeedCopy ||
    language !== settings.tmdbLanguage ||
    region !== settings.completionRegion;

  function toggle(id: string, on: boolean) {
    setFollowed((list) => (on ? [...list, id] : list.filter((x) => x !== id)));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The server keeps the order of the list, which is the order of the cards.
      const ordered = state.networks.map((n) => n.id).filter((id) => followed.includes(id));
      const next = await api<SettingsView>('/api/settings', { method: 'PATCH', body: { completionNetworks: ordered, completionSeedCopy: seedCopy, tmdbLanguage: language, completionRegion: region } });
      onSaved(next);
      setFollowed(next.completionNetworks);
      setSeedCopy(next.completionSeedCopy);
      setLanguage(next.tmdbLanguage);
      setRegion(next.completionRegion);
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex max-w-[52rem] flex-col rounded-lg border border-line bg-panel p-6 max-narrow:p-4" onSubmit={submit} noValidate>
      {state.tmdb !== 'ok' && (
        <p className={hint}>
          {state.tmdb === 'disabled' ? 'TMDB is disabled' : 'TMDB is not connected'}: Completion needs it to know a network’s catalogue. Set it up under Connections.
        </p>
      )}
      <fieldset className="border-0 p-0">
        <legend className="sr-only">Followed networks</legend>
        {state.networks.map((n) => (
          <Checkbox key={n.id} label={n.name} checked={followed.includes(n.id)} onCheckedChange={(on) => toggle(n.id, on)} />
        ))}
      </fieldset>
      <div className="mb-3 flex flex-col gap-1.5">
        <Label htmlFor="completion-region">Country for movie catalogues</Label>
        <NativeSelect
          id="completion-region"
          className="h-10 max-w-sm border-line-strong"
          value={region}
          onChange={(e) => {
            setRegion(e.target.value);
            setSaved(false);
          }}
        >
          {TMDB_REGIONS.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
        <p className={hint}>Each network lists different movies from one country to another. Series are the same everywhere.</p>
      </div>
      <div className="mb-3 flex flex-col gap-1.5">
        <Label htmlFor="tmdb-language">TMDB content language</Label>
        <NativeSelect
          id="tmdb-language"
          className="h-10 max-w-sm border-line-strong"
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value);
            setSaved(false);
          }}
        >
          {TMDB_LANGUAGES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
        <p className={hint}>
          Titles read from TMDB, including the Completion catalogue, use this language on the next request. Titles already in Radarr, Sonarr or Plex stay as they are.
        </p>
      </div>
      <Checkbox label="Count the seeding copy" checked={seedCopy} onCheckedChange={(on) => { setSeedCopy(on); setSaved(false); }} />
      <p className={hint}>While seeding, the torrent keeps its files in addition to the library copy: the estimated space counts both. Uncheck if your downloads use hard links.</p>
      {error && (
        <AlertText role="alert" className="mb-3">
          {error}
        </AlertText>
      )}
      <div className={actions}>
        <Button type="submit" disabled={busy || !dirty}>
          Save
        </Button>
        {saved && (
          <p className={stateText.ok} role="status">
            Saved.
          </p>
        )}
      </div>
    </form>
  );
}