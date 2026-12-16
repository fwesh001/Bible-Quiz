"""Load the real Flask-served page and API together against an isolated database fixture."""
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


def main():
    cursor = Mock()
    cursor.fetchall.return_value = [{
        "id": 1, "question": "A fixture approved question?", "correct_index": 1,
        "option_a": "A", "option_b": "B", "option_c": "C", "option_d": "D",
        "category": "Old Testament", "difficulty": "NORMAL"
    }]

    @contextmanager
    def fixture(**_kwargs):
        yield cursor

    with patch.object(api, "db_cursor", fixture):
        server = make_server("127.0.0.1", 0, api.app)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            origin = f"http://127.0.0.1:{server.server_port}"
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
                page = browser.new_page()
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.route("https://fonts.**/*", lambda route: route.abort())
                with page.expect_response(origin + "/questions/live") as pending:
                    page.goto(origin)
                assert pending.value.ok
                page.wait_for_function("document.querySelector('#clay-live-skeleton').hidden")
                expect(page.locator("#welcome-setup-toggle")).to_be_visible()
                assert page.evaluate("quizQuestionBank.some(q => q.id === 1 && q.category === 'Hebrew-Aramaic Scriptures')")
                assert not errors, errors
                browser.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()
    print("Flask + Chromium: real assets and same-origin API work on a non-default port.")


if __name__ == "__main__":
    main()
