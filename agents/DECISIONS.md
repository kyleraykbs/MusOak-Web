# Decisions

## 2026-12-17 A radio is built source by source, and says how it went
- Decision: the page asks each ticked source for its own station, all at once,
  under a notice above the player bar that counts them in ("2/3 sources
  done") with a bar; then mixes them itself (`mixStations`: turns, a song two
  sources found counts once, shuffled). A source that fails is left out with a
  dismissable notice saying so; when every one fails, the source dialog comes
  back saying which failed and why, with those unticked. A source that built
  from the seed's artist because it did not know the song (`providerNotes`
  kind "artist") gets a dismissable notice that stays until the song playing
  gives way. Notices that stay are `dom.notice`.
- Why: Kyle asked for all of it, in those words: progress "above the playbar
  but not at the top of the screen", a dialog to pick another source on
  failure, and the artist fallback said for the duration of the song.
- Reversible: yes

## 2026-12-17 Building a radio asks which sources to mix
- Decision: the track menu's Radio opens a dialog with a checkbox for each
  provider the server says can build a station (`capabilities.radio`), and
  sends the ticked ones as `providers`. Every source is ticked the first time;
  after that the device's last choice, kept as the sources it unticked
  (`state.radioOff`) so a source the server adds later starts ticked. With one
  source or none there is nothing to ask. The server shuffles the station.
- Why: Kyle asked for "a popup with checkboxes (it should remember the
  selections) by default all of them should be enabled".
- Reversible: yes

## 2026-12-16 Songs are levelled through Web Audio, and crossfade
- Decision: an element whose source is this page's own (a blob copy or a
  same-origin URL) is routed through a page-wide audio graph once the
  AudioContext is running (`audio-graph.js`): its own gain carries the song's
  level, up to +12 dB as well as down, into a limiter at -1 dBFS. The fader
  stays on the element's volume. Anything else - no Web Audio, a context no tap
  has started yet, a cross-origin file (musoakd sends no CORS headers, and such
  a file plays as silence through a graph) - plays as before: levelled down
  only. Crossfades: on this page's own queue the song playing is set aside to
  fade out (`_crossOut`) when it is within the device's crossfade (6s by
  default, 0-12s on the account page) of its end and the next song is already
  downloaded, and the next loads on a fresh element that fades in. In a room
  the server starts the next song a room crossfade early (the host's setting,
  6s), and `playRoomTrack` fades the song playing out over what it has left
  when that is within the crossfade plus 2.5s; a skip mid-song stays a cut.
  Fades are equal-power, on the audio clock when routed, stepped otherwise.
- Why: Kyle asked for "volume normalization for every song and nice crossfades
  between songs when we have them pre-downloaded", and chose Web Audio with a
  fallback over levelling down only, crossfades everywhere, and a 6s default.
- Reversible: yes; "Even out loudness" off and crossfade 0 leaves a new
  element unrouted, as before.

## 2026-12-11 The host has an End room button
- Decision: the room header shows "End room" beside Leave to whoever may end
  the room (`leavingEndsRoom`: its owner, or a host with no owner in the room).
  It asks once, calls `POST /api/v1/rooms/{id}/end` (`endRoom`), and lets go of
  the room only after the server agreed.
- Why: Kyle asked that the host have an option to end the room. Leave already
  ended a host's room, but behind a button that says Leave.
- Reversible: yes

## 2026-12-09 A browser that had an account keeps a pass, not the password
- Decision: `ensureServerPassword` reads `GET /api/v1/gate` with
  `Client.gateStatus`, and a `pass` in the answer replaces the session's
  `gate` (`keepGatePass`), so it rides the same header and cookie. Signing in
  asks for a pass as well. The password question has "I have an account",
  which opens sign-in instead; while that is open a refusal does not ask again
  (`gateSignIn`).
- Why: MusOak 2026-12-09 lets an account past the server password for good
  (Kyle, after Lain was asked once their session expired).

## 2026-12-01 A private server's password is asked once and kept per server
- Decision: on boot and on switching servers, `ensureServerPassword` asks
  `GET /api/v1/gate`; a server that wants a password gets the "This server is
  private" dialog, checked with `POST /api/v1/gate` before it closes. The
  password is kept in that server's session (`gate`), sent as
  `X-MusOak-Password` by `Client`, and handed to the web UI's proxy in
  `/ui/session` as the HttpOnly `ms_gate` cookie, which the proxy turns into
  the header for media, images and the socket - only for the backend the
  session is with, like the token. Any refusal with `serverPasswordRequired`
  fires `musoak:server-password`, which forgets the old one and asks again.
  A password refusal never marks a server as refusing guests.
- Why: Kyle wanted a password in front of a public MusOak, asked by a popup
  when the web UI connects to (or switches to) a server that has one.

## 2026-12-01 The offline room test's own fake offline broke reconnecting
- Decision: `test_a_member_keeps_playing_in_a_room_offline_and_resyncs` puts
  the page's real `fetch` back when it goes online, instead of leaving its
  wrapper in place. The wrapper was made in WebDriver's sandbox and called the
  real fetch with the sandbox as `this`, which Firefox refuses ("'fetch' called
  on an object that does not implement interface Window"): every request after
  "reconnecting" failed, the app marked itself offline again, and the room's
  song sat loaded and paused. The app's reconnect was never the fault. The host
  is asked before a Leave that ends the room ("End the room"), and a closed
  room says why.
- Why: Kyle asked why that test failed; it had failed on every run.
- Reversible: yes.

## 2026-12-01 Stars: gold for favourites, blue for rated, painted together
- Decision: `stars.js` decides every star: a favourite (choice "yes", or "auto"
  and rated 4+ - a song starred with no rating counts as "yes") is gold, from
  pale at 4 to deep at 5; rated but not a favourite is blue; unrated is plain.
  Every star element carries `data-star-track` and is repainted on
  "favorites-changed", so no star is left showing an old state (stars had been
  painted once when drawn, and in two different colours - orange in the bar
  and on friends' pages, yellow in lists). The rating dialog has a "Favourite"
  dropdown (Auto (4★ and up) / Yes / No). The Favourites page shows favourites,
  with an "All rated" switch for the rest. On narrow lists the star button
  gives way to a small, non-clickable star after the artist (shown only when
  the song is rated); Rate stays in the song menu. The playlist header's
  buttons sit top right across from the title, or centred above the cover when
  the header is too narrow for them beside it.
- Why: Kyle's requests of 2026-12-01.
- Reversible: yes.

## 2026-12-01 A playlist is shuffled first, keeps the song on, and shuffles into the queue
- Decision: a playlist's (and Favourites') buttons are Shuffle (green) and
  Play side by side, and "Shuffle into queue" (blue) on the line below; the
  plain Queue and "Shuffle Queue" buttons are gone. Shuffle keeps the song on
  playing when it is one of the playlist's (`player.setUpcoming` replaces only
  what follows it) and otherwise plays the shuffled list from its top. Shuffle
  into queue keeps the song on whatever it is and shuffles the waiting songs and
  the list's together, without adding a waiting song twice. Tapping a song in a
  playlist or Favourites with nothing waiting plays the list shuffled from that
  song; with songs waiting it is `playOne` as before. Rooms keep their own
  buttons. Each button's tooltip says exactly what it does.
- Why: Kyle's requests of 2026-12-01.
- Reversible: yes.

## 2026-12-01 Rows consolidate by the list's width; assignments in Manage; rooms hold the card from the join
- Decision: `.list` is a size container. Under 600px rows tighten (number to
  its digits, grip 26px, round buttons 32px, no spacers, the rating value and
  favourites' repeated star hidden), under 500px the length goes, under 380px
  the star button goes (the menu keeps Rate). The song menu offers "Choose a
  different source..." for `checked`/`unverified` songs. Manage has "Song
  assignments" with Edit (the source search, with clips) and Reset. Room modes
  read "Hybrid" / "One room, one speaker" / "Everyone on their own device", and
  each room dropdown has its label above it ("Playback control:", "Room mode:",
  "I am:", "My songs:"). The lock-screen hold starts at the Join tap
  (`player.holdForRoom`, cancelled if the join fails) and lasts until the page
  leaves the room. Clear queue sits on the Queue heading's line. The shell's
  height is the visual viewport's times its scale, so pinch-zoom no longer
  lifts the player bar.
- Why: Kyle's requests and screenshots of 2026-12-01 (crowded phone rows,
  "always" keep the card in rooms "from the second you join", labels, Hybrid,
  Clear queue's empty strip, the bar rising on pinch-zoom).
- Reversible: yes.

## 2026-12-01 In a room the lock screen's card stays until the page leaves the room
- Decision: while `player._room` is set, the silent session hold has no time
  limit (`_holdTimer = -1`) and is not let go by a pause, a load that will not
  play, a stopped element or a song nobody can fetch: `_releaseSessionHold`
  keeps it unless the room's song is actually sounding on the element, and
  `pause()`, `_stopAudio()` and a non-autoplay `_load` start it instead of
  releasing it. `clearRoom()` releases it (force). With nothing on, the card
  shows the room's name ("MusOak room"). Outside rooms nothing changed.
- Why: Kyle saw the card drop in rooms "after long enough" - the hold let go
  after SESSION_HOLD_MAX_MS (2 min) of waiting, and on every room pause - and
  asked that "if in a room it should always keep the musoak card even if paused
  or not playing". He confirmed the card is fine outside rooms.
- Reversible: yes.

## 2026-12-01 Loose matches carry a warning, ask while they play, and imports are gone through at the end
- Decision: a track with `unverified` gets a yellow warning in song lists (and
  the player's own queue, and room rows - answerable there only by whoever
  queued it or the host). The warning opens "Is this the right song?": what was
  asked for, what was found, a clip of it (the whole file in an `<audio
  controls>`, started a third of the way in, the page's player paused - or, in a
  room, muted - while it plays) and yes / "No, find it". Playing such a song
  brings up a small card beside the player with Yes / No / Listen to a clip /
  Later, once per song per visit. The "Find a source" results each get a play
  button for a clip. In a room "no" does not open a search: the song loses its
  source and the room asks the queuer or host, as for any song with none; a
  `track_updated` with `sourceChanged` reloads the song on every page playing
  it. An import's `review` is counted on the card while it runs; when it ends
  with songs left the card stays ("N songs need you", warning colour) and opens
  a review dialog: Find it (with clips), Use it (a suggestion, with a clip),
  Check it (the question above), Leave the rest, Open the playlist. An import
  that ends in front opens the review straight away.
- Why: Kyle's request of 2026-12-01 (looser matching with a warning, a popup
  while playing, a clip to scrub, and the import asking at the end), and that a
  room's flagged song be settled by the person who queued it or the host, for
  everyone.
- Reversible: yes.

## 2026-12-01 A room asks where you are, mutes you beside its speaker, and lets the host kick
- Decision: rooms are created as "Ask each person" (hybrid, default), "One room,
  one speaker" or "Everyone on their own device"; the host can change it in the
  room. A hybrid room asks each non-host "Where are you listening?" once (closing
  the question means "somewhere else"). Each person has "I am" and "My songs"
  dropdowns in the room header. A page whose person is `here` and is not the host
  is muted by the room (`setMuted(true, { remember: false })`, so it is not saved
  as their own choice), only on the change, and unmuted on leaving or saying they
  are elsewhere - and only if the room was what muted it. What a person said is
  remembered with the room and sent again on every join. The host has Kick on
  everybody else; a kicked page says "The host removed you from this room."
- Why: Kyle's speaker/remote/hybrid request (2026-12-01).
- Reversible: yes.

## 2026-12-01 Somebody away is shown, greyed, and the host can drop them
- Decision: a member the server marks `away` (connection dropped with songs
  queued) is listed in Listening as "away", their waiting songs are greyed in
  the room's order (room page and Queue page; the song on is not), and the
  header counts them apart ("1 listening · 1 away"). The host has a Drop button
  on an away member, behind a dialog that says how many queued songs go with
  them. `member_updated` is folded into the member list and touches no queue.
- Why: Kyle asked for dropped-out people's songs to be kept "but gray them out
  and the host should have an option to drop the person with a button". Greyed
  songs still play in their turn - the phone is usually still listening.
- Reversible: yes.

## 2026-11-30 Leaving a room from one of several devices asks which
- Decision: Leave asks the server how many places the member is listening from
  (`listeningPlaces`, the snapshot's `devices`). With more than one it offers
  "Leave on this device" (`leaveRoom({ everywhere: false })`: this page closes
  its socket and gives the player back, the server is not told) or "Leave on
  all devices" (the old leave). A page that hears `member_left` for its own
  member steps out with "You left this room from another device."
- Why: the same account in a room on a phone and a desktop could only leave
  both at once, and the device that had not pressed Leave carried on following
  a room it was no longer in.
- Reversible: yes.

## 2026-11-30 A playlist import is watched by the page, not by its dialog
- Decision: `imports.js` follows each import job (`watchImport`) and anything
  can subscribe. The import dialog has a Background button, and closing it any
  other way while a job runs does the same: the job is marked `background` and
  the card above the queue button (`.import-card`, `importSummary`) shows its
  name and `done / total`. Pressing the card opens `openImportProgress`, which
  brings the jobs back in front. An import that ends behind the page says so
  in a toast (or a banner when it failed). A queued import from a provider
  playlist page starts out in the background.
- Why: the count lived in the dialog that started the import, so a long import
  meant keeping the dialog open or having nothing but a toast at the end.
- Reversible: yes.

## 2026-11-30 A visitor is given a guest account
- Decision: `refreshMe` asks the server for a guest account (`becomeGuest`,
  `POST /auth/guest`) whenever the page has no token, once per server per page
  when the server says no. A guest is signed in as far as every view is
  concerned; `isGuest()` is the one question that tells them apart. The corner
  shows their name over "guest", the Account page offers Create an account and
  Sign in in place of the password and username changes, and the sign-in dialog
  says their things come with them (the server does the carrying, from the
  guest token the request arrives with). Signing out makes the page a guest
  again; a guest has no Sign out.
- Why: without a token a visitor had no playlists, favourites, imports or
  history, and was "web" in a room.
- Reversible: yes.

## 2026-11-30 The app's back button stays inside the app
- Decision: every history entry the app writes carries `depth`, how many of the
  app's own entries are behind it. `goBack()` (the top bar's button) calls
  `history.back()` only while `depth` minus the presses still in flight is above
  zero; past that it replaces the page with Search, and pressing again there
  does nothing. The browser's own back button is left alone.
- Why: the button asked `history.length`, which counts whatever the tab showed
  before it came here, so a few presses too many left the site.
- Reversible: yes.

## 2026-11-30 A song whose file never arrived is not played from the element
- Decision: the player keeps `_stale` (the element still holds the song before
  the one the queue names) from the start of a load until that load's own file
  is handed over. `resume()` on a stale element is a new attempt at the song,
  `seek()` holds its position, and `_retryWanted` starts nothing. When recovery
  runs out (`_giveUp`) the player says so in `state().failed`. In a room the
  follower then reports the item (`POST /rooms/{id}/unplayable`) once, holds,
  and tries again every 30 s; the server moves the room on when every member
  has reported.
- Why: the element keeps the last song's source across a load for the lock
  screen's sake, and after a failed load every "play" - the follower's tick, the
  four-second retry - started that song again under the next one's name (heard
  on a phone), or sat on "that file did not arrive" for the song's whole length.
- Reversible: yes.

## 2026-11-30 The room's rules are set in the room, by its host
- Decision: the room page's header has a select for who controls playback (host
  only; members read it as words), and "Auto-skip low ratings" sits in the
  Playing now panel as the room's setting (`room.autoSkip`), disabled for
  everyone but the host. Both go through `updateSettings` and arrive on other
  pages as `room_updated`. Playing now and Listening sit side by side
  (`.room-top`), stacked on a phone.
- Why: controls were fixed at creation, and auto-skip was a private checkbox
  that decided for the whole room from whichever page had it ticked.
- Reversible: yes.

## 2026-11-30 A room's follower reads the player's intent during a load, and cannot run for ever
- Decision: while the player is loading, `followRoom` takes "playing" from
  `player.wantsPlay()` (the intent) instead of the element, which is stopped and
  still holding the song before. `player.resume()` during a load raises
  `state-changed` only when it changed something. A file that ran out is seeked
  back to the room's position only when it is the room's own item. And
  `requestSync` runs at most `FOLLOW_RERUNS` (3) steps back to back from events
  that landed mid-step; after that the 500 ms ticker has the next one.
- Why: a member who moved to the next song ahead of the room, with that song's
  file not here yet, read as "paused", so the follower asked for a play; the
  play announced itself, the follower heard it and asked again, all in
  microtasks. The page froze at the song change ("this page is slowing down")
  and the download it was waiting for could never land.
- Reversible: yes.

## 2026-11-20 Songs are levelled down to -14 LUFS from the server's measurement
- Decision: the server measures each stored file once (ffmpeg ebur128, on
  download and import, and an hourly backlog pass) and sends it as
  `X-Loudness-LUFS` with the file. `_fetchOffline` keeps it on the copy, and the
  element's volume is the fader's `volumeGain` times `levelGain(lufs)`: down to
  -14 LUFS, never up (an element stops at 1; Web Audio would put every song
  through the graph the phone's background playback depends on), never below a
  quarter. "Even out loudness" on the account page turns it off
  (`state.levelLoudness`). A kept playlist's file played by the service worker
  is not levelled yet.
- Why: songs from different providers are mastered several dB apart, and the
  volume jumped at every change.
- Reversible: yes.

## 2026-11-20 A control reached by keyboard keeps space and the arrows
- Decision: `keyboardControlKey` hands space to a `:focus-visible` button, link,
  checkbox or `role=button` row, and the arrows to a `:focus-visible` slider or
  menu; letters stay the player's everywhere but fields. Clicked rows are
  focusable (`dom.js` `reachable`), and the app ships a manifest so a phone can
  install it.
- Why: with the old rule a keyboard user could not press a button with space;
  `:focus-visible` keeps the mouse case (click the seek, press space) as it was.
- Reversible: yes.

## 2026-11-19 The silent hold is ten seconds long and starts before the song ends
- Decision: the clip behind `player._holdSession()` is `SESSION_HOLD_CLIP_SECONDS`
  (10 s) of silence, looped, instead of a tenth of a second. `_armSessionHold`
  starts it from `timeupdate` once the song on the element has three seconds
  left and another follows; the real element's `playing` releases it as before.
  A hold nobody renews lets go after two minutes. The lock screen's play and
  pause are `resume()` and `pause()` (or the room's own commands), not
  `toggle()`, and `setPositionState` is sent only when the lock screen's own
  clock would be wrong rather than on every `timeupdate`.
- Why: Chromium sorts players by duration. One of five seconds or less is
  "transient": it gets ducking audio focus and no media notification, and a
  session whose only player is transient is not controllable - so the 0.1 s
  loop of 2026-10-27 and 2026-10-31 could not hold the card, whatever it was
  doing. And a player leaves the session when its file ends, before the page
  hears `ended`, so a hold started in the `ended` handler always left one moment
  with nothing in the session: the card going and coming back at every song,
  which Kyle reported on Brave, and playback not surviving past the songs that
  were preloaded. Started before the end, the session never empties.
- Not verified on a device: reasoned from Chromium's media session code and the
  documented five-second rule, and checked only against fake elements. The
  2026-10-27 checklist in TODO.md is still the test.
- Reversible: yes.

## 2026-10-31 The silent session hold loops until the song starts
- Decision: `player._holdSession()` keeps a detached silent element playing in a
  loop across a load, a refused play, or a room follower's gap. `_releaseSessionHold()`
  pauses it when the real element fires `playing`, the listener pauses, or playback
  is stopped. It is not played-and-paused in one task any more.
- Why: a pulse leaves the page with no media player between ticks. Android
  Chrome and Brave can drop the lock-screen card in that gap; the background
  page is then throttled, and the recovery is the uneven tiny playback Kyle
  heard from a locked phone. A continuous silent player keeps the session and
  the page's foreground-audio standing alive until the real file takes over.
- Reversible: yes.

## 2026-10-30 A room member going offline keeps the song it is hearing
- Decision: the offline room tick leaves a non-ended current song alone before
  it looks at the room's order, ownership, or whether any song remains. The
  current item is also treated as part of the room even though the server keeps
  it out of `masterQueue`. Only an ended file or the user's own skip moves on.
- Why: `masterQueue` is the songs *after* the current one, so the old ownership
  check saw the song on as foreign and cleared it the moment the network went
  away; an empty order paused it for the same reason. The user's report was
  exactly that drop.
- Reversible: yes.

## 2026-10-15 The hand-over reads play intent, not the element's paused flag
- Decision: `player._wantsSound()` (`_playingWanted || audio.paused === false`)
  is what `_handOverTo`'s callers pass as "was paused", and the paused branch
  stops the element it leaves.
- Why: `audio.paused` alone is still true between a play press and the element
  actually starting, so a hand-over landing in that window adopted a paused
  element and left the sounding one behind - the bar naming silence.
- Reversible: yes.

## 2026-10-15 The e2e runner adds `./e2e` only when no file is named
- Decision: the flake app passes `./e2e` when no `*.py`/`*::*` argument is
  present, instead of always passing it beside whatever was named.
- Why: `pytest ./e2e e2e/test_rooms.py` collects the whole suite, so the
  README's "one file" invocation ran everything.
- Reversible: yes.

## 2026-10-15 One IndexedDB connection, closed on a version change
- Decision: `offline.js` memoises the `indexedDB.open` promise and clears it on
  `versionchange`/`close`/error.
- Why: a connection per read and write leaked them, and a later schema upgrade
  would have been blocked by whichever was still open.
- Reversible: yes.

## 2026-10-15 A song's transfer has its own deadline (5 minutes)
- Decision: `fetchSongBytes` aborts a kept-song download after
  `DOWNLOAD_TIMEOUT_MS`, alongside the caller's own signal.
- Why: `READY_TIMEOUT_MS` only covered the wait for the server, so a transfer
  that stalled held its slot in the download queue for the session. Five
  minutes, because a song over a slow line is slow rather than stuck.
- Reversible: yes (the constant is one line).

## 2026-10-15 `/ui/config` is fetched with a 5 s deadline
- Decision: `loadConfig` aborts the request after `CONFIG_TIMEOUT_MS` and falls
  back to the stored answer or the defaults.
- Why: the page cannot be laid out without this answer on a first visit, and
  the page itself had already arrived from the same origin, so an answer slower
  than this is a request that is hanging.
- Reversible: yes.

## 2026-10-15 `keepShell` stopped forcing the HTTP cache
- Decision: the shell files are fetched with no `cache` option, so an entry the
  browser still trusts costs nothing and a stale one is revalidated.
- Why: `force-cache` takes a stored entry even when it is stale, which is how
  the shell could hold a module from an older load beside this load's own. It
  had been chosen to stop a second download, and it did - by accepting bytes
  that might not be the ones running.
- Reversible: yes (the e2e `test_caching.py` covers what a reload costs).

## 2026-10-15 A range answer reads the copy only when it has to slice
- Decision: `fromCache` takes the size from the stored `Content-Length`, hands
  the cached response back untouched for a `bytes=0-` request, answers `416`
  without reading, and drops the `clone()` before `blob()`.
- Why: the clone teed the body, holding a second copy of the whole song while
  the answer was handed over. The remaining read for a real seek is linear but
  bounded to one song, which the player's own offline budget already allows.
- Reversible: yes.

## 2026-10-15 A background pass leaves a rendition the store has already failed
- Decision: `prefetch.Media` gains `Failed`, and `pass` skips those variants; a failure is paced like a fetch (the same gap), and the pass reports how many it skipped.
- Why: measured on the live server (the log, over an hour): a pass every ~10 minutes, each running the full retry ladder - three attempts with an exponential wait, then `media download failed` - for renditions already known to be unavailable, several seconds each. That is the box's own load, and it is what a listener's request queues behind. `Ensure` is unchanged: a person who presses play is worth the attempt.
- Reversible: yes (one method on the interface, one check in the pass).

## 2026-10-15 The resolve says which kind of "no source" it means
- Decision: `MatchTrackSource` tracks whether any provider offered a candidate above the threshold, and logs "no provider had a candidate" (with the title) rather than pointing at a duplicate track when none was ever found.
- Why: the hint sent a reader to look for duplicate tracks that were not there. The log is the only place this is visible, so a wrong hint costs more than it saves.
- Reversible: yes.

## 2026-10-15 A song the client cannot play is retried on a growing wait
- Decision: the room's per-item resolve backoff doubles per try, 5 s to 5 min.
- Why: a song whose source the server cannot find was asked for again every five seconds for ever, and each ask is a provider round trip on the server. A few quick tries cover a provider having a bad minute; after that, one ask every five minutes is enough, and the status line stops repeating itself.
- Reversible: yes (one constant and one map).

## 2026-10-15 One position, applied by every source change
- Decision: the song's position is never derived from a comparison of `src`
  strings (`_streamOffsetMs` reads the recorded stream), and every hand-over onto
  a source that carries no `?start=` leaves the position pending on the element
  (`_waitForFile`'s whole-file case sets `_pendingSeek` from the position it
  captured *before* letting the stream go).
- Why: a picked-up song played from the beginning. The position lived in three
  places - the URL's `?start=`, `_pendingSeek`, and `_streamOffsetMs() + clock` -
  and either of the last two could be empty when a source was handed over, with
  nothing left to seek the element. The `src` comparison also read as "no offset
  at all" after a redirect or a proxy resolved the URL differently, which zeroed
  the *saved* position too, so the next pick-up genuinely restored the top.
- Also: the e2e position assertion now reads the element's clock exactly when the
  element holds a whole source. `max(element clock, provider offset)` is what hid
  this: a file playing from the top passed whenever the provider had been asked
  for the position.
- Reversible: yes.

## 2026-10-16 The queue's own download is what plays, and its row is where it shows
- Decision: one download per song. The song being played is an entry in the same
  pipeline as the songs behind it (`player._offline`), at play priority and for
  the rendition the load chose; the load waits for those bytes and hands the
  element the copy in memory, so nothing is streamed from the server beside it.
  The queue's mark on the song's own row is the only place a download is drawn:
  the green diamond once the copy is here, the download arrow filled with yellow
  as the bytes arrive (a sweep when nothing can be counted). The playbar's own
  loader and byte numbers are gone; its subtitle says "downloading…" and no more.
- Why: Kyle asked for downloads to be handled entirely by the side queue,
  including the song playing, with no double download and with the sound starting
  only once the queue's download is done. The bar's own bar had never used the
  counts it was handed (`_setProgress` tracked a fraction nothing drew), and the
  one-pipeline rule deletes the whole mid-song hand-over the second transfer
  existed for: `_swapToOffline`, `_handOverTo`, `_adoptLate`, the spare element,
  `_whenPlayable`, `_loadCopy`, `_moveOntoTarget`, the fade, `_hidden`,
  `_elementUrl` and their constants.
- Cost, named: the first sound now waits for this page's whole transfer of the
  song rather than starting while the server's file is streamed. The bytes are
  the same as before (the playing song was going to get a copy once it was in the
  window) but they no longer arrive during playback. A room is unaffected: its
  next songs are copied while the previous one plays.
- Reversible: yes - the window filter in `_prefetch` and `_awaitCopy`.

## 2026-10-16 The preload count is songs, and one download runs at a time
- Decision: the device setting is `preloadAhead` - how many songs *after* the one
  playing this page fetches ahead of the playhead, 5 by default - and it is the
  window: `prefetchWindow(queue, index, preloadAhead())`, which the copy pipeline
  and the room's warm-ahead both use. Downloads run one at a time, always: the
  shared slot queue is `DOWNLOAD_CONCURRENCY = 1`, the copy pump starts the next
  song only when the one before it is here, and `_prefetch` no longer fires a
  parallel `warm` for each song in the window (a copy fetches the file it needs
  as part of making the copy). The eager/tail split, the 15 s tail pacing and the
  "All songs at a time" option are gone.
- Why: Kyle's rule - "only download 1 song at a time, no multi-download at once" -
  and the option was always meant to be "the number of songs ahead we preload",
  not a concurrency limit (he had read it as the latter and it was the cause of
  the queue's noise). Five transfers at once buy nothing on one line; they put
  the song somebody is waiting on behind four others.
- Also: the ceiling is the deployment's. The web server's config carries
  `preloadMax` (default 15, hard ceiling 50), serves it in `/ui/config`, and the
  account page's number box with step buttons stops there. The server owns it
  because it owns the cost: preloading is bandwidth and disk on the machine that
  serves the queue.
- Supersedes this file's 2026-10-16 note that "the device download selector also
  supports All, while the shared download queue enforces the selected limit".
- Reversible: yes.

## 2026-10-16 The playbar mirrors the song's download as a bar, not as words
- Decision: the third line under the artist is the same thing the queue's mark on
  that song's row draws - `offlineProgress` of the playing track, as a 4 px bar in
  the mark's yellow, filled by the current stage's fraction and sweeping when
  nobody has one. It is shown while the song's copy is `pending` and gone once it
  is here. The `downloading…` / `loading…` text is gone from the bar entirely; the
  only words there are an error ("could not play that file"), in the same place.
  The line hears `download-progress`, so it moves with the transfer.
- Why: Kyle, seeing the queue's mark fill: "just mirror that bar to below the
  artist, fuck the downloading text. mirror that to a bar". One wait, drawn where
  the song is named and where the queue already draws it - and no second
  vocabulary for it.
- Known shape: the fill restarts when the backend's stage changes (download →
  convert), because each stage counts its own work; that is the same rule the
  queue's mark follows.
- Reversible: yes.

## 2026-10-17 Rooms use the shared download-first player pipeline
- Decision: room followers no longer resolve renditions, warm songs, or fetch media in `rooms-state.js`. A room item is handed to the player's normal source-resolution and one-download pipeline; room state only supplies the item identity, clock position, and autoplay decision. Room look-ahead uses `keepOffline` so it shares the same queue and scheduler.
- Why: the previous room-specific resolver and warm path predated the simpler queue-owned download contract. After that migration, rooms could wait on work that no longer corresponded to the file the player actually handed to the audio element.
- Reversible: yes.

## 2026-10-16 Playlist selection preserves the pending queue and default queueing is next
- Decision: clicking a song in a playlist replaces the current/top queue item with that song, skips the current item, and keeps every item that was pending behind it. The standard Queue action inserts immediately after the playing song; Queue last is the explicit append action. Song menus use `Queue` and `Queue last`.
- Why: selecting a song should not silently discard songs already queued, while the common queue action should affect what plays next rather than hiding the song at the end of a long queue.
- Reversible: yes.

## 2026-10-16 Playlist controls use a compact header and visibility field
- Decision: playlist management actions sit at the title row's right edge; visibility is a labeled public/private select below the header row; playback actions remain below it with a padded divider.
- Why: separates playlist administration from playback and makes the default-public state explicit without using a toggle whose label changes meaning.
- Reversible: yes.

## 2026-10-16 The queue's mark fills only on the transfer that is happening
- Decision: `heldBadge` draws the yellow ink on one row: the song nearest the
  playhead whose copy is being fetched (`player.downloading` - in flight, and the
  first of the window's in-flight songs), filled by its own count and sweeping
  when nothing can be counted. The window behind it is chased two at a time, so a
  second transfer runs quietly and its row stays grey. A copy that is queued behind
  another - pending, but not in flight - is a plain grey arrow. A finished copy is
  the green diamond. `_startOffline` announces the moment a fetch starts, so a row
  that becomes the active one does not wait for its first status report to say so.
- Why: Kyle's rule - "only one download icon should do the yellow progress thing
  (the actively downloading one) the rest should just be gray". Every pending row
  sweeping at once is a list of arrows that says nothing about which song is being
  waited on, and six of them animating is noise. The pipeline already knows the
  difference; the mark just had not been asked.
- Reversible: yes (one predicate in `markState`).

## 2026-10-16 The queue drawer opens centred on the playing row
- Decision: a fresh draw of the playbar's drawer (`renderQueue(..., {compact})`)
  scrolls the playing row to the panel's middle with `scrollIntoView({block:
  "center"})`. Rows carry `data-playing="true"` so the row is findable in the DOM.
  Only a fresh draw does it: a repaint - a copy landing, a download reporting -
  never moves the list. The Queue *page* does not do it (it is a page a person is
  already reading; the drawer is what pops up over it).
- Why: a queue of any length opens at the top, and the row worth finding is the
  one that is playing - which, picking a session back up, can be sixteen rows
  down. Centred rather than at the top so the songs on both sides of it are in
  view.
- Reversible: yes.

## 2026-10-16 `tapOnly` returns the prop names `h()` attaches
- Decision: `tapOnly` answers `{onpointerdown, onclick}` instead of
  `{pointerdown, click}`.
- Why: `h()` attaches a listener only for a key that starts with `on`; a bare
  `click` prop was written as an attribute, so the queue row's handler had never
  run - clicking a row did not jump in the queue, and the guard against a scroll
  being read as a tap was guarding nothing. Found while writing the drawer test,
  which needed a row click to move the playing row and got row 8 for row 16
  (the driver kept aiming at rows that never reacted). The unit test now pins the
  names, which is what would have caught it.
- Reversible: yes.

## 2026-10-15 A late source does not reset the element that is playing
- Decision: `_handOverTo` only moves the element in hand onto a new source when
  that source is playable, or when nothing is playing. A source that is not ready
  in time is taken up by `_adoptLate` when it can be played, at the position the
  music has reached by then.
- Why: `FILE_READY_TIMEOUT_MS` is 4 s, and over a network a file does not always
  get there in 4 s. The old fallback reset the element in hand onto it anyway -
  the stream dropped and buffered again, which is the song stopping and loading
  again a remote listener reports - while the stream that was already sounding
  was the better thing to keep.
- Reversible: yes.
- Superseded 2026-10-16: there is no second source to hand over to any more - the
  copy of the song *is* what plays (see the entry above), so nothing adopts a
  source late.

## 2026-10-15 The song on the element is not one of the copies kept in memory
- Decision: `_prefetch`'s window for the page's own copies excludes the track the
  element is on.
- Why: it is already whole (the file the hand-over takes up) or streaming, so its
  copy was a whole song's transfer over the same link the listener is listening
  on, and one more source change when it landed. Over a network that is the
  largest avoidable cost in the start of a song, and the copies exist for the
  songs behind it, which have no file yet.
- Reversible: yes (the window is one filter).
- Also: `keepOffline` gets `offlineWindow()` minus the playing track, and the two
  unit tests that pinned the old sequence were updated to the new one - they
  asserted which songs get copies and in what order, which is the contract that
  changed (their intent, eager then paced, is unchanged).
- Superseded 2026-10-16: the playing track is one of the copies again, at the
  front of the window, because its copy is now what plays (see the entry above).
  The extra transfer is not extra: it is the only transfer, and the sound waits
  for it.

## 2026-10-15 A compressible asset is packed once, and carries `Content-Length`
- Decision: `assetEntry` holds the gzipped bytes, packed on the first request
  that takes gzip; `serveAsset` writes them with `Vary: Accept-Encoding` and the
  length. The page keeps its per-request `gzipWriter`.
- Why: the frontend is nearly a megabyte of JavaScript and every request
  compressed the same bytes again. The length is known once the bytes are
  packed, so the response is not left chunked.
- Reversible: yes.
- Note: one strong ETag still covers both representations (`agents/TODO.md`
  keeps that finding open). Changing it costs a re-download for any client whose
  `Accept-Encoding` changes, which is a worse trade than the theoretical risk.

## 2026-10-15 Playback waits for a stored file, and an unsourced room song asks the listener
- Decision: provider streaming is removed. The player resolves a variant, starts its download, waits for the file, then assigns the stored media URL and applies the in-file seek. If a room cannot resolve a source, the shell opens Find a source with the song prefilled; selecting a result associates it, retries immediately, and the dialogue closes when the room advances.
- Why: the provider stream added an unknown-length, unseekable second path and competed with the download. A stored file is durable and seekable. A room with no source needs a human association rather than a five-second retry loop with no explanation.
- Reversible: no for streaming; yes for the dialogue.

## 2026-10-16 Decimal ratings, explicit room auto-skip, and bounded downloads
- Decision: the favorite star opens a 0.1-step 0.1–5.0 rating slider; a saved rating is shown numerically and as partially filled stars, and a room submits it once when its item starts. Auto-skip is a visible opt-in room checkbox. The device download selector also supports All, while the shared download queue enforces the selected limit.
- Why: binary favorites lost useful preference information, automatic low-rating skips are disruptive unless requested, and displaying a concurrency setting without applying it made the server run more downloads than the user selected. Provider status polling now drives the visible progress label directly.
- Reversible: yes.

## 2026-10-16 Shared async states and artwork loading
- Decision: views use one persistent page container, shared loading blocks, stable artwork tiles with asynchronous decoding and failure fallback, consistent focus outlines, and common panel/row spacing.
- Why: navigation was visually jumpy because the shell was cleared before each view answered, loading states differed by view, and artwork implementations duplicated broken-image and lazy-loading behavior. The change improves cohesion without changing view contracts or backend calls.
- Reversible: yes.

## 2026-10-16 Navigation surfaces are isolated and mobile panels are bottom sheets
- Decision: navigation keeps one shell but gives each route a fresh surface, so late async responses cannot paint into a later page. Mobile dialogs use bottom-sheet geometry and safe-area padding; room positions use shared icons instead of text glyphs.
- Why: persistent view nodes made stale responses and page transitions visually inconsistent, while desktop-centered dialogs and glyph symbols were awkward on phones and dependent on font rendering.
- Reversible: yes.

## 2026-10-16 Sliders are tall rounded rectangles with a tall position bar
- Decision: every range input shares one geometry: a 12px track with a 3px
  corner (a rounded rectangle, not the pill its old 5px/3px made), and a 7x24
  position thumb - a tall rounded rectangle rather than a 14px disc. The thumb
  grows taller (24 to 30) under the pointer, the keyboard's focus ring, and
  while held, never wider, with a 120ms transition that stands down under
  reduced motion. The dimensions are theme variables so the seek, volume, and
  the rating slider cannot drift.
- Why: Kyle, on the seek and volume: "a bit taller, we are going for rounded
  rect vibes not bar with round edges ... for the white position bar it will be
  a vertical bar ... hovering the bar should make the position bar expand/pop
  out a lil bit". Then, on the first pass: "No width growth, I just want a
  taller bar with a tall rounded rectangle for the position ... that when
  hovering over the bar it should grow a lil bit (the position bar)", and after
  the second: "just make the playbar a lil taller keep the position bar at that
  height".
- Follow-up: in Firefox the played part (`::-moz-range-progress`) is rounded
  only at its left end. Its right end meets the position bar, and rounding that
  end too made a short fill near the start of the track collapse into a pill,
  so the corner looked like it changed with the position. The gradient browsers
  already paint a square end there.
- Reversible: yes.

## 2026-10-16 The volume fader follows loudness, not voltage
- Decision: the stored volume is the fader's position; the audio element gets
  position^(5/3). That inverts Stevens' loudness exponent (0.3 on intensity,
  0.6 on amplitude), so equal travel is an equal perceived step: half the bar
  is 0.315 amplitude (-10 dB), not 0.5. Full stays 0 dB and zero is silence.
- Why: Kyle: "Can the volume bar be in lufs or something similar thats
  calibrated for human hearing so the bar feels linear?" LUFS is a program
  loudness measurement, not a gain scale; a bar in LUFS would need every
  track's loudness measured and normalized. This makes the fader linear in
  loudness without changing what is stored per track. The element's own
  `volume` is documented as a linear amplitude, so the curve belongs here.
- Reversible: yes.

## 2026-10-16 A favourites row's trailing controls share one right edge
- Decision: `trackRow` takes an optional trailing control. The favourites list
  passes its rating there, so the single row's grow pushes the time, the +,
  the ⋮ and the rating into one right-aligned column. The outer row that
  wrapped a second row is gone; it made the inner grow content-sized, so the
  controls sat after the title and moved with it, and it doubled the row's
  padding and border.
- Why: Kyle: "These inside of favorites need to be right aligned (the x/y
  count and + and ... length 'x:y' need to be right aligned)."
- Reversible: yes.

## 2026-10-16 An uncounted queue download is a grey arrow, not a sweeping one
- Decision: the queue's mark draws the yellow ink only when the active transfer
  reports a finite fraction - this page's own bytes, or the backend's stage
  count. With no count it stays the grey download arrow; the `.unknown` sweep
  and its keyframes are gone. A row queued behind another is grey as before.
- Why: Kyle: "Until the download bar can show real progress, don't show the
  yellow downloading animation on the side queue cards ... we should keep it as
  a gray downloading icon." The sweep claimed progress nobody had measured.
- Reversible: yes.

## 2026-10-16 The rating is five big stars with an invisible slider over them
- Decision: the rating dialog draws five stars the width of the panel, twice -
  grey underneath, the same stars in yellow on top clipped to value/5 - so the
  yellow ends exactly where the position is. The range input is invisible and
  covers the whole rectangle, so a drag anywhere sets the rating; it stays the
  keyboard- and reader-visible control, and the stage takes the focus ring when
  it has focus. The "x/5.0" line stays under the stars.
- Why: Kyle: "The rating bar should also be yellow ... instead of being a slider
  it should be 5 stars lined up next to each other, then you can slide on a
  giant rectangle that encompasses them all and the position you set will then
  be marked by using yellow on the left side and the slider bg color on the
  right for the stars backgrounds ... big stars too, large enough to span the
  dialogue".
- Reversible: yes.

## 2026-10-16 The importer's tabs move their highlight, and a pasted link moves with the mode
- Decision: the importer's platform and mode buttons toggle `.active` between
  themselves on click (85f7aa7 dropped the line while adding the search
  generation guard, so the highlight stuck on the first tab). A pasted playlist
  link that switches the dialog to "From a link" is put back in the box after
  the tab's own restyle clears it, so the paste is not lost in the move.
- Why: Kyle, on Import a playlist: "clicking spotify or from a link doesn't
  change the highlight. Pasting a link changes the mode but doesn't move the
  paste over."
- Reversible: yes.

## 2026-10-16 A play press during a download waits for the existing copy
- Decision: when the current track is still loading, `resume()` records the play
  intent instead of calling `jumpTo()` and starting a second load. The copy's
  hand-over spends that intent and starts at the load's pending position. A
  loaded paused copy also goes through `_startAudio`, so a pending restored seek
  is applied before play rather than starting at zero and jumping.
- Why: Kyle reported that a restored song sometimes finished downloading but did
  not start after Play. The old path restarted the load when the button was
  pressed during the wait, discarded the restored start position, and moved the
  eventual play outside the press that requested it. The e2e restore path passed
  six runs, so the race needed a state-level guard rather than a timing-only test.
- Reversible: yes.

## 2026-10-16 Favourites sort by rating and filter from a centred star range
- Decision: favourites are sorted highest rating first, preserving server order
  for ties. A centred, panel-wide five-star control sits above the list; its
  invisible range input spans the stars, zero means all ratings, and a higher
  position filters to ratings at least that value. The stars use the same grey
  base/yellow clipped fill as the rating dialog, and the count plus playback
  actions update with the filtered rows.
- Why: Kyle: "Favorites should be sorted so the highest rated is nearest to the
  top and lowest is nearest to the bottom. There should also be a slider at the
  top that allows you to select a star range by dragging on a given zone. We
  should bring over the nice looking stars for that and affix them centered at
  the top of the screen to filter."
- Reversible: yes.

## 2026-10-16 A user seek overrides a late restore seek
- Decision: once the audio element has a duration, `seek()` clears `_pendingSeek`
  before applying the user's position. A restore position may still be waiting
  for metadata; if it remains queued after the user drags, the later metadata
  event can overwrite the visible seek and snap it back.
- Why: Kyle's player could show a seek move, then shortly return to the old
  restored position. The visible sequence was a position bar that moved and
  then jumped back; the stale pending restore was the state that won late.
- Reversible: yes.

## 2026-10-16 Retry playback whose element is stuck before future data
- Decision: the playback watchdog retries not only a paused refusal, but also an
  element that reports playing while its clock is buffering/stalled or its
  readyState is below `HAVE_FUTURE_DATA`. The first `playing` event no longer
  cancels the watchdog while the player still intends to play; a later stalled
  state must be recoverable without a reload. Ended media remains excluded.
- Why: Kyle's player could show the pause state while the position stayed at
  zero across every song and every reload attempt. That is the HTML media
  element's dead/stalled state, not a user pause; `isPlaying()` alone made the
  existing retry watchdog declare it healthy forever.
- Reversible: yes.

## 2026-10-19 The element is never emptied at a track boundary
- Decision: a load stops the song (`audio.pause()`) but never takes its source
  off the element and never calls `load()`. `_stopAudio` remains the only place
  that empties it, and only when there is nothing to play at all. A load that
  will autoplay keeps `_playingWanted` true and keeps the resume retry armed, so
  the media session is never told "paused" during a changeover. Every other path
  that could start the element while a load is in flight is gated (`_retryWanted`
  returns while `_loading`, `resume()` defers to `_resumeWhenReady`, `seek()`
  holds its position, `_handCopyToElement` applies it through `_placePosition`).
  `positionMs`/`measuredDurationMs` read the load's pending position and the
  known length while the element still holds the previous song.
- Why: Chrome tears a page's media session down when the element's source
  changes and playback does not start at once, and while no audio is playing a
  hidden tab is throttled and frozen - which is what killed the lock-screen card
  between songs on Kyle's phone and then left the recovery retry (a 4s
  `setInterval`) unable to run until he unlocked it. Reproduced against the real
  module before the change: `pause, removeAttribute:src, load`,
  `session.playbackState = "paused"` through the whole fetch window.
- Reversible: yes.

## 2026-10-19 The stall watchdog is for a lying clock, not a refused play
- Decision: `_resetStalledAudio` now requires an element that claims to be
  playing (`!audio.paused`), no known block, and no load in flight.
  `_clockRecovering` is cleared by the `playing` event so a later genuine stall is
  still recoverable. `toggle()` reads the press as the intent (`_playingWanted`),
  falling back to the element only for a file that has run out and only when
  nothing is loading.
- Why: a play the browser refused is a paused element with a source at zero and a
  stale clock - exactly the shape the watchdog read as a dead decoder. It threw
  the element away and restarted the track from the top every few seconds, killing
  the media session again each time; that is the "song trying to play" that only
  became real on unlock.
- Reversible: yes.

## 2026-10-22 Starting a station queues it next, it does not replace the queue
- Decision: the row menu's Radio plays the station after the song that is on
  (`player.playNext`) and only starts playback when nothing is playing. The
  playing song is left out of the station so it is never repeated.
- Why: `playTracks(list, 0)` replaced the queue and restarted the seed track
  from zero, cutting the song the listener was hearing. Queued next keeps the
  pending queue behind the station, which is the same place a person puts a
  station they asked for "now".
- Reversible: yes.

## 2026-10-23 Between songs the lock screen shows the app, not the next song
- Decision: while a track is loading with playback wanted, `mediaSession.metadata`
  is a Musoak card (name plus the app icon) and `playbackState` stays "playing";
  the song's own metadata is set once its copy is handed to the element. A load
  nobody is waiting to hear (a restore) keeps the song's card.
- Why: the card dropping at every boundary is the session being lost, and the
  page loses the standing that lets a backgrounded phone start the next file,
  which is what eventually stalls playback. Showing the next song early was the
  other wrong reading - it says "playing" while nothing is audible.
- Reversible: yes.

## 2026-10-23 A song that leaves the queue stops its download
- Decision: `keepOffline` releasing a pending copy, or aborting an in-flight
  fetch, sends `DELETE /api/v1/media/{variantId}/download`. The server's Cancel
  stops the background or play fetch for that variant; it is idempotent, and the
  next play starts a fresh fetch.
- Why: shuffling replaces the queue, and the prefetches for the old order kept
  running on the server, taking provider bandwidth from the songs the listener
  actually chose.
- Reversible: yes.

## 2026-10-23 A shared song is `?track=<id>`, and opening it loads paused
- Decision: the share dialog shows and copies the page's own address with
  `?track=<uuid>`. Boot reads that parameter after the session restore and puts
  the song in the player at zero, paused (`player.loadPaused`); it does not
  start, and it does not navigate anywhere. A missing/unknown id says so in a
  banner.
- Why: the router keeps view state in `history.state`, not the URL, so there was
  nothing to share. A query needs no route from the web server and survives a
  deployment under a subpath; loading paused keeps the "press play" in the
  recipient's hand, matching how a restore behaves.
- Reversible: yes.

## 2026-10-23 Share links exist for albums and artists, with a platform choice
- Decision: the share dialog is shared by track/album/artist. Every kind offers
  "Musoak" first, then each platform its renditions live on, as a dropdown above
  the link field; `?track=`, `?album=`, `?artist=` open the song (paused) or the
  collection's page. A link names exactly one item: other share parameters on
  the current URL are dropped. Friends/room sharing stays on songs; the API has
  no album or artist shares.
- Why: platform URL shapes are stable and derivable from the variant ids the
  API already exposes (`providerTrackId`/`providerAlbumId`/`providerArtistId`),
  so the mapping lives in links.js with its tests rather than in three response
  builders and the OpenAPI document. Dropping the other parameters keeps a song
  shared from its album's page a song link.
- Reversible: yes.

## 2026-10-26 Lists do not wait for their pictures; rooms hold the card
- Decision: `appendProgressively` appends rows in chunks without waiting for
  artwork (it used to wait up to 6s per image), and an artwork slot shows a
  spinner while its picture is on the way (`data-loading` + CSS). A room
  follower's element ending marks a gap (`_betweenSongs`); the media session
  keeps the Musoak card and "playing" until the room's next item loads, and a
  load the member is holding for a playing room does the same.
- Why: on a bad connection the list showed one song per image timeout; and a
  follower's ended element is a session the lock screen reads as over while the
  room takes up to a beat to start the next song.
- Reversible: yes.
## 2026-10-27 Artist pages load albums and songs as a catalogue
- Decision: artist pages show two side-by-side scrollable panels, searchable Albums and Songs. The server starts the catalogue in the background; the page polls progress and refreshes rows as releases land. Singles are represented by one top-of-list `Singles` row using the Musoak icon, and visible sync controls are removed; album reads are server-complete before rendering.
- Why: the provider has no bulk all-songs call, while each album release is one complete read. A background release-by-release catalogue avoids blocking the artist page, and album-level waiting prevents a partial album from looking complete.
- Reversible: yes

## 2026-10-27 A silent second player holds the media session between songs
- Decision: `_holdSession()` plays and pauses a detached `<audio>` carrying a
  generated tenth of a second of 8-bit PCM silence (`silenceWav`), inside one
  task: at each changeover that will play, when a room follower's file ends,
  when a play is refused, and on every retry tick. Silent by content rather than
  by volume, and never appended to the document. The element is made once and
  kept; a browser that cannot make one leaves `_silent = null` and the player
  behaves as before.
- Why: `playbackState = "playing"` is a word, not a player. Chrome destroys a
  page's session when nothing in it is playing, and that session is the lock
  screen's card, the Bluetooth transport, and the standing that lets a
  backgrounded phone start the next file (and keeps the tab from being throttled
  and frozen while it waits). Kyle, after the card still dropped on the phone:
  "can we add that dummy audiostream".
- Reversible: yes.

## 2026-10-27 Covers are asked for at the size they are drawn
- Decision: every cover the app draws names a width in the URL (`?w=`): 64 for
  a 32px song row, 112 for the 48px row and the 52px playbar art, 336 for a
  168px header, 512 for the lock screen's own artwork. The server answers its
  own cached copy. A cover that did not answer is asked for again three times
  over a few seconds before the slot gives up and draws the fallback.
- Why: Kyle: "make the images sent for song cards specifically be a bit smaller",
  and "art shouldn't be downloaded sequentially, if one is stalled allow others
  to download". The library holds 544px provider art next to 4-megapixel phone
  photos and a 2.7 MB GIF; a 32px tile asked for all of it. The retry matters
  because the server answers `not yet` (404, no-store) while it fetches, so a row
  drawn a moment early used to keep the fallback icon forever.
- Reversible: yes.

## 2026-10-27 The singles container wears the app's mark, everywhere
- Decision: the album page draws `icon.png` for a collection whose `kind` is
  `singles`, the same rule its row on the artist page already used; and the
  server stops emitting `artworkUrl` for the container at all.
- Why: Kyle's screenshot of the singles page showed one single's sleeve ("Pink
  Floyd At Pompeii") as the container's cover while the row on the artist page
  showed the app icon. The container has no cover of its own - the one it held
  was inherited when a single's track linked its album - so no client should be
  told it has one.
- Reversible: yes.

## 2026-10-27 An album row plays, shuffles and says when it is not whole
- Decision: the ⋮ on an album row offers Play album, Shuffle album, Queue album
  and Share. Each fetches the album endpoint first - which completes the release
  server-side - so a shuffle from an artist page shuffles the record, not the
  handful of songs an unopened album holds. A row whose album is short of its
  release says `not synced yet · N tracks` (the release's own count), and the
  album page says `not synced yet · N of M tracks`.
- Why: Kyle: "Albums should have a shuffle also if an album hasn't had the whole
  sync/has been opened thing it should say that instead of showing the wrong
  number of tracks or whatever".
- Reversible: yes.

## 2026-10-27 The songs panel loads as it is scrolled, past the first page
- Decision: the artists page watches the end of its songs list with an
  IntersectionObserver rooted at the viewport (600px margin), appending a
  "Loading more songs…" line while more remain; the panel's own `scroll` event
  is kept as the fallback for a browser without observers.
- Why: Kyle: "it only shows 200 songs on artists pages, it should show all of
  them as the user scrolls". The panel's `scroll` listener never fired on a
  phone, where the page scrolls and the panel does not, and a single 200-song
  page was the whole list. Verified in a browser: 200 rows, one scroll to the
  end, 212 rows and the line gone.
- Reversible: yes.

## 2026-10-27 The songs search has two modes, and the server is one of them
- Decision: the artists page's Songs panel has an "All songs" / "Loaded" toggle.
  All songs (the default) asks the server, which matches the title against every
  song of that artist in the library; the input is debounced 250ms so typing is
  not a request per letter. Loaded filters the songs on the page in memory, and
  the remaining pages are fetched one at a time until the artist's whole list is
  here, so the filter's reach grows to all of it. The count says which it is
  (`N of M` server results, `N of M loaded` while the rest is arriving).
- Why: Kyle asked whether the search covers every song or only the loaded ones,
  and for the choice: "if only the loaded ones then make it keep streaming songs
  in until we hit all the songs. OR preferably give me an option between that or
  just having the search hit the server directly". It already hit the server
  (verified: "Moon" found 46 of 230 songs, 23 of them past the first page), so
  the option is the useful half, and the debounce is the part that was actually
  missing.
- Reversible: yes.

## 2026-10-27 A song's copy is the response's blob, and a stuck source recovers

- Decision: `readMedia` returns `response.clone().blob()` and counts progress
  from the original body, instead of building `new Blob(chunks)`; a source the
  element was asked to play and never became loadable is recovered through
  replace-element, re-fetch, then the backend's own URL (blob sources only).
- Why: Gecko 2056444 (Firefox 152-154) hangs a media element given a blob the
  page assembled, and every load that starts mid-song seeks into it. Reproduced
  on this box with a real 12 MB Opus: the page-built blob blocked the page,
  `Response.blob()` played and sought. The staged recovery exists for tabs
  already wedged before the fix and costs nothing on a healthy one.
- Reversible: yes

## 2026-10-28 The song being played owns the one transfer
- Decision: `_preemptOffline(trackId)` runs at the start of `_awaitCopy` - before
  the current song's copy is claimed - and aborts every other in-flight transfer
  (client fetch and the backend's own, through `_abortOffline`), then puts the
  current id first in `_offlineWanted` so the queue's one download mark is its
  own. `_startOffline` refuses to start while any other transfer is in flight,
  making one-at-a-time an invariant of the function rather than of its callers.
- Why: Kyle: "I start playing a playlist or shuffle it, the song card and info on
  the player will be one thing but another older song will be downloading in the
  queue... the queue downloads should ALWAYS follow EXACTLY where the current
  playing song is." The load used to start its own transfer beside the old one:
  the provider pipe split, the song on the bar arrived late, and the one mark in
  the queue named the song nobody was listening to.
- Reversible: yes.

## 2026-10-29 The card is held for the whole of a load, not only at its start
- Decision: `_retryWanted` renews `_holdSession()` while a load is in flight and
  the player means to be playing, then returns without touching the main
  element. The guard that keeps a load from restarting the previous song stays.
- Why: a hold that happens once at the changeover is a card that lasts as long as
  Chrome's grace. A file that takes ten seconds is ten seconds of silence, and
  the retry tick is the only thing awake in it.
- Reversible: yes.

## 2026-10-29 A song reaching its end is a listen, even the last one
- Decision: the element's `ended` handler reports the listen before advancing.
  `_load` still reports on a track change, so a middle song is reported twice;
  the server folds a repeat of the same listen (same track, variant, length and
  start within three seconds), which is what makes the double report harmless.
- Why: a listen was only ever reported by the *next* load, so the last song of a
  queue - the last track of an album, the end of a shuffled playlist - never
  reached the account's history at all. Found by the new scenario test, which
  plays an album to its end and asks the history what was heard.
- Reversible: yes.

## 2026-10-30 Journeys are tested, and two dead controls came out of it
- Decision: six journey files beside `test_scenarios.py`, sharing `journeys.py`:
  queue actions, favourites/ratings/history, playlist editing, room edges,
  account edges. Each asserts what a person perceives (the element's own clock,
  the server's order, the history), never that a list re-rendered.
- Why: Kyle: "We should have tests for all of these common things users do...
  user scenarios, make tests." A seam can be green while the flow is broken, and
  this suite is Firefox-only, which is how a Chromium-only failure got shipped
  once already.
- Found and fixed on the way: the Favourites page's trailing rating star called
  `openFavoriteDialog` without importing it (a silent ReferenceError - the
  control did nothing), and a playlist reorder left every row's "Remove from
  playlist" closure on its pre-drop position, so removing the moved row deleted
  its neighbour. Both are invisible from the outside and neither had a test.
- Reversible: yes.
