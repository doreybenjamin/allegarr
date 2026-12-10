# Results of the live trial

Date: 2026-11-06. Radarr: the movie Colony (2026), a real replacement. Sonarr: read-only on one season, no download.

delete_fallback_required: false

## Replacement on Radarr

1. `POST /api/v3/release` accepts a release rejected as “not an upgrade” if the `guid` comes from a recent search.
2. The queue goes from `downloading` (status `ok`) to `importPending` (status `warning`, `status: completed`).
3. Radarr does not import by itself. The reason is read in `statusMessages[].messages[]`:
   `Not a Custom Format upgrade for existing movie file(s). New: [4K Light, FRENCH, MULTI] (125) do not improve on Existing: [FRENCH, MULTI] (150)`
4. `GET /api/v3/manualimport?downloadId=` returns the real file, with `customFormats`, `customFormatScore`, `quality` and `rejections` (`type: permanent`).
5. `POST /api/v3/command` with `name: ManualImport`, `importMode: auto` and `files: [{ path, quality, languages, releaseGroup, indexerFlags, downloadId, movieId }]` forces the import despite that rejection. Result: `status: completed`, `result: successful`.
6. The entry leaves the queue. Deleting the old file beforehand is not necessary.

## Two surprises

**A release's score is only a promise.** It comes from its title. Here the title gave 150, and the file received, named differently, scored 125, below the profile minimum (150). The real score is known only after the download, through `manualimport`.

**The old file disappears before the new one is in place.** During the import, Radarr deleted the old file (`movieFileDeleted`, reason `Upgrade`) at 22:12:20, and the new one was recorded only at 22:19:10. During those 7 minutes, `hasFile` was `false`. A failure at that moment would leave the title with no file.

## Useful fields

- Release: `guid`, `indexerId`, `indexer`, `title`, `size`, `customFormatScore`, `quality.quality.name`, `quality.quality.resolution`, `languages`, `protocol`, `seeders`, `ageHours`, `rejections` (list of texts). Sonarr adds `fullSeason`, `seasonNumber`.
- File: `GET moviefile?movieId=` or `episodefile?seriesId=`, with `size`, `customFormatScore`, `customFormats`, `quality`. The score is not in `movie.movieFile`: that field was `null` in the movie list.
- Profile: `upgradeAllowed`, `cutoffFormatScore`, `minFormatScore`.
- Queue: `trackedDownloadState`, `trackedDownloadStatus`, `status`, `statusMessages`, `downloadId`, `sizeleft`.
- Command: `GET command/{id}` with `status` and `result`.

## Rejection reasons

“Not an upgrade” reasons:

- `Existing file on disk has a equal or higher Custom Format score: N`: same quality level.
- `Existing file on disk is of equal or higher preference: <quality> vN`: quality judged lower. This reason lets lower resolutions through, for example 1080p to replace 2160p.

Every other reason seen discards the release: score below the profile minimum, unwanted quality, required or ignored terms, maximum size, not enough seeders, `Unknown Movie`, `Unknown Series`, `Raw Bluray/DVD release`.

A search by movie also returns releases of other titles: 497 results out of 573 for Colony, marked `Unknown Movie`.

## Not verified

- **Sonarr:** the search by season is verified, with `fullSeason`. The download, the queue and the manual import are not: the user limited the trial to Colony. They are assumed identical to Radarr, with `seriesId` and `episodeIds`.
- **Re-download:** the profile allows upgrades, with a threshold of 200, and the file is at 125. Radarr may therefore download a heavier version again. Not observed yet.
- **Failure in the middle of an import:** not provoked.
- **Samples and multi-file releases:** the trial used a single-file release. A release with a `Sample` folder, extras or several files was not observed: neither the exact text of the `Sample` rejection in `manualimport`, nor its presence in the queue messages. Allegarr discards any file carrying a rejection other than “not an upgrade” or “score below the minimum”, and imports only one file per movie (see the spec).
