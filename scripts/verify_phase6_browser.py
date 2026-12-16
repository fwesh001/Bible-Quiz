"""Exercise untimed study and the real bundled track through local Flask."""
import sys
from pathlib import Path as _Path
sys.path.insert(0, str(_Path(__file__).resolve().parent.parent))
from contextlib import contextmanager
import os
from threading import Thread
from unittest.mock import Mock, patch

from playwright.sync_api import expect, sync_playwright
from werkzeug.serving import make_server

from backend import app as api


def exercise(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 880}, reduced_motion="reduce")
    errors, music_requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: music_requests.append(req.url) if req.url.endswith("/sunset-walk.mp3") else None)
    page.add_init_script("""
      window.Audio = new Proxy(window.Audio, {construct(target, args) {
        return window.testTrack = Reflect.construct(target, args);
      }});
    """)
    page.route("https://fonts.**/*", lambda route: route.abort())
    page.goto(origin)
    expect(page.locator("#welcome-setup-toggle")).to_be_visible()
    saved = page.locator("#welcome-saved > summary")
    study = page.locator("#btn-start-study")
    saved.click()
    expect(study).to_be_disabled()
    page.locator("#btn-daily").click()
    page.locator("#btn-bookmark-current").click()
    first = page.locator("#question-text").inner_text()
    page.locator("#btn-skip").click()
    expect(page.locator("#progress-text")).to_have_text("Question 2 of 5")
    page.locator("#btn-bookmark-current").click()
    second = page.locator("#question-text").inner_text()
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    page.locator("#btn-home").click()
    assert not music_requests

    page.locator("#sidebar-toggle").click()
    music = page.locator("#setting-music")
    music_volume = page.locator("#setting-music-volume")
    expect(music).not_to_be_checked()
    expect(music_volume).to_be_disabled()
    music.check()
    expect(music_volume).to_be_enabled()
    music_volume.fill("35")
    expect(page.locator("#setting-music-volume-value")).to_have_text("35%")
    page.locator("#setting-sfx").uncheck()
    page.locator("#btn-close-sidebar").click()
    assert not music_requests
    snapshot = page.evaluate("JSON.stringify(SettingsManager.loadStats())")
    page.reload()
    saved.click()
    with page.expect_response(lambda res: res.url.endswith("/sunset-walk.mp3")) as asset:
        study.click()
    assert asset.value.ok and asset.value.headers["content-type"].startswith("audio/mpeg")
    page.wait_for_function("testTrack.currentTime > 0 && !testTrack.paused && testTrack.loop")
    expect(page.locator("#study-title")).to_be_focused()
    expect(page.locator("#study-question")).to_have_text(first)
    expect(page.locator("#study-position")).to_have_text("Question 1 of 2")
    expect(page.locator("#study-reveal")).to_be_hidden()
    expect(page.locator("#btn-next-study")).to_be_disabled()
    assert page.evaluate("roundTimer === null && questionTimer === null")
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

    page.locator("#btn-reveal-study").click()
    expect(page.locator("#study-answer")).to_be_focused()
    expect(page.locator("#study-reference")).not_to_be_empty()
    page.locator("#btn-next-study").click()
    expect(page.locator("#study-question")).to_have_text(second)
    expect(page.locator("#study-reveal")).to_be_hidden()
    page.locator("#btn-prev-study").click()
    expect(page.locator("#study-reveal")).to_be_visible()
    page.locator("#btn-next-study").click()
    expect(page.locator("#study-reveal")).to_be_hidden()

    page.locator("#sidebar-toggle").click()
    expect(music).to_be_checked()
    expect(music_volume).to_have_value("35")
    expect(page.locator("#setting-sfx")).not_to_be_checked()
    page.locator("#setting-mute").check()
    page.wait_for_function("testTrack.paused")
    page.locator("#setting-mute").uncheck()
    page.wait_for_function("!testTrack.paused")
    music.uncheck()
    page.wait_for_function("testTrack.paused")
    music.check()
    page.wait_for_function("!testTrack.paused")
    page.locator("#btn-close-sidebar").click()

    page.locator("#btn-reveal-study").click()
    page.get_by_role("button", name="Finish study", exact=True).click()
    expect(saved).to_be_focused()
    assert page.evaluate("testTrack.paused && testTrack.currentTime === 0")
    assert page.evaluate("JSON.stringify(SettingsManager.loadStats())") == snapshot
    page.locator("#btn-daily").click()
    page.wait_for_function("!testTrack.paused && testTrack.currentTime > 0")
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    page.wait_for_function("testTrack.paused && testTrack.currentTime === 0")
    assert not errors, errors
    page.close()
    print(f"{width}px: saved study, no timers or score, real MP3, volume and mute passed.")


@contextmanager
def empty_question_database(**_kwargs):
    cursor = Mock()
    cursor.fetchall.return_value = []
    yield cursor


if __name__ == "__main__":
    with patch.object(api, "db_cursor", empty_question_database):
        server = make_server("127.0.0.1", 0, api.app)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
                for width in (320, 1440):
                    exercise(browser, f"http://127.0.0.1:{server.server_port}", width)
                browser.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()
