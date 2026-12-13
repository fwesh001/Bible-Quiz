"""Verify admin workspace layout and moderation UI against isolated fixtures."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_phase2_browser import ORIGIN, ROOT, STATIC

FILES = {**STATIC, **{f"/{f}": f for f in ("admin.html", "admin.css", "admin.js")}}
QUESTION = {
    "id": 41, "question": "Which disciple was a fisherman?", "status": "PENDING",
    "option_a": "Peter", "option_b": "Luke", "option_c": "Paul", "option_d": "Mark",
    "correct_index": 0, "category": "Christian Greek Scriptures", "reference": "Matthew 4:18",
}
REPORT = {"id": 72, "question_text": QUESTION["question"], "reason": "Check the citation",
          "status": "OPEN", "created_at": "2026-12-13T12:00:00Z"}
FEEDBACK = {"id": 12, "type": "SUGGESTION", "message": "More questions about the prophets.",
            "context_text": "Submitted from the home screen.", "status": "OPEN",
            "created_at": "2026-12-13T12:00:00Z"}


def exercise(browser, width, theme, preview_folder):
    page = browser.new_page(viewport={"width": width, "height": 930},
                            color_scheme=theme, reduced_motion="reduce")
    errors, calls = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    questions = [dict(QUESTION), dict(QUESTION, id=42, question="Who asked Jehovah for an obedient heart?")]
    reports = [dict(REPORT)]
    feedback = [dict(FEEDBACK)]

    def serve(route):
        url = urlsplit(route.request.url)
        path = url.path
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if path in FILES:
            return route.fulfill(path=ROOT / FILES[path])
        if path == "/admin/login":
            return route.fulfill(json={"admin_key": "fixture-admin"})
        if route.request.headers.get("admin-key") != "fixture-admin":
            return route.fulfill(status=401, json={"message": "Unauthorized"})
        if path == "/admin/questions":
            return route.fulfill(json=questions)
        if path == "/admin/reports":
            return route.fulfill(json=reports)
        if path == "/admin/feedback":
            return route.fulfill(json=feedback)
        calls.append((path, route.request.method))
        if path == "/admin/edit/41":
            questions[0].update(route.request.post_data_json)
        if path.startswith("/admin/approve/"):
            next(row for row in questions if path.endswith(str(row["id"])))["status"] = "APPROVED"
        if path == "/admin/delete/42":
            questions.pop()
        if path == "/admin/resolve-report/72":
            reports[0]["status"] = "RESOLVED"
        if path == "/admin/resolve-feedback/12":
            feedback[0]["status"] = "RESOLVED"
        return route.fulfill(json={"message": "Fixture updated"})

    page.route("**/*", serve)
    page.goto(ORIGIN + "/admin.html")
    expect(page.get_by_role("heading", name="The Editor’s Desk")).to_be_visible()
    expect(page.locator("#admin-workspace")).to_be_hidden()
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    if preview_folder and width == 1440:
        page.screenshot(path=f"{preview_folder}/bible-quiz-admin-nav-sign-in.png")
    page.locator("#adminPassword").fill("fixture password")
    page.locator("#adminPassword").press("Enter")
    expect(page.locator("#login")).to_be_hidden()
    expect(page.locator("#questions-section h1")).to_be_focused()
    rows = page.locator("#questions-body .q-summary")
    expect(rows).to_have_count(2)
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    nav = page.locator(".workspace-rail")
    buttons = page.locator("#nav-tabs button")
    if width <= 767:
        assert nav.evaluate("el => getComputedStyle(el).position") == "fixed"
        rect = nav.bounding_box()
        assert abs(rect["y"] + rect["height"] - 930) <= 1
        top = buttons.first.bounding_box()["y"]
        for button in buttons.all():
            box = button.bounding_box()
            assert abs(box["y"] - top) <= 1
            assert box["height"] >= 44 and box["width"] >= 44
        assert page.locator("#admin-workspace").evaluate(
            "el => parseFloat(getComputedStyle(el).paddingBottom)"
        ) >= rect["height"]
        # The full question library genuinely scrolls; the fixed bar must stay reachable.
        page.locator("#tab-search").click()
        expect(page.locator("#search-stats")).to_contain_text("total questions")
        page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
        assert page.evaluate("window.scrollY") > 0
        assert abs(nav.bounding_box()["y"] - rect["y"]) <= 1
        page.locator("#tab-questions").click()
        expect(page.locator("#tab-questions")).to_have_attribute("aria-current", "true")
    else:
        assert nav.evaluate("el => getComputedStyle(el).position") != "fixed"
    if preview_folder:
        page.screenshot(path=f"{preview_folder}/bible-quiz-admin-nav-{width}px.png")

    page.locator("#select-all").check()
    expect(page.locator("#selection-count")).to_have_text("2 selected")
    page.locator("#btn-approve-selected").click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible()
    expect(page.locator("#modal-cancel")).to_be_focused()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    assert not calls
    page.locator("#select-all").uncheck()
    expect(page.locator("#btn-delete-selected")).to_be_disabled()

    page.locator("#tab-search").click()
    expect(page.locator("#search-section h1")).to_be_focused()
    page.locator("#search-input").fill("Which disciple was a fisherman?")
    page.locator("#search-body .expand-btn").click()
    expect(page.locator("#search-body .expand-btn")).to_have_attribute("aria-expanded", "true")
    page.locator("#search-body").get_by_label("Question", exact=True).fill("Which of these disciples was a fisherman?")
    page.locator("#search-body").get_by_role("button", name="Save", exact=True).click()
    expect(page.locator("#search-body .q-text")).to_have_text("Which of these disciples was a fisherman?")
    assert questions[0]["question"] == "Which of these disciples was a fisherman?"
    page.locator("#search-body").get_by_role("button", name="Approve", exact=True).click()
    page.locator("#search-input").fill("Which of these disciples was a fisherman?")
    expect(page.locator("#search-body .status-approved")).to_be_visible()

    page.locator("#tab-questions").click()
    rows.nth(1).get_by_role("button", name="Details").click()
    page.locator('#questions-body button[data-action="del"][data-id="42"]').click()
    expect(page.locator("#modal-cancel")).to_be_focused()
    page.locator("#modal-confirm").click()
    expect(rows).to_have_count(1)

    for tab, table in (("reports", "reports"), ("feedback", "feedback")):
        page.locator(f"#tab-{tab}").click()
        expect(page.locator(f"#tab-{tab}")).to_have_attribute("aria-current", "true")
        page.locator(f"#{table}-body .expand-btn").click()
        page.locator(f"#{table}-body").get_by_role("button", name="Resolve").click()
        page.locator("#modal-confirm").click()
        expect(page.locator(f"#{table}-body .status-resolved")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    assert calls == [
        ("/admin/edit/41", "POST"), ("/admin/approve/41", "POST"),
        ("/admin/delete/42", "DELETE"), ("/admin/resolve-report/72", "POST"),
        ("/admin/resolve-feedback/12", "POST"),
    ], calls
    assert not errors, errors
    page.close()
    print(f"{width}px {theme}: sign-in, selection, search, edits, approval, deletion and resolution passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
        for width, theme in ((320, "dark"), (390, "light"), (800, "light"), (1440, "light")):
            exercise(browser, width, theme, os.environ.get("ADMIN_PREVIEWS"))
        browser.close()
