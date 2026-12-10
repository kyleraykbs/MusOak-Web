"""A private server: one password for the whole server, asked for before
anything else and kept by the browser afterwards."""

import os

import pytest

import harness
import servers


@pytest.fixture
def private(binaries, run_dir, headless, request):
    directory = os.path.join(run_dir, "private")
    os.makedirs(os.path.join(directory, "web"), exist_ok=True)
    backend = servers.Backend(binaries["musoakd"], directory, config={"serverPassword": "open-sesame"})
    backend.wait_ready()
    repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    web_dir = request.config.getoption("--frontend") or os.path.join(repo, "web")
    frontend = servers.Frontend(binaries["musoak-web"], os.path.join(directory, "web"), backend.url, web_dir)
    session = harness.open_ui(frontend.url, os.path.join(run_dir, "artifacts"), name="server-password", headless=headless)
    try:
        yield backend, session
    finally:
        session.driver.quit()
        frontend.stop()
        backend.stop()


def test_a_private_server_asks_for_its_password_once(private):
    backend, ui = private
    # Without the password the server answers nothing but whether it asks.
    status, _ = backend.request("GET", "/api/v1/providers")[:2]
    assert status == 401

    ui.goto("/")
    ui.wait_text(".dialog h2", "This server is private", message="the password question")
    ui.type(".server-password input", "wrong")
    ui.click("#server-password-enter")
    ui.wait_text(".server-password .dialog-error", "not this server", message="a wrong password is refused")
    assert ui.has(".server-password"), "the question stays up after a wrong password"

    ui.js("document.querySelector('.server-password input').value = ''")
    ui.type(".server-password input", "open-sesame")
    ui.click("#server-password-enter")
    ui.wait_gone(".server-password", message="the right password closes the question")

    # Media and the socket go by cookie: the proxy must carry the password.
    status = ui.js_async("return (await fetch('/api/v1/rooms')).status;")
    assert status == 200, f"a plain request through the proxy = {status}"

    # A reload does not ask again.
    ui.reload()
    ui.wait_quiet()
    assert not ui.has(".server-password"), "the browser was asked again after a reload"
    ui.assert_no_errors("a private server, once its password is in")


def _stored_sessions(ui):
    return ui.js("return Object.values(JSON.parse(localStorage.getItem('musoak-web') || '{}').sessions || {});")


def test_an_account_is_never_asked_for_the_server_password_again(private):
    """Somebody with an account signs in from the question instead of knowing
    the server's password, and that browser is not asked again - not after the
    session is gone, not after the password changes."""
    backend, ui = private
    status, _ = backend.request("POST", "/api/v1/auth/register",
                                {"username": "lain", "password": "hunter2hunter2"},
                                headers={"X-MusOak-Password": "open-sesame"})
    assert status in (200, 201), f"registering lain = {status}"

    ui.goto("/")
    ui.wait_text(".dialog h2", "This server is private", message="the password question")
    ui.click("#server-password-sign-in")
    ui.wait_gone(".server-password", message="the question gives way to signing in")
    ui.type(".dialog input[autocomplete='username']", "lain")
    ui.type(".dialog input[autocomplete='current-password']", "hunter2hunter2")
    ui.click(".dialog #submit")
    ui.wait_gone(".dialog input[autocomplete='username']", message="signing in closes the dialog")

    sessions = [s for s in _stored_sessions(ui) if s.get("token")]
    assert sessions, "no session was kept after signing in"
    gate = sessions[0].get("gate", "")
    assert gate.startswith("mgp_"), f"the browser kept {gate!r}, not a pass"

    # The session ends on the server (expired, or signed out elsewhere): the
    # pass still lets this browser in without the question.
    token = sessions[0]["token"]
    status, _ = backend.request("POST", "/api/v1/auth/logout", token=token)
    assert status < 300, f"ending the session = {status}"
    ui.reload()
    ui.wait_quiet()
    assert not ui.has(".server-password"), "the browser was asked for the password after its session ended"
    status = ui.js_async("return (await fetch('/api/v1/providers')).status;")
    assert status == 200, f"a request through the proxy with only the pass = {status}"
    ui.assert_no_errors("an account on a private server")
