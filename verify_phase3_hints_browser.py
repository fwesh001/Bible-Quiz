"""Run real hint/score interactions in Chromium without contacting production."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_phase2_browser import ORIGIN, ROOT, STATIC

QUESTIONS = [{
    "question": f"Fixture question {i}?",
    "options": ["Right", "Wrong A", "Wrong B", "Wrong C"],
    "correct": 0,
    "reference": "Genesis 6:14",
    "fact": "Fixture explanation.",
    "category": "Hebrew-Aramaic Scriptures",
    "difficulty": "NORMAL",
} for i in range(10)]


def exercise(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, has_touch=width == 375)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "bible-quiz.test":
            return route.abort()
        if url.path in STATIC:
            return route.fulfill(path=ROOT / STATIC[url.path])
        return route.fulfill(json=[])

    page.route("**/*", serve)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    expect(page.locator("#btn-start")).to_be_visible()
    page.wait_for_function("document.querySelector('#clay-live-skeleton').hidden")
    page.evaluate("bank => { quizQuestionBank = bank; }", QUESTIONS)
    page.locator("#enable-timer-btn").click()
    page.locator("#enable-round-timer-btn").click()
    page.locator("#btn-start").click()

    fifty = page.locator("#btn-hint-fifty")
    clue = page.locator("#btn-hint-clue")
    card = page.locator("#clay-clue-card")
    note = page.locator("#hint-points-note")
    eliminated = page.locator(".clay-option.clay-eliminated")
    expect(fifty).to_have_text("50/50 (2 left)")
    fifty.click()
    expect(eliminated).to_have_count(2)
    for button in eliminated.all():
        expect(button).to_be_disabled()
    snapshot = page.evaluate("({ eliminated: state.questions[0].eliminatedOptions, correct: state.questions[0].correct })")
    assert snapshot["correct"] not in snapshot["eliminated"]
    page.evaluate("showAnswer(state.questions[0].eliminatedOptions[0]); applyFiftyFifty();")
    assert page.evaluate("state.answered === 0 && state.hintsFiftyRemaining === 1")
    expect(note).to_have_text("This question: 50% of base points.")
    clue.click()
    expect(card).to_be_visible()
    expect(card).to_contain_text("Read Genesis chapter 6.")
    assert "6:14" not in card.inner_text()
    expect(note).to_have_text("This question: 37.5% of base points.")
    expect(fifty).to_be_disabled()
    expect(clue).to_be_disabled()

    page.locator("#btn-skip").click()
    expect(page.locator("#progress-text")).to_have_text("Question 2 of 10")
    expect(card).to_be_hidden()
    expect(eliminated).to_have_count(0)
    expect(fifty).to_have_text("50/50 (1 left)")
    expect(clue).to_be_disabled()
    if width == 375:
        first = page.locator("#quiz-nav-ribbon [data-index='0']")
    else:
        first = page.locator(".quiz-sidebar .nav-item[data-index='0']")
    first.click()
    expect(page.locator("#progress-text")).to_have_text("Question 1 of 10")
    expect(card).to_be_visible()
    assert page.evaluate("state.questions[0].eliminatedOptions") == snapshot["eliminated"]
    expect(note).to_have_text("This question: 37.5% of base points.")
    page.locator(f'#opt-{snapshot["correct"]}').click()
    assert page.evaluate("[state.score, state.answered, state.correctCount]") == [0.375, 1, 1]
    first.click()
    expect(fifty).to_be_disabled()
    expect(clue).to_be_disabled()
    assert page.evaluate("state.score") == 0.375

    # Move forward through the real UI, use the last 50/50, and verify submission.
    navigator = "#quiz-nav-ribbon" if width == 375 else ".quiz-sidebar"
    page.locator(f'{navigator} .nav-item[data-index="1"]').click()
    fifty.click()
    assert page.evaluate("state.hintsFiftyRemaining") == 0
    correct = page.evaluate("state.questions[1].correct")
    page.locator(f"#opt-{correct}").click()
    assert page.evaluate("state.score") == 0.875
    page.locator("#btn-submit-quiz").click()
    page.locator("#btn-confirm-submit").click()
    expect(page.locator("#final-score")).to_have_text("0.875")
    expect(page.locator("#final-accuracy")).to_have_text("100%")
    assert page.evaluate("JSON.parse(localStorage.getItem('bible_quiz_stats_v2')).bestScore") == 0.875

    page.locator("#btn-restart").click()
    expect(fifty).to_have_text("50/50 (2 left)")
    expect(clue).to_have_text("Clue (1 left)")
    expect(eliminated).to_have_count(0)
    expect(card).to_be_hidden()
    assert page.evaluate("state.score === 0 && state.questions.every(q => q.scoreMultiplier === 1)")

    # Daily limits, standalone clue score, and timer lock on a hinted question.
    page.evaluate("showScreen('welcome')")
    page.locator("#btn-daily").click()
    assert page.evaluate("state.questions.length") == 5
    expect(fifty).to_have_text("50/50 (1 left)")
    clue.click()
    correct = page.evaluate("state.questions[0].correct")
    page.locator(f"#opt-{correct}").click()
    assert page.evaluate("state.score") == 0.75
    page.locator(f'{navigator} .nav-item[data-index="1"]').click()
    fifty.click()
    page.evaluate("handleAnswerTimeout()")
    expect(fifty).to_be_disabled()
    page.locator(f'{navigator} .nav-item[data-index="0"]').click()
    page.locator(f'{navigator} .nav-item[data-index="1"]').click()
    expect(page.locator("#quiz-options button:disabled")).to_have_count(4)
    assert page.evaluate("state.questions[1].userAnswer === null && state.score === 0.75")
    # A bad live reference must not consume a use or points. Hint penalties affect
    # the base award, not the 3-answer streak bonus.
    page.evaluate("""() => {
      quizQuestionBank = quizQuestionBank.map(q => ({...q, reference: 'Unknown Book 4:2'}));
      showScreen('welcome');
    }""")
    page.locator("#btn-start").click()
    expect(clue).to_have_text("No scripture clue")
    expect(clue).to_be_disabled()
    page.evaluate("revealScriptureClue()")
    assert page.evaluate("state.hintsClueRemaining === 1 && state.questions[0].scoreMultiplier === 1")
    for index in range(3):
        if index == 2:
            fifty.click()
        correct = page.evaluate("state.questions[state.index].correct")
        page.locator(f"#opt-{correct}").click()
        if index != 2:
            page.evaluate("nextQuestion()")
    assert page.evaluate("[state.score, state.bonuses3, state.correctCount]") == [3.5, 1, 3]
    assert not errors, errors
    page.close()
    print(f"{width}px: 50/50 and clue limits, score and accuracy, skip/revisit, timeout, and restart passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
        for width in (375, 1200):
            exercise(browser, width)
        browser.close()
