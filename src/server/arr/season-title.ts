// The title of a Sonarr season unit is "<series> - Season N". One place builds it and takes it apart.
const SUFFIX = / - (?:Season \d+|Special episodes)$/;

export const seasonTitle = (seriesTitle: string, seasonNumber: number): string =>
  `${seriesTitle} - ${seasonNumber === 0 ? 'Special episodes' : `Season ${seasonNumber}`}`;

export const seriesTitleOf = (title: string): string => title.replace(SUFFIX, '');
