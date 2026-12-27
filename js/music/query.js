/* QLang word "music": find songs by name, and change what the level is playing. */
(function () {
  'use strict';
  const Q = window.QLang, Store = window.MusicStore, E = window.MusicEngine; if (!Q || !Store) return;
  const lc = (v) => String(v == null ? '' : v).toLowerCase();
  const rest = (a) => a.slice(1).join(' ');
  Q.registerNamespace('music', {
    category: 'world',
    doc: 'Music made in the composer. "music play <name>" plays it in this level, "music stop" silences it, "music level" goes back to the level\'s own music. As a question: "music current" (name), "music playing", "music exists <name>", "music find <words>" (first song whose name or description has those words, "" if none).',
    usage: ['music play "<name>"', 'music stop', 'music level', '? music current', '? music exists "<name>"', '? music find <words>'],
    examples: ['music play "Village Morning"', 'if time night then "Night Watch" else "Village Morning"', 'music play (music find battle)'],
    queryWords: ['current', 'playing', 'exists', 'find', 'count'],
    query(a) {
      const w = lc(a[0] || 'current');
      if (w === 'current') return E ? E.level.current() : '';
      if (w === 'playing') return E && E.level.playing() ? 1 : 0;
      if (w === 'exists') return Store.find(rest(a)) ? 1 : 0;
      if (w === 'find') { const hit = Store.search(rest(a))[0]; return hit ? hit.name : ''; }
      if (w === 'count') return Store.list().length;
      throw new Q.QError('music current | playing | exists <name> | find <words> | count');
    },
    command(a, op, v, ctx) {
      const w = lc(a[0]);
      if (!E) return 0;
      if (w === 'stop') { E.level.stop(); return 1; }
      if (w === 'level') { E.level.reset(); return 1; }
      const name = w === 'play' ? rest(a) : a.join(' ');
      if (!name) return 0;
      if (!Store.find(name) && !(window.SceneAudio && SceneAudio.MUSIC[lc(name)])) { if (ctx && ctx.log) ctx.log('No music called "' + name + '"'); return 0; }
      E.level.play(name); return 1;
    }
  });
})();
