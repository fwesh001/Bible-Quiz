"""Run Phase 2 browser acceptance checks without a live API or a build step."""
import json
import os
from pathlib import Path
import time
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
ORIGIN = "https://bible-quiz.test"
STATIC = {"/": "index.html", **{f"/{name}": name for name in
          ("style.css", "questions.js", "categories.js", "hints.js", "settings.js", "audio.js", "script.js")}}
SKELETONS = ["clay-live-skeleton", "in-game-skeleton", "results-skeleton"]
QUESTIONS = [
    {"question": f"Test question {i}", "options": ["Correct", "Wrong", "Other", "Alternative"],
     "correct": 0, "reference": "", "fact": "Test feedback.",
     "category": "OLD TESTAMENT", "difficulty": "NORMAL"}
    for i in range(1, 13)
]

OBSERVE = f"""
window.observedSkeletons = {{}};
window.shiftsByScreen = {{}};
new PerformanceObserver((list) => {{
  for (const entry of list.getEntries()) {{
    const active = document.querySelector('.screen.active');
    if (active && !entry.hadRecentInput)
      (window.shiftsByScreen[active.id] ??= []).push([entry.startTime, entry.value]);
  }}
}}).observe({{type: 'layout-shift', buffered: true}});
function observeFrame() {{
  for (const id of {json.dumps(SKELETONS)}) {{
    if (document.getElementById(id)?.getClientRects().length)
      window.observedSkeletons[id] = true;
  }}
  requestAnimationFrame(observeFrame);
}}
requestAnimationFrame(observeFrame);
"""


def layout_shift_score(entries):
    """Highest CLS session window, not the lifetime sum of layout shifts."""
    best = running = 0
    start = last = None
    for timestamp, value in entries:
        if start is None or timestamp - last >= 1000 or timestamp - start >= 5000:
            start, running = timestamp, 0
        last = timestamp
        running += value
        best = max(best, running)
    return best


def assert_stage_width(page, width, screen_id):
    screen = page.locator(f"#{screen_id}")
    bounds = screen.bounding_box()
    assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= width
    assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")
    if width < 1200:
        expected = width - 24 if width < 768 else 720
        assert abs(page.locator(".container").bounding_box()["width"] - expected) <= 1
        return
    frame = page.locator(".container").evaluate("""node => {
      const style = getComputedStyle(node);
      return {max: style.maxWidth, shadow: style.boxShadow, background: style.backgroundColor,
              border: style.borderLeftWidth};
    }""")
    assert frame == {"max": "none", "shadow": "none", "background": "rgba(0, 0, 0, 0)", "border": "0px"}
    assert 24 <= bounds["x"] <= 48
    assert 24 <= width - (bounds["x"] + bounds["width"]) <= 48


def test_viewport(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, has_touch=width == 375)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script(OBSERVE)

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if url.path == "/questions/live":
            # Let the placeholder paint. On tablet, verify the bundled fallback.
            time.sleep(0.35)
            status, response = (503, {}) if width == 768 else (200, [*QUESTIONS, QUESTIONS[0], {"question": "Malformed"}])
            return route.fulfill(status=status, content_type="application/json",
                                 body=json.dumps(response))
        if url.path in STATIC:
            return route.fulfill(path=ROOT / STATIC[url.path])
        return route.fulfill(status=404, body="")

    page.route("**/*", serve)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    page.locator("#btn-start").wait_for(state="visible")
    assert_stage_width(page, width, "screen-welcome")
    if width >= 1200:
        settings = page.locator(".welcome-setup").bounding_box()
        action = page.locator(".welcome-actions").bounding_box()
        assert action["x"] >= settings["x"] + settings["width"]
    page.locator("#num-questions").fill("10")
    page.locator("#btn-start").click()
    assert page.evaluate("quizQuestionBank.length - bundledQuestions.length") == (0 if width == 768 else len(QUESTIONS))

    # Advancing renders the real question beneath the transition placeholder.
    page.locator("#btn-skip").click()
    page.locator("#opt-0").wait_for(state="visible")
    assert page.locator("#progress-text").inner_text() == "Question 2 of 10"
    page.locator("#opt-0").click()
    page.wait_for_function("document.querySelector('#progress-text').textContent === 'Question 3 of 10'")
    page.locator("#opt-0").wait_for(state="visible")

    quiz = page.locator("#screen-quiz").bounding_box()
    assert_stage_width(page, width, "screen-quiz")
    if width >= 1200:
        timer = page.locator("#round-timer-bar-outer").bounding_box()
        assert timer and abs(timer["width"] - quiz["width"]) <= 1
    assert page.locator("#opt-0").bounding_box()["height"] >= 52
    assert page.locator("#question-text").bounding_box()["height"] >= 220
    if width == 375:
        ribbon = page.locator("#quiz-nav-ribbon")
        assert ribbon.is_visible() and ribbon.evaluate("e => e.scrollWidth > e.clientWidth")
        assert ribbon.get_by_role("button", name="Question 1", exact=True).bounding_box()["height"] >= 48
        ribbon.get_by_role("button", name="Question 10", exact=True).click()
        page.wait_for_function("""() => {
          const ribbon = document.querySelector('#quiz-nav-ribbon');
          const active = ribbon.querySelector('.current');
          if (active?.textContent !== '10') return false;
          const a = active.getBoundingClientRect(), r = ribbon.getBoundingClientRect();
          return a.left >= r.left && a.right <= r.right;
        }""")
    else:
        sidebar = page.locator(".quiz-sidebar")
        bounds = sidebar.bounding_box()
        assert sidebar.evaluate("e => getComputedStyle(e).position") == "sticky"
        assert bounds["width"] == (200 if width < 1200 else 260)
        assert bounds["x"] + bounds["width"] <= quiz["x"] + quiz["width"] + 1
        sidebar.get_by_role("button", name="10", exact=True).click()
    page.locator("#opt-0").wait_for(state="visible")
    wrong = (page.evaluate("state.questions[state.index].correct") + 1) % 4
    page.locator(f"#opt-{wrong}").click()
    assert page.locator(".clay-option.correct").count() == 1
    assert page.locator(".clay-option.wrong").count() == 1

    # Finish through the normal answer delay, outside Chromium's input grace period.
    page.locator("#results-content").wait_for(state="visible")
    page.wait_for_function("!document.querySelector('#results-skeleton').getClientRects().length")
    assert_stage_width(page, width, "screen-results")
    count = page.locator("#question-review-list").evaluate("node => getComputedStyle(node).gridTemplateColumns.split(' ').length")
    assert count == (2 if width >= 1200 else 1)
    assert page.locator(".results-stats").evaluate("e => getComputedStyle(e).gridTemplateColumns.split(' ').length") == (2 if width == 375 else 4)
    tracker = page.evaluate("({seen: window.observedSkeletons, shifts: window.shiftsByScreen})")
    assert all(tracker["seen"].get(name) for name in SKELETONS), tracker
    shifts = {screen: layout_shift_score(tracker["shifts"].get(screen, []))
              for screen in ("screen-welcome", "screen-quiz", "screen-results")}
    assert all(score < 0.05 for score in shifts.values()), f"{width}px: {shifts}"
    assert not errors, errors
    print(f"{width}px: all three screen widths, navigation, feedback, and placeholders passed; transition CLS {max(shifts.values()):.4f}")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
        for width in (375, 768, 1199, 1200, 1440, 1920, 2560):
            test_viewport(browser, width)
        browser.close()
