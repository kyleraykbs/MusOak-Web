"""Visitors who have not signed up, an import behind the page, and leaving a
room from one of two devices.

A visitor used to be nobody: no playlists, no favourites, and "web" in a room.
They are given a guest account now - a real one with nothing to sign in with -
and what they make on it comes with them when they sign up.
"""

from __future__ import annotations

import uuid

import pytest

from conftest import DIALOG, sign_in_ui
from rooms_helpers import (
    PASSWORD,
    api_room,
    create_room,
    join_room,
    make_member,
    wait_for,
    wait_room_view,
)

pytestmark = [pytest.mark.browsers]


def test_a_visitor_is_a_guest_whose_things_become_their_account(ui, backend):
    ui.goto("/")
    token = ui.wait(lambda: ui.token() or None, "a visitor was never given a guest account", timeout=25)
    status, me = backend.get("/api/v1/me", token=token)
    assert status == 200 and me.get("guest") is True, f"the visitor's account is not a guest: {me}"
    ui.wait(
        lambda: "guest" in (ui.text(".account-card .handle") or "").lower() or None,
        "the corner never said this is a guest",
    )

    # Something only an account could keep.
    status, made = backend.post("/api/v1/me/playlists", {"name": "made as a guest"}, token=token)
    assert status in (200, 201), f"a guest could not make a playlist: {status} {made}"

    # The temporary name, set where an account sets its display name.
    ui.click_tab("Account")
    ui.wait_xpath("//*[contains(@class,'account-guest-card')]", "the account page never said this is a guest")
    assert "Change password" not in " ".join(ui.texts("button")), "a guest is offered a password to change"
    ui.type("input[placeholder='The name other people see']", "Sofa")
    ui.click_xpath("//button[normalize-space(.)='Save']", "Save the name")
    wait_for(lambda: backend.get("/api/v1/me", token=token)[1].get("displayName") == "Sofa",
             "the guest's name never reached the server")

    # Signing up from here is the same account with a name and a password on it.
    username = f"sofa-{uuid.uuid4().hex[:8]}"
    ui.click_xpath("//*[contains(@class,'account-guest-card')]//button[normalize-space(.)='Create an account']",
                   "the guest card's Create an account")
    ui.wait_xpath(f"{DIALOG}//*[contains(., 'come with you')]", "the dialog never said the guest's things come along")
    ui.type(f"{DIALOG}//input[@placeholder='username']", username)
    ui.type(f"{DIALOG}//input[@placeholder='password']", PASSWORD)
    ui.click_xpath(f"{DIALOG}//button[normalize-space(.)='Create account']", "the create submit")
    ui.wait(lambda: not ui.has("div.dialog-backdrop") or None, "the create dialog never closed", timeout=25)
    account_token = ui.wait(lambda: ui.token() if ui.token() != token else None,
                            "signing up never produced the account's own session", timeout=25)
    status, now = backend.get("/api/v1/me", token=account_token)
    assert status == 200 and now.get("username") == username and not now.get("guest"), f"after signing up: {now}"
    assert now.get("user", {}).get("id") == me.get("user", {}).get("id"), "signing up made a different account"
    status, lists = backend.get("/api/v1/me/playlists", token=account_token)
    assert "made as a guest" in str(lists), f"the playlist made as a guest is not on the account: {lists}"
    ui.assert_no_errors("a guest signing up")


def test_an_import_behind_the_page_has_a_card_above_the_queue_button(ui, backend):
    ui.goto("/")
    ui.wait(lambda: ui.token() or None, "the page never settled", timeout=25)
    # The watch is the page's own module; the server's side of an import is its
    # own suite's business, so the job here answers from the page.
    # A module script in the page itself, so it is the page's own instance of
    # the module: a script the driver runs lives in a sandbox with a module map
    # of its own, and would be watching an import the app knows nothing about.
    ui.js(
        "window.__e2eJob = { state: 'running', done: 12, total: 80 };"
        "const script = document.createElement('script');"
        "script.type = 'module';"
        "script.textContent = `import { watchImport } from '/js/imports.js';"
        "  watchImport({ importStatus: () => Promise.resolve(window.__e2eJob) }, 'e2e-job',"
        "    { title: 'Road trip', background: true, pollMs: 100 });`;"
        "document.head.appendChild(script); return true"
    )
    ui.wait(lambda: "12 / 80" in (ui.text(".import-card") or "") or None, "the card never showed the count")
    assert "Road trip" in ui.text(".import-card")
    boxes = ui.js(
        "const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect();"
        " return { top: r.top, bottom: r.bottom, right: r.right }; };"
        "return { card: box('.import-card'), fab: box('.queue-fab') };"
    )
    assert boxes["card"]["bottom"] <= boxes["fab"]["top"], f"the card is not above the queue button: {boxes}"
    assert abs(boxes["card"]["right"] - boxes["fab"]["right"]) < 2, f"the card is not at the right edge: {boxes}"
    ui.screenshot("import-card")

    # Pressing it brings the progress back, and the card steps aside for it.
    ui.click(".import-card")
    ui.wait_xpath(f"{DIALOG}//*[contains(., 'Finding each song: 12 of 80')]", "the progress dialog never opened")
    assert ui.js("return document.querySelector('.import-card').hidden") is True
    ui.js("window.__e2eJob = { state: 'running', done: 40, total: 80 }; return true")
    ui.wait_xpath(f"{DIALOG}//*[contains(., '40 of 80')]", "the dialog's count never moved")
    ui.screenshot("import-dialog")
    ui.click_xpath(f"{DIALOG}//button[normalize-space(.)='Background']", "Background")
    ui.wait(lambda: "40 / 80" in (ui.text(".import-card") or "") or None, "the card never came back")

    # Done behind the page: it says so and the card goes.
    ui.js("window.__e2eJob = { state: 'done', done: 80, total: 80, playable: 77, playlist: { id: 'p', name: 'Road trip' } }; return true")
    ui.wait(lambda: ui.js("return document.querySelector('.import-card').hidden") is True or None,
            "the card outlived its import")
    ui.assert_no_errors("an import behind the page")


@pytest.mark.slow
def test_leaving_a_room_from_one_of_two_devices_asks_which(host, guest, backend, media_factory):
    member = make_member(backend, media_factory, prefix="twice", tracks=1, seconds=30)
    sign_in_ui(host, member)
    sign_in_ui(guest, member)
    name = f"room-{uuid.uuid4().hex[:6]}"
    room_id = create_room(host, name)
    join_room(guest, name)

    def places():
        room = api_room(backend, room_id, member.token) or {}
        return [entry.get("devices") for entry in room.get("members") or []]

    wait_for(lambda: places() == [2], f"the server never counted two devices: {places()}")

    leave = "//*[contains(@class,'room-header')]//button[normalize-space(.)='Leave']"
    # Here only: this device lets go, the other carries on in the room.
    host.click_xpath(leave, "Leave")
    host.wait_xpath(f"{DIALOG}//*[contains(., 'in 2 places')]", "leaving from one of two devices never asked which")
    host.screenshot("leave-dialog")
    host.click_xpath(f"{DIALOG}//button[normalize-space(.)='Leave on this device']", "Leave on this device")
    host.wait(lambda: not host.has(".room-queue") or None, "the device that left is still showing the room")
    wait_for(lambda: places() == [1], f"the member did not stay in the room for the other device: {places()}")
    assert guest.has(".room-queue"), "the other device was taken out of the room too"

    # Back in on both, and this time everywhere: the other device steps out.
    join_room(host, name)
    wait_for(lambda: places() == [2], f"the server never counted two devices again: {places()}")
    wait_room_view(guest, name)
    guest.click_xpath(leave, "Leave")
    # This account made the room, so leaving everywhere ends it for everyone.
    guest.click_xpath(f"{DIALOG}//button[normalize-space(.)='End the room']", "End the room")
    host.wait(lambda: not host.has(".room-queue") or None,
              "the other device carried on in a room its host had ended", timeout=20)
    host.wait(lambda: "host ended the room" in (host.text(".empty") or "") or None,
              "the other device never said why it is out of the room")
    for page in (host, guest):
        page.assert_no_errors("leaving a room from one of two devices")
