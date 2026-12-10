// The only rejections that say "not an upgrade of the current file", as recorded in docs/probe-results.md.
// Anything else, including an unknown reason, discards the release.
const NOT_AN_UPGRADE_PREFIXES = [
  'Existing file on disk has a equal or higher Custom Format score:',
  'Existing file on disk is of equal or higher preference:',
];

export function isIgnorableRejection(reason: string): boolean {
  return NOT_AN_UPGRADE_PREFIXES.some((prefix) => reason.startsWith(prefix));
}

// The same refusal, at import, on a file already downloaded. The first text is the one recorded in docs/probe-results.md.
const NOT_AN_UPGRADE_IMPORT_PREFIXES = [
  'Not a Custom Format upgrade for existing movie file(s)',
  'Not a Custom Format upgrade for existing episode file(s)',
  'Not an upgrade for existing movie file(s)',
  'Not an upgrade for existing episode file(s)',
];

export function isNotAnUpgradeImportRefusal(message: string): boolean {
  return NOT_AN_UPGRADE_IMPORT_PREFIXES.some((prefix) => message.startsWith(prefix));
}

// Sonarr adds this to a blocked import when a file of the same download was already imported for the episode
// (observed on a real season, with the not-an-upgrade refusal). It never lets an import go on its own: it only
// asks the user, who then chooses to force or to abandon.
const ALREADY_IMPORTED = /^Episode file already imported at /;

export function isAlreadyImportedNotice(message: string): boolean {
  return ALREADY_IMPORTED.test(message);
}

// Radarr and Sonarr refuse a file scored under the minimum of the profile with this text (CustomFormatAllowedbyProfileSpecification).
// The score itself is judged by the replacer, against the announced score and the minimum.
const SCORE_UNDER_MINIMUM = /^Custom Formats .* have score -?\d+ below (?:Movie|Series)'s profile minimum -?\d+$/;

/** The only refusals a received file may carry and still be imported. Anything else, `Sample` included, keeps the file out. */
export function isIgnorableImportRejection(message: string): boolean {
  return isNotAnUpgradeImportRefusal(message) || isAlreadyImportedNotice(message) || SCORE_UNDER_MINIMUM.test(message);
}
