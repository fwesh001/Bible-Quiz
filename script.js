// Bible Quiz Game Logic

// ========================
// ========================
// ========================
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

// Same-origin by default, including custom local ports.
const API_BASE = document.querySelector('meta[name="quiz-api-base"]')?.content.trim().replace(/\/$/, '') || '';

async function parseJsonResponse(res) {
  const raw = await res.text();
  let data = null;

  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      if (res.ok) {
        throw new Error('Server returned an invalid JSON response');
      }
    }
  }

  if (!res.ok) {
    throw new Error((data && data.message) || `Request failed (${res.status})`);
  }

  return data;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededPick(arr, count, seed) {
  const rng = mulberry32(seed);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, Math.min(count, a.length));
}

// Shuffle with optional RNG (for deterministic daily mode)
function shuffleWithRng(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const r = rng ? rng() : Math.random();
    const j = Math.floor(r * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// For each question, shuffle options and update the correct index to match the new order
function randomizeOptionsForQuestions(questions, seed) {
  return questions.map((q, idx) => {
    const opts = q.options.slice();
    const correctText = opts[q.correct];
    const rng = (typeof seed === 'number') ? mulberry32(seed + idx) : null;
    const shuffled = shuffleWithRng(opts, rng);
    const newCorrect = Math.max(0, shuffled.indexOf(correctText));
    return {
      ...q, options: shuffled, correct: newCorrect, userAnswer: undefined,
      fiftyUsed: false, eliminatedOptions: [], clueRevealed: false, clueText: '', scoreMultiplier: 1
    };
  });
}

// ========================
// Preferences are available without sound or persistent browser storage.
SettingsManager.migrateIfNeeded();
let preferences = SettingsManager.loadSettings();

// ========================
// Game State
// ========================
const state = {
  questions: [],
  index: 0,
  score: 0,
  correctCount: 0,
  answered: 0,
  streak: 0,
  longestStreak: 0,
  bonuses3: 0,
  bonuses5: 0,
  missed: [],
  hintsFiftyRemaining: 0,
  hintsClueRemaining: 0,
  timerEnabled: true,
  roundTimerEnabled: true,
  zen: false,
  hintsAllowed: true,
  recordedResults: false,
  practiceQuestions: [],
  accepting: true,
  mode: 'normal', // 'normal' | 'daily' | 'practice'
  category: 'All',
  difficulty: 'All',
  bookmarks: [] // list of question objects or IDs
};

// ========================
// Local Storage
// ========================
const STORAGE_KEYS = {
  BOOKMARKS: 'bibleQuizBookmarks'
};


function loadHigh() { return SettingsManager.loadStats(); }

// ========================
// Toast helper
// ========================
function showToast(message, type = 'info', timeout = 3500) {
  try {
    const container = document.getElementById('toast-container');
    if (!container) return; // no-op if missing
    const t = document.createElement('div');
    t.className = 'toast ' + (type || 'info');
    t.textContent = message;
    container.appendChild(t);
    // Auto-remove after timeout with fade-out
    const removeAfter = Math.max(800, timeout);
    setTimeout(() => {
      t.style.animation = 'toast-out 240ms ease-in forwards';
      setTimeout(() => { try { container.removeChild(t); } catch (e) { } }, 260);
    }, removeAfter);
  } catch (err) {
    // Fallback to console if toast creation fails
    try { console.warn('Toast failed:', message, err); } catch (e) { }
  }
}

function loadBookmarks() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.BOOKMARKS));
    if (!Array.isArray(saved)) return [];
    const unique = new Map();
    for (const q of saved) {
      if (!q || typeof q.question !== 'string' || !q.question.trim() || !Array.isArray(q.options)) continue;
      unique.set(getQuestionKey(q), q);
    }
    return [...unique.values()];
  } catch { return []; }
}
function saveBookmarks(arr) { try { localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(arr)); } catch {} }


// ========================
// DOM Refs
// ========================
const screens = {
  welcome: $('#screen-welcome'),
  quiz: $('#screen-quiz'),
  study: $('#screen-study'),
  results: $('#screen-results')
};
const els = {
  category: $('#category'),
  difficulty: $('#difficulty'),
  numQuestions: $('#num-questions'),
  enableTimer: $('#enable-timer'),
  start: $('#btn-start'),
  daily: $('#btn-daily'),
  skip: $('#btn-skip'),
  timer: $('#timer'),
  timerFill: $('#timer-fill'),
  qText: $('#question-text'),
  opts: [$('#opt-0'), $('#opt-1'), $('#opt-2'), $('#opt-3')],
  feedback: $('#feedback'),
  ref: $('#ref'),
  fact: $('#fact'),
  progress: $('#progress-text'),
  finalScore: $('#final-score'),
  finalAccuracy: $('#final-accuracy'),
  finalLongest: $('#final-longest'),
  finalBonuses: $('#final-bonuses'),
  encouragement: $('#encouragement'),
  restart: $('#btn-restart'),
  home: $('#btn-home'),
  bestScore: $('#best-score'),
  bestAcc: $('#best-accuracy'),
  bestStreak: $('#longest-streak-best'),
  achievementsBox: $('#achievements'),
  missedList: $('#missed-list'),
  navList: $('#nav-list'),
  submitDuring: $('#btn-submit-quiz'),
  modalSubmit: $('#modal-submit'),
  modalSubmitConfirm: $('#btn-confirm-submit'),
  modalSubmitCancel: $('#btn-cancel-submit'),
  roundTimerBarOuter: document.getElementById('round-timer-bar-outer'),
  roundTimerBarFill: document.getElementById('round-timer-bar-fill'),
  roundTimerLabel: document.getElementById('round-timer-label'),
  questionTimerLabel: document.getElementById('question-timer-label'),
  questionTimerBarOuter: document.getElementById('question-timer-bar-outer'),
  questionTimerBarFill: document.getElementById('question-timer-bar-fill'),
  questionTimerBarLabel: document.getElementById('question-timer-bar-label'),
  roundTimeInput: document.getElementById('round-time'),
  questionTimeInput: document.getElementById('question-time'),
  questionReviewList: document.getElementById('question-review-list'),
  bookmarkView: document.getElementById('bookmark-view'),
  btnShowBookmarks: document.getElementById('btn-show-bookmarks'),
  btnShowResultsMsg: document.getElementById('btn-show-results-msg'), // toggle back to stats
  btnBookmarkCurrent: document.getElementById('btn-bookmark-current'),
  quizNavRibbon: document.getElementById('quiz-nav-ribbon'),
  liveSkeleton: document.getElementById('clay-live-skeleton'),
  inGameSkeleton: document.getElementById('in-game-skeleton'),
  resultsSkeleton: document.getElementById('results-skeleton'),
  resultsContent: document.getElementById('results-content'),
  quizGridContent: document.getElementById('quiz-grid-content'),
  btnHintFifty: document.getElementById('btn-hint-fifty'),
  btnHintClue: document.getElementById('btn-hint-clue'),
  hintFiftyLabel: document.getElementById('hint-fifty-label'),
  hintClueLabel: document.getElementById('hint-clue-label'),
  hintPointsNote: document.getElementById('hint-points-note'),
  clayClueCard: document.getElementById('clay-clue-card'),
  clayClueText: document.getElementById('clay-clue-text')
};

// The bundled bank is a const in questions.js. Treat approved questions as
// additions, without mutating or discarding the static bank.
const bundledQuestions = typeof bibleQuestions === 'undefined' ? [] : bibleQuestions;
let quizQuestionBank = bundledQuestions;

function withApprovedQuestions(approved) {
  const key = ({ question }) => question.trim().replace(/\s+/g, ' ').toLowerCase();
  const seen = new Set(bundledQuestions.map(key));
  const additions = approved.filter(q => {
    if (!q || typeof q.question !== 'string' || !q.question.trim()
      || !Array.isArray(q.options) || q.options.length !== 4
      || !q.options.every(option => typeof option === 'string' && option.trim())
      || new Set(q.options.map(option => option.trim().toLowerCase())).size !== 4
      || !Number.isInteger(q.correct) || q.correct < 0 || q.correct >= 4) return false;
    const id = key(q);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return [...bundledQuestions, ...additions];
}

// Overlay placeholders while the final content keeps its place in the layout.
function setStageLoading(skeleton, loading) {
  const stage = skeleton.parentElement;
  stage.setAttribute('aria-busy', String(loading));
  skeleton.hidden = !loading;
  for (const child of stage.children) {
    if (child !== skeleton) child.inert = loading;
  }
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

async function loadLiveQuestions() {
  setStageLoading(els.liveSkeleton, true);
  const controller = new AbortController();
  // Keep a slow or unavailable API from delaying the bundled quiz indefinitely.
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(API_BASE + '/questions/live', { signal: controller.signal });
    const data = await parseJsonResponse(response);
    if (Array.isArray(data) && data.length > 0) quizQuestionBank = withApprovedQuestions(data);
  } catch (error) {
    console.warn('Live questions unavailable, using the bundled questions.', error.message);
  } finally {
    clearTimeout(timeout);
    setStageLoading(els.liveSkeleton, false);
  }
}

loadLiveQuestions();

// ========================
// Screen Navigation
// ========================
function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name].classList.add('active');
  AudioController.setRoundActive(name === 'quiz' || name === 'study');
  if (name === 'welcome' && welcomeSaved.open) {
    state.bookmarks = loadBookmarks();
    renderBookmarks(welcomeBookmarkView);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ========================
// Game Setup & Flow (with round & question timers)
// ========================
let roundTimer = null;
let roundTimeTotal = 180; // default, will be set from input
let roundTimeLeft = 180;
let questionTimer = null;
let questionTimeTotal = 20; // default, will be set from input
let questionTimeLeft = 20;
let questionRevealTimer;
let nextQuestionTimer;

function startQuiz(mode = 'normal', practiceQuestions = state.practiceQuestions) {
  AudioController.unlock();
  if (mode !== 'practice') saveWelcomePreferences();
  if (mode === 'practice' && !practiceQuestions.length) return;
  state.mode = mode;
  state.category = els.category.value;
  state.difficulty = els.difficulty ? els.difficulty.value : 'All';
  const gameplay = preferences.gameplay;
  state.zen = mode === 'practice' || gameplay.questionTimerDuration === 0;
  state.timerEnabled = !state.zen && gameplay.questionTimerEnabled;
  state.roundTimerEnabled = !state.zen && gameplay.roundTimerEnabled && gameplay.roundTimerDuration > 0;
  state.hintsAllowed = gameplay.hintsAllowed;
  state.practiceQuestions = mode === 'practice' ? practiceQuestions.slice() : [];
  state.recordedResults = false;
  state.index = 0;
  state.score = 0;
  state.correctCount = 0;
  state.answered = 0;
  state.streak = 0;
  state.longestStreak = 0;
  state.bonuses3 = 0;
  state.bonuses5 = 0;
  state.missed = [];
  state.accepting = true;
  state.bookmarks = loadBookmarks();


  roundTimeTotal = gameplay.roundTimerDuration;
  roundTimeLeft = roundTimeTotal;
  questionTimeTotal = gameplay.questionTimerDuration;
  questionTimeLeft = questionTimeTotal;
  stopRoundTimer();
  stopQuestionTimer();

  let pool = quizQuestionBank;
  if (state.mode === 'normal') {
    const category = normalizeScriptureCategory(state.category);
    const categoryPool = category === SCRIPTURE_CATEGORIES.ALL
      ? quizQuestionBank
      : quizQuestionBank.filter(q => category && normalizeScriptureCategory(q.category) === category);
    const difficulty = (state.difficulty || 'All').toUpperCase();
    pool = difficulty === 'ALL'
      ? categoryPool
      : categoryPool.filter(q => (q.difficulty || 'NORMAL').toUpperCase() === difficulty);
    if (!pool.length && categoryPool.length && difficulty !== 'ALL') {
      showToast('No questions match the selected Category and Difficulty. Showing all difficulties instead.', 'warn', 4500);
      state.difficulty = 'All';
      if (els.difficulty) els.difficulty.value = 'All';
      pool = categoryPool;
    }
  }

  if (state.mode === 'practice') {
    state.questions = randomizeOptionsForQuestions(state.practiceQuestions);
  } else if (state.mode === 'daily') {
    const today = new Date();
    const seed = parseInt(`${today.getFullYear()}${(today.getMonth() + 1).toString().padStart(2, '0')}${today.getDate().toString().padStart(2, '0')}`);
    // Pick questions deterministically and also shuffle options deterministically
    const picked = seededPick(quizQuestionBank, 5, seed);
    state.questions = randomizeOptionsForQuestions(picked, seed);
  } else {
    const count = Math.min(gameplay.numQuestions, pool.length);
    // Shuffle question order randomly, then randomize options randomly
    const picked = shuffle(pool).slice(0, count);
    state.questions = randomizeOptionsForQuestions(picked);
  }

  if (!state.questions.length) {
    showToast('No questions are available for this selection.', 'warn');
    return;
  }
  state.hintsFiftyRemaining = !state.hintsAllowed ? 0 : state.questions.length <= 5 ? 1 : 2;
  state.hintsClueRemaining = state.hintsAllowed ? 1 : 0;
  showScreen('quiz');
  buildNavigator();
  renderQuestion();
  startRoundTimer();
}

function startRoundTimer() {
  if (!state.roundTimerEnabled) {
    clearInterval(roundTimer);
    roundTimer = null;
    if (els.roundTimerBarOuter) {
      els.roundTimerBarOuter.style.display = 'none';
    }
    return;
  }

  if (els.roundTimerBarOuter) {
    els.roundTimerBarOuter.style.display = 'flex';
  }
  // Reset round timer bar
  updateRoundTimerBar();
  clearInterval(roundTimer);
  const deadline = performance.now() + roundTimeTotal * 1000;
  roundTimer = setInterval(() => {
    roundTimeLeft = Math.max(0, (deadline - performance.now()) / 1000);
    updateRoundTimerBar();
    if (roundTimeLeft <= 0) {
      clearInterval(roundTimer);
      clearInterval(questionTimer);
      endRoundDueToTimeout();
    }
  }, 200);
}

function updateRoundTimerBar() {
  if (!els.roundTimerBarFill || !els.roundTimerLabel) return;
  const pct = Math.max(0, (roundTimeLeft / Math.max(1, roundTimeTotal)));
  els.roundTimerBarFill.style.width = (pct * 100) + '%';
  els.roundTimerBarFill.style.transform = 'scaleX(' + pct + ')';
  // Color gradient: green > yellow > red
  let bg = 'linear-gradient(90deg, #22c55e 0%, #facc15 60%, #ef4444 100%)';
  if (pct <= 0.2) bg = 'linear-gradient(90deg, #ef4444 0%, #ef4444 100%)';
  else if (pct <= 0.4) bg = 'linear-gradient(90deg, #facc15 0%, #ef4444 100%)';
  els.roundTimerBarFill.style.background = bg;
  // Update label
  const min = Math.floor(roundTimeLeft / 60);
  const sec = Math.floor(roundTimeLeft % 60);
  els.roundTimerLabel.textContent = `${min}:${sec.toString().padStart(2, '0')}`;
}

function buildNavigator() {
  // 1. Sidebar list (tablet/desktop)
  if (els.navList) {
    els.navList.innerHTML = '';
    state.questions.forEach((_, i) => {
      const btn = document.createElement('button');
      btn.className = 'nav-item';
      btn.type = 'button';
      btn.textContent = String(i + 1);
      btn.dataset.index = String(i);
      btn.addEventListener('click', () => {
        stopQuestionTimer();
        state.streak = 0; // jumping breaks streak
        state.index = i;
        renderQuestion(true);
      });
      els.navList.appendChild(btn);
    });
  }

  // 2. Horizontal scrollable ribbon (mobile)
  if (els.quizNavRibbon) {
    els.quizNavRibbon.innerHTML = '';
    state.questions.forEach((_, i) => {
      const pill = document.createElement('button');
      pill.className = 'quiz-nav-pill nav-item';
      pill.type = 'button';
      pill.textContent = String(i + 1);
      pill.dataset.index = String(i);
      pill.setAttribute('aria-label', `Question ${i + 1}`);
      pill.addEventListener('click', () => {
        stopQuestionTimer();
        state.streak = 0;
        state.index = i;
        renderQuestion(true);
      });
      els.quizNavRibbon.appendChild(pill);
    });
  }

  updateNavigator();
}

function updateNavigator() {
  // Update desktop sidebar items
  if (els.navList) {
    const items = Array.from(els.navList.querySelectorAll('.nav-item'));
    items.forEach((el, i) => {
      el.classList.remove('current');
      el.classList.toggle('current', i === state.index);
    });
  }

  // Update mobile ribbon pills and smooth scroll active pill into view
  if (els.quizNavRibbon) {
    const pills = Array.from(els.quizNavRibbon.querySelectorAll('.quiz-nav-pill'));
    pills.forEach((el, i) => {
      el.classList.remove('current');
      el.classList.toggle('current', i === state.index);
    });

    const activePill = els.quizNavRibbon.querySelector(`.quiz-nav-pill[data-index="${state.index}"]`);
    if (activePill && els.quizNavRibbon.clientWidth) {
      const ribbon = els.quizNavRibbon;
      const center = activePill.getBoundingClientRect().left - ribbon.getBoundingClientRect().left
        + ribbon.scrollLeft + (activePill.offsetWidth - ribbon.clientWidth) / 2;
      ribbon.scrollTo({ left: center, behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    }
  }
}

function markNav(i, status) {
  if (els.navList) {
    const item = els.navList.querySelector(`.nav-item[data-index="${i}"]`);
    if (item) {
      item.classList.remove('correct', 'wrong', 'skipped');
      if (status) item.classList.add(status);
    }
  }

  if (els.quizNavRibbon) {
    const pill = els.quizNavRibbon.querySelector(`.quiz-nav-pill[data-index="${i}"]`);
    if (pill) {
      pill.classList.remove('correct', 'wrong', 'skipped');
      if (status) pill.classList.add(status);
    }
  }
}

function canAcceptQuestion(q) {
  return q && q.userAnswer === undefined && state.accepting && screens.quiz.classList.contains('active')
    && !els.modalSubmit?.classList.contains('show');
}

function updateHintButtonsUI(q = state.questions[state.index]) {
  const canUseHint = canAcceptQuestion(q);
  if (els.btnHintFifty) {
    els.btnHintFifty.disabled = !canUseHint || q.fiftyUsed || state.hintsFiftyRemaining <= 0 || !hasFiftyFiftyChoices(q);
    els.hintFiftyLabel.textContent = q?.fiftyUsed ? '50/50 used' : `50/50 (${state.hintsFiftyRemaining} left)`;
  }
  if (els.btnHintClue) {
    const hasClue = Boolean(getScriptureClue(q));
    els.btnHintClue.disabled = !canUseHint || q.clueRevealed || state.hintsClueRemaining <= 0 || !hasClue;
    els.hintClueLabel.textContent = q?.clueRevealed ? 'Clue shown' : !hasClue ? 'No scripture clue'
      : `Clue (${state.hintsClueRemaining} left)`;
  }
  const bar = document.getElementById('hint-controls-bar');
  if (bar) bar.hidden = !state.hintsAllowed;
  if (els.hintPointsNote) {
    els.hintPointsNote.hidden = !state.hintsAllowed;
    const points = q?.scoreMultiplier ?? 1;
    const explanation = points < 1 ? `This question: ${points * 100}% of base points.` : '50/50: half points. Clue: 75% points.';
    if (els.hintPointsNote.textContent !== explanation) els.hintPointsNote.textContent = explanation;
  }
}

function renderEliminatedOptions(q) {
  if (!q.fiftyUsed || !Array.isArray(q.eliminatedOptions)) return;
  for (const index of q.eliminatedOptions) {
    const button = els.opts[index];
    if (!button) continue;
    button.classList.add('clay-eliminated');
    button.disabled = true;
    button.setAttribute('aria-disabled', 'true');
  }
}

function renderScriptureClue(q) {
  if (!els.clayClueCard || !els.clayClueText) return;
  els.clayClueCard.hidden = !q.clueRevealed;
  els.clayClueText.textContent = q.clueRevealed ? q.clueText : '';
}

function applyFiftyFifty() {
  const q = state.questions[state.index];
  if (!canAcceptQuestion(q) || q.fiftyUsed || state.hintsFiftyRemaining <= 0 || !hasFiftyFiftyChoices(q)) return;
  const wrong = q.options.map((_, index) => index).filter(index => index !== q.correct);
  q.eliminatedOptions = shuffle(wrong).slice(0, 2);
  q.fiftyUsed = true;
  q.scoreMultiplier *= FIFTY_MULTIPLIER;
  state.hintsFiftyRemaining--;
  renderEliminatedOptions(q);
  updateHintButtonsUI(q);
  AudioController.fifty();
}

function revealScriptureClue() {
  const q = state.questions[state.index];
  if (!canAcceptQuestion(q) || q.clueRevealed || state.hintsClueRemaining <= 0) return;
  const text = getScriptureClue(q);
  if (!text) return;
  q.clueText = text;
  q.clueRevealed = true;
  q.scoreMultiplier *= CLUE_MULTIPLIER;
  state.hintsClueRemaining--;
  renderScriptureClue(q);
  updateHintButtonsUI(q);
  AudioController.clue();
}

function renderQuestion(transition = false) {
  clearTimeout(nextQuestionTimer);
  clearTimeout(questionRevealTimer);
  const showPlaceholder = transition && !reduceMotion.matches;
  setStageLoading(els.inGameSkeleton, showPlaceholder);
  if (showPlaceholder) {
    questionRevealTimer = setTimeout(() => setStageLoading(els.inGameSkeleton, false), 120);
  }
  const q = state.questions[state.index];
  els.qText.textContent = q.question;

  els.opts.forEach((btn, i) => {
    btn.classList.remove('correct', 'wrong', 'disabled', 'clay-eliminated');
    const textSpan = btn.querySelector('.opt-text') || btn.querySelector('.option-text');
    if (textSpan) textSpan.textContent = q.options[i];
    btn.disabled = false;
    btn.removeAttribute('aria-disabled');
  });

  // Keep hints bound to the shuffled question instance on both navigators.
  renderEliminatedOptions(q);
  renderScriptureClue(q);
  const label = state.mode === 'practice' ? 'Practice question' : 'Question';
  els.progress.textContent = `${label} ${state.index + 1} of ${state.questions.length}`;

  els.feedback.classList.remove('show');
  els.ref.textContent = '';
  els.fact.textContent = '';
  if (els.ref) els.ref.classList.remove('show');
  if (els.fact) els.fact.classList.remove('show');

  // Update bookmark button state
  if (els.btnBookmarkCurrent) {
    const qKey = getQuestionKey(q);
    const isBookmarked = state.bookmarks.some(b => getQuestionKey(b) === qKey);
    els.btnBookmarkCurrent.textContent = isBookmarked ? '★' : '☆';
    els.btnBookmarkCurrent.classList.toggle('active', isBookmarked);
    els.btnBookmarkCurrent.title = isBookmarked ? 'Remove Bookmark' : 'Bookmark for later';
  }

  // If this question was already answered, lock the options and show feedback
  if (q.userAnswer !== undefined) {
    const correctIdx = q.correct;
    els.opts.forEach((btn, i) => {
      btn.classList.add('disabled');
      if (i === correctIdx) btn.classList.add('correct');
      if (q.userAnswer !== null && i === q.userAnswer && q.userAnswer !== correctIdx) btn.classList.add('wrong');
      btn.disabled = true;
    });
    // show saved fact/reference
    els.ref.textContent = q.reference || '';
    if (els.ref) els.ref.classList.add('show');
    els.fact.textContent = q.fact || '';
    if (els.fact) els.fact.classList.add('show');
    state.accepting = false;
    stopQuestionTimer();
    updateHintButtonsUI(q);
    updateNavigator();
    return;
  }

  updateNavigator();

  // Per-question timer logic (circular)
  const chip = document.getElementById('question-timer-chip');
  const icon = chip?.querySelector('use');
  icon?.setAttribute('href', state.zen ? '#icon-scroll' : '#icon-timer');
  if (state.timerEnabled) {
    startQuestionTimerCircle();
  } else {
    stopQuestionTimer();
    if (els.questionTimerArc) {
      els.questionTimerArc.setAttribute('stroke-dashoffset', '0');
      els.questionTimerArc.setAttribute('stroke', '#22c55e');
    }
    if (els.questionTimerLabel) {
      els.questionTimerLabel.textContent = state.zen ? 'Zen' : 'OFF';
    }
  }

  state.accepting = true;
  updateHintButtonsUI(q);
}


// Use elapsed time, not callback counts; throttled tabs cannot speed up the clock.
function startQuestionTimerCircle() {
  stopQuestionTimer();
  questionTimeLeft = questionTimeTotal;
  const deadline = performance.now() + questionTimeTotal * 1000;
  let warned = 6;
  updateQuestionTimerCircle();
  questionTimer = setInterval(() => {
    questionTimeLeft = Math.max(0, (deadline - performance.now()) / 1000);
    updateQuestionTimerCircle();
    const seconds = Math.ceil(questionTimeLeft);
    if (seconds > 0 && seconds <= 5 && seconds < warned) {
      warned = seconds;
      AudioController.tick();
    }
    if (questionTimeLeft <= 0) {
      stopQuestionTimer();
      handleAnswerTimeout();
    }
  }, 150);
}

function stopQuestionTimer() {
  if (questionTimer) {
    clearInterval(questionTimer);
    questionTimer = null;
  }
}

function updateQuestionTimerCircle() {
  if (!els.questionTimerLabel) return;
  const pct = Math.max(0, questionTimeLeft / questionTimeTotal);
  // SVG circle: circumference = 2 * PI * r = 2*PI*20 = ~125.66
  const CIRC = 125.66;
  if (els.questionTimerArc) {
    els.questionTimerArc.setAttribute('stroke-dasharray', CIRC);
    els.questionTimerArc.setAttribute('stroke-dashoffset', (CIRC * (1 - pct)).toFixed(2));
  }
  // Color: green > yellow > red
  let color = '#22c55e';
  if (pct <= 0.2) color = '#ef4444';
  else if (pct <= 0.4) color = '#facc15';
  if (els.questionTimerArc) {
    els.questionTimerArc.setAttribute('stroke', color);
  }
  els.questionTimerLabel.textContent = `${Math.ceil(questionTimeLeft)}s`;
}

function endRoundDueToTimeout() {
  // End the round immediately if round timer expires
  stopQuestionTimer();
  stopRoundTimer();
  showResults();
}

function stopRoundTimer() {
  if (roundTimer) {
    clearInterval(roundTimer);
    roundTimer = null;
  }
}

function handleAnswerTimeout() {
  if (els.modalSubmit?.classList.contains('show')) showSubmitModal(false);
  showAnswer(null); // Timed out: record a miss and lock the question.
}

function showAnswer(chosenIndex) {
  const q = state.questions[state.index];
  if (!canAcceptQuestion(q)) return;
  if (chosenIndex !== null && (!Number.isInteger(chosenIndex) || chosenIndex < 0
    || chosenIndex >= q.options.length || q.eliminatedOptions.includes(chosenIndex))) return;

  state.accepting = false;
  stopQuestionTimer();
  const correctIdx = q.correct;
  q.userAnswer = chosenIndex;
  const bookmarked = state.bookmarks.findIndex(item => getQuestionKey(item) === getQuestionKey(q));
  if (bookmarked !== -1) {
    state.bookmarks[bookmarked] = q;
    saveBookmarks(state.bookmarks);
  }
  updateHintButtonsUI(q);

  els.opts.forEach((btn, i) => {
    btn.classList.add('disabled');
    btn.disabled = true;
    if (i === correctIdx) btn.classList.add('correct');
  });

  if (chosenIndex !== null && chosenIndex !== correctIdx) {
    els.opts[chosenIndex].classList.add('wrong');
  }
  // mark navigator status for this question
  if (chosenIndex === correctIdx) {
    markNav(state.index, 'correct');
  } else if (chosenIndex === null) {
    markNav(state.index, 'skipped');
  } else {
    markNav(state.index, 'wrong');
  }

  // Score & streaks
  state.answered++;
  if (chosenIndex === correctIdx) {
    state.correctCount++;
    state.score += q.scoreMultiplier; // Base points only; streak bonuses are unchanged.
    state.streak++;
    if (state.streak === 3) { state.score += 1; state.bonuses3++; }
    if (state.streak === 5) { state.score += 2; state.bonuses5++; }
    state.longestStreak = Math.max(state.longestStreak, state.streak);
    AudioController.correct();
  } else {
    state.streak = 0;
    state.missed.push(q);
    AudioController.wrong();
  }

  // Show inline fact and reference under the question
  els.ref.textContent = q.reference;
  if (els.ref) els.ref.classList.add('show');
  els.fact.textContent = q.fact;
  if (els.fact) els.fact.classList.add('show');

  // Next question after delay
  nextQuestionTimer = setTimeout(nextQuestion, 3000);
}

function nextQuestion() {
  state.index++;
  if (state.index >= state.questions.length) {
    stopQuestionTimer();
    stopRoundTimer();
    showResults();
    return;
  }
  renderQuestion(true);
}

function showResults() {
  state.accepting = false;
  showSubmitModal(false);
  clearTimeout(nextQuestionTimer);
  clearTimeout(questionRevealTimer);
  setStageLoading(els.inGameSkeleton, false);
  stopQuestionTimer();
  stopRoundTimer();

  // Fill results before switching screens. The loading layer can disappear
  // without changing the results' height or moving the footer.
  renderResults();
  const showPlaceholder = !reduceMotion.matches;
  setStageLoading(els.resultsSkeleton, showPlaceholder);
  showScreen('results');
  if (showPlaceholder) {
    setTimeout(() => setStageLoading(els.resultsSkeleton, false), 160);
  }
}

// The review and bookmarks also render server-supplied question text.
function escapeQuizText(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, character => entities[character]);
}

function renderResults() {
  const accuracy = state.answered ? Math.round((state.correctCount / state.answered) * 100) : 0;
  if (els.finalScore) els.finalScore.textContent = state.score;
  if (els.finalAccuracy) els.finalAccuracy.textContent = accuracy + '%';
  if (els.finalLongest) els.finalLongest.textContent = state.longestStreak;
  if (els.finalBonuses) els.finalBonuses.textContent = state.bonuses3 + state.bonuses5;

  const msg = encouragementFor(accuracy);
  if (els.encouragement) {
    els.encouragement.textContent = msg.text;
    els.encouragement.title = msg.ref;
  }

  const practiceButton = document.getElementById('btn-practice-missed');
  if (practiceButton) practiceButton.hidden = state.missed.length === 0;

  // Practice doesn't farm achievements, high scores, or official quiz totals.
  if (state.mode !== 'practice' && !state.recordedResults) {
    const high = loadHigh();
    SettingsManager.saveStats({
      ...high,
      bestScore: Math.max(high.bestScore || 0, state.score),
      bestAccuracy: Math.max(high.bestAccuracy || 0, accuracy),
      bestStreak: Math.max(high.bestStreak || 0, state.longestStreak),
      totalQuizzesPlayed: high.totalQuizzesPlayed + 1,
      totalQuestionsAnswered: high.totalQuestionsAnswered + state.answered,
      totalCorrectAnswers: high.totalCorrectAnswers + state.correctCount,
      dailyChallengesCompleted: high.dailyChallengesCompleted + (state.mode === 'daily' ? 1 : 0),
      lastPlayedDate: new Date().toISOString()
    });
    state.recordedResults = true;
  }
  renderAchievements(evaluateAchievements(accuracy, state.mode !== 'practice'));

  // Full question review list
  if (els.questionReviewList) {
    els.questionReviewList.innerHTML = '';
    state.questions.forEach((q, idx) => {
      let userAnswer = null;
      let wasCorrect = false;
      if (q.userAnswer !== undefined && q.userAnswer !== null) {
        userAnswer = q.options[q.userAnswer];
        wasCorrect = q.userAnswer === q.correct;
      }

      const item = document.createElement('div');
      item.className = 'question-review-item clay-card ' + (wasCorrect ? 'correct' : 'wrong');

      const qKey = getQuestionKey(q);
      const isBookmarked = state.bookmarks.some(b => getQuestionKey(b) === qKey);

      item.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <div class="question-review-q">Q${idx + 1}: ${escapeQuizText(q.question)}</div>
          <button class="bookmark-btn ${isBookmarked ? 'active' : ''}" title="${isBookmarked ? 'Remove Bookmark' : 'Bookmark for later'}" data-idx="${idx}">
            ${isBookmarked ? '★' : '☆'}
          </button>
        </div>
        <div class="question-review-category" style="color:var(--clay-primary); font-size:0.92rem; margin-top:2px;">Category: ${escapeQuizText(scriptureCategoryLabel(q.category))}</div>
        <div class="question-review-user" style="margin-top:4px;">Your answer: <span class="${wasCorrect ? 'question-review-correct' : 'question-review-wrong'}">${userAnswer !== null ? escapeQuizText(userAnswer) : '<i>Skipped</i>'}</span></div>
        <div>Correct answer: <span class="question-review-correct" style="color:var(--clay-olive); font-weight:600;">${escapeQuizText(q.options[q.correct])}</span></div>
        <div class="question-review-fact" style="margin-top:4px;">Fact: ${escapeQuizText(q.fact || '')}</div>
        <div class="question-review-ref" style="color:var(--clay-primary); font-family:var(--font-scripture); font-weight:700;">Reference: ${escapeQuizText(q.reference || '')}</div>
      `;

      item.querySelector('.bookmark-btn').addEventListener('click', (e) => {
        const btn = e.currentTarget;
        const qIdx = parseInt(btn.dataset.idx, 10);
        const question = state.questions[qIdx];
        toggleBookmark(question, btn);
      });

      els.questionReviewList.appendChild(item);
    });
  }

  // Update welcome stats now (so returning home shows latest)
  updateWelcomeStats();
}

function encouragementFor(accuracy) {
  if (accuracy >= 85) return { text: '“.”', ref: '.' };
  if (accuracy >= 60) return { text: '“.”', ref: '.' };
  return { text: '“.”', ref: '.' };
}

function evaluateAchievements(accuracy, record = true) {
  const ach = SettingsManager.loadAchievements();
  const earned = [];

  function gain(key, title, desc) {
    if (!record) return present(key, title, desc);
    ach[key] = { id: key, title, description: desc, earned: true,
      earnedAt: ach[key]?.earned ? ach[key].earnedAt ?? null : new Date().toISOString() };
    earned.push({ key, title, desc, earned: true });
  }
  function present(key, title, desc) {
    earned.push({ key, title, desc, earned: ach[key]?.earned === true });
  }

  // Always present these, mark earned if satisfied
  if (state.longestStreak >= 10) gain('Bible student', 'Bible Student', '10 correct answers in a row');
  else present('Bible student', 'Bible Student', '10 correct answers in a row');


  // Category mastery (earned when 80%+ in that category quiz of at least 8 Qs)
  const enoughQs = state.questions.length >= 8;
  const selectedCategory = normalizeScriptureCategory(state.category);
  for (const [key, category] of [
    ['hebrew_expert', SCRIPTURE_CATEGORIES.HEBREW],
    ['greek_expert', SCRIPTURE_CATEGORIES.GREEK]
  ]) {
    const inCategory = state.mode === 'daily'
      ? state.questions.every(q => normalizeScriptureCategory(q.category) === category)
      : selectedCategory === category;
    const title = `${category} Expert`;
    const description = `Score 80%+ on a ${category} quiz (8+ questions)`;
    if (enoughQs && inCategory && accuracy >= 80) gain(key, title, description);
    else present(key, title, description);
  }

  // Daily Challenger (complete a daily challenge)
  if (state.mode === 'daily') gain('daily_challenger', 'Daily Challenger', 'Complete a Daily Challenge');
  else present('daily_challenger', 'Daily Challenger', 'Complete a Daily Challenge');

  if (record) SettingsManager.saveAchievements(ach);
  return earned;
}

function renderAchievements(items) {
  els.achievementsBox.innerHTML = '';
  items.forEach(item => {
    const div = document.createElement('div');
    div.className = 'achievement';
    div.innerHTML = `
      <span class="status ${item.earned ? 'earned' : 'locked'}"></span>
      <div>
        <div style="font-weight:700;">${item.title}</div>
        <div class="subtitle" style="margin:0">${item.desc}</div>
      </div>
      <div class="achievement-status ${item.earned ? 'earned' : 'locked'}">${item.earned ? 'Earned' : 'Locked'}</div>
    `;
    els.achievementsBox.appendChild(div);
  });
}

function updateWelcomeStats() {
  const high = loadHigh();
  els.bestScore.textContent = high.bestScore || 0;
  els.bestAcc.textContent = ((high.bestAccuracy || 0) + '%');
  els.bestStreak.textContent = high.bestStreak || 0;
}

function showSubmitModal(show) {
  if (!els.modalSubmit) return;
  if (show) {
    els.modalSubmit.classList.add('show');
    els.modalSubmit.setAttribute('aria-hidden', 'false');
    if (els.modalSubmitConfirm) els.modalSubmitConfirm.focus();
  } else {
    els.modalSubmit.classList.remove('show');
    els.modalSubmit.setAttribute('aria-hidden', 'true');
  }
  updateHintButtonsUI();
}

// ========================
// Event Listeners
// ========================
els.start.addEventListener('click', () => startQuiz('normal'));
els.daily.addEventListener('click', () => startQuiz('daily'));
els.btnHintFifty?.addEventListener('click', applyFiftyFifty);
els.btnHintClue?.addEventListener('click', revealScriptureClue);

if (els.submitDuring) {
  els.submitDuring.addEventListener('click', () => {
    // Show the submit confirmation modal during the quiz
    showSubmitModal(true);
  });
  // Global Enter key handling for quiz submit
  // Global Enter key handler removed per user request

}

// Skip current question (does not affect score or accuracy; breaks streak)
els.skip.addEventListener('click', () => {
  if (!canAcceptQuestion(state.questions[state.index])) return;
  state.accepting = false;
  stopQuestionTimer();
  const isLast = state.index === state.questions.length - 1;
  // On last question, prompt to submit
  if (isLast) {
    markNav(state.index, 'skipped');
    showSubmitModal(true);
  } else {
    state.streak = 0; // break streak on skip
    markNav(state.index, 'skipped');
    nextQuestion();
  }
});

// Bookmark current button
if (els.btnBookmarkCurrent) {
  els.btnBookmarkCurrent.addEventListener('click', () => {
    const q = state.questions[state.index];
    if (q) toggleBookmark(q, els.btnBookmarkCurrent);
  });
}

els.opts.forEach(btn => {
  btn.addEventListener('click', () => {
    showAnswer(Number(btn.dataset.index));
  });
});

els.restart.addEventListener('click', () => startQuiz(state.mode));
els.home.addEventListener('click', () => { stopQuestionTimer(); stopRoundTimer(); showScreen('welcome'); });
document.getElementById('btn-practice-missed')?.addEventListener('click', () => {
  startQuiz('practice', state.missed);
});

// Modal events
if (els.modalSubmitCancel) {
  els.modalSubmitCancel.addEventListener('click', () => {
    // Cancelling submission must not reopen a scored or timed-out question.
    state.accepting = state.questions[state.index]?.userAnswer === undefined;
    showSubmitModal(false);
  });
}
if (els.modalSubmitConfirm) {
  els.modalSubmitConfirm.addEventListener('click', () => {
    showSubmitModal(false);
    // finalize quiz without incrementing answered for skipped modal case
    // We'll intentionally not count this last question as answered.
    showResults();
  });
}


const sidebar = document.getElementById('sidebar');
const sidebarToggleBtn = document.getElementById('sidebar-toggle');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');
const closeSidebarBtn = document.getElementById('btn-close-sidebar');

function showSettings(open, restoreFocus = true) {
  sidebarToggleBtn.setAttribute('aria-expanded', String(open));
  if (!open && restoreFocus) sidebarToggleBtn.focus();
  sidebar.classList.toggle('active', open);
  sidebarBackdrop.classList.toggle('active', open);
  sidebar.inert = !open;
  sidebar.setAttribute('aria-hidden', String(!open));
  if (open) requestAnimationFrame(() => { if (!sidebar.inert) closeSidebarBtn.focus(); });
}
sidebarToggleBtn.addEventListener('click', () => { AudioController.unlock(); showSettings(true); });
sidebarBackdrop.addEventListener('click', () => showSettings(false));
closeSidebarBtn.addEventListener('click', () => showSettings(false));
sidebar.addEventListener('keydown', event => {
  if (event.key === 'Escape') { showSettings(false); return; }
  if (event.key !== 'Tab') return;
  const controls = [...sidebar.querySelectorAll('button, select, input')].filter(el => !el.disabled);
  if (event.shiftKey && document.activeElement === controls[0]) {
    event.preventDefault();
    controls.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
    event.preventDefault();
    controls[0].focus();
  }
});

const roundTimerBtn = document.getElementById('enable-round-timer-btn');
const timerBtn = document.getElementById('enable-timer-btn');
const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
const controls = {
  theme: $('#setting-theme'), volume: $('#setting-volume'), volumeValue: $('#setting-volume-value'),
  mute: $('#setting-mute'), sfx: $('#setting-sfx'),
  music: $('#setting-music'), musicVolume: $('#setting-music-volume'), musicVolumeValue: $('#setting-music-volume-value'),
  qTimer: $('#setting-q-timer'),
  roundTimer: $('#setting-round-timer'), hints: $('#setting-hints')
};
const categoryValues = { all: 'All', hebrew: SCRIPTURE_CATEGORIES.HEBREW, greek: SCRIPTURE_CATEGORIES.GREEK };
const preset = (values, value) => values.includes(value) ? String(value) : 'custom';

function applyTheme() {
  const dark = preferences.theme === 'dark' || (preferences.theme === 'system' && themeMedia.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.body.classList.toggle('dark-mode', dark);
  document.body.classList.toggle('dark', dark);
}
themeMedia.addEventListener?.('change', applyTheme);

function syncSettingsControls() {
  const { gameplay: g, audio } = preferences;
  controls.theme.value = preferences.theme;
  controls.volume.value = audio.masterVolume;
  controls.volumeValue.value = `${audio.masterVolume}%`;
  controls.mute.checked = audio.masterMuted;
  controls.sfx.checked = audio.sfxEnabled;
  controls.music.checked = audio.bgmEnabled;
  controls.musicVolume.value = audio.bgmVolume;
  controls.musicVolumeValue.value = `${audio.bgmVolume}%`;
  controls.musicVolume.disabled = !audio.bgmEnabled;
  controls.hints.checked = g.hintsAllowed;
  controls.qTimer.value = g.questionTimerDuration === 0 ? '0'
    : g.questionTimerEnabled ? preset([10, 15, 20, 30], g.questionTimerDuration) : 'off';
  controls.roundTimer.value = !g.roundTimerEnabled || g.roundTimerDuration === 0
    ? '0' : preset([60, 180, 300, 600], g.roundTimerDuration);

  const zen = g.questionTimerDuration === 0;
  timerBtn.textContent = zen ? 'Question Timer: Zen' : g.questionTimerEnabled ? 'Question Timer: ON' : 'Question Timer: OFF';
  timerBtn.setAttribute('aria-pressed', String(g.questionTimerEnabled && !zen));
  roundTimerBtn.textContent = zen ? 'Round Timer: Zen' :
    g.roundTimerEnabled && g.roundTimerDuration > 0 ? 'Round Timer: ON' : 'Round Timer: OFF';
  roundTimerBtn.setAttribute('aria-pressed', String(!zen && g.roundTimerEnabled && g.roundTimerDuration > 0));
  roundTimerBtn.disabled = zen;
  controls.roundTimer.disabled = zen;
}

function syncWelcomeControls() {
  const g = preferences.gameplay;
  els.category.value = categoryValues[g.category];
  els.difficulty.value = g.difficulty === 'all' ? 'All' : g.difficulty;
  els.numQuestions.value = g.numQuestions;
  els.questionTimeInput.value = g.questionTimerDuration;
  els.roundTimeInput.value = g.roundTimerDuration / 60;
}

function savePreferences(syncWelcome = false) {
  preferences = SettingsManager.saveSettings(preferences);
  AudioController.configure(preferences.audio);
  applyTheme();
  if (syncWelcome) syncWelcomeControls();
  syncSettingsControls();
}

function saveWelcomePreferences() {
  const g = preferences.gameplay;
  const category = normalizeScriptureCategory(els.category.value);
  g.category = category === SCRIPTURE_CATEGORIES.HEBREW ? 'hebrew' : category === SCRIPTURE_CATEGORIES.GREEK ? 'greek' : 'all';
  g.difficulty = els.difficulty.value.toLowerCase();
  const readNumber = (el, fallback) => el.value.trim() === '' ? fallback : Number(el.value);
  const questionDuration = readNumber(els.questionTimeInput, g.questionTimerDuration);
  if (g.questionTimerDuration === 0 && questionDuration > 0) g.questionTimerEnabled = true;
  g.questionTimerDuration = questionDuration;
  const roundDuration = readNumber(els.roundTimeInput, g.roundTimerDuration / 60) * 60;
  if (g.roundTimerDuration === 0 && roundDuration > 0) g.roundTimerEnabled = true;
  g.roundTimerDuration = roundDuration;
  g.numQuestions = readNumber(els.numQuestions, g.numQuestions);
  savePreferences(false);
}

for (const el of [els.category, els.difficulty, els.numQuestions, els.questionTimeInput, els.roundTimeInput]) {
  el.addEventListener('change', saveWelcomePreferences);
}
controls.theme.addEventListener('change', () => { preferences.theme = controls.theme.value; savePreferences(); });
controls.volume.addEventListener('input', () => { preferences.audio.masterVolume = Number(controls.volume.value); savePreferences(); });
controls.mute.addEventListener('change', () => { preferences.audio.masterMuted = controls.mute.checked; savePreferences(); });
controls.sfx.addEventListener('change', () => { preferences.audio.sfxEnabled = controls.sfx.checked; savePreferences(); });
controls.music.addEventListener('change', () => {
  preferences.audio.bgmEnabled = controls.music.checked;
  AudioController.unlock();
  savePreferences();
});
controls.musicVolume.addEventListener('input', () => {
  preferences.audio.bgmVolume = Number(controls.musicVolume.value);
  savePreferences();
});
controls.hints.addEventListener('change', () => { preferences.gameplay.hintsAllowed = controls.hints.checked; savePreferences(); });
function focusWelcomeTimer(input) {
  if (!screens.welcome.classList.contains('active')) return;
  document.getElementById('welcome-quiz-setup').open = true;
  input.focus();
}
controls.qTimer.addEventListener('change', () => {
  const g = preferences.gameplay;
  if (controls.qTimer.value === 'custom') { showSettings(false); focusWelcomeTimer(els.questionTimeInput); return; }
  g.questionTimerEnabled = controls.qTimer.value !== 'off';
  if (g.questionTimerEnabled) g.questionTimerDuration = Number(controls.qTimer.value);
  else if (g.questionTimerDuration === 0) g.questionTimerDuration = 20;
  savePreferences(true);
});
controls.roundTimer.addEventListener('change', () => {
  const g = preferences.gameplay;
  if (controls.roundTimer.value === 'custom') { showSettings(false); focusWelcomeTimer(els.roundTimeInput); return; }
  g.roundTimerEnabled = controls.roundTimer.value !== '0';
  if (g.roundTimerEnabled) g.roundTimerDuration = Number(controls.roundTimer.value);
  savePreferences(true);
});
timerBtn.addEventListener('click', () => {
  const g = preferences.gameplay;
  if (g.questionTimerDuration === 0) { g.questionTimerDuration = 20; g.questionTimerEnabled = true; }
  else g.questionTimerEnabled = !g.questionTimerEnabled;
  savePreferences(true);
});
roundTimerBtn.addEventListener('click', () => {
  const g = preferences.gameplay;
  g.roundTimerEnabled = g.roundTimerDuration === 0 || !g.roundTimerEnabled;
  if (g.roundTimerEnabled && g.roundTimerDuration === 0) g.roundTimerDuration = 180;
  savePreferences(true);
});
savePreferences(true);
updateWelcomeStats();

// ========================
// Add question logic
// ========================

// 1. Show the form when the "Add Question" button is clicked
const questionModal = document.getElementById('questionModal');
const feedbackModal = document.getElementById('feedbackModal');
const feedbackBtn = document.getElementById('feedbackBtn');
const feedbackMessageInput = document.getElementById('feedbackMessage');
const feedbackContextInput = document.getElementById('feedbackContext');
const feedbackTabBug = document.getElementById('feedbackTabBug');
const feedbackTabSuggestion = document.getElementById('feedbackTabSuggestion');
let selectedFeedbackType = 'BUG';

function closeQuestionModal() {
  if (!questionModal) return;
  questionModal.classList.remove('show');
  questionModal.style.display = 'none';
  // clear fields
  try {
    const ids = ['qText', 'qOptionA', 'qOptionB', 'qOptionC', 'qOptionD', 'qReference', 'qFact'];
    ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    const sel = document.getElementById('qCorrect'); if (sel) sel.value = '0';
    const cat = document.getElementById('qCategory'); if (cat) cat.value = 'All';
  } catch (e) { /* ignore */ }
}

function setFeedbackType(type) {
  selectedFeedbackType = (type === 'SUGGESTION') ? 'SUGGESTION' : 'BUG';
  if (feedbackTabBug) {
    const bugActive = selectedFeedbackType === 'BUG';
    feedbackTabBug.classList.toggle('active', bugActive);
    feedbackTabBug.setAttribute('aria-selected', bugActive ? 'true' : 'false');
  }
  if (feedbackTabSuggestion) {
    const suggestionActive = selectedFeedbackType === 'SUGGESTION';
    feedbackTabSuggestion.classList.toggle('active', suggestionActive);
    feedbackTabSuggestion.setAttribute('aria-selected', suggestionActive ? 'true' : 'false');
  }
  if (feedbackMessageInput) {
    feedbackMessageInput.placeholder = selectedFeedbackType === 'BUG'
      ? 'Describe the issue, what you expected, and what happened...'
      : 'Share your improvement idea or feature request...';
  }
}

function getFeedbackContextText() {
  try {
    const current = state.questions && state.questions.length > 0 ? state.questions[state.index] : null;
    const contextLines = [
      `Screen: ${screens.quiz && screens.quiz.classList.contains('active') ? 'Quiz' : (screens.results && screens.results.classList.contains('active') ? 'Results' : 'Welcome')}`,
      `Mode: ${state.mode || 'normal'}`,
      `Category: ${state.category || 'All'}`,
      `Difficulty: ${state.difficulty || 'All'}`
    ];

    if (current) {
      contextLines.push(`Question: ${(current.question || '').slice(0, 200)}`);
      contextLines.push(`Reference: ${current.reference || 'N/A'}`);
    }

    return contextLines.join('\n');
  } catch (e) {
    return 'Context unavailable';
  }
}

function closeFeedbackModal() {
  if (!feedbackModal) return;
  feedbackModal.classList.remove('show');
  feedbackModal.style.display = 'none';
  if (feedbackMessageInput) feedbackMessageInput.value = '';
  if (feedbackContextInput) feedbackContextInput.value = '';
  setFeedbackType('BUG');
}

document.getElementById('addQuestionBtn').addEventListener('click', () => {
  if (!questionModal) return;
  showSettings(false, false);
  questionModal.style.display = 'block';
  // trigger animated 'show' class
  requestAnimationFrame(() => questionModal.classList.add('show'));
});

if (feedbackBtn) {
  feedbackBtn.addEventListener('click', () => {
    if (!feedbackModal) return;
    showSettings(false, false);
    if (feedbackContextInput) feedbackContextInput.value = getFeedbackContextText();
    feedbackModal.style.display = 'block';
    requestAnimationFrame(() => feedbackModal.classList.add('show'));
    setFeedbackType('BUG');
    if (feedbackMessageInput) feedbackMessageInput.focus();
  });
}

if (feedbackTabBug) feedbackTabBug.addEventListener('click', () => setFeedbackType('BUG'));
if (feedbackTabSuggestion) feedbackTabSuggestion.addEventListener('click', () => setFeedbackType('SUGGESTION'));

// 2. Handle the actual submission
document.getElementById('submitToBackend').addEventListener('click', () => {
  // Grab the values from the input boxes
  const questionData = {
    question: document.getElementById('qText').value,
    options: [
      document.getElementById('qOptionA').value,
      document.getElementById('qOptionB').value,
      document.getElementById('qOptionC').value,
      document.getElementById('qOptionD').value
    ],
    correct: parseInt(document.getElementById('qCorrect')?.value || '0', 10),
    category: normalizeScriptureCategory(document.getElementById('qCategory')?.value),
    reference: document.getElementById('qReference')?.value || '',
    fact: document.getElementById('qFact')?.value || '',
    status: 'PENDING'
  };

  // Send it to the Python Kitchen!
  fetch(API_BASE + '/add-question', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(questionData)
  })
    .then(parseJsonResponse)
    .then(data => {
      showToast("Thanks!: " + (data.message || ''), 'success');
      // clear and close
      closeQuestionModal();
    })
    .catch(err => {
      console.error("Error connecting to Python:", err);
      showToast(err.message || 'Failed to submit question', 'error');
    });
});

const submitFeedbackBtn = document.getElementById('submitFeedback');
if (submitFeedbackBtn) {
  submitFeedbackBtn.addEventListener('click', () => {
    const message = (feedbackMessageInput && feedbackMessageInput.value ? feedbackMessageInput.value : '').trim();
    if (!message) {
      showToast('Please enter feedback details', 'warn');
      if (feedbackMessageInput) feedbackMessageInput.focus();
      return;
    }

    const payload = {
      type: selectedFeedbackType,
      message,
      context_text: feedbackContextInput ? feedbackContextInput.value : ''
    };

    fetch(API_BASE + '/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(parseJsonResponse)
      .then(data => {
        showToast(data.message || 'Feedback submitted', 'success');
        closeFeedbackModal();
      })
      .catch(err => {
        console.error('Error submitting feedback:', err);
        showToast(err.message || 'Failed to submit feedback', 'error');
      });
  });
}

// Defensive handler: intercept any mailto link that targets the add-question email
// and force the in-app modal to open instead of allowing the mail client to launch.
document.addEventListener('click', (e) => {
  try {
    const anchor = e.target.closest && e.target.closest('a[href^="mailto:"]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href.startsWith('mailto:zabdielfwesh001@gmail.com')) {
      e.preventDefault();
      const modal = document.getElementById('questionModal');
      if (modal) {
        modal.style.display = 'block';
        requestAnimationFrame(() => modal.classList.add('show'));
        const first = modal.querySelector('input, textarea, button');
        if (first && typeof first.focus === 'function') first.focus();
      }
    }
  } catch (err) {
    console.error('Error intercepting mailto click', err);
  }
});

// ========================
// Admin unlock: 5-click secret -> password modal -> redirect to admin.html
// ========================

const adminLoginBtn = document.getElementById('adminLoginBtn');
// ========================
// Admin login modal: open on single click -> password modal -> redirect to admin.html

const adminLoginModal = document.getElementById('adminLoginModal');
const adminPasswordInput = document.getElementById('adminPasswordInput');
const adminSubmitBtn = document.getElementById('adminSubmitBtn');
const adminCancelBtn = document.getElementById('adminCancelBtn');

function showAdminLogin(show) {
  if (!adminLoginModal) return;
  if (show) {
    adminLoginModal.style.display = 'block';
    adminLoginModal.classList.add('show');
    adminLoginModal.setAttribute('aria-hidden', 'false');
    if (adminPasswordInput) adminPasswordInput.focus();
  } else {
    adminLoginModal.style.display = 'none';
    adminLoginModal.classList.remove('show');
    adminLoginModal.setAttribute('aria-hidden', 'true');
    if (adminPasswordInput) adminPasswordInput.value = '';
  }
}

let adminClickCount = 0;
let adminClickTimer = null;
function resetAdminClicks() {
  adminClickCount = 0;
  if (adminClickTimer) { clearTimeout(adminClickTimer); adminClickTimer = null; }
}

if (adminLoginBtn) {
  adminLoginBtn.addEventListener('click', () => {
    adminClickCount++;
    if (adminClickTimer) clearTimeout(adminClickTimer);
    // reset click count after 10s of inactivity
    adminClickTimer = setTimeout(resetAdminClicks, 10000);
    if (adminClickCount >= 5) {
      resetAdminClicks();
      // Open the admin login modal and close the sidebar
      showSettings(false, false);
      showAdminLogin(true);
    }
  });
}

if (adminCancelBtn) adminCancelBtn.addEventListener('click', () => showAdminLogin(false));

if (adminSubmitBtn) adminSubmitBtn.addEventListener('click', () => {
  const pwd = adminPasswordInput ? adminPasswordInput.value : '';
  if (!pwd) { showToast('Enter password', 'warn'); return; }

  fetch(API_BASE + '/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: pwd })
  })
    .then(res => {
      if (!res.ok) throw new Error('Invalid Password');
      return res.json();
    })
    .then(data => {
      // SAVE the key and password for the next page to use
      sessionStorage.setItem('adminKey', data.admin_key);
      window.location.href = 'admin.html';
    })
    .catch(err => showToast(err.message || 'Error', 'error'));
});


// ========================
// Bookmark & Reporting Logic
// ========================

function getQuestionKey(q) {
  if (Number.isInteger(q.id) && q.id > 0) return `live:${q.id}`;
  // The displayed answer order changes each round; it must not be part of the key.
  return 'bundled:' + q.question.trim().replace(/\s+/g, ' ').toLowerCase();
}

function toggleBookmark(q, btnEl) {
  const key = getQuestionKey(q);
  const existingIdx = state.bookmarks.findIndex(b => getQuestionKey(b) === key);

  if (existingIdx !== -1) {
    // Remove
    state.bookmarks.splice(existingIdx, 1);
    if (btnEl) {
      btnEl.textContent = '☆';
      btnEl.classList.remove('active');
      btnEl.title = 'Bookmark for later';
    }
    showToast('Bookmark removed');
  } else {
    // Add
    state.bookmarks.push(q);
    if (btnEl) {
      btnEl.textContent = '★';
      btnEl.classList.add('active');
      btnEl.title = 'Remove Bookmark';
    }
    showToast('Bookmark added');
  }
  saveBookmarks(state.bookmarks);

  // If we are currently viewing bookmarks, refresh the list
  if (els.bookmarkView && els.bookmarkView.classList.contains('active')) {
    renderBookmarks();
  }
  if (welcomeSaved.open) renderBookmarks(welcomeBookmarkView);
}

const welcomeSaved = document.getElementById('welcome-saved');
const welcomeBookmarkView = document.getElementById('welcome-bookmark-view');
const study = {
  start: $('#btn-start-study'), position: $('#study-position'), title: $('#study-title'),
  category: $('#study-category'), question: $('#study-question'), reveal: $('#study-reveal'),
  answer: $('#study-answer'), ref: $('#study-reference'), fact: $('#study-fact'),
  show: $('#btn-reveal-study'), prev: $('#btn-prev-study'), next: $('#btn-next-study'),
  exit: $('#btn-exit-study')
};
let studyCards = [];
let studyIndex = 0;
const revealedCards = new Set();

function studyable(q) {
  return Number.isInteger(q.correct) && typeof q.options[q.correct] === 'string' &&
    q.options[q.correct].trim().length > 0;
}

function renderStudyCard() {
  const card = studyCards[studyIndex];
  const revealed = revealedCards.has(studyIndex);
  study.position.textContent = `Question ${studyIndex + 1} of ${studyCards.length}`;
  study.category.textContent = scriptureCategoryLabel(card.category);
  study.question.textContent = card.question;
  study.answer.textContent = card.options[card.correct];
  study.ref.textContent = card.reference || 'No Scripture reference saved for this question.';
  study.fact.textContent = card.fact || '';
  study.fact.hidden = !card.fact;
  study.show.hidden = revealed;
  study.show.setAttribute('aria-expanded', String(revealed));
  study.reveal.hidden = !revealed;
  study.prev.disabled = studyIndex === 0;
  study.next.disabled = !revealed;
  study.next.textContent = studyIndex === studyCards.length - 1 ? 'Finish study' : 'Next question';
}

function exitStudy() {
  studyCards = [];
  revealedCards.clear();
  showScreen('welcome');
  welcomeSaved.querySelector('summary').focus();
}

study.start.addEventListener('click', () => {
  studyCards = loadBookmarks().filter(studyable);
  if (!studyCards.length) return;
  studyIndex = 0;
  revealedCards.clear();
  AudioController.unlock();
  renderStudyCard();
  showScreen('study');
  study.title.focus();
});
study.show.addEventListener('click', () => {
  revealedCards.add(studyIndex);
  renderStudyCard();
  study.answer.focus();
});
study.prev.addEventListener('click', () => {
  if (studyIndex === 0) return;
  studyIndex--;
  renderStudyCard();
  study.question.focus();
});
study.next.addEventListener('click', () => {
  if (!revealedCards.has(studyIndex)) return;
  if (studyIndex === studyCards.length - 1) { exitStudy(); return; }
  studyIndex++;
  renderStudyCard();
  study.question.focus();
});
study.exit.addEventListener('click', exitStudy);

welcomeSaved.addEventListener('toggle', () => {
  if (!welcomeSaved.open) return;
  state.bookmarks = loadBookmarks();
  renderBookmarks(welcomeBookmarkView);
});

function renderBookmarks(view = els.bookmarkView) {
  if (!view) return;
  if (view === welcomeBookmarkView) study.start.disabled = !state.bookmarks.some(studyable);
  view.replaceChildren();

  if (state.bookmarks.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'subtitle';
    empty.textContent = 'No bookmarks yet. Tap the star during a quiz to save a question.';
    view.append(empty);
    return;
  }

  state.bookmarks.forEach((q, i) => {
    // Determine answer status
    let userAnsText = q.userAnswer === null ? 'Timed out' : 'Not answered';
    let ansClass = 'question-review-wrong'; // default red/skipped style

    if (q.userAnswer !== undefined && q.userAnswer !== null) {
      userAnsText = q.options[q.userAnswer];
      if (q.userAnswer === q.correct) {
        ansClass = 'question-review-correct';
      }
    } else {
      ansClass = 'question-review-skipped';
    }

    const div = document.createElement('div');
    div.className = 'bookmark-item';
    div.innerHTML = `
      <div class="bookmark-header">
        <div class="bookmark-q-text">${i + 1}. ${escapeQuizText(q.question)}</div>
        <button class="bookmark-btn active" title="Remove Bookmark">★</button>
      </div>
      <div class="bookmark-meta">Category: ${escapeQuizText(scriptureCategoryLabel(q.category))}</div>
      
      <div class="bookmark-meta">
        Your Answer: <span class="${ansClass}">${escapeQuizText(userAnsText)}</span>
      </div>
      <div class="bookmark-meta">
        Correct Answer: <span class="question-review-correct">${escapeQuizText(q.options?.[q.correct] || 'Unknown')}</span>
      </div>
      
      <div class="bookmark-meta" style="margin-top:8px; font-style:italic; color:var(--muted);">
         Reference: ${escapeQuizText(q.reference || 'N/A')}
      </div>
      <div class="bookmark-meta" style="color:var(--text-2);">
         Fact: ${escapeQuizText(q.fact || '')}
      </div>

      <div class="bookmark-actions">
        <button class="small secondary btn-report-toggle">⚠️ Report Issue</button>
      </div>
      <div class="report-box">
         <input type="text" class="report-input" placeholder="Reason for reporting (e.g. wrong answer, typo)..." />
         <div style="display:flex; gap:8px; justify-content:flex-end;">
            <button class="small secondary btn-cancel-report">Cancel</button>
            <button class="small primary btn-submit-report">Submit</button>
         </div>
      </div>
    `;

    // Remove handler
    div.querySelector('.bookmark-btn').addEventListener('click', () => toggleBookmark(q, null));

    // Report toggle
    const reportBox = div.querySelector('.report-box');
    div.querySelector('.btn-report-toggle').addEventListener('click', () => {
      reportBox.classList.toggle('show');
      if (reportBox.classList.contains('show')) {
        reportBox.querySelector('.report-input').focus();
      }
    });

    // Cancel report
    div.querySelector('.btn-cancel-report').addEventListener('click', () => reportBox.classList.remove('show'));

    // Submit report
    div.querySelector('.btn-submit-report').addEventListener('click', () => {
      const reason = reportBox.querySelector('.report-input').value.trim();
      if (!reason) { showToast('Please enter a reason', 'warn'); return; }
      submitReport(q, reason, reportBox);
    });

    view.appendChild(div);
  });
}

function submitReport(q, reason, containerToClose) {
  fetch(API_BASE + '/report-question', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question_text: q.question,
      reason: reason,
      id: q.id || 0 // pass ID if available
    })
  })
    .then(parseJsonResponse)
    .then(data => {
      showToast(data.message || 'Report submitted', 'success');
      if (containerToClose) containerToClose.classList.remove('show');
    })
    .catch(err => {
      console.error(err);
      showToast('Failed to submit report', 'error');
    });
}

// Result page toggle logic
if (els.btnShowBookmarks) {
  els.btnShowBookmarks.addEventListener('click', () => {
    // Hide stats and review list
    document.querySelector('#screen-results .stats').style.display = 'none';
    document.getElementById('achievements').parentElement.style.display = 'none';
    document.getElementById('question-review-list').parentElement.style.display = 'none';

    // Show bookmarks view
    renderBookmarks();
    if (els.bookmarkView) els.bookmarkView.classList.add('active');

    // Toggle buttons
    els.btnShowBookmarks.style.display = 'none';
    if (els.btnShowResultsMsg) els.btnShowResultsMsg.style.display = 'inline-block';
  });
}

if (els.btnShowResultsMsg) {
  els.btnShowResultsMsg.addEventListener('click', () => {
    // Show stats and review list
    document.querySelector('#screen-results .stats').style.removeProperty('display');
    document.getElementById('achievements').parentElement.style.display = 'block';
    document.getElementById('question-review-list').parentElement.style.display = 'block';

    // Hide bookmarks view
    if (els.bookmarkView) els.bookmarkView.classList.remove('active');

    // Toggle buttons
    if (els.btnShowBookmarks) els.btnShowBookmarks.style.display = 'inline-block';
    els.btnShowResultsMsg.style.display = 'none';
  });
}