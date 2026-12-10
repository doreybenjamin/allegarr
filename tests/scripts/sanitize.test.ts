import { describe, expect, it } from 'vitest';
import { sanitize } from '../../scripts/sanitize.js';

describe('sanitize', () => {
  it('removes secrets and private locations recursively', () => {
    const out = JSON.stringify(
      sanitize({
        downloadUrl: 'https://tracker.example/dl/abc?passkey=SECRET1',
        magnetUrl: 'magnet:?xt=urn:btih:SECRET2',
        guid: 'https://tracker.example/t/1?apikey=SECRET3',
        infoUrl: 'https://tracker.example/t/1',
        path: '/mnt/media/movies/Film/film.mkv',
        outputPath: '/data/torrents/film',
        nested: [{ apiKey: 'SECRET4' }],
      }),
    );
    for (const s of ['SECRET1', 'SECRET2', 'SECRET3', 'SECRET4', 'tracker.example', '/mnt/media', '/data/torrents']) {
      expect(out).not.toContain(s);
    }
  });

  it('keeps the fields the selector needs', () => {
    expect(sanitize({ title: 'A.2160p', size: 10, customFormatScore: 200, rejections: ['x'] })).toEqual({
      title: 'A.2160p',
      size: 10,
      customFormatScore: 200,
      rejections: ['x'],
    });
  });

  it('keeps indexerFlags, quality, languages, seeders and indexer', () => {
    const input = {
      indexerFlags: 1,
      indexer: 'Some Indexer',
      seeders: 12,
      quality: { quality: { name: 'WEBDL-2160p' } },
      languages: [{ id: 2, name: 'French' }],
    };
    expect(sanitize(input)).toEqual(input);
  });

  it('replaces any string holding a credential or a URL, whatever the key', () => {
    const out = sanitize({
      a: 'x?passkey=S1',
      b: 'x?apikey=S2',
      c: 'magnet:?xt=S3',
      d: 'see http://host.example/p',
      e: ['HTTPS://host.example'],
    });
    expect(JSON.stringify(out)).not.toMatch(/S1|S2|S3|host\.example/);
  });

  it('maps a guid key whatever its case', () => {
    const out = sanitize({ GUID: 'https://x/y', Guid: 'g-case' }) as Record<string, string>;
    expect(out.GUID).toMatch(/^guid-\d+$/);
    expect(out.Guid).toMatch(/^guid-\d+$/);
  });

  it('maps a guid to a stable placeholder, distinct per guid', () => {
    const a = sanitize({ guid: 'g-one' }) as { guid: string };
    const b = sanitize([{ guid: 'g-two' }, { guid: 'g-one' }]) as { guid: string }[];
    expect(a.guid).toMatch(/^guid-\d+$/);
    expect(b[1]?.guid).toBe(a.guid);
    expect(b[0]?.guid).not.toBe(a.guid);
  });

  it('does not mutate its input', () => {
    const input = { nested: { path: '/p' } };
    sanitize(input);
    expect(input.nested.path).toBe('/p');
  });
});

describe('sanitize paths containing spaces', () => {
  const cases: [string, string][] = [
    ['/downloads/complete/Great Movie (2024)/f.mkv', 'Great|Movie|2024|f.mkv'],
    [String.raw`D:\Media\Films\Great Movie\f.mkv`, 'Media|Films|Great|Movie|f.mkv'],
    [String.raw`C:\Users\John Smith\Downloads\x`, 'Users|John|Smith|Downloads'],
    ['/mnt/user/My Media/Films/x', 'mnt|user|My|Media|Films'],
    [String.raw`D:\Media Library\Films\x`, 'Media|Library|Films'],
  ];

  it.each(cases)('leaves no fragment of %s', (path, fragments) => {
    const out = sanitize(`Import failed for ${path}`) as string;
    expect(out).toBe('Import failed for <path>');
    for (const f of fragments.split('|')) expect(out).not.toContain(f);
  });

  it('stops at the clause end and keeps the text before the path', () => {
    expect(sanitize('No files found are eligible for import in /downloads/My Films/Great Movie. Retrying')).toBe(
      'No files found are eligible for import in <path>. Retrying',
    );
    expect(sanitize(String.raw`Cannot read "D:\My Media\x" now`)).toBe('Cannot read "<path>" now');
    expect(sanitize('Failed at /a b/c, retrying later')).toBe('Failed at <path>, retrying later');
    expect(sanitize('Bad path /a b/c; next')).toBe('Bad path <path>; next');
    expect(sanitize('line one /x y\nline two')).toBe('line one <path>\nline two');
  });

  it('does not fire on x265/HEVC, 1/2, 12:30 or quality names', () => {
    const text = 'Release x265/HEVC part 1/2 at 12:30 is Bluray-2160p, not WEB-DL. Done';
    expect(sanitize(text)).toBe(text);
  });
});

describe('sanitize embedded paths', () => {
  const statusMessages = [
    {
      title: 'Great.Movie.2020.2160p.WEB-DL.x265',
      messages: [
        'No files found are eligible for import in /downloads/complete/Film',
        String.raw`Unable to parse D:\Media\Films\Great Movie\f.mkv, retrying.`,
        String.raw`Cannot read \\nas\share\dl\f.mkv`,
        'Download client qbit.home.lan:8080 is unavailable',
        'Cannot connect to 192.168.1.5:8080.',
        'Failed at /mnt/media/Film/f.mkv.',
      ],
    },
  ];

  it('scrubs paths and private hosts inside free text, keeping the wording', () => {
    const out = JSON.stringify(sanitize({ statusMessages, errorMessage: 'Cannot write /data/torrents/film' }));
    for (const s of [
      '/downloads',
      '/mnt/media',
      '/data/torrents',
      'Media',
      'Films',
      'nas',
      'share',
      'qbit',
      'home.lan',
      '192.168',
      '8080',
    ]) {
      expect(out).not.toContain(s);
    }
    expect(out).toContain('No files found are eligible for import in <path>');
    expect(out).toContain('Download client <path> is unavailable');
  });

  it('redacts originalFilePath, remotePath, localPath and sourcePath by key', () => {
    const out = JSON.stringify(
      sanitize({ originalFilePath: 'a', remotePath: 'b', localPath: 'c', sourcePath: 'd' }),
    );
    expect(out).toBe('{"originalFilePath":"REDACTED","remotePath":"REDACTED","localPath":"REDACTED","sourcePath":"REDACTED"}');
  });

  it('keeps release titles, quality names and normal rejection sentences intact', () => {
    const input = {
      title: 'Great.Movie.2020.2160p.UHD.BluRay.REMUX.HDR.HEVC.x265/AVC-GROUP',
      quality: 'Bluray-2160p',
      other: 'WEB-DL',
      codec: 'x265/HEVC',
      rejections: [
        'Not an upgrade for existing movie file. Existing quality: Bluray-1080p. New quality: WEBDL-2160p',
        'Quality for existing file (Bluray-2160p) is better than new (WEBDL-2160p) 1/2',
        'Custom Format Score 200 is lower than minimum 0, at 12:30',
      ],
    };
    expect(sanitize(input)).toEqual(input);
  });
});
