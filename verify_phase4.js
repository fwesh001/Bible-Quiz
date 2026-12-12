const { strict: assert } = require('node:assert');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = name => readFileSync(join(__dirname, name), 'utf8');

function setup(initial, fail = false) {
  const items = new Map(Object.entries(initial));
  const storage = {
    getItem: key => items.get(key) ?? null,
    setItem(key, value) { if (fail) throw Error('Storage blocked'); items.set(key, value); }
  };
  const manager = runInNewContext(read('settings.js') + '\nSettingsManager', { localStorage: storage });
  return { items, manager };
}
const legacy = { bibleQuizHighScore: '{"bestScore":9.375,"bestAccuracy":85,"quizzesPlayed":4}',
  bibleQuizAchievements: '{"ot_expert":true,"Greek scripture Expert":true,"daily_challenger":false}',
  bibleQuizBookmarks: '[{"question":"Keep this"}]' };
const { items, manager } = setup(legacy);
manager.migrateIfNeeded();
assert.equal(manager.loadStats().bestScore, 9.375);
assert.equal(manager.loadStats().totalQuizzesPlayed, 4);
assert.ok(manager.loadAchievements().hebrew_expert.earned);
assert.ok(manager.loadAchievements().greek_expert.earned);
assert.equal(manager.loadAchievements().daily_challenger, undefined);
assert.equal(items.get('bible_quiz_v2_migrated'), 'true');
const first = new Map(items);
manager.migrateIfNeeded();
assert.deepEqual(items, first);
manager.saveStats({...manager.loadStats(), totalQuizzesPlayed: 8});
manager.migrateIfNeeded();
assert.equal(manager.loadStats().totalQuizzesPlayed, 8);
for (const key of Object.keys(legacy)) assert.equal(items.get(key), legacy[key]);

const partial = setup({ ...legacy, bible_quiz_settings_v2: '{"version":2,"theme":"dark"}', bibleQuizHighScore: '{bad' });
partial.manager.migrateIfNeeded();
assert.equal(partial.manager.loadSettings().theme, 'dark');
assert.equal(partial.manager.loadStats().bestScore, 0);
assert.ok(partial.manager.loadAchievements().hebrew_expert.earned);
const blocked = setup(legacy, true);
blocked.manager.migrateIfNeeded();
blocked.manager.saveSettings({ theme: 'dark', audio: { masterVolume: 120 }, gameplay: { questionTimerDuration: 0 } });
assert.equal(blocked.manager.loadSettings().theme, 'dark');
assert.equal(blocked.manager.loadSettings().audio.masterVolume, 100);
assert.equal(blocked.manager.loadSettings().gameplay.questionTimerDuration, 0);
assert.equal(blocked.items.has('bible_quiz_v2_migrated'), false);

const gains = [], oscillators = [];
const param = () => ({
  value: 1, setValueAtTime(v) { this.value = v; }, setTargetAtTime(v) { this.value = v; },
  cancelScheduledValues() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}
});
const node = () => ({ connect(target) { this.target = target; return target; }, disconnect() {} });
class FakeAudio {
  state = 'running';
  currentTime = 10;
  destination = 'speakers';
  createGain() { const result = {...node(), gain: param()}; gains.push(result); return result; }
  createBiquadFilter() { return {...node(), frequency: param()}; }
  createOscillator() {
    const result = {...node(), frequency: param(), start() {}, stop() {}};
    oscillators.push(result);
    return result;
  }
}
const audio = runInNewContext(read('audio.js') + '\nAudioController', { window: { AudioContext: FakeAudio } });
audio.unlock();
assert.equal(gains[0].target, 'speakers');
assert.equal(gains[1].target, gains[0]);
assert.equal(gains[2].target, gains[0]);
audio.configure({ masterVolume: 42, masterMuted: false, sfxEnabled: true, bgmEnabled: false });
assert.equal(gains[0].gain.value, 0.42);
audio.correct(); audio.wrong(); audio.fifty(); audio.clue(); audio.tick();
assert.equal(oscillators.length, 7);
audio.configure({ masterVolume: 42, masterMuted: true, sfxEnabled: true });
assert.equal(gains[0].gain.value, 0);
audio.correct();
assert.equal(oscillators.length, 7);
audio.configure({ masterVolume: 42, masterMuted: false, sfxEnabled: false });
assert.equal(gains[1].gain.value, 0);
audio.correct();
assert.equal(oscillators.length, 7);
console.log('Phase 4: v2 migration, rollback safety, malformed/blocked storage, and audio routing passed.');
