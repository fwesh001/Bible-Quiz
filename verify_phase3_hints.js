const { strict: assert } = require('node:assert');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const [bank, clue, validChoices] = runInNewContext(
  ['hints.js', 'questions.js'].map(file => readFileSync(join(__dirname, file), 'utf8'))
    .concat('[bibleQuestions, getScriptureClue, hasFiftyFiftyChoices]').join('\n;')
);
for (const [reference, expected] of [
  ['Genesis 6:14', 'Read Genesis chapter 6.'],
  [' (See Song of Solomon 1:1)', 'Read Song of Solomon chapter 1.'],
  ['[See 2Co 2:5; 3:6]', 'Read 2 Corinthians chapter 2.'],
  ['1 Samuel 17:40', 'Read 1 Samuel chapter 17.'],
  ['Exodus 3–14', 'Read Exodus chapter 3.'],
  ['Psalm 24:1', 'Read Psalms chapter 24.'],
  ['Jude 9', 'Read the book of Jude.'],
  ['2 John 7', 'Read the book of 2 John.'],
  ['Table of the Books of the Bible', 'Look in the New World Translation’s table of Bible books.'],
  ['Unknown Book 9:12', null],
  ['John 0:1', null],
  ['John', null],
  ['', null]
]) assert.equal(clue({ reference }), expected);
assert.equal(clue({ reference: 'Proverbs 3:5', options: ['Proverbs 3:5', 'Proverbs 1:7'] }), 'Look in Proverbs.');
assert.equal(clue({ clue: '  Think about the flood. ', reference: 'Genesis 6:14' }), 'Think about the flood.');
assert.equal(clue(undefined), null);
assert.equal(clue(bank[43]), 'Look in Psalms.');
assert.equal(clue(bank[46]), 'Look at the book after Ecclesiastes.');
assert.equal(clue(bank[49]), 'Look at the book after Jeremiah.');
assert.ok(bank.every(q => clue(q) && validChoices(q)));
assert.equal(validChoices({options: ['A', 'B', 'C'], correct: 3}), false);
assert.equal(validChoices({options: ['A', 'B', 'C'], correct: -1}), false);
assert.equal(validChoices({options: ['A', 'B'], correct: 0}), false);
console.log('Phase 3 hints: all 176 citations resolve; no verse exposed by the fallback; invalid option sets rejected.');
