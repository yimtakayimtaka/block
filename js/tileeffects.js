'use strict';

// Reads gameplay effects (damage, points, coins, health, materials, sticky/jump/surface tuning) from
// data/tiles.json -> tile.data.metadata.effects, so every number can be changed in the JSON alone.
// Nothing here holds game numbers: if a tile has no `effects` block it simply has no effect.
window.TileEffects = (() => {
  function effectsOf(tileName) {
    const t = window.TilesetEngine?.lookup?.(tileName);
    return t?.data?.metadata?.effects || null;
  }

  // Contact damage of a tile (fire / spikes / lava ...). Returns null when the tile does no damage.
  function damage(tileName) {
    const d = effectsOf(tileName)?.damage;
    if (!d || !(Number(d.amount) > 0)) return null;
    return {
      amount: Number(d.amount),
      interval: Number(d.interval) > 0 ? Number(d.interval) : 0.75,
      knockback: Number(d.knockback) || 0,
      label: d.label || tileName
    };
  }

  // Projectile emitters (arrow trap ...). Tile data: metadata.effects.projectile
  //   emitRate (seconds between shots; "interval" is the older name)   lifeOfProjectile (seconds; "life" is the older name)
  //   maxProjectilesAllowed  how many of its projectiles may exist at once (default 1: it fires again only after the last one has died)
  function projectile(tileName) {
    const p = effectsOf(tileName)?.projectile;
    if (!p) return null;
    const rate = Number(p.emitRate) > 0 ? Number(p.emitRate) : Number(p.interval);
    const life = Number(p.lifeOfProjectile) > 0 ? Number(p.lifeOfProjectile) : Number(p.life);
    const maxP = Number(p.maxProjectilesAllowed);
    return {
      damage: Number(p.damage) || 0,
      interval: rate > 0 ? rate : 2.6,
      emitRate: rate > 0 ? rate : 2.6,
      speed: Number(p.speed) > 0 ? Number(p.speed) : 19,
      life: life > 0 ? life : 1.8,
      lifeOfProjectile: life > 0 ? life : 1.8,
      maxProjectilesAllowed: Number.isFinite(maxP) && maxP >= 1 ? Math.floor(maxP) : 1,
      label: p.label || tileName
    };
  }

  // Pickup values for a collectible. `kind` is the collectType / dropType (coin, apple, wood ...);
  // `byVehicle` selects the optional `vehicle` override block.
  function collect(kind, byVehicle = false) {
    const all = window.TilesetEngine?.getAllTiles?.() || [];
    const tile = all.find(t => {
      const m = t.data?.metadata;
      return m && (m.collectType === kind || m.dropType === kind) && m.effects?.collect;
    });
    const c = tile?.data?.metadata?.effects?.collect;
    const base = {
      points: Number(c?.points) || 0,
      coins: Number(c?.coins) || 0,
      heal: Number(c?.heal) || 0,
      materials: Object.assign({}, c?.materials || {}),
      label: c?.label || tile?.data?.label || kind
    };
    if (byVehicle && c?.vehicle) {
      if (c.vehicle.points !== undefined) base.points = Number(c.vehicle.points) || 0;
      if (c.vehicle.heal !== undefined) base.heal = Number(c.vehicle.heal) || 0;
      if (c.vehicle.coins !== undefined) base.coins = Number(c.vehicle.coins) || 0;
    }
    return base;
  }

  function sticky(tileName) {
    const s = effectsOf(tileName)?.sticky || {};
    return { duration: Number(s.duration) > 0 ? Number(s.duration) : 3.0, cooldown: Number(s.cooldown) >= 0 ? Number(s.cooldown) : 1.0 };
  }

  function jumpVelocity(tileName, fallback) {
    const v = Number(effectsOf(tileName)?.jump?.velocity);
    return v > 0 ? v : fallback;
  }

  function speedMultiplier(tileName) {
    const v = Number(effectsOf(tileName)?.surface?.speedMultiplier);
    return v > 0 ? v : 1;
  }

  return { effectsOf, damage, projectile, collect, sticky, jumpVelocity, speedMultiplier };
})();
