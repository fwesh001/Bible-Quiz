const { strict: assert } = require('node:assert');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const read = name => readFileSync(require('node:path').join(__dirname, name), 'utf8');
const [bank, categories, normalize] = runInNewContext(
  [read('questions.js'), read('categories.js'), '[bibleQuestions, SCRIPTURE_CATEGORIES, normalizeScriptureCategory]'].join('\n')
);

const counts = new Map();
const questionTexts = new Set();
const clean = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const outdated = /\b(?:old testament|new testament|cross|crucif\w*|church(?:es)?|trinity|hellfire|immortal soul|congreation)\b|\uFFFD/i;
bank.forEach((q, i) => {
  const label = `Q${i+1}`;
  for (const field of ['question', 'fact', 'reference']) {
    assert.equal(typeof q[field], 'string', `${label} ${field}`);
    assert.ok(q[field].trim(), `${label} missing ${field}`);
  }
  assert.ok(Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4, `${label} correct index`);
  assert.equal(q.options.length, 4, label);
  assert.ok(q.options.every(option => typeof option === 'string' && option.trim()), label);
  assert.equal(new Set(q.options.map(clean)).size, 4, `${label} duplicate option`);
  for (const text of [q.question, q.fact, q.reference, ...q.options]) {
    assert.doesNotMatch(text, outdated, label);
    for (const match of text.matchAll(/\bholy spirit\b/gi)) assert.equal(match[0], 'holy spirit', label);
  }
  const normalized = clean(q.question);
  assert.ok(!questionTexts.has(normalized), `${label} duplicate question`);
  questionTexts.add(normalized);
  const key = `${q.category}:${q.difficulty}`;
  counts.set(key, (counts.get(key) || 0) + 1);
});
assert.equal(bank.length, 176);
assert.deepEqual(Object.fromEntries(counts), {
  [`${categories.HEBREW}:NORMAL`]: 64, [`${categories.GREEK}:NORMAL`]: 39,
  [`${categories.HEBREW}:HARD`]: 29, [`${categories.GREEK}:HARD`]: 44,
});
assert.equal(normalize('  OLD  Testament '), categories.HEBREW);
assert.equal(normalize('New testament'), categories.GREEK);
assert.equal(normalize('Greek Scriptures'), categories.GREEK);
assert.equal(normalize('Hebrew Scriptures'), categories.HEBREW);
assert.equal(normalize('All'), categories.ALL);
assert.equal(normalize(null), categories.ALL);
assert.equal(normalize('Not a category'), null);
assert.equal(normalize(123), null);

const answers = {12: 'Moses', 16: 'Nahshon', 48: 'Isaiah', 68: 'Astrologers', 84: '120',
  108: 'Hoshea', 113: '39', 118: 'Huldah', 126: 'Jephthah', 154: 'The Alpha and the Omega, the Almighty'};
for (const [i, answer] of Object.entries(answers)) {
  const q = bank[Number(i) - 1];
  assert.equal(q.options[q.correct], answer, `Q${i}`);
}
console.log('Phase 3 audit: 176 unique, structurally valid questions; expected category and difficulty counts; wording and legacy label checks passed.');
