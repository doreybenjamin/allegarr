// Strips secrets, download URLs and private paths from API responses before
// they are written to disk as fixtures. Allowlist-free on purpose: everything
// else (title, size, scores, rejections...) is kept as the selector needs it.

const REDACTED_KEYS = new Set(
  [
    'downloadUrl',
    'magnetUrl',
    'infoUrl',
    'commentUrl',
    'path',
    'outputPath',
    'rootFolderPath',
    'folder',
    'folderName',
    'relativePath',
    'sourcePath',
    'apiKey',
    'originalFilePath',
    'remotePath',
    'localPath',
  ].map((k) => k.toLowerCase()),
);

const SENSITIVE_STRING = /passkey=|apikey=|magnet:|https?:\/\//i;

// Paths and private hosts embedded in free text (status messages, errors).
// Slashes inside words (x265/HEVC, 1/2) are left alone: a POSIX path must start after
// whitespace or a delimiter.
// Fail closed: once a filesystem path starts (POSIX absolute, drive letter, UNC), everything up to
// the end of the clause is consumed, because folder names may contain spaces. A clause ends at a
// quote, a semicolon, a line break, ", ", "." followed by a space, or the end of the string.
const PATH_PATTERNS = [
  /\\\\[^\s\\"'<>]+[\s\S]*?(?=["'\r\n;]|,\s|\.(?:\s|$)|$)/g, // UNC: \\host\share\dir
  /[A-Za-z]:[\\/][\s\S]*?(?=["'\r\n;]|,\s|\.(?:\s|$)|$)/g, // Windows drive: D:\Media\x
  /\b(?:[a-z0-9-]+\.)+(?:lan|local|home|internal|localdomain)\b(?::\d{1,5})?/gi, // private hostnames
  /\b(?:[a-z0-9-]+\.)+[a-z0-9-]+:\d{2,5}\b/gi, // host:port, IP:port
  /(?<=^|[\s"'(=[])\/[\w.@~-][\s\S]*?(?=["'\r\n;]|,\s|\.(?:\s|$)|$)/g, // POSIX absolute
];
const scrubPaths = (s: string): string => PATH_PATTERNS.reduce((acc, re) => acc.replace(re, '<path>'), s);

// Same guid gives the same placeholder for the whole process, so fixtures stay consistent.
const guids = new Map<string, string>();
const placeholderFor = (guid: unknown): string => {
  const key = String(guid);
  let id = guids.get(key);
  if (id === undefined) {
    id = `guid-${guids.size + 1}`;
    guids.set(key, id);
  }
  return id;
};

export function sanitize(value: unknown): unknown {
  if (typeof value === 'string') return SENSITIVE_STRING.test(value) ? 'REDACTED' : scrubPaths(value);
  if (Array.isArray(value)) return value.map(sanitize);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (key.toLowerCase() === 'guid') out[key] = placeholderFor(v);
      else if (REDACTED_KEYS.has(key.toLowerCase())) out[key] = 'REDACTED';
      else out[key] = sanitize(v);
    }
    return out;
  }
  return value;
}
