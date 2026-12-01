"""Room states a household actually hits: duplicates, a host leaving, a member
whose copy is gone, and a page reloaded in the middle of a listen.

The room's clock is the server's, so each of these is really a question about
whether the *page* keeps following it while something about a member changes.
"""

from __future__ import annotations

import os
import time
import uuid

import pytest

from journeys import press
from test_library import wait_sounding
from conftest import sign_in_ui
from rooms_helpers import (
    api_room,
    current_item,
    in_room_mode,
    item_ids,
    join_room,
    make_member,
    open_scene,
    queue_favourites,
    wait_for,
    wait_playing,
    wait_room_view,

)

pytestmark = [pytest.mark.slow, pytest.mark.browsers]


def _collect_items(backend, room_id, token, seconds=12.0):
    """Every queue entry the room holds over a window, by id.

    The room plays as it goes, so its size is not a number to wait for: an item
    can be heard and gone before the next poll. What a test can say is which
    entries the room ever held.
    """
    seen = {}
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        room = api_room(backend, room_id, token) or {}
        for item in ([current_item(room)] if current_item(room) else []) + list(room.get("masterQueue") or []):
            if item.get("id"):
                seen[item["id"]] = item
        time.sleep(0.2)
    return list(seen.values())


def _sounding_title(ui):
    state = ui.player()
    if not state or state.get("paused") or state.get("ended"):
        return ""
    if (state.get("currentTime") or 0) <= 0.05:
        return ""
    return ui.now_playing()


def test_the_same_song_queued_twice_plays_twice_in_the_room(host, guest, backend, media_factory):
    """Two entries of one song are two turns in the room's order.

    A room keyed by the song rather than by the entry would collapse them: one
    play, one item missing, and the queue shorter than what the members put in.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=1, guest_tracks=1, seconds=8)
    token = scene.host_member.token
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")

    # The guest queues their one song twice.
    queue_favourites(guest, scene.name)
    queue_favourites(guest, scene.name)
    items = _collect_items(backend, scene.room_id, token, seconds=14.0)
    guest_track = scene.guest_member.tracks[0]["trackId"]
    guest_items = [item for item in items if item.get("trackId") == guest_track]
    assert len(guest_items) == 2, f"the room holds {len(guest_items)} entries of the guest's song: {items}"
    assert len({item.get("id") for item in guest_items}) == 2, "both entries share one id"

    for page in (host, guest):
        page.assert_no_errors("a room with the same song queued twice")


def test_the_room_ends_when_its_host_leaves(host, guest, backend, media_factory):
    """The host walks out, and the room ends for everybody in it.

    The host is asked first - leaving ends it for everyone - and the guest's
    page says what happened rather than sitting in a room that is gone.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=1, guest_tracks=1, seconds=8)
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, scene.host_member.token, "the room never started")

    host.click_xpath("//button[contains(@title, 'Leave')]", "the room's Leave")
    host.click_xpath("//*[contains(@class,'dialog')]//button[normalize-space(.)='End the room']", "End the room")

    def gone():
        status, _ = backend.get(f"/api/v1/rooms/{scene.room_id}", token=scene.guest_member.token)
        return status == 404 or None

    wait_for(gone, "the room outlived its host leaving", timeout=20)
    guest.wait(
        lambda: "host ended the room" in (guest.text("body") or "") or None,
        "the guest's page never said the host ended the room",
        timeout=20,
    )
    for page in (host, guest):
        page.assert_no_errors("the host ending a room")

def test_a_member_whose_copy_vanished_does_not_stop_the_room(host, guest, backend, media_factory):
    """One member's file is gone from the server: the room still moves on.

    The room's clock is the server's, not a member's file. A member who cannot
    play their turn must not hold the room; the others keep hearing it and the
    order advances.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=1, guest_tracks=1, seconds=6)
    token = scene.host_member.token
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")

    # The guest's song is queued, and then its file is taken off the server.
    queue_favourites(guest, scene.name)
    room = api_room(backend, scene.room_id, token) or {}
    guest_variant = scene.guest_member.tracks[0]["variantId"]
    path = os.path.join(backend.media_dir, f"{guest_variant}.opus")
    if os.path.exists(path):
        os.remove(path)

    # The room reaches the guest's song and comes out the other side: the queue
    # empties, or the order moves past that entry.
    start_ids = item_ids(room)

    def moved_on():
        current = current_item(api_room(backend, scene.room_id, token) or {})
        return current.get("id") not in start_ids or not current

    wait_for(moved_on, "the room never moved past a member's missing file", timeout=30)
    for page in (host, guest):
        page.assert_no_errors("a member whose song file is gone")

# The fourth journey this file was written for - a member reloading inside the
# room, and landing back at its position - hangs rather than failing: the run
# stopped after three tests with no deadline raised, so it is not one of the
# waits. It is in agents/TODO.md with that observation; a hanging test in the
# suite is worse than no test, so it is not here until it is understood.


def test_a_member_reloads_and_lands_back_in_the_room(host, guest, backend, media_factory):
    """Reload inside a room, answer the rejoin question, land at the position.

    The reload is the person's own: the page comes up blank of state, asks
    whether to go back to the room it remembers, and the click that says yes is
    also the gesture that lets the room's audio start. What must survive is the
    room, the song and the clock - not just the page's own player.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=3, guest_tracks=1, seconds=30)
    token = scene.host_member.token
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")
    guest.wait(lambda: _sounding_title(guest) or None, "the guest never followed the room", timeout=25)

    # Navigation is scheduled rather than run inside `execute_script`: a room
    # page reloading while the room's own dialog is up can leave that command
    # waiting for a load the dialog is holding, and a hanging test proves
    # nothing. This is still a person's `location.reload()`.
    guest.js("setTimeout(() => location.reload(), 0); return true;")
    guest.wait_shell(timeout=25)
    guest.wait(
        lambda: guest.has(".dialog-backdrop") or None,
        "the rejoin question never appeared after the reload",
        timeout=25,
    )
    guest.click_xpath(
        "//*[contains(@class,'dialog')]//button[normalize-space(.)='Join']",
        "the rejoin question's Join",
    )
    in_room_mode(guest, scene.room_id, timeout=25)

    room = api_room(backend, scene.room_id, token)
    current = current_item(room)
    title = current.get("title")
    assert title, f"the room has no song after the reload: {room}"
    wait_sounding(guest, title, 30, timeout=25)

    # Compare the page's clock with the server's reading taken after it settled.
    room = api_room(backend, scene.room_id, token)
    current = current_item(room)
    expected = ((room.get("current") or {}).get("positionMs") or 0) / 1000.0
    got = guest.player().get("currentTime") or 0
    assert abs(got - expected) < 3.0, f"the reloaded page is at {got:.1f}s, the room is at {expected:.1f}s"
    guest.assert_no_errors("reloading inside a room")
    host.assert_no_errors("the room while a member reloads")


def test_a_member_keeps_playing_in_a_room_offline_and_resyncs(host, guest, backend, media_factory):
    """A room member's audio survives `offline`, ignores the room moving on,
    and returns to the host's clock when the network comes back.

    Firefox has no WebDriver "offline mode" hook in this suite. This exercises
    the app's actual offline branch instead: `navigator.onLine` answers false
    and API requests are refused, so `player.online()` takes the local-room
    path; the host stays connected to prove that one absent member neither
    stops the room nor keeps the room's clock from moving.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=3, guest_tracks=1, seconds=30)
    token = scene.host_member.token
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")

    guest.wait(
        lambda: _sounding_title(guest) or None,
        "the guest never started following the room",
        timeout=25,
    )

    def set_online(ui, online):
        # A page-level offline: `navigator.onLine` answers through a getter so
        # a reachability check cannot turn the page back online behind the
        # test's back, and API requests are refused while the flag is set.
        answer = ui.js(
            """
            window.__e2eOffline = !arguments[0];
            if (!window.__e2eRealFetch) window.__e2eRealFetch = window.fetch;
            // Offline, requests are refused; back online, the page's own fetch
            // is put back. A wrapper left in place calls the real fetch with
            // this script's sandbox as `this`, which Firefox refuses ("'fetch'
            // called on an object that does not implement interface Window"):
            // every request after "reconnecting" failed, and the page stayed
            // offline - the test's failure, not the app's.
            window.fetch = window.__e2eOffline
              ? function () { return Promise.reject(new TypeError("offline")); }
              : window.__e2eRealFetch;
            Object.defineProperty(navigator, "onLine", {
              configurable: true,
              get() { return !window.__e2eOffline; },
            });
            window.dispatchEvent(new Event(arguments[0] ? "online" : "offline"));
            return navigator.onLine;
            """,
            online,
        )
        assert answer is online, "the page's online flag did not follow the test"

    set_online(guest, False)
    staying = guest.now_playing()
    before = guest.player()["currentTime"]
    guest.wait_player(
        lambda state: state
        if state
        and not state["paused"]
        and state["currentTime"] > before + 0.8
        and _sounding_title(guest)
        else None,
        "the room member's audio stopped when the page went offline",
        timeout=8,
    )

    # The room moves on. The offline member has not heard it, so its own song
    # must keep running rather than jumping, clearing or pausing. Read the
    # server, not the other member's player: the room's clock is the truth,
    # and a host page that is slow to redraw says nothing about this member.
    status, payload = backend.post(
        f"/api/v1/rooms/{scene.room_id}/skip",
        token=scene.host_member.token,
    )
    assert status == 200, f"the room would not skip: {status} {payload!r}"

    def room_moved():
        current = current_item(api_room(backend, scene.room_id, token))
        title = current.get("title")
        return title if title and title != staying else None

    moved = wait_for(room_moved, "the room's order never moved on", timeout=10)
    guest.wait_player(
        lambda state: state
        if state
        and not state["paused"]
        and guest.now_playing() == staying
        and state["currentTime"] > before + 1.2
        else None,
        "the offline member followed a room change it never heard",
        timeout=10,
    )

    # Back on the network: the room's own item wins and this page catches up.
    set_online(guest, True)
    wait_sounding(guest, moved, 30, timeout=25)
    assert guest.now_playing() == moved, f"the reconnected member is on {guest.now_playing()!r}"
    guest.assert_no_errors("a room member going offline and reconnecting")
    host.assert_no_errors("the room host while a member is offline")
    guest.assert_no_errors("a room member going offline and reconnecting")
    host.assert_no_errors("the room host while a member is offline")


def test_the_host_sets_the_rooms_rules_from_inside_it(host, guest, backend, media_factory):
    """The room's rules are the host's, changed in the room and seen by everyone.

    Who may drive, and whether saved ratings may skip a song, used to be fixed
    when the room was made (the first) or a private checkbox on each page (the
    second). Both are the room's now: the host has the controls, a member sees
    the answer, and the change reaches the member's page as it happens.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=1, guest_tracks=1, seconds=40)
    token = scene.host_member.token
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")
    # Both pages on the room itself.
    for page in (host, guest):
        page.click_tab("Rooms")
        wait_room_view(page, scene.name)
        page.wait(lambda page=page: page.count(".room-top") == 1, f"{page.name} never drew the room")

    # One "Playing now", not two.
    headings = [text for text in host.texts(".section-title") if text.strip().lower() == "playing now"]
    assert len(headings) == 1, f"the room says 'Playing now' {len(headings)} times"

    # The song on the left, the people on the right, on one line.
    boxes = host.js(
        "return [...document.querySelectorAll('.room-top > .card')].map((card) => {"
        " const box = card.getBoundingClientRect();"
        " return { left: box.left, right: box.right, top: box.top, members: card.classList.contains('room-members') }; })"
    )
    assert len(boxes) == 2 and not boxes[0]["members"] and boxes[1]["members"], boxes
    assert boxes[0]["right"] <= boxes[1]["left"] and abs(boxes[0]["top"] - boxes[1]["top"]) < 2, boxes

    # The host has the choice; a member has the answer in words.
    assert host.count(".room-controls-select") == 1
    assert guest.count(".room-controls-select") == 0
    assert "everyone can control playback" in guest.text(".room-header .subtitle")
    toggle = ".room-now-playing .room-policy-toggle input"
    assert guest.js(f"return document.querySelector('{toggle}').disabled") is True
    assert host.js(f"return document.querySelector('{toggle}').disabled") is False

    host.js(
        "const select = document.querySelector('.room-controls-select');"
        "select.value = 'host'; select.dispatchEvent(new Event('change', { bubbles: true })); return true"
    )
    wait_for(lambda: (api_room(backend, scene.room_id, token) or {}).get("controls") == "host",
             "the room never took the host's choice")
    guest.wait(lambda: "the host controls playback" in guest.text(".room-header .subtitle"),
               "the member's page never heard the rule change")
    guest.wait(
        lambda: guest.attr(".room-now-playing .room-card-actions .btn", "aria-disabled") == "true",
        "the member can still press pause in a host-controlled room",
    )

    host.click(toggle)
    wait_for(lambda: (api_room(backend, scene.room_id, token) or {}).get("autoSkip") is True,
             "the room never took auto-skip")
    guest.wait(lambda: guest.js(f"return document.querySelector('{toggle}').checked") is True,
               "the member's page never showed auto-skip on")
    host.screenshot("room-rules")
    guest.screenshot("room-rules")
    for page in (host, guest):
        page.assert_no_errors("changing the room's rules")


def test_a_member_who_drops_out_keeps_their_songs_until_the_host_kicks_them(host, guest, backend, media_factory):
    """A phone lets go of its connection behind the lock screen; its songs stay.

    The room used to take a member out, and what they had queued with them,
    ten seconds after their connection closed. Now somebody with songs queued
    is kept as away: their songs keep their place, greyed, they are simply back
    when the page reconnects, and the host can drop them when they are not
    coming back - which never cuts the song that is on.
    """
    scene = open_scene(host, guest, backend, media_factory, host_tracks=1, guest_tracks=3, seconds=150)
    token = scene.host_member.token
    queue_favourites(guest, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")
    host.click_tab("Rooms")
    wait_room_view(host, scene.name)

    def room():
        return api_room(backend, scene.room_id, token) or {}

    def other():
        """The member who is not the host, as the server has them."""
        now = room()
        return next((entry for entry in now.get("members") or [] if entry.get("id") != now.get("host")), None)

    guest_id = other()["id"]
    on = current_item(room()).get("id")
    assert on, "the room has no song on"
    assert len(room().get("queues", {}).get(guest_id) or []) == 3

    def drop_out():
        # The page goes without saying goodbye, which is all a dropped
        # connection is to the server.
        guest.js("setTimeout(() => { location.href = 'about:blank'; }, 0); return true;")
        wait_for(lambda: (other() or {}).get("away"), "the member who dropped out was never marked away", timeout=30)

    drop_out()
    now = room()
    assert len(now["queues"].get(guest_id) or []) == 3, f"their songs went with their connection: {now['queues']}"
    assert current_item(now).get("id") == on, "the song that was on was cut when its owner dropped out"

    # The host's page says who is away, greys what they queued, and offers Drop.
    away_member = ".room-members .row.away"
    away_songs = ".room-queue .queue-panel[data-panel='room'] .row.away"
    host.wait(lambda: host.count(away_member) == 1 or None, "the host's page never showed the member as away")
    assert "away" in host.text(f"{away_member} .subtitle")
    host.wait(lambda: host.count(away_songs) == 2 or None,
              f"the away member's two waiting songs are not greyed: {host.count(away_songs)}")
    assert host.count(".room-queue .queue-panel[data-panel='room'] .row.now.away") == 0, "the song on is greyed"
    assert host.count(f"{away_member} button[data-action='kick-member']") == 1
    host.screenshot("away-member")

    # Back again: nothing was lost, and nothing is grey.
    guest.goto("/")
    guest.wait(lambda: guest.has(".dialog-backdrop") or None, "the rejoin question never appeared", timeout=25)
    guest.click_xpath("//*[contains(@class,'dialog')]//button[normalize-space(.)='Join']", "the rejoin question's Join")
    in_room_mode(guest, scene.room_id, timeout=25)
    wait_for(lambda: other() and not other().get("away"), "the member who came back is still marked away")
    assert len(room()["queues"].get(guest_id) or []) == 3, "coming back lost the queue"
    host.wait(lambda: host.count(away_member) == 0 and host.count(away_songs) == 0 or None,
              "the host's page still shows the member as away")
    # The host can kick anybody but themselves, here or away.
    assert host.count("button[data-action='kick-member']") == 1

    # Gone again, and this time the host says they are not coming back.
    drop_out()
    host.wait(lambda: host.count(f"{away_member} button[data-action='kick-member']") == 1 or None,
              "the host was never offered Kick")
    host.click(f"{away_member} button[data-action='kick-member']")
    host.wait_xpath("//*[contains(@class,'dialog')]//*[contains(., '2 songs they queued')]",
                    "dropping somebody never said what goes with them")
    host.screenshot("drop-dialog")
    host.click_xpath("//*[contains(@class,'dialog')]//button[starts-with(normalize-space(.), 'Kick ')]", "Kick")
    wait_for(lambda: room() and other() is None, "the dropped member is still in the room")
    now = room()
    assert not now.get("masterQueue"), f"the dropped member's songs are still to come: {now.get('masterQueue')}"
    assert current_item(now).get("id") == on, "dropping its owner cut the song that was on"
    host.wait(lambda: host.count(".room-members .row") == 1 or None, "the host's page still lists the dropped member")
    host.wait(lambda: _sounding_title(host) or None, "the host stopped hearing the song that was on", timeout=20)
    host.assert_no_errors("a member dropping out and being dropped")


def _open_room(ui, name, mode):
    """Create a room of a chosen kind, from the form a person uses."""
    ui.goto("/")
    ui.click_tab("Rooms")
    ui.type("input[placeholder='New room name']", name)
    ui.js(
        "const select = document.querySelector('#room-mode'); select.value = arguments[0];"
        "select.dispatchEvent(new Event('change', { bubbles: true })); return select.value",
        mode,
    )
    ui.click_text("Create", css="button")
    room_id = ui.wait(
        lambda: ((ui.storage() or {}).get("room") or {}).get("roomId") or "",
        f"creating {name!r} never left a room in this session",
    )
    wait_room_view(ui, name)
    return room_id


def _muted(ui):
    return bool((ui.player() or {}).get("muted"))


def test_a_room_with_one_speaker_keeps_everyone_elses_device_quiet(host, guest, backend, media_factory):
    """One room, one speaker: the host's device plays, a member's is muted.

    The kind of room is chosen where it is made and can be changed inside it.
    A member can say they are somewhere else after all, which gives them their
    sound back; a hybrid room asks instead of deciding; and the host can take
    anybody out, which the one taken out is told.
    """
    host_member = make_member(backend, media_factory, prefix="host", tracks=1, seconds=120)
    guest_member = make_member(backend, media_factory, prefix="guest", tracks=1, seconds=120)
    sign_in_ui(host, host_member)
    sign_in_ui(guest, guest_member)
    token = host_member.token
    name = f"room-{uuid.uuid4().hex[:6]}"
    room_id = _open_room(host, name, "speaker")

    def member(which):
        room = api_room(backend, room_id, token) or {}
        for entry in room.get("members") or []:
            if (entry.get("id") == room.get("host")) == (which == "host"):
                return entry
        return {}

    assert (api_room(backend, room_id, token) or {}).get("mode") == "speaker"
    # A speaker room does not ask: everybody who joins is with the speaker.
    join_room(guest, name, place=None)
    wait_for(lambda: member("guest").get("place") == "here", f"the member is not with the speaker: {member('guest')}")
    assert member("guest").get("keep") == "leave"
    assert not guest.has("#place-remote"), "a speaker room asked where the member is"
    in_room_mode(guest, room_id)
    in_room_mode(host, room_id)
    queue_favourites(host, name)
    wait_playing(host, backend, room_id, token, "the room never started")
    guest.wait(lambda: _muted(guest) or None, "the member's device was not muted beside the speaker", timeout=25)
    assert not _muted(host), "the host's device is the speaker, and was muted"
    guest.click_tab("Rooms")
    wait_room_view(guest, name)
    assert guest.js("return document.querySelector('.room-place-select').value") == "here"
    assert guest.js("return document.querySelector('.room-keep-select').value") == "leave"
    assert host.count(".room-place-select") == 0, "the host was asked where they are"
    guest.screenshot("speaker-room-member")

    # Somewhere else after all: the room plays here, and the songs wait less.
    guest.js(
        "const select = document.querySelector('.room-place-select'); select.value = 'remote';"
        "select.dispatchEvent(new Event('change', { bubbles: true })); return true"
    )
    wait_for(lambda: member("guest").get("place") == "remote" and member("guest").get("keep") == "brief",
             f"saying 'somewhere else' never reached the room: {member('guest')}")
    guest.wait(lambda: not _muted(guest) or None, "the member's device stayed muted after they said they were elsewhere")

    # And what to do with their songs is theirs to say on its own.
    guest.js(
        "const select = document.querySelector('.room-keep-select'); select.value = 'always';"
        "select.dispatchEvent(new Event('change', { bubbles: true })); return true"
    )
    wait_for(lambda: member("guest").get("keep") == "always", f"the songs setting never reached the room: {member('guest')}")
    assert member("guest").get("place") == "remote"

    # The host makes it a room that asks. Nobody already in it is moved.
    host.click_tab("Rooms")
    wait_room_view(host, name)
    host.js(
        "const select = document.querySelector('.room-mode-select'); select.value = 'hybrid';"
        "select.dispatchEvent(new Event('change', { bubbles: true })); return true"
    )
    wait_for(lambda: (api_room(backend, room_id, token) or {}).get("mode") == "hybrid", "the mode never changed")
    assert member("guest").get("place") == "remote"

    # The host can kick somebody who is here; they are told, and can come back.
    host.click(".room-members button[data-action='kick-member']")
    host.click_xpath("//*[contains(@class,'dialog')]//button[starts-with(normalize-space(.), 'Kick ')]", "Kick")
    wait_for(lambda: not member("guest"), "the kicked member is still in the room")
    guest.wait(lambda: "host removed you" in (guest.text("body") or "") or None,
               "the kicked member's page never said what happened", timeout=20)
    guest.wait(lambda: not _muted(guest) or None, "a member out of the room is still muted")

    # Coming back to what is now a hybrid room: it asks, and the answer mutes.
    join_room(guest, name, place=None)
    guest.wait(lambda: guest.has("#place-here") or None, "the hybrid room never asked where the member is")
    guest.screenshot("where-are-you")
    # Until they say, the page stays quiet: they may be beside the speaker.
    guest.wait(lambda: _muted(guest) or None, "the member was not kept quiet while the room asked where they are")
    guest.click("#place-here")
    wait_for(lambda: member("guest").get("place") == "here" and member("guest").get("keep") == "leave",
             f"the answer never reached the room: {member('guest')}")
    guest.wait(lambda: _muted(guest) or None, "answering 'with the speaker' did not mute the device")
    for page in (host, guest):
        page.assert_no_errors("a room with one speaker")


def test_a_rooms_shuffle_keeps_the_song_on_and_shuffle_into_queue_mixes(host, guest, backend, media_factory):
    """In a room the playlist buttons are for your room queue: Shuffle puts the
    list, shuffled, in place of what you had waiting - never touching the song
    that is on - and Shuffle into queue mixes the list into what you had."""
    scene = open_scene(host, guest, backend, media_factory, host_tracks=4, guest_tracks=1, seconds=60)
    token = scene.host_member.token
    member_id = host.member_id() or ""
    queue_favourites(host, scene.name)
    wait_playing(host, backend, scene.room_id, token, "the room never started")

    def mine():
        room = api_room(backend, scene.room_id, token) or {}
        host_id = room.get("host")
        return room, [item.get("title") for item in (room.get("queues") or {}).get(host_id) or []]

    room, before = mine()
    on = current_item(room).get("title")
    assert on and len(before) == 4, f"the host's queue = {before}"

    host.click_tab("Favourites")
    host.click("button[data-action='shuffle-all']")

    def shuffled():
        room, titles = mine()
        if current_item(room).get("title") != on:
            raise AssertionError(f"Shuffle changed the song on: {current_item(room).get('title')!r}, was {on!r}")
        waiting = [title for title in titles if title != on]
        return waiting if len(waiting) == 3 and on not in waiting else None

    waiting = wait_for(shuffled, "Shuffle never put the shuffled list in place", timeout=15)
    assert sorted(waiting) == sorted(title for title in before if title != on), waiting

    # Shuffle into queue: nothing new to add, and still the song on stays.
    host.click("button[data-action='shuffle-into-queue']")
    time.sleep(2)
    room, titles = mine()
    assert current_item(room).get("title") == on, "Shuffle into queue changed the song on"
    assert sorted(t for t in titles if t != on) == sorted(waiting), f"Shuffle into queue added a song twice: {titles}"
    host.assert_no_errors("a room's shuffle buttons")
