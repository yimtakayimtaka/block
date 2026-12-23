'use strict';
// Registers the places a "part" shape can pull a whole model from (see CharRig.registerPartSource):
// map tiles, character / animal / enemy parts, weapons, skins, items & foods and spells.
(() => {
  if (!window.CharRig || !CharRig.registerPartSource) return;
  const R = CharRig.registerPartSource;
  const ok = (a) => Array.isArray(a) && a.length > 0;

  // character, creature (animal / enemy) and accessory parts: every slot file of every skeleton
  R('charpart', {
    label: 'Character / animal part',
    list() {
      const out = [], seen = new Set();
      for (const sk of CharRig.listSkeletons()) {
        if (sk.id === 'weapon') continue;
        for (const sl of (sk.slots || [])) {
          if (sl.kind === 'face' || !sl.file) continue;
          for (const p of CharRig.getItems(sl.file)) {
            const id = sl.file + '::' + p.id;
            if (seen.has(id) || !ok(p.prims)) continue; seen.add(id);
            out.push({ v: id, l: p.name || p.id, sub: sk.name + ' • ' + sl.label, prims: p.prims });
          }
        }
      }
      return out;
    },
    prims(id) { const [file, pid] = String(id).split('::'); const p = CharRig.getItem(file, pid); return p ? p.prims : []; },
  });

  R('weapon', {
    label: 'Weapon / tool',
    list() {
      const W = window.WeaponEngine; if (!W) return [];
      return W.weaponList().map(r => { const m = W.previewModelFor(W.get(r.id)); return { v: r.id, l: r.name || r.id, prims: m ? m.prims : [] }; }).filter(o => ok(o.prims));
    },
    prims(id) { const W = window.WeaponEngine; const m = W && W.previewModelFor(W.get(id)); return m ? m.prims : []; },
  });

  R('skin', {
    label: 'Weapon skin / bullet / shield / ball / hook',
    list() {
      const W = window.WeaponEngine; if (!W) return [];
      return W.items().filter(x => /Skin$/.test(x.kind || '') && ok(x.prims)).map(x => ({ v: x.id, l: x.name || x.id, sub: x.kind, prims: x.prims }));
    },
    prims(id) { const W = window.WeaponEngine; const s = W && W.items().find(x => /Skin$/.test(x.kind || '') && x.id === id); return s ? s.prims : []; },
  });

  R('tile', {
    label: 'Map tile',
    list() {
      const T = window.TileStore; if (!T) return [];
      return T.all().map(t => ({ v: t.name, l: t.data.label || t.name, sub: t.group, prims: T.toPrims(t).prims })).filter(o => ok(o.prims));
    },
    prims(id) { const T = window.TileStore; const t = T && T.get(id); return t ? T.toPrims(t).prims : []; },
  });

  R('item', {
    label: 'Item / food',
    list() {
      const D = window.InventoryEngine && InventoryEngine.data; if (!D) return [];
      return D.items.concat(D.foods).filter(x => ok(x.prims)).map(x => ({ v: x.id, l: x.name || x.id, prims: x.prims }));
    },
    prims(id) { const D = window.InventoryEngine && InventoryEngine.data; const x = D && D.items.concat(D.foods).find(y => y.id === id); return x ? x.prims || [] : []; },
  });

  // one effect model of a spell: "spellfx" id = spellId:effectIndex
  R('spellfx', {
    label: 'Spell effect',
    list() {
      const S = window.SpellEngine; if (!S) return [];
      const out = [];
      for (const sp of S.cfg().spells) (sp.effects || []).forEach((e, i) => { if (e.model && ok(e.model.prims)) out.push({ v: sp.id + ':' + i, l: (sp.name || sp.id) + ' #' + (i + 1), prims: e.model.prims }); });
      return out;
    },
    prims(id) { const S = window.SpellEngine; const [sid, i] = String(id).split(':'); const sp = (CharRig.spellDraft && CharRig.spellDraft.id === sid) ? CharRig.spellDraft : (S && S.get(sid)); const e = sp && (sp.effects || [])[Number(i)]; return e && e.model ? e.model.prims || [] : []; },
  });
  // a whole spell: all of its effect models together
  R('spell', {
    label: 'Spell (all effects)',
    list() {
      const S = window.SpellEngine; if (!S) return [];
      return S.cfg().spells.map(sp => ({ v: sp.id, l: sp.name || sp.id, prims: spellPrims(sp) })).filter(o => ok(o.prims));
    },
    prims(id) { const S = window.SpellEngine; const sp = S && S.get(id); return sp ? spellPrims(sp) : []; },
  });
  function spellPrims(sp) {
    const out = [];
    (sp.effects || []).forEach((e, i) => {
      if (!e.model || !ok(e.model.prims)) return;
      const off = e.offset || [0, 0, 0], sz = Array.isArray(e.size) ? e.size : [1, 1, 1];
      out.push({ id: 'fx' + (i + 1), type: 'part', ref: { src: 'spellfx', id: sp.id + ':' + i }, pos: [Number(off[0]) || 0, Number(off[1]) || 0, Number(off[2]) || 0], size: sz.map(Number) });
    });
    return out;
  }

  // voxel models built in the Voxels tab (the saved result: one mesh object per group of connected same-colour voxels)
  R('voxel', {
    label: 'Voxel model',
    list() { const V = window.VoxelEngine; return V ? V.list().filter(m => ok(m.prims)).map(m => ({ v: m.id, l: m.name || m.id, sub: m.nx + '×' + m.ny + '×' + m.nz, prims: m.prims })) : []; },
    prims(id) { const V = window.VoxelEngine; const m = V && V.get(id); return m ? m.prims || [] : []; },
  });
  CharRig.spellPrims = spellPrims;
})();
