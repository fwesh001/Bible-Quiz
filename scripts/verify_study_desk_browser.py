"""Landing page checks using the real frontend with an isolated fixture API."""
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_phase2_browser import ORIGIN, ROOT, STATIC


def exercise(browser, width, color_scheme):
    page = browser.new_page(viewport={"width": width, "height": 900},
                            color_scheme=color_scheme, reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if url.path in STATIC:
            return route.fulfill(path=ROOT / STATIC[url.path])
        return route.fulfill(json=[])

    page.route("**/*", serve)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    toggle = page.locator("#welcome-setup-toggle")
    setup = page.locator("#category")
    daily = page.locator("#btn-daily")
    saved = page.locator("#welcome-saved > summary")
    expect(toggle).to_be_visible()
    if color_scheme == "dark":
        page.locator("#sidebar-toggle").click()
        page.locator("#setting-theme").select_option("dark")
        page.locator("#btn-close-sidebar").click()
    expect(setup).to_be_hidden()
    assert toggle.bounding_box()["height"] >= 44
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
    if width < 768:
        assert toggle.bounding_box()["y"] < daily.bounding_box()["y"]
    if width >= 1200:
        assert page.locator(".container").evaluate("n => getComputedStyle(n).maxWidth") == "none"
        assert page.locator(".study-scene").bounding_box()["x"] > toggle.bounding_box()["x"]

    toggle.focus()
    page.keyboard.press("Enter")
    expect(setup).to_be_visible()
    page.locator("#num-questions").fill("3")
    page.locator("#btn-start").click()
    expect(page.locator("#progress-text")).to_have_text("Question 1 of 3")
    page.locator("#btn-bookmark-current").click()
    question = page.locator("#question-text").inner_text()
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    page.locator("#btn-home").click()
    page.reload(wait_until="domcontentloaded")
    saved.click()
    expect(page.locator("#welcome-bookmark-view")).to_contain_text(question)
    page.locator("#welcome-bookmark-view .bookmark-btn").click()
    expect(page.locator("#welcome-bookmark-view")).to_contain_text("No bookmarks yet.")

    page.get_by_text("Reveal the answer", exact=True).click()
    expect(page.locator(".study-answer p")).to_contain_text("Solomon.")
    expect(page.locator(".study-answer p")).to_contain_text("1 Kings 3:5–12")
    expect(setup).to_be_hidden()
    daily.click()
    expect(page.locator("#progress-text")).to_have_text("Question 1 of 5")
    assert not errors, errors
    page.close()
    print(f"{width}px {color_scheme}: setup, quick answer, saved questions, and Daily Challenge passed.")


if __name__ == "__main__":
    import os
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
        for width, scheme in ((320, "light"), (375, "dark"), (768, "light"), (1200, "dark"), (1440, "light"), (2560, "light")):
            exercise(browser, width, scheme)
        browser.close()
