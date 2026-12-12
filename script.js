// Bible Quiz Game Logic

// ========================
// ========================
// ========================
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

// Determine API base URL: default to localhost:5000 for local dev, or empty string (relative) for production
const API_BASE = (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
  ? 'http://localhost:5000'
  : '';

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
// Audio (WebAudio beeps)
// ========================
let audioCtx;
function initAudio() { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }

function playTone(freq, durationMs, type = 'sine', volume = 0.04) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.value = volume;
  osc.connect(gain).connect(audioCtx.destination);
  osc.start();
  setTimeout(() => { osc.stop(); }, durationMs);
}
function playCorrect() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(440, now);
  osc.frequency.linearRampToValueAtTime(660, now + 0.18);
  gain.gain.value = 0.06;
  osc.connect(gain).connect(audioCtx.destination);
  osc.start();
  osc.stop(now + 0.2);
}
function playWrong() { playTone(180, 180, 'sawtooth', 0.06); }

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
  timeLimit: 15,
  timeLeft: 15,
  timerId: null,
  accepting: true,
  mode: 'normal', // 'normal' | 'daily'
  category: 'All',
  difficulty: 'All',
  bookmarks: [] // list of question objects or IDs
};

// ========================
// Local Storage
// ========================
const STORAGE_KEYS = {
  HIGH: 'bibleQuizHighScore',
  ACH: 'bibleQuizAchievements',
  BOOKMARKS: 'bibleQuizBookmarks'
};


function loadHigh() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.HIGH)) || { bestScore: 0, bestAccuracy: 0, bestStreak: 0 }; }
  catch { return { bestScore: 0, bestAccuracy: 0, bestStreak: 0 }; }
}
function saveHigh(obj) { localStorage.setItem(STORAGE_KEYS.HIGH, JSON.stringify(obj)); }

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

function loadAch() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.ACH)) || {}; }
  catch { return {}; }
}
function saveAch(obj) { localStorage.setItem(STORAGE_KEYS.ACH, JSON.stringify(obj)); }

function loadBookmarks() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.BOOKMARKS)) || []; }
  catch { return []; }
}
function saveBookmarks(arr) { localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(arr)); }


// ========================
// DOM Refs
// ========================
const screens = {
  welcome: $('#screen-welcome'),
  quiz: $('#screen-quiz'),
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
      || !q.options.every(option => typeof option === 'string')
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

function startQuiz(mode = 'normal') {
  initAudio();
  state.mode = mode;
  state.category = els.category.value;
  state.difficulty = els.difficulty ? els.difficulty.value : 'All';
  state.roundTimerEnabled = typeof state.roundTimerEnabled === 'boolean' ? state.roundTimerEnabled : true;
  state.timerEnabled = typeof state.timerEnabled === 'boolean' ? state.timerEnabled : true;
  state.timeLeft = state.timeLimit;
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
  state.bookmarks = []; // Start with empty bookmarks for new session


  // Set round and per-question timer from user input
  // Get round time from input (in minutes), default 3
  let roundTimeMinutes = 3;
  if (els.roundTimeInput && els.roundTimeInput.value) {
    roundTimeMinutes = Math.max(1, Math.min(30, parseInt(els.roundTimeInput.value, 10) || 3));
  }
  roundTimeTotal = roundTimeMinutes * 60;
  roundTimeLeft = roundTimeTotal;
  questionTimeTotal = Math.max(5, Math.min(60, parseInt(els.questionTimeInput?.value, 10) || 20));
  questionTimeLeft = questionTimeTotal;
  if (els.questionTimerLabel) {
    els.questionTimerLabel.textContent = state.timerEnabled ? `${questionTimeTotal}s` : 'OFF';
  }
  clearInterval(roundTimer);
  clearInterval(questionTimer);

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

  if (state.mode === 'daily') {
    const today = new Date();
    const seed = parseInt(`${today.getFullYear()}${(today.getMonth() + 1).toString().padStart(2, '0')}${today.getDate().toString().padStart(2, '0')}`);
    // Pick questions deterministically and also shuffle options deterministically
    const picked = seededPick(quizQuestionBank, 5, seed);
    state.questions = randomizeOptionsForQuestions(picked, seed);
  } else {
    // Determine requested number of questions (default 10, max 50)
    let requested = 10;
    if (els.numQuestions && typeof els.numQuestions.value !== 'undefined') {
      const n = parseInt(els.numQuestions.value, 10);
      if (!isNaN(n)) requested = n;
    }
    requested = Math.max(1, Math.min(100, requested));
    const count = Math.min(requested, pool.length);
    // Shuffle question order randomly, then randomize options randomly
    const picked = shuffle(pool).slice(0, count);
    state.questions = randomizeOptionsForQuestions(picked);
  }

  state.hintsFiftyRemaining = state.questions.length <= 5 ? 1 : 2;
  state.hintsClueRemaining = 1;
  showScreen('quiz');
  buildNavigator();
  renderQuestion();
  updateTimerUI();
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
  roundTimer = setInterval(() => {
    roundTimeLeft -= 0.2;
    if (roundTimeLeft < 0) roundTimeLeft = 0;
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

// No dynamic question time, use user input
function getDynamicQuestionTime() {
  return questionTimeTotal;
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
  if (els.hintPointsNote) {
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
  els.progress.textContent = `Question ${state.index + 1} of ${state.questions.length}`;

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
  if (state.timerEnabled) {
    startQuestionTimerCircle();
  } else {
    stopQuestionTimer();
    if (els.questionTimerArc) {
      els.questionTimerArc.setAttribute('stroke-dashoffset', '0');
      els.questionTimerArc.setAttribute('stroke', '#22c55e');
    }
    if (els.questionTimerLabel) {
      els.questionTimerLabel.textContent = 'OFF';
    }
  }

  state.accepting = true;
  updateHintButtonsUI(q);
}


// Per-question timer (circular)
function startQuestionTimerCircle() {
  stopQuestionTimer();
  questionTimeLeft = questionTimeTotal;
  updateQuestionTimerCircle();
  questionTimer = setInterval(() => {
    questionTimeLeft -= 0.2;
    if (questionTimeLeft < 0) questionTimeLeft = 0;
    updateQuestionTimerCircle();
    if (questionTimeLeft <= 0) {
      stopQuestionTimer();
      handleAnswerTimeout();
    }
  }, 150);
}

function updateQuestionTimerCircle() {
  if (!els.questionTimerArc || !els.questionTimerLabel) return;
  const pct = Math.max(0, questionTimeLeft / questionTimeTotal);
  // SVG circle: circumference = 2 * PI * r = 2*PI*20 = ~125.66
  const CIRC = 125.66;
  els.questionTimerArc.setAttribute('stroke-dasharray', CIRC);
  // Animate clockwise: pct=1 is full, pct=0 is empty (clockwise)
  els.questionTimerArc.setAttribute('stroke-dashoffset', (CIRC * (1 - pct)).toFixed(2));
  // Color: green > yellow > red
  let color = '#22c55e';
  if (pct <= 0.2) color = '#ef4444';
  else if (pct <= 0.4) color = '#facc15';
  els.questionTimerArc.setAttribute('stroke', color);
  els.questionTimerLabel.textContent = `${Math.ceil(questionTimeLeft)}s`;
}

function startQuestionTimer() {
  stopQuestionTimer();
  questionTimeTotal = getDynamicQuestionTime();
  questionTimeLeft = questionTimeTotal;
  updateQuestionTimerCircle();
  questionTimer = setInterval(() => {
    questionTimeLeft -= 0.2;
    if (questionTimeLeft < 0) questionTimeLeft = 0;
    updateQuestionTimerCircle();
    if (questionTimeLeft <= 0) {
      stopQuestionTimer();
      handleAnswerTimeout();
    }
  }, 200);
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

// (Legacy timer functions kept for fallback, but not used)
function startTimer() { }
function stopTimer() { stopQuestionTimer(); }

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
    playCorrect();
  } else {
    state.streak = 0;
    playWrong();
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

  // Save highs
  const high = loadHigh();
  const newHigh = {
    bestScore: Math.max(high.bestScore || 0, state.score),
    bestAccuracy: Math.max(high.bestAccuracy || 0, accuracy),
    bestStreak: Math.max(high.bestStreak || 0, state.longestStreak)
  };
  saveHigh(newHigh);

  // Achievements
  const earned = evaluateAchievements(accuracy);
  renderAchievements(earned);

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

function evaluateAchievements(accuracy) {
  const ach = loadAch();
  const earned = [];

  function gain(key, title, desc) {
    const was = !!ach[key];
    if (!was) ach[key] = true;
    earned.push({ key, title, desc, earned: true });
  }
  function present(key, title, desc) {
    earned.push({ key, title, desc, earned: !!ach[key] });
  }

  // Always present these, mark earned if satisfied
  if (state.longestStreak >= 10) gain('Bible student', 'Bible Student', '10 correct answers in a row');
  else present('Bible student', 'Bible Student', '10 correct answers in a row');


  // Category mastery (earned when 80%+ in that category quiz of at least 8 Qs)
  const enoughQs = state.questions.length >= 8;
  const selectedCategory = normalizeScriptureCategory(state.category);
  for (const [key, category] of [
    ['ot_expert', SCRIPTURE_CATEGORIES.HEBREW],
    ['nt_expert', SCRIPTURE_CATEGORIES.GREEK]
  ]) {
    // Keep storage keys stable until the Phase 4 migration.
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

  saveAch(ach);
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

// updateTimerUI is now a no-op, as timer updates are handled by updateRoundTimerBar and updateQuestionTimerCircle
function updateTimerUI() { }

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
els.home.addEventListener('click', () => { stopTimer(); showScreen('welcome'); });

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
const toggleMuteBtn = document.getElementById('toggle-mute-btn');
const toggleDarkmodeBtn = document.getElementById('toggle-darkmode');

let isMuted = false;
let isDark = false;

// Helper to globally mute/unmute audio
function setMute(mute) {
  isMuted = mute;
  if (window.audioCtx) {
    try {
      if (isMuted) {
        window.audioCtx.suspend();
      } else {
        window.audioCtx.resume();
      }
    } catch (e) {
      console.error('Audio mute error:', e);
    }
  }
}

// Patch playCorrect and playWrong to respect mute
const origPlayCorrect = playCorrect;
const origPlayWrong = playWrong;
playCorrect = function () { if (!isMuted) origPlayCorrect(); };
playWrong = function () { if (!isMuted) origPlayWrong(); };

// Open/close sidebar
sidebarToggleBtn.addEventListener('click', () => {
  sidebar.classList.toggle('active');
});

// Close sidebar when clicking outside
document.addEventListener('click', (e) => {
  if (!sidebar.contains(e.target) && !sidebarToggleBtn.contains(e.target)) {
    sidebar.classList.remove('active');
  }
});

// ===== Mute toggle =====
toggleMuteBtn.addEventListener('click', () => {
  try {
    setMute(!isMuted);
    toggleMuteBtn.textContent = isMuted ? '🔊 Unmute' : '🔇 Mute';
    console.log('Mute toggled:', isMuted);
  } catch (e) {
    console.error('Mute toggle error:', e);
  }
});

// ===== Dark mode toggle =====
toggleDarkmodeBtn.addEventListener('click', () => {
  try {
    isDark = !isDark;
    document.body.classList.toggle('dark-mode', isDark);
    document.body.classList.toggle('dark', isDark);
    toggleDarkmodeBtn.textContent = isDark ? '🔆 Light Mode' : '🌙 Dark Mode';
    console.log('Dark mode toggled:', isDark);
  } catch (e) {
    console.error('Dark mode toggle error:', e);
  }
});

// Timer toggle button logic
const roundTimerBtn = document.getElementById('enable-round-timer-btn');
const timerBtn = document.getElementById('enable-timer-btn');

function syncTimerButtons() {
  if (roundTimerBtn) {
    roundTimerBtn.textContent = state.roundTimerEnabled ? 'Round Timer: ON' : 'Round Timer: OFF';
    roundTimerBtn.classList.toggle('active', state.roundTimerEnabled);
  }
  if (timerBtn) {
    timerBtn.textContent = state.timerEnabled ? 'Question Timer: ON' : 'Question Timer: OFF';
    timerBtn.classList.toggle('active', state.timerEnabled);
  }
}

if (roundTimerBtn) {
  state.roundTimerEnabled = true;
  roundTimerBtn.addEventListener('click', () => {
    state.roundTimerEnabled = !state.roundTimerEnabled;
    syncTimerButtons();
  });
}

if (timerBtn) {
  // Use els.enableTimerBtn for compatibility with game logic
  els.enableTimerBtn = timerBtn;
  state.timerEnabled = true;
  timerBtn.addEventListener('click', () => {
    state.timerEnabled = !state.timerEnabled;
    syncTimerButtons();
    if (!state.timerEnabled && els.questionTimerLabel) {
      els.questionTimerLabel.textContent = 'OFF';
    }
  });
}

syncTimerButtons();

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
  questionModal.style.display = 'block';
  // trigger animated 'show' class
  requestAnimationFrame(() => questionModal.classList.add('show'));
});

if (feedbackBtn) {
  feedbackBtn.addEventListener('click', () => {
    if (!feedbackModal) return;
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
      showAdminLogin(true);
      if (sidebar) sidebar.classList.remove('active');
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
  // Generate a reasonably unique signature for a question without ID
  // (Assuming question text is mostly unique)
  return (q.question || '') + '|' + (q.correct || 0);
}

function toggleBookmark(q, btnEl) {
  // Use in-memory state which holds live references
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
  // We still save to LS just in case, but application logic relies on memory
  saveBookmarks(state.bookmarks);

  // If we are currently viewing bookmarks, refresh the list
  if (els.bookmarkView && els.bookmarkView.classList.contains('active')) {
    renderBookmarks();
  }
}

function renderBookmarks() {
  if (!els.bookmarkView) return;
  // Use in-memory state.bookmarks to ensure we have 'userAnswer' and other live data
  els.bookmarkView.innerHTML = '';

  if (state.bookmarks.length === 0) {
    els.bookmarkView.innerHTML = '<div style="padding:20px; text-align:center; color:var(--text-2)">No bookmarks yet.</div>';
    return;
  }

  state.bookmarks.forEach((q, i) => {
    // Determine answer status
    let userAnsText = 'Skipped';
    let ansClass = 'question-review-wrong'; // default red/skipped style

    if (q.userAnswer !== undefined && q.userAnswer !== null) {
      userAnsText = q.options[q.userAnswer];
      if (q.userAnswer === q.correct) {
        ansClass = 'question-review-correct';
      }
    } else {
      // Skipped
      ansClass = 'question-review-skipped'; // You might want a specific style for skipped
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

    els.bookmarkView.appendChild(div);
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
    document.querySelector('#screen-results .stats').style.display = 'flex';
    document.getElementById('achievements').parentElement.style.display = 'block';
    document.getElementById('question-review-list').parentElement.style.display = 'block';

    // Hide bookmarks view
    if (els.bookmarkView) els.bookmarkView.classList.remove('active');

    // Toggle buttons
    if (els.btnShowBookmarks) els.btnShowBookmarks.style.display = 'inline-block';
    els.btnShowResultsMsg.style.display = 'none';
  });
}