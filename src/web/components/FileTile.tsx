import { cn } from '@/lib/utils.js';
import type { Service } from '../../shared/types.js';
import { FilmIcon, SeriesIcon } from './icons.js';

const TINT = {
  radarr: 'bg-[color-mix(in_srgb,var(--kind-film)_13%,transparent)] text-kind-film',
  sonarr: 'bg-[color-mix(in_srgb,var(--kind-series)_14%,transparent)] text-kind-series',
} as const;

/** The tile in front of a title: a film or a series glyph in the hue of its kind. No poster is ever fetched. */
export function FileTile({ service, large = false }: { service: Service; large?: boolean }) {
  const Icon = service === 'radarr' ? FilmIcon : SeriesIcon;
  return (
    <span aria-hidden="true" className={cn('grid flex-none place-items-center rounded-md', large ? 'size-8' : 'size-6', TINT[service])}>
      <Icon className={large ? 'size-[17px]' : 'size-3.5'} />
    </span>
  );
}
