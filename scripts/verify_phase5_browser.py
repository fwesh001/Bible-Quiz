"""Release smoke tests with a mocked API. Set QUIZ_BROWSERS to choose installed engines."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_phase2_browser import ORIGIN, ROOT, STATIC

WIDTHS = (375, 412, 768, 1024, 1440)


def exercise(browser, name, width):
    page = browser.new_page(viewport={"width": width, "height": 940}, reduced_motion="reduce")
    errors, reads = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Keep external fonts out of tests; only application errors are asserted.
    page.on("console", lambda message: errors.append(message.text)
            if message.type == "error" and "Failed to load resource" not in message.text else None)
    files = {**STATIC, **{f"/{name}": name for name in ("admin.html", "admin.js", "admin.css")}}

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if url.path in files:
            return route.fulfill(path=ROOT / files[url.path])
        if url.path == "/admin/login":
            return route.fulfill(json={"admin_key": "fixture-admin"})
        if url.path in ("/admin/questions", "/admin/reports", "/admin/feedback"):
            key = route.request.headers.get("admin-key")
            reads.append((url.path, key))
            if key != "fixture-admin":
                return route.fulfill(status=401, json={"message": "Unauthorized"})
            return route.fulfill(json=[])
        return route.fulfill(json=[])

    page.route("**/*", serve)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('#clay-live-skeleton').hidden")
    page.locator("#welcome-setup-toggle").click()
    page.locator("#enable-timer-btn").click()
    page.locator("#enable-round-timer-btn").click()
    page.locator("#welcome-setup-toggle").click()
    page.locator("#btn-daily").click()
    questions = page.evaluate("state.questions.map(q => [q.question, q.options])")
    assert len(questions) == len({q[0] for q in questions}) == 5
    assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")

    page.locator("#btn-bookmark-current").click()
    assert page.evaluate("""() => {
      const q = state.questions[0];
      return getQuestionKey(q) === getQuestionKey({ ...q, correct: (q.correct + 1) % 4 });
    }""")
    page.locator("#btn-hint-fifty").click()
    page.locator("#btn-hint-clue").click()
    expect(page.locator(".clay-eliminated")).to_have_count(2)
    expect(page.locator("#clay-clue-card")).to_be_visible()
    available_wrong = page.evaluate("""() => {
      const q = state.questions[0];
      return q.options.findIndex((_, i) => i !== q.correct && !q.eliminatedOptions.includes(i));
    }""")
    page.locator(f"#opt-{available_wrong}").click()
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    expect(page.locator("#screen-results")).to_be_visible()
    expect(page.locator("#final-score")).to_have_text("0")
    assert page.evaluate("SettingsManager.loadAchievements().daily_challenger.earned")
    page.locator("#btn-show-bookmarks").click()
    expect(page.locator("#bookmark-view")).to_contain_text(questions[0][0])
    page.locator("#btn-show-results-msg").click()
    assert page.locator(".results-stats").evaluate("node => getComputedStyle(node).display") == "grid"
    expect(page.locator("#btn-practice-missed")).to_be_visible()
    page.locator("#btn-practice-missed").click()
    expect(page.locator("#question-timer-label")).to_have_text("Zen")
    expect(page.locator("#question-text")).to_have_text(questions[0][0])
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    page.locator("#btn-home").click()
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('#clay-live-skeleton').hidden")
    page.locator("#btn-daily").click()
    assert page.evaluate("state.questions.map(q => [q.question, q.options])") == questions
    expect(page.locator("#btn-bookmark-current")).to_have_text("★")

    page.goto(ORIGIN + "/admin.html", wait_until="domcontentloaded")
    page.locator("#adminPassword").fill("Fixture password")
    page.locator("#adminPassword").press("Enter")
    page.wait_for_function("sessionStorage.getItem('adminKey') === 'fixture-admin'")
    expect(page.locator("#questions-body")).to_contain_text("No questions found")
    page.locator("#tab-search").click()
    expect(page.locator("#search-stats")).to_have_text("Showing 176 of 176 total questions.")
    page.locator("#search-category").select_option("Christian Greek Scriptures")
    expect(page.locator("#search-stats")).to_have_text("Showing 83 of 176 total questions.")
    assert {path for path, key in reads if key == "fixture-admin"} == {
        "/admin/questions", "/admin/reports", "/admin/feedback"
    }
    assert all(key == "fixture-admin" for _, key in reads)
    assert not errors, errors
    page.close()
    print(f"{name} {width}px: daily replay, both hints, review, Zen practice, and admin sign-in passed.")


if __name__ == "__main__":
    widths = [int(width) for width in os.environ.get("QUIZ_WIDTHS", "").split(",") if width] or WIDTHS
    with sync_playwright() as playwright:
        for name in os.environ.get("QUIZ_BROWSERS", "chromium").split(","):
            browser_type = getattr(playwright, name)
            executable = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") if name == "chromium" else None
            browser = browser_type.launch(executable_path=executable)
            for width in widths:
                exercise(browser, name, width)
            browser.close()
