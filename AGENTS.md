# Allegarr domain rules

Allegarr finds lighter Radarr and Sonarr releases and replaces one title per click.

- Never delete a file before the replacement download has finished.
- Do not start a download, a deletion, or a library removal without a user click. The scan only searches.
- Remove a qBittorrent torrent only from Cleanup (one torrent per click), as the old torrent of a freeleech replacement after that title is replaced, or by automatic cleanup when that setting is on. Log every removal. Delete its files only if the user asked.
- A replacement, a forced import, an abandon, or a library removal is one title and one choice. No bulk action. Completion may add the checked titles of one network, one Arr call per title, with no search and no download.
- Remove an Arr title only from Library, or from a Completion title that has nothing downloaded. Log it.
- An unknown rejection reason discards the release. Only a “not an upgrade” rejection is ignored.
- Re-check the release immediately before any download.
- Tests must not call a real Radarr or Sonarr.
- Every route needs a session except sign-in, first setup, and `GET /health`. No switch that disables authentication. State-changing requests check `Origin`.
- Never commit, log, or return an API key. Sanitize fixtures before saving them.
- Render release and indexer names as text, never as HTML.
