/* PetRules - names, gifts and tastes of pets (update 41). Pure logic, tested by tools/test-life.js.
 * pet.tastes[item] = { n: times given, score: null while undecided, else -100..100, at: last time } - saved with the pet, so it lasts through every stage. */
(function (root) {
  'use strict';
  const WAIT = 600, STEP = 10;   // game seconds before the same gift counts again, and how far a like / dislike moves each time
  function gift(pet, item, now, rng) {
    const r = rng || Math.random;
    pet.tastes = pet.tastes || {};
    const t = pet.tastes[item] || (pet.tastes[item] = { n: 0, score: null, at: null, after: 2 + Math.floor(r() * 3) });
    if (t.at !== null && now >= t.at && now - t.at < WAIT) return { result: 'wait' };
    t.at = now; t.n++;
    if (t.score === null) {
      if (t.n < t.after) return { result: 'unsure' };
      t.score = r() < 0.5 ? STEP : -STEP;
      return { result: t.score > 0 ? 'newlike' : 'newdislike', score: t.score };
    }
    t.score = Math.max(-100, Math.min(100, t.score + (t.score > 0 ? STEP : -STEP)));
    return { result: t.score > 0 ? 'like' : 'dislike', score: t.score };
  }
  const bonusOf = (score) => (score ? score / 20 : 0);   // a gift nudges the current stage rating by up to 5 (10 in total per stage)
  const word = (s) => (s === null ? 'not sure yet' : s >= 60 ? 'loves' : s > 0 ? 'likes' : s <= -60 ? 'hates' : 'dislikes');
  const tastesList = (pet) => Object.keys(pet.tastes || {}).map(item => ({ item, score: pet.tastes[item].score, n: pet.tastes[item].n, word: word(pet.tastes[item].score) })).sort((a, b) => (b.score || 0) - (a.score || 0));
  const api = { WAIT, STEP, gift, bonusOf, word, tastesList };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PetRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
