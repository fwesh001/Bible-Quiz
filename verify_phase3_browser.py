"""Check Phase 3 category compatibility in Chromium using a mocked API."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_phase2_browser import ORIGIN, ROOT, STATIC

HEBREW = "Hebrew-Aramaic Scriptures"
GREEK = "Christian Greek Scriptures"
LEGACY = {"id": 1, "question": "Legacy Hebrew row?", "category": " Old  Testament ", "difficulty": "HARD",
          "correct_index": 0, "option_a": "A", "option_b": "B", "option_c": "C", "option_d": "D"}
CANONICAL = dict(LEGACY, id=2, question="Canonical Greek row?", category=GREEK)


def run(browser):
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
      sessionStorage.setItem('adminKey', 'test');
      localStorage.setItem('bibleQuizAchievements', JSON.stringify({ot_expert: true}));
    """)
    payloads = []
    files = {**STATIC, **{f"/{name}": name for name in ("admin.html", "admin.js", "admin.css")}}

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if url.path in files:
            return route.fulfill(path=ROOT / files[url.path])
        if url.path == "/questions/live":
            return route.fulfill(json=[{
                "question": row["question"], "category": row["category"], "difficulty": row["difficulty"],
                "correct": 0, "options": ["A", "B", "C", "D"],
            } for row in (LEGACY, CANONICAL)])
        if url.path == "/add-question":
            payloads.append(route.request.post_data_json)
            return route.fulfill(status=201, json={"message": "Saved for review"})
        if url.path == "/admin/questions":
            return route.fulfill(json=[LEGACY, CANONICAL])
        return route.fulfill(json=[])

    page.route("**/*", serve)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    page.locator("#welcome-setup-toggle").click()
    start = page.locator("#btn-start")
    start.wait_for(state="visible")
    # Play pool: ask for every Hard question so the mocked legacy row cannot be missed by sampling.
    page.locator("#category").select_option(HEBREW)
    page.locator("#difficulty").select_option("hard")
    page.locator("#num-questions").fill("50")
    start.click()
    assert page.evaluate("state.questions.length") == 30  # 29 bundled + 1 legacy API
    assert page.evaluate("state.questions.some(q => q.question === 'Legacy Hebrew row?')")
    assert page.evaluate("state.questions.every(q => normalizeScriptureCategory(q.category) === SCRIPTURE_CATEGORIES.HEBREW)")
    assert page.evaluate("evaluateAchievements(0).some(a => a.title === 'Hebrew-Aramaic Scriptures Expert' && a.earned)")
    assert page.evaluate("scriptureCategoryLabel('New Testament')") == GREEK

    # Verify the player submission button sends the canonical category to the backend.
    page.evaluate("""category => {
      document.querySelector('#qText').value = 'New category test?';
      document.querySelector('#qCategory').value = category;
      document.querySelector('#submitToBackend').click();
    }""", GREEK)
    expect(page.locator("#toast-container")).to_contain_text("Saved for review")
    assert payloads[0]["category"] == GREEK

    page.goto(ORIGIN + "/admin.html", wait_until="domcontentloaded")
    page.locator("#tab-search").click()
    expect(page.locator("#search-stats")).to_have_text("Showing 178 of 178 total questions.")
    for label, count, present, absent in [
        (HEBREW, 94, LEGACY, CANONICAL), (GREEK, 84, CANONICAL, LEGACY)
    ]:
        page.locator("#search-category").select_option(label)
        expect(page.locator("#search-stats")).to_have_text(f"Showing {count} of 178 total questions.")
        expect(page.locator(f'#search-body [data-field="category"][data-id="{present["id"]}"]')).to_have_value(label)
        expect(page.locator(f'#search-body [data-field="category"][data-id="{absent["id"]}"]')).to_have_count(0)
    assert not errors, errors
    page.close()
    print("Phase 3 browser: legacy question play, achievement retention, new category submission, and admin filters passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
        run(browser)
        browser.close()
