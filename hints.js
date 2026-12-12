// NWT book names and abbreviations (UPGRADE_PLAN.md, section 3.3).
const HINT_BIBLE_BOOKS = new Map([
  ['Genesis', 'Ge'],
  ['Exodus', 'Ex'],
  ['Leviticus', 'Le'],
  ['Numbers', 'Nu'],
  ['Deuteronomy', 'De'],
  ['Joshua', 'Jos'],
  ['Judges', 'Jg'],
  ['Ruth', 'Ru'],
  ['1 Samuel', '1Sa'],
  ['2 Samuel', '2Sa'],
  ['1 Kings', '1Ki'],
  ['2 Kings', '2Ki'],
  ['1 Chronicles', '1Ch'],
  ['2 Chronicles', '2Ch'],
  ['Ezra', 'Ezr'],
  ['Nehemiah', 'Ne'],
  ['Esther', 'Es'],
  ['Job', 'Job'],
  ['Psalms', 'Ps'],
  ['Proverbs', 'Pr'],
  ['Ecclesiastes', 'Ec'],
  ['Song of Solomon', 'Ca'],
  ['Isaiah', 'Isa'],
  ['Jeremiah', 'Jer'],
  ['Lamentations', 'La'],
  ['Ezekiel', 'Eze'],
  ['Daniel', 'Da'],
  ['Hosea', 'Ho'],
  ['Joel', 'Joe'],
  ['Amos', 'Am'],
  ['Obadiah', 'Ob'],
  ['Jonah', 'Jon'],
  ['Micah', 'Mic'],
  ['Nahum', 'Na'],
  ['Habakkuk', 'Hab'],
  ['Zephaniah', 'Zep'],
  ['Haggai', 'Hag'],
  ['Zechariah', 'Zec'],
  ['Malachi', 'Mal'],
  ['Matthew', 'Mt'],
  ['Mark', 'Mr'],
  ['Luke', 'Lu'],
  ['John', 'Joh'],
  ['Acts', 'Ac'],
  ['Romans', 'Ro'],
  ['1 Corinthians', '1Co'],
  ['2 Corinthians', '2Co'],
  ['Galatians', 'Ga'],
  ['Ephesians', 'Eph'],
  ['Philippians', 'Php'],
  ['Colossians', 'Col'],
  ['1 Thessalonians', '1Th'],
  ['2 Thessalonians', '2Th'],
  ['1 Timothy', '1Ti'],
  ['2 Timothy', '2Ti'],
  ['Titus', 'Tit'],
  ['Philemon', 'Phm'],
  ['Hebrews', 'Heb'],
  ['James', 'Jas'],
  ['1 Peter', '1Pe'],
  ['2 Peter', '2Pe'],
  ['1 John', '1Jo'],
  ['2 John', '2Jo'],
  ['3 John', '3Jo'],
  ['Jude', 'Jude'],
  ['Revelation', 'Re'],
].flatMap(([book, abbrev]) => [
  [book.toLowerCase().replace(/\s+/g, ''), book],
  [abbrev.toLowerCase(), book]
]));
HINT_BIBLE_BOOKS.set('psalm', 'Psalms');
HINT_BIBLE_BOOKS.set('actsofapostles', 'Acts');

const HINT_BOOK_ORDER = [...new Set(HINT_BIBLE_BOOKS.values())];
const SINGLE_CHAPTER_BOOKS = new Set(['Obadiah', 'Philemon', '2 John', '3 John', 'Jude']);
const FIFTY_MULTIPLIER = 0.5;
const CLUE_MULTIPLIER = 0.75;

// Return only a real clue. Don't spend a use or reduce points on a generic placeholder.
function getScriptureClue(q) {
  if (typeof q?.clue === 'string' && q.clue.trim()) return q.clue.trim();
  if (typeof q?.reference !== 'string') return null;

  const ref = q.reference.replace(/^[\s(\[]*(?:see\s+)?/i, '').trim();
  if (/^table of the books of the bible\b/i.test(ref)) {
    return 'Look in the New World Translation’s table of Bible books.';
  }
  const citation = ref.match(/^((?:[1-3]\s*)?[a-z]+(?:\s+[a-z]+)*)\.?\s*(\d+)(?=$|[\s:.,;–—)\]-])/i);
  if (!citation || Number(citation[2]) < 1) return null;
  const book = HINT_BIBLE_BOOKS.get(citation[1].toLowerCase().replace(/\s+/g, ''));
  if (!book) return null;
  const answer = q.options?.[q.correct]?.trim() ?? '';
  if (HINT_BIBLE_BOOKS.get(answer.toLowerCase().replace(/\s+/g, '')) === book) {
    // If the book (or its namesake) is the answer, give its location instead of naming it.
    const index = HINT_BOOK_ORDER.indexOf(book);
    return index > 0 ? `Look at the book after ${HINT_BOOK_ORDER[index - 1]}.`
      : `Look at the book before ${HINT_BOOK_ORDER[1]}.`;
  }
  // A single-chapter reference like Jude 9 contains a verse number, not a chapter.
  if (SINGLE_CHAPTER_BOOKS.has(book)) return `Read the book of ${book}.`;
  // Some questions ask for the citation itself. Don't point to one numbered choice.
  if (/^psalms?\s+\d+$/i.test(answer) || (Array.isArray(q.options) &&
      q.options.some(option => /^\s*(?:[1-3]\s*)?[a-z]+(?:\s+[a-z]+)*\.?\s*\d+:\d+/i.test(option)))) {
    return `Look in ${book}.`;
  }
  return `Read ${book} chapter ${Number(citation[2])}.`;
}

function hasFiftyFiftyChoices(q) {
  return Array.isArray(q?.options) && q.options.length >= 3
    && Number.isInteger(q.correct) && q.correct >= 0 && q.correct < q.options.length;
}
