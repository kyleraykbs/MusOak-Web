# TODO

## The reliability audit's findings (2026-10-15)

Sniffed for slow or unstable loading. Frontend and this repo's server; the
backend's own three are in the other repo's TODO.

- [x] `web/js/offline.js`: one IndexedDB connection for the page, not one per
      read and write, closed on `versionchange`.
- [x] `web/js/offline.js`: a song's transfer carries its own deadline, so a
      connection that goes quiet frees its slot in the download queue.
- [x] `web/js/app.js`: `/ui/config` is fetched with a deadline, so a proxy that
      never answers cannot leave the first visit blank.
- [x] `web/sw.js`: a range answer reads the copy only when there is something to
      cut out of it - the whole-song range and a window past the end cost
      nothing - and the `clone()` that teed a second copy of the song is gone.
- [x] `web/sw.js`: `keepShell` asks for the shell the ordinary way, so what it
      keeps is what the load ran and never a stale HTTP-cache entry.
- [x] `internal/web/server.go`: the shared dialer has a timeout and the
      transport has `ResponseHeaderTimeout`, so a black-holed backend becomes a
      failure instead of a spin.
- [x] `internal/web/server.go`: a compressible asset is packed once per
      revision and served with its length.

## The download pipeline, centralized (2026-10-16)

One download per song, and its row in the queue is where it shows (see
DECISIONS.md, same date). Left open by it:

- [ ] `web/js/player.js`: `readMedia` has no fraction when the media response
      states no `Content-Length`, so that song's mark sweeps for the whole
      transfer. Everything this backend serves carries a length today.
- [ ] `web/js/player.js`: the mark's fill restarts at the server-stage →
      transfer boundary (`offlineProgress` reports one count at a time). A
      blended count would need the two stages' totals to be comparable, which
      they are not in general (the provider's source and the stored file differ).
- [ ] `web/js/player.js`: `_awaitCopy` bounds its wait at `READY_TIMEOUT_MS`
      (60 s) and reports a failure; the fetch it was waiting on keeps running
      and is dropped by the entry identity check when the retry replaces it.

## Medium and low findings, not yet done

- [ ] `web/js/app.js`: the current view is refetched every 30 s whether the
      notifications payload changed or not.
- [ ] `web/js/views/friend.js`: the listen-along poll is a fixed 2 s with no
      backoff and no stop after repeated failures.
- [ ] `web/js/offline.js`: `syncOne` replaces a variant id without deleting the
      superseded media-cache key.
- [ ] `web/js/app.js`: the `visualViewport` handlers write `style.height` on
      every event rather than once a frame.
- [ ] `web/js/state.js`: the localStorage server/icon maps are never pruned and
      a quota failure is swallowed.
- [ ] `web/sw.js`: the shell cache is keyed by full URL and never pruned.
- [ ] `internal/web/server.go`: one strong ETag is sent for the gzip and the
      identity representation of the same asset.

## Open on the phone, 2026-10-19, updated 2026-11-19

The hold was a 0.1 s clip until 2026-11-19, which Chromium does not count as
playback at all (see DECISIONS); the list below has not been run since it became
ten seconds and pre-armed.

The card can only be watched on a device: Firefox has no media session, and
headless has no notification. The silent player (`_holdSession`) is in, so Kyle
to check on Android Chrome:

- [ ] A queue of songs with the screen off: the card stays through the change,
      and the next song starts by itself.
- [ ] A room changeover with the screen off, where the next file is fetched at
      the advance rather than ahead of it: the card must survive that longer
      wait, which is what the silent player exists for.
- [ ] What the card says during a gap is the app's own name and icon (by
      decision, not by accident); if the notification instead describes the
      silent player - no title, no artwork - the fix is to set the session's
      metadata after the hold as well as before it.

## Room reload journey hangs, 2026-10-30

`test_a_member_reloads_and_lands_back_in_the_room` (written for
`e2e/test_room_extra.py`, then removed) hangs instead of failing: three tests in
that file pass and the fourth never returns, with no `WaitTimeout` raised - so it
is not one of the waits with a deadline. Every wait in it has one (25-30 s), so
the block is a blocking Selenium call, most likely `ui.reload()` on a page with a
room's modal open. Reproduce with `pytest --timeout` (pytest-timeout is not wired
into `nix run .#e2e` yet) or by wrapping each step in a print.

## Feature ideas, 2026-11-20

Not started; ordered by value for the effort.

- [x] Loudness levelling (2026-11-20; still to do: the CLI's mpv, the Discord bot, and kept-playlist files): measure each file once with ffmpeg `loudnorm`/`ebur128`
      at download (server side), store the gain with the media row, and apply it
      on the element. Songs from different providers jump in volume today.
- [ ] Sleep timer on the playbar: stop after N minutes or at the end of this song.
- [ ] Gapless/crossfade between songs that are already in memory (both copies are
      blobs; a second element or Web Audio can overlap the last seconds).
- [ ] Per-member room secret, issued at join and required on commands and the
      socket - the only real fix for guests acting as each other (server, web,
      GTK client and the Discord bot all change).
- [ ] Scrobbling to ListenBrainz/Last.fm from `play_history` (server side, opt-in
      per account).
- [ ] "Made for you" stations from the account's own history (top tracks as radio
      seeds), refreshed daily.
- [ ] Kept playlists sync on Wi-Fi only (`navigator.connection.type` where it
      exists), with a setting.
- [ ] Reactions in rooms (a short emoji burst on the now-playing card) - cheap on
      the existing event bus, and it makes a room feel shared.


## The e2e runner cannot build its own binaries, 2026-11-30

Since the repos moved to `~/Storeboard/Projects/Local/KubeApps/Musoak`,
`nix run .#e2e` fails at setup with "could not build ../musoak with -tags e2e"
and then "no musoak-web to test against", though both build by hand from the dev
shell. Not looked into; `_go_build` in `e2e/servers.py` swallows the build's
output, which is the first thing to change. Until then:

    go build -tags e2e -o /tmp/musoakd-e2e ./cmd/musoakd      # in ../musoak
    go build -o /tmp/musoak-web-e2e ./cmd/musoak-web          # here
    nix run .#e2e -- --musoakd /tmp/musoakd-e2e --musoak-web /tmp/musoak-web-e2e ...

## A member coming back online in a room flaps, 2026-11-30

`e2e/test_room_extra.py::test_a_member_keeps_playing_in_a_room_offline_and_resyncs`
fails, and did at 633892a (before the 2026-11-30 work), so it is older than that:
after the page is put back online the bar alternates between two of the room's
songs and the element restarts at about 1.4 s each time, so the song the room is
on never gets going. Not looked into. The rest of `test_rooms.py`,
`test_room_extra.py`, `test_panels.py` and `test_boot.py` pass.
