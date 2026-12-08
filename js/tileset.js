window.TilesetEngine = (() => {
  const TABS = [
    { id: 'build',       label: 'Build' },
    { id: 'furniture',   label: 'Furniture' },
    { id: 'animals',     label: 'Animals' },
    { id: 'platforms',   label: 'Platforms' },
    { id: 'collectable', label: 'Collectable' },
    { id: 'movement',    label: 'Movement' },
    { id: 'trap',        label: 'Trap' }
  ];

  let tilesList = [];
  let lookupMap = new Map();

  function normalizeTileEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || raw.id || '').trim();
    if (!name) return null;
    const group = String(raw.group || 'build').trim() || 'build';
    const d = (raw.data && typeof raw.data === 'object') ? raw.data : raw;
    const colorNum = typeof d.color === 'number'
      ? d.color
      : (typeof d.hex === 'string' && d.hex.startsWith('#') ? parseInt(d.hex.slice(1), 16) : 0x94a3b8);
    const hexStr = (typeof d.hex === 'string' && d.hex) ? d.hex : ('#' + (colorNum >>> 0).toString(16).padStart(6, '0'));
    const dims = (d.dimensions3d && typeof d.dimensions3d === 'object')
      ? {
          x: Number(d.dimensions3d.x) || 1.0,
          y: Number(d.dimensions3d.y) || 1.0,
          z: Number(d.dimensions3d.z) || 1.0
        }
      : { x: 1.0, y: 1.0, z: 1.0 };
    const parts = Array.isArray(d.parts) && d.parts.length > 0
      ? d.parts
      : [{ shape: 'box', x: dims.x, y: dims.y, z: dims.z, px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, color: colorNum }];

    return {
      name,
      group,
      data: Object.assign({}, d, {
        label: d.label || name,
        color: colorNum,
        hex: hexStr,
        isCollectible: !!d.isCollectible,
        dimensions3d: dims,
        parts,
        metadata: (d.metadata && typeof d.metadata === 'object') ? d.metadata : {}
      })
    };
  }

  function loadTileset(externalTiles = null) {
    const entries = [];
    const seen = new Set();
    const sourceList = Array.isArray(externalTiles) ? externalTiles : [];

    for (const raw of sourceList) {
      const entry = normalizeTileEntry(raw);
      if (!entry || seen.has(entry.name)) continue;
      seen.add(entry.name);
      entries.push(entry);
      lookupMap.set(entry.name, entry);
    }

    if (entries.length > 0) {
      tilesList = entries;
    }
    return tilesList;
  }

  function ensureLoaded() {
    return tilesList;
  }

  function lookup(tileName) {
    if (!tileName) return null;
    return lookupMap.get(String(tileName)) || null;
  }

  function getTilesForGroup(groupName) {
    return tilesList.filter(t => t.group === groupName);
  }

  function getGroupForTile(tileName) {
    const found = lookup(tileName);
    return found ? found.group : 'build';
  }

  function createObjectFromTileData(tileName) {
    if (typeof THREE === 'undefined') return null;
    const entry = lookup(tileName);
    const data = entry?.data;
    if (!data) return null;

    const grp = new THREE.Group();
    const parts = Array.isArray(data.parts) && data.parts.length > 0 ? data.parts : [data.dimensions3d];
    for (const part of parts) {
      if (!part) continue;
      const sx = Number(part.x) || 1.0;
      const sy = Number(part.y) || 1.0;
      const sz = Number(part.z) || 1.0;
      const pColor = typeof part.color === 'number' ? part.color : (typeof data.color === 'number' ? data.color : 0x94a3b8);
      const mat = new THREE.MeshLambertMaterial({ color: pColor });
      let geo;
      if (part.shape === 'sphere') {
        geo = new THREE.SphereGeometry(Math.max(0.05, sx * 0.5), 16, 12);
      } else if (part.shape === 'cylinder') {
        geo = new THREE.CylinderGeometry(Math.max(0.05, sx * 0.5), Math.max(0.05, sx * 0.5), Math.max(0.05, sy), 16);
      } else {
        geo = new THREE.BoxGeometry(Math.max(0.05, sx), Math.max(0.05, sy), Math.max(0.05, sz));
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(Number(part.px) || 0, Number(part.py) || 0, Number(part.pz) || 0);
      mesh.rotation.set(Number(part.rx) || 0, Number(part.ry) || 0, Number(part.rz) || 0);
      grp.add(mesh);
    }
    return grp;
  }

  return {
    TABS,
    loadTileset,
    ensureLoaded,
    lookup,
    getTilesForGroup,
    getGroupForTile,
    createObjectFromTileData,
    createPreviewObject: createObjectFromTileData
  };
})();
