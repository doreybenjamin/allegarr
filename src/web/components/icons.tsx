import type { ReactNode } from 'react';
import { cn } from '@/lib/utils.js';

// One stroke weight for every icon, decorative only: the label next to each carries the meaning. 16px unless the caller sizes it.
const icon = (paths: ReactNode) => ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
    className={cn('size-4 shrink-0 fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]', className)}
  >
    {paths}
  </svg>
);

export const BrandIcon = icon(<path d="M5 19 12 5l7 14M8.5 14h7" />);

// A gauge: the page answers how much can come back.
export const OverviewIcon = icon(
  <>
    <path d="M3 17a9 9 0 0 1 18 0" />
    <path d="M12 17l4.5-6" />
    <path d="M5 20.5h14" />
  </>,
);

export const ReplacementsIcon = icon(<path d="M4 8h13l-3-3m3 3-3 3M20 16H7l3-3m-3 3 3 3" />);

export const ActivityIcon = icon(<path d="M3 12h4l3-8 4 16 3-8h4" />);

export const SettingsIcon = icon(
  <>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </>,
);

export const LogoutIcon = icon(<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />);

export const WarnIcon = icon(<path d="M12 4 2.5 20h19zM12 10v4m0 3h.01" />);

export const ChevronDownIcon = icon(<path d="m6 9 6 6 6-6" />);

export const ChevronRightIcon = icon(<path d="m9 6 6 6-6 6" />);

export const StarIcon = icon(<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9L3.5 9.7l5.9-.8z" />);

export const PauseIcon = icon(<path d="M9 5v14M15 5v14" />);

export const PlayIcon = icon(<path d="M8 5v14l11-7z" />);

export const ExternalIcon = icon(<path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5" />);

export const RescanIcon = icon(<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5" />);

export const JournalIcon = icon(<path d="M6 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6zM6 3v18M10 8h5M10 12h5M10 16h3" />);

export const StopIcon = icon(<rect x="6" y="6" width="12" height="12" rx="1.5" />);

export const FilmIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
  </>,
);

export const SeriesIcon = icon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M8 21h8M12 18v3" />
  </>,
);

export const GainIcon = icon(<path d="M12 5v14M6 13l6 6 6-6" />);

export const SizeIcon = icon(
  <>
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M4 14h16" />
  </>,
);

export const ScoreIcon = icon(<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />);

/** The current file's score, apart from the hash used on an announced score. */
export const NoteIcon = icon(<path d="m12 3 2.4 5.8 6.3.6-4.8 4.1 1.5 6.2L12 16.4 6.6 19.7l1.5-6.2-4.8-4.1 6.3-.6z" />);

export const IndexerIcon = icon(
  <>
    <ellipse cx="12" cy="6" rx="7" ry="3" />
    <path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" />
  </>,
);

export const QualityIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </>,
);

export const LanguageIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.8 3.8 5.8 3.8 9s-1.3 6.2-3.8 9c-2.5-2.8-3.8-5.8-3.8-9S9.5 5.8 12 3z" />
  </>,
);

export const SeedersIcon = icon(
  <>
    <path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20" />
    <circle cx="9" cy="8" r="3" />
    <path d="M20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4M16 5.1a3 3 0 0 1 0 5.8" />
  </>,
);

export const AgeIcon = icon(
  <>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v5l3 2" />
  </>,
);

export const FileIcon = icon(<path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7zM14 3v4h4" />);

export const CheckIcon = icon(<path d="m5 12 5 5L20 7" />);

// A broom: the page sweeps finished torrents, it is not a bin of files.
export const CleanupIcon = icon(
  <>
    <path d="m16 22-1-4M8 22l1-4" />
    <path d="M19 14a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2h-3a1 1 0 0 1-1-1V4a2 2 0 0 0-4 0v5a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2v1a1 1 0 0 0 1 1" />
    <path d="M19 14H5l-1.97 6.77A1 1 0 0 0 4 22h16a1 1 0 0 0 .97-1.23z" />
  </>,
);

export const LibraryIcon = icon(
  <>
    <path d="M5 4h3v16H5zM11 4h3v16h-3zM17 7h3v13h-3z" />
  </>,
);

export const SearchIcon = icon(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </>,
);

export const FiltersIcon = icon(<path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4" />);

export const CompletionIcon = icon(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 5a7 7 0 0 1 7 7" />
    <path d="M12 2a10 10 0 0 1 10 10" />
    <path d="M5 19l2.5-2.5" />
  </>,
);

export const StorageIcon = icon(
  <>
    <rect x="3" y="5" width="18" height="6" rx="2" />
    <rect x="3" y="13" width="18" height="6" rx="2" />
    <path d="M7 8h.01M7 16h.01" />
  </>,
);
