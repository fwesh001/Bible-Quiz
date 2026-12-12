// Shared by the quiz and admin pages. Keep aliases in sync with backend/app.py.
const SCRIPTURE_CATEGORIES = Object.freeze({
  ALL: 'ALL',
  HEBREW: 'Hebrew-Aramaic Scriptures',
  GREEK: 'Christian Greek Scriptures'
});

function normalizeScriptureCategory(value) {
  if (value == null) return SCRIPTURE_CATEGORIES.ALL;
  if (typeof value !== 'string') return null;
  const key = value.trim().replace(/\s+/g, ' ').toLowerCase();
  switch (key) {
    case '':
    case 'all': return SCRIPTURE_CATEGORIES.ALL;
    case 'old testament':
    case 'hebrew scriptures':
    case 'hebrew-aramaic scriptures': return SCRIPTURE_CATEGORIES.HEBREW;
    case 'new testament':
    case 'greek scriptures':
    case 'christian greek scriptures': return SCRIPTURE_CATEGORIES.GREEK;
    default: return null;
  }
}

function scriptureCategoryLabel(value, fallback = 'General') {
  const category = normalizeScriptureCategory(value);
  return category && category !== SCRIPTURE_CATEGORIES.ALL ? category : fallback;
}
