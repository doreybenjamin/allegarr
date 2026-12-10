import { WeightRuler } from './WeightRuler.js';
import { useState, type FormEvent } from 'react';
import type { SettingsView } from '../../../shared/types.js';
import { api, ApiError } from '../../api.js';
import { Await } from '../../components/Await.js';
import { Checkbox } from '../../components/Checkbox.js';
import { Field } from '../../components/Field.js';
import { formatNumber } from '../../format.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { ResetScan } from './ResetScan.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { actions, hint, lead, stateText } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

// The cleanup settings live on the Cleanup page, beside the torrents they act on.
type NumericKey = Exclude<
  keyof SettingsView,
  | 'seasonPacksOnly'
  | 'allowLowerResolution'
  | 'movieByWeight'
  | 'excludedTerms'
  | 'excludedIndexers'
  | 'seedMinDays'
  | 'cleanupCategories'
  | 'cleanupAuto'
  | 'cleanupAutoDeleteFiles'
  | 'libraryWatchPercent'
  | 'libraryRatingMax'
  | 'libraryWatchUserIds'
  | 'completionNetworks'
  | 'completionSeedCopy'
  | 'tmdbLanguage'
  | 'completionRegion'
>;

interface NumberSetting {
  key: NumericKey;
  label: string;
  hint: string;
  // The same limits as the server, which stays the judge.
  min: number;
  max: number;
  step: number;
}

const GAIN: NumberSetting = {
  key: 'minGainGb',
  label: 'Minimum gain (GB)',
  hint: 'A release is only offered if it saves at least this much space.',
  min: 0.5,
  max: 500,
  step: 0.1,
};
const BATCH: NumberSetting = {
  key: 'batchSize',
  label: 'Titles per batch',
  hint: 'Number of titles examined on each nightly pass.',
  min: 1,
  max: 500,
  step: 1,
};
const WINDOW_START: NumberSetting = { key: 'windowStartHour', label: 'Window start (hour)', hint: '', min: 0, max: 23, step: 1 };
const WINDOW_END: NumberSetting = { key: 'windowEndHour', label: 'Window end (hour)', hint: '', min: 0, max: 23, step: 1 };
const PAUSE: NumberSetting = {
  key: 'searchPauseSeconds',
  label: 'Pause between searches (seconds)',
  hint: 'Wait time between two searches sent to Radarr or Sonarr.',
  min: 5,
  max: 3600,
  step: 1,
};
const RESCAN: NumberSetting = {
  key: 'rescanAfterDays',
  label: 'Rescan delay (days)',
  hint: 'An already scanned title is only checked again after this delay.',
  min: 1,
  max: 3650,
  step: 1,
};
const ERRORS: NumberSetting = {
  key: 'maxConsecutiveErrors',
  label: 'Consecutive errors before pause',
  hint: 'After this many errors in a row, the scan pauses on its own.',
  min: 1,
  max: 100,
  step: 1,
};

const SCORE_DROP: NumberSetting = {
  key: 'maxScoreDrop',
  label: 'Allowed score drop',
  hint: 'A release scored lower than the current file is only offered if the gap does not exceed this value. 0: never.',
  min: 0,
  max: 10000,
  step: 1,
};

const weight = (key: NumericKey, label: string): NumberSetting => ({ key, label, hint: '', min: 0.5, max: 200, step: 0.5 });
const W2160_MIN = weight('movie2160MinGbPerHour', '2160p: at least (GB per hour)');
const W2160_MAX = weight('movie2160MaxGbPerHour', '2160p: at most (GB per hour)');
const W1080_MIN = weight('movie1080MinGbPerHour', '1080p: at least (GB per hour)');
const W1080_MAX = weight('movie1080MaxGbPerHour', '1080p: at most (GB per hour)');

const ALL = [GAIN, BATCH, SCORE_DROP, WINDOW_START, WINDOW_END, PAUSE, RESCAN, ERRORS, W2160_MIN, W2160_MAX, W1080_MIN, W1080_MAX];

const rangeHint = (s: NumberSetting) => `Between ${formatNumber(s.min)} and ${formatNumber(s.max)}.`;

type Values = Record<NumericKey, string> & { seasonPacksOnly: boolean; allowLowerResolution: boolean; movieByWeight: boolean; excludedTerms: string; excludedIndexers: string };

/** The terms are typed as one line, separated by commas. */
const parseTerms = (raw: string) => raw.split(',').map((t) => t.trim()).filter((t) => t !== '');
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

const toValues = (s: SettingsView): Values => ({
  minGainGb: String(s.minGainGb),
  batchSize: String(s.batchSize),
  windowStartHour: String(s.windowStartHour),
  windowEndHour: String(s.windowEndHour),
  searchPauseSeconds: String(s.searchPauseSeconds),
  rescanAfterDays: String(s.rescanAfterDays),
  maxConsecutiveErrors: String(s.maxConsecutiveErrors),
  maxScoreDrop: String(s.maxScoreDrop),
  movie2160MinGbPerHour: String(s.movie2160MinGbPerHour),
  movie2160MaxGbPerHour: String(s.movie2160MaxGbPerHour),
  movie1080MinGbPerHour: String(s.movie1080MinGbPerHour),
  movie1080MaxGbPerHour: String(s.movie1080MaxGbPerHour),
  movieByWeight: s.movieByWeight,
  seasonPacksOnly: s.seasonPacksOnly,
  allowLowerResolution: s.allowLowerResolution,
  excludedTerms: s.excludedTerms.join(', '),
  excludedIndexers: s.excludedIndexers.join(', '),
});

const isBlank = (raw: string) => raw.trim() === '';

export function ScanSection() {
  const load = useLoad<SettingsView>('/api/settings');
  return (
    <>
      <Await load={load}>{(current) => <ScanForm current={current} onSaved={load.setData} />}</Await>
      <ResetScan />
    </>
  );
}

function ScanForm({ current, onSaved }: { current: SettingsView; onSaved: (s: SettingsView) => void }) {
  const [values, setValues] = useState(() => toValues(current));
  const [errors, setErrors] = useState<Partial<Record<NumericKey, string>>>({});
  const [termsError, setTermsError] = useState<string | undefined>();
  const [indexersError, setIndexersError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const changed = (s: NumberSetting) => isBlank(values[s.key]) || Number(values[s.key]) !== current[s.key];
  const dirty =
    ALL.some(changed) ||
    values.seasonPacksOnly !== current.seasonPacksOnly ||
    values.allowLowerResolution !== current.allowLowerResolution ||
    values.movieByWeight !== current.movieByWeight ||
    !sameList(parseTerms(values.excludedTerms), current.excludedTerms) ||
    !sameList(parseTerms(values.excludedIndexers), current.excludedIndexers);

  function set(key: NumericKey, raw: string) {
    setValues((v) => ({ ...v, [key]: raw }));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    setSaved(false);

    const blanks = Object.fromEntries(ALL.filter((s) => isBlank(values[s.key])).map((s) => [s.key, 'Enter a value.']));
    if (Object.keys(blanks).length > 0) {
      setErrors(blanks);
      return;
    }
    const patch: Partial<SettingsView> = {};
    for (const s of ALL) if (changed(s)) patch[s.key] = Number(values[s.key]);
    if (values.seasonPacksOnly !== current.seasonPacksOnly) patch.seasonPacksOnly = values.seasonPacksOnly;
    if (values.allowLowerResolution !== current.allowLowerResolution) patch.allowLowerResolution = values.allowLowerResolution;
    if (values.movieByWeight !== current.movieByWeight) patch.movieByWeight = values.movieByWeight;
    const terms = parseTerms(values.excludedTerms);
    if (!sameList(terms, current.excludedTerms)) patch.excludedTerms = terms;
    const indexers = parseTerms(values.excludedIndexers);
    if (!sameList(indexers, current.excludedIndexers)) patch.excludedIndexers = indexers;

    setBusy(true);
    try {
      const next = await api<SettingsView>('/api/settings', { method: 'PATCH', body: patch });
      setErrors({});
      setValues(toValues(next));
      setSaved(true);
      onSaved(next);
    } catch (e) {
      const field = e instanceof ApiError ? ALL.find((s) => s.key === e.field) : undefined;
      if (e instanceof ApiError && e.field === 'excludedTerms') {
        setTermsError('Terms rejected: at most 50, each at most 50 characters, each with a letter or digit.');
      } else if (e instanceof ApiError && e.field === 'excludedIndexers') {
        setIndexersError('Names rejected: at most 50, each at most 100 characters.');
      } else if (field) {
        const sameHours = field.key === 'windowEndHour' && values.windowEndHour === values.windowStartHour;
        setErrors({ [field.key]: sameHours ? 'The end hour must differ from the start hour.' : `Value rejected. ${rangeHint(field)}` });
      } else {
        setFormError(messageOf(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const number = (s: NumberSetting) => (
    <Field
      key={s.key}
      label={s.label}
      type="number"
      inputMode={s.step < 1 ? 'decimal' : 'numeric'}
      min={s.min}
      max={s.max}
      step={s.step}
      hint={s.hint ? `${s.hint} ${rangeHint(s)}` : rangeHint(s)}
      error={errors[s.key]}
      value={values[s.key]}
      onChange={(e) => set(s.key, e.target.value)}
    />
  );

  return (
    <form className="flex max-w-[52rem] flex-col rounded-lg border border-line bg-panel p-6 max-narrow:p-4" onSubmit={submit} noValidate>
      <p className={lead}>The scan runs overnight in batches and does not download or delete anything. A change applies to the next batch.</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
        {number(GAIN)}
        {number(BATCH)}
        {number(SCORE_DROP)}
      </div>
      <fieldset className="mb-1 min-w-0">
        <legend className="mb-1 text-body font-semibold">Scan window</legend>
        <p className={cn(hint, 'mb-3')}>The scan only searches during this range, in server local time.</p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
          {number(WINDOW_START)}
          {number(WINDOW_END)}
        </div>
      </fieldset>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
        {number(PAUSE)}
        {number(RESCAN)}
        {number(ERRORS)}
      </div>
      <Checkbox
        label="Season packs only"
        hint="When disabled, Allegarr searches episode by episode, which is slower."
        checked={values.seasonPacksOnly}
        onCheckedChange={(checked) => {
          setValues((v) => ({ ...v, seasonPacksOnly: checked }));
          setSaved(false);
        }}
      />
      <Checkbox
        label="Allow lower resolution"
        hint="When disabled, a 2160p file is only replaced by 2160p, never by 1080p."
        checked={values.allowLowerResolution}
        onCheckedChange={(checked) => {
          setValues((v) => ({ ...v, allowLowerResolution: checked }));
          setSaved(false);
        }}
      />
      <Checkbox
        label="Movies: choose by weight per hour"
        hint="Instead of the minimum gain, a movie in 1080p or 2160p is only offered if its weight per hour of runtime fits in the range below. It may then weigh more than your current file when it moves up in resolution, or when your file is below the range. Series are unchanged."
        checked={values.movieByWeight}
        onCheckedChange={(checked) => {
          setValues((v) => ({ ...v, movieByWeight: checked }));
          setSaved(false);
        }}
      />
      {values.movieByWeight && (
        <fieldset className="mb-1 min-w-0">
          <legend className="mb-1 text-body font-semibold">Movie weight per hour of runtime</legend>
          <p className={cn(hint, 'mb-3')}>A 2-hour movie between 12 and 20 GB per hour weighs 24 to 40 GB. Other resolutions follow the minimum gain.</p>
          <WeightRuler
            bands={[
              { label: '1080p', min: Number(values.movie1080MinGbPerHour), max: Number(values.movie1080MaxGbPerHour) },
              { label: '2160p', min: Number(values.movie2160MinGbPerHour), max: Number(values.movie2160MaxGbPerHour) },
            ]}
          />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-x-4">
            {number(W2160_MIN)}
            {number(W2160_MAX)}
            {number(W1080_MIN)}
            {number(W1080_MAX)}
          </div>
        </fieldset>
      )}
      <Field
        label="Terms to exclude"
        type="text"
        autoComplete="off"
        spellCheck={false}
        hint='Comma-separated, for example "AD". A release whose name contains one of these whole words is never offered.'
        error={termsError}
        value={values.excludedTerms}
        onChange={(e) => {
          setValues((v) => ({ ...v, excludedTerms: e.target.value }));
          setTermsError(undefined);
          setSaved(false);
        }}
      />
      <Field
        label="Indexers to exclude"
        type="text"
        autoComplete="off"
        spellCheck={false}
        hint='The indexer’s full name as shown on a choice, for example "The Pirate Bay (Prowlarr)". Comma-separated. Its releases are no longer offered: choices already found disappear, and a title that only had that indexer is searched again by the scan.'
        error={indexersError}
        value={values.excludedIndexers}
        onChange={(e) => {
          setValues((v) => ({ ...v, excludedIndexers: e.target.value }));
          setIndexersError(undefined);
          setSaved(false);
        }}
      />
      {formError && (
        <AlertText variant="error" className="mb-3" role="alert">
          {formError}
        </AlertText>
      )}
      <div className={actions}>
        <Button type="submit" disabled={busy || !dirty}>
          Save
        </Button>
        {saved && (
          <p className={stateText.ok} role="status">
            Settings saved. They apply to the next batch.
          </p>
        )}
      </div>
    </form>
  );
}