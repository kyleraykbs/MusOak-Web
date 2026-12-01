"""Songs matched only loosely, and the songs an import could not settle.

A loose match plays with a warning until somebody says whether it is right:
the row carries the warning, the song asks while it plays, and a clip of it
can be listened to from the warning. An import that could not settle songs
leaves them on the card by the queue button for somebody to go through.

The server's matching has its own suite; here a song is made a loose match by
writing the mark the matcher would have written, and an import's answers come
from the page, as the card's own test does.
"""

from __future__ import annotations

import os
import sqlite3

import pytest

from conftest import DIALOG, sign_in_ui
from rooms_helpers import make_member, wait_for

pytestmark = [pytest.mark.browsers]


def _mark_loose(backend, track_id, variant_id):
    """What the matcher writes when it attaches a rendition loosely."""
    path = os.path.join(backend.storage_dir, "musoak.db")
    with sqlite3.connect(path, timeout=10) as db:
        db.execute("UPDATE tracks SET unverified_variant = ? WHERE id = ?", (variant_id, track_id))


def _track(backend, token, track_id):
    status, track = backend.get(f"/api/v1/tracks/{track_id}", token=token)
    assert status == 200, f"the track answered {status}: {track!r}"
    return track


@pytest.mark.slow
def test_a_loosely_matched_song_is_checked_where_it_is_listed_and_while_it_plays(ui, backend, media_factory):
    member = make_member(backend, media_factory, prefix="loose", tracks=2, seconds=40)
    first, second = member.tracks
    _mark_loose(backend, first["trackId"], first["variantId"])
    _mark_loose(backend, second["trackId"], second["variantId"])
    assert _track(backend, member.token, first["trackId"]).get("unverified") is True
    sign_in_ui(ui, member)

    ui.click_tab("Favourites")
    marks = ".row .unverified-mark"
    ui.wait(lambda: ui.count(marks) == 2 or None, "the loosely matched songs carry no warning")
    ui.screenshot("loose-rows")

    # Playing one asks, beside the player, whether it is the right song.
    first_row = f"//div[contains(@class,'row')][.//div[contains(@class,'title')][normalize-space(.)={first['track']['title']!r}]]"
    ui.click_xpath(first_row + "//div[contains(@class,'title')]", "the first song")
    ui.wait(lambda: ui.has(".match-prompt") or None, "playing a loose match never asked about it", timeout=25)
    assert first["track"]["title"] in ui.text(".match-prompt")
    ui.screenshot("match-prompt")
    ui.click(".match-prompt button[data-action='match-yes']")
    ui.wait(lambda: not ui.has(".match-prompt") or None, "the question stayed up after it was answered")
    wait_for(lambda: _track(backend, member.token, first["trackId"]).get("unverified") is not True,
             "saying yes never reached the server")

    # The other one is checked from its warning: a clip of what was matched,
    # and no takes that source away and opens the search.
    ui.click_tab("Favourites")
    second_row = f"//div[contains(@class,'row')][.//div[contains(@class,'title')][normalize-space(.)={second['track']['title']!r}]]"
    ui.click_xpath(second_row + "//button[@data-action='verify']", "the second song's warning")
    ui.wait_xpath(f"{DIALOG}//*[contains(., 'Is this the right song?')]", "the warning never opened the question")
    ui.wait(lambda: ui.js("const a = document.querySelector('.dialog .clip-audio'); return Boolean(a && a.src)") or None,
            "the question never offered a clip of the match", timeout=20)
    ui.screenshot("verify-dialog")
    ui.click(".dialog button[data-action='verify-no']")
    ui.wait_xpath(f"{DIALOG}//*[contains(., 'Find a source')]", "saying no never opened the search")
    wait_for(lambda: _track(backend, member.token, second["trackId"]).get("unverified") is not True,
             "saying no never reached the server")
    status, sources = backend.get(f"/api/v1/tracks/{second['trackId']}/sources", token=member.token)
    assert status == 200 and not (sources or {}).get("sources"), f"the turned-down source is still the song's: {sources!r}"
    ui.assert_no_errors("checking loose matches")


def test_an_imports_unsettled_songs_wait_on_the_card_for_somebody(ui, backend):
    ui.goto("/")
    ui.wait(lambda: ui.token() or None, "the page never settled", timeout=25)
    review = (
        "[{ trackId: 't-missing', title: 'Up on the House Top', artists: ['Gene Autry'], durationMs: 97000, problem: 'missing' },"
        " { trackId: 't-unsure', title: 'A Holly Jolly Christmas', artists: ['Burl Ives'], durationMs: 134000, problem: 'unsure' }]"
    )
    ui.js(
        f"window.__e2eReview = {review};"
        "window.__e2eJob = { state: 'running', done: 30, total: 86, review: window.__e2eReview.slice(0, 1) };"
        "const script = document.createElement('script');"
        "script.type = 'module';"
        "script.textContent = `import { watchImport } from '/js/imports.js';"
        "  watchImport({ importStatus: () => Promise.resolve(window.__e2eJob) }, 'e2e-review-job',"
        "    { title: 'Classic Christmas', background: true, pollMs: 100 });`;"
        "document.head.appendChild(script); return true"
    )
    # While it runs, the songs it could not settle pile up on the card.
    ui.wait(lambda: (ui.text(".import-card-alert") or "").strip() == "1" or None, "the card never counted the song that needs somebody")
    assert "30 / 86" in ui.text(".import-card")

    # Done: the card stays, and says how many songs need somebody.
    ui.js("window.__e2eJob = { state: 'done', done: 86, total: 86, playable: 85, review: window.__e2eReview,"
          " playlist: { id: 'p-christmas', name: 'Classic Christmas' } }; return true")
    ui.wait(lambda: "2 songs need you" in (ui.text(".import-card") or "") or None, "the card did not keep the songs that need somebody")
    assert ui.js("return document.querySelector('.import-card').classList.contains('alert')") is True
    ui.screenshot("import-card-alert")

    # Pressing it goes through them.
    ui.click(".import-card")
    ui.wait_xpath(f"{DIALOG}//*[contains(., 'Songs from')]", "the card never opened the review")
    rows = ui.texts(".import-review-row .title")
    assert rows == ["Up on the House Top", "A Holly Jolly Christmas"], rows
    assert "Not found" in ui.text(".import-review-row.missing")
    assert "Not an exact match" in ui.text(".import-review-row.unsure")
    assert ui.count(".import-review-row.missing button[data-action='review-find']") == 1
    assert ui.count(".import-review-row.unsure button[data-action='review-check']") == 1
    ui.screenshot("import-review")

    # Leaving the rest forgets them, and the card goes.
    ui.click(".dialog button[data-action='review-leave']")
    ui.wait(lambda: ui.js("return document.querySelector('.import-card').hidden") is True or None,
            "the card outlived the songs it was keeping")
    ui.assert_no_errors("an import's songs to go through")


@pytest.mark.slow
def test_a_phone_keeps_room_for_song_names_and_assignments_can_be_undone(ui, backend, media_factory):
    member = make_member(backend, media_factory, prefix="longsongname", tracks=2, seconds=40)
    first = member.tracks[0]
    # A source picked by hand is an assignment.
    status, answer = backend.post(f"/api/v1/tracks/{first['trackId']}/sources", {
        "provider": "e2e-slow", "providerTrackId": "e2e-picked-1", "title": first["track"]["title"],
    }, token=member.token)
    assert status == 200, f"picking a source answered {status}: {answer!r}"
    sign_in_ui(ui, member)
    ui.driver.set_window_size(390, 844)
    try:
        ui.click_tab("Favourites")
        ui.wait(lambda: ui.count(".list .row .title") >= 2 or None, "the favourites never listed")
        widths = ui.js("return [...document.querySelectorAll('.list > .row .grow .title')].map((el) => el.getBoundingClientRect().width)")
        assert widths and min(widths) >= 110, f"song names are squeezed to {widths}px on a phone"
        ui.screenshot("phone-rows")

        # The song that had its source picked offers to choose again from its menu.
        ui.click(f".list > .row[data-track-id='{first['trackId']}'] button[title='More actions']")
        ui.wait_xpath("//*[contains(@class,'popover')]//*[normalize-space(.)='Choose a different source…']",
                      "the menu never offered to choose the source again")
        ui.key("escape")

        ui.click_tab("Manage")
        ui.wait(lambda: ui.count(".assignment-row") == 1 or None, "Manage never listed the assignment")
        assert "You picked" in ui.text(".assignment-row")
        assert ui.count(".assignment-row button[data-action='assignment-edit']") == 1
        ui.screenshot("assignments")
        ui.click(".assignment-row button[data-action='assignment-reset']")
        wait_for(lambda: _track(backend, member.token, first["trackId"]).get("unverified") is True,
                 "Reset never put the warning back")
        ui.wait(lambda: ui.count(".assignment-row") == 0 or None, "the reset song is still listed")
    finally:
        ui.driver.set_window_size(1440, 914)
    ui.assert_no_errors("a phone's rows and the assignments")
