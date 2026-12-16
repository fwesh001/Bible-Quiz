"""Exercise settings, fresh/migrated storage, timers and practice in Chromium."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_phase2_browser import ORIGIN, ROOT, STATIC

BANK = [{
    "question": f"Practice test {index}?",
    "options": ["Correct", "Wrong A", "Wrong B", "Wrong C"],
    "correct": 0,
    "reference": "Genesis 6:14",
    "fact": "Fixture note.",
    "category": "Hebrew-Aramaic Scriptures",
    "difficulty": "NORMAL",
} for index in range(5)]


def run(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, has_touch=width == 375)
    page.clock.install()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
      if (!localStorage.getItem('bibleQuizHighScore')) {
        localStorage.setItem('bibleQuizHighScore', '{"bestScore":8,"bestAccuracy":85,"bestStreak":4}');
        localStorage.setItem('bibleQuizAchievements', '{"ot_expert":true}');
      }
    """)

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if url.path in STATIC:
            return route.fulfill(path=ROOT / STATIC[url.path])
        return route.fulfill(json=[])

    page.route("**/*", serve)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    expect(page.locator("#best-score")).to_have_text("8")
    assert page.evaluate("SettingsManager.loadAchievements().hebrew_expert.earned")
    page.locator("#sidebar-toggle").click()
    expect(page.locator("#btn-close-sidebar")).to_be_focused()
    page.locator("#setting-theme").select_option("dark")
    page.locator("#setting-volume").evaluate("node => { node.value = 42; node.dispatchEvent(new Event('input')); }")
    expect(page.locator("#setting-volume-value")).to_have_text("42%")
    page.locator("#setting-mute").check()
    page.locator("#setting-q-timer").select_option("0")
    page.locator("#setting-hints").uncheck()
    page.keyboard.press("Escape")
    expect(page.locator("#sidebar-toggle")).to_be_focused()
    page.reload(wait_until="domcontentloaded")
    assert page.evaluate("document.documentElement.dataset.theme") == "dark"
    page.locator("#sidebar-toggle").click()
    expect(page.locator("#setting-q-timer")).to_have_value("0")
    expect(page.locator("#setting-volume")).to_have_value("42")
    expect(page.locator("#setting-mute")).to_be_checked()
    expect(page.locator("#setting-hints")).not_to_be_checked()
    page.locator("#btn-close-sidebar").click()

    page.wait_for_function("document.querySelector('#clay-live-skeleton').hidden")
    page.evaluate("bank => { quizQuestionBank = bank; }", BANK)
    page.locator("#welcome-setup-toggle").click()
    page.locator("#btn-start").click()
    expect(page.locator("#question-timer-label")).to_have_text("Zen")
    expect(page.locator("#round-timer-bar-outer")).to_be_hidden()
    expect(page.locator("#hint-controls-bar")).to_be_hidden()
    page.clock.fast_forward(190_000)
    assert page.evaluate("[state.index, state.answered, questionTimer, roundTimer]") == [0, 0, None, None]
    missed = page.locator("#question-text").inner_text()
    wrong = page.evaluate("(state.questions[0].correct + 1) % 4")
    page.locator(f"#opt-{wrong}").click()
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    practice = page.locator("#btn-practice-missed")
    expect(practice).to_be_visible()
    assert page.evaluate("SettingsManager.loadStats().totalQuizzesPlayed") == 1
    practice.click()
    expect(page.locator("#question-text")).to_have_text(missed)
    expect(page.locator("#progress-text")).to_have_text("Practice question 1 of 1")
    expect(page.locator("#question-timer-label")).to_have_text("Zen")
    expect(page.locator("#round-timer-bar-outer")).to_be_hidden()
    correct = page.evaluate("state.questions[0].correct")
    page.locator(f"#opt-{correct}").click()
    page.clock.fast_forward(3_300)
    expect(page.locator("#screen-results")).to_be_visible()
    assert page.evaluate("SettingsManager.loadStats().totalQuizzesPlayed") == 1
    assert page.evaluate("JSON.parse(localStorage.getItem('bibleQuizHighScore')).bestScore") == 8
    expect(practice).to_be_hidden()

    page.locator("#btn-home").click()
    page.locator("#sidebar-toggle").click()
    page.locator("#setting-q-timer").select_option("10")
    page.locator("#setting-round-timer").select_option("60")
    page.locator("#btn-close-sidebar").click()
    expect(page.locator("#question-time")).to_have_value("10")
    expect(page.locator("#round-time")).to_have_value("1")
    page.locator("#btn-start").click()
    expect(page.locator("#question-timer-label")).to_have_text("10s")
    page.clock.fast_forward(7_000)
    assert page.evaluate("state.answered === 0 && questionTimeLeft <= 3.2 && questionTimeLeft >= 2.5")
    page.clock.fast_forward(3_100)
    assert page.evaluate("state.answered === 1 && state.questions[0].userAnswer === null")
    assert not errors, errors
    page.close()
    print(f"{width}px: settings persist, Zen runs untimed, practice is isolated, and countdown uses elapsed time.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
        for width in (375, 1440):
            run(browser, width)
        browser.close()
