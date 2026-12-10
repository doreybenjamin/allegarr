/** Languages TMDB accepts as `language` on catalogue reads. Labels are for the English interface. */
export const TMDB_LANGUAGES = [
  { code: 'en-US', label: 'English (United States)' },
  { code: 'fr-FR', label: 'French (France)' },
  { code: 'de-DE', label: 'German (Germany)' },
  { code: 'es-ES', label: 'Spanish (Spain)' },
  { code: 'es-MX', label: 'Spanish (Mexico)' },
  { code: 'it-IT', label: 'Italian (Italy)' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)' },
  { code: 'pt-PT', label: 'Portuguese (Portugal)' },
  { code: 'nl-NL', label: 'Dutch (Netherlands)' },
  { code: 'pl-PL', label: 'Polish (Poland)' },
  { code: 'sv-SE', label: 'Swedish (Sweden)' },
  { code: 'da-DK', label: 'Danish (Denmark)' },
  { code: 'fi-FI', label: 'Finnish (Finland)' },
  { code: 'nb-NO', label: 'Norwegian (Norway)' },
  { code: 'ja-JP', label: 'Japanese (Japan)' },
  { code: 'ko-KR', label: 'Korean (Korea)' },
  { code: 'zh-CN', label: 'Chinese (China)' },
  { code: 'zh-TW', label: 'Chinese (Taiwan)' },
  { code: 'ru-RU', label: 'Russian (Russia)' },
  { code: 'tr-TR', label: 'Turkish (Turkey)' },
  { code: 'ar-SA', label: 'Arabic (Saudi Arabia)' },
  { code: 'hi-IN', label: 'Hindi (India)' },
] as const;

export type TmdbLanguage = (typeof TMDB_LANGUAGES)[number]['code'];

export const DEFAULT_TMDB_LANGUAGE: TmdbLanguage = 'en-US';

export const isTmdbLanguage = (value: string): value is TmdbLanguage => TMDB_LANGUAGES.some((language) => language.code === value);
