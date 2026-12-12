const SettingsManager = (() => {
  const keys = {
    settings: 'bible_quiz_settings_v2',
    stats: 'bible_quiz_stats_v2',
    achievements: 'bible_quiz_achievements_v2',
    migrated: 'bible_quiz_v2_migrated',
    legacyStats: 'bibleQuizHighScore',
    legacyAchievements: 'bibleQuizAchievements'
  };
  const memory = new Map();
  const defaultSettings = {
    version: 2, theme: 'light',
    audio: { masterVolume: 80, masterMuted: false, sfxEnabled: true, bgmEnabled: false, bgmVolume: 50 },
    gameplay: { questionTimerDuration: 20, questionTimerEnabled: true,
      roundTimerDuration: 180, roundTimerEnabled: true, category: 'all', difficulty: 'normal',
      numQuestions: 10, hintsAllowed: true }
  };
  const defaultStats = {
    version: 2, bestScore: 0, bestAccuracy: 0, bestStreak: 0, totalQuizzesPlayed: 0,
    totalQuestionsAnswered: 0, totalCorrectAnswers: 0, dailyChallengesCompleted: 0, lastPlayedDate: null
  };
  function read(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      const value = localStorage.getItem(key);
      return value === null ? null : JSON.parse(value);
    } catch { return null; }
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      memory.delete(key);
      return true;
    } catch {
      memory.set(key, value);
      return false;
    }
  }
  const bool = (v, fallback) => typeof v === 'boolean' ? v : fallback;
  const oneOf = (v, choices, fallback) => choices.includes(v) ? v : fallback;
  const range = (v, min, max, fallback) => Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  function normalizeSettings(value) {
    const a = value?.audio;
    const g = value?.gameplay;
    return {
      version: 2, theme: oneOf(value?.theme, ['system', 'light', 'dark'], 'light'),
      audio: {
        masterVolume: range(a?.masterVolume, 0, 100, 80),
        masterMuted: bool(a?.masterMuted, false), sfxEnabled: bool(a?.sfxEnabled, true),
        bgmEnabled: bool(a?.bgmEnabled, false), bgmVolume: range(a?.bgmVolume, 0, 100, 50)
      },
      gameplay: {
        questionTimerDuration: g?.questionTimerDuration === 0 ? 0 : Math.round(range(g?.questionTimerDuration, 5, 60, 20)),
        questionTimerEnabled: bool(g?.questionTimerEnabled, true),
        roundTimerDuration: g?.roundTimerDuration === 0 ? 0 : Math.round(range(g?.roundTimerDuration, 60, 1800, 180)),
        roundTimerEnabled: bool(g?.roundTimerEnabled, true),
        category: oneOf(g?.category, ['all', 'hebrew', 'greek'], 'all'),
        difficulty: oneOf(g?.difficulty, ['all', 'normal', 'hard'], 'normal'),
        numQuestions: Math.round(range(g?.numQuestions, 1, 50, 10)),
        hintsAllowed: bool(g?.hintsAllowed, true)
      }
    };
  }
  function normalizeStats(value) {
    const stats = { ...defaultStats };
    for (const key of Object.keys(defaultStats)) {
      if (key === 'version' || key === 'lastPlayedDate') continue;
      const number = value?.[key] ?? (key === 'totalQuizzesPlayed' ? value?.quizzesPlayed : undefined);
      if (Number.isFinite(number) && number >= 0) stats[key] = number;
    }
    if (typeof value?.lastPlayedDate === 'string' && Number.isFinite(Date.parse(value.lastPlayedDate))) {
      stats.lastPlayedDate = value.lastPlayedDate;
    }
    return stats;
  }
  function migrateAchievements(value) {
    const aliases = new Map([
      ['ot_expert', 'hebrew_expert'], ['Hebrew Scripture Expert', 'hebrew_expert'],
      ['nt_expert', 'greek_expert'], ['Greek scripture Expert', 'greek_expert']
    ]);
    const achievements = Object.create(null);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, earned] of Object.entries(value)) {
        if (earned !== true) continue;
        const id = aliases.get(key) ?? key;
        achievements[id] = { id, title: id, description: '', earned: true, earnedAt: null };
      }
    }
    return { version: 2, achievements };
  }
  function migrateIfNeeded() {
    // Preserve valid, existing v2 data even after partial writes; never modify the legacy keys.
    const migrated = read(keys.migrated) === true;
    const data = [
      [keys.settings, () => normalizeSettings(defaultSettings), v => v?.version === 2],
      [keys.stats, () => normalizeStats(read(keys.legacyStats)), v => v?.version === 2],
      [keys.achievements, () => migrateAchievements(read(keys.legacyAchievements)),
        v => v?.version === 2 && v.achievements && typeof v.achievements === 'object' && !Array.isArray(v.achievements)]
    ];
    let durable = true;
    for (const [key, fallback, valid] of data) {
      if (!valid(read(key))) {
        const saved = write(key, fallback());
        if (!saved) durable = false;
      }
      if (memory.has(key)) durable = false;
    }
    if (!migrated && durable) write(keys.migrated, true);
  }
  function loadAchievements() {
    return Object.assign(Object.create(null), read(keys.achievements)?.achievements);
  }
  return {
    migrateIfNeeded,
    loadSettings: () => normalizeSettings(read(keys.settings)),
    saveSettings(value) { const next = normalizeSettings(value); write(keys.settings, next); return next; },
    loadStats: () => normalizeStats(read(keys.stats)),
    saveStats: stats => write(keys.stats, normalizeStats(stats)),
    loadAchievements,
    saveAchievements: achievements => write(keys.achievements, { version: 2, achievements })
  };
})();
