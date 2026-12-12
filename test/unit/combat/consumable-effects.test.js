import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManeuverRegistry, registerManeuvers } from '../../../module/combat/domain/maneuver-registry.js';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const statusEffectsPath = resolve(__dirname, '../../../datasource/status-effects.json');
const statusEffectsData = JSON.parse(readFileSync(statusEffectsPath, 'utf-8'));

function makeSnapshot(overrides = {}) {
  return {
    system: {
      attributes: { dexterity: 3, strength: 3, perception: 4, wits: 3, ...overrides.attributes },
      abilities: { brawl: 2, melee: 2, firearms: 3, athletics: 2, ...overrides.abilities },
      health: { derived: { currentPenalty: 0 } },
    },
    items: overrides.items ?? [{ type: "weapon", system: { equipped: true, weapon_category: "ranged-gun", damage_rating: 5, damage_type: "L" } }],
    effects: overrides.effects ?? [],
    capabilities: overrides.capabilities ?? {},
  };
}

describe('Consumable Status Effects — JSON Definitions', () => {
  const effectMap = new Map(statusEffectsData.effects.map(e => [e.id, e]));

  it('aiming effect exists with correct consumable role', () => {
    const aiming = effectMap.get('aiming');
    expect(aiming).toBeDefined();
    expect(aiming.role).toBe('consumable');
    expect(aiming.consumeOn).toBe('nextRangedAttack');
    expect(aiming.flags.wodsystem.autoRemove).toBe('consumed');
  });

  it('readingOpponent effect exists with correct consumable role', () => {
    const reading = effectMap.get('readingOpponent');
    expect(reading).toBeDefined();
    expect(reading.role).toBe('consumable');
    expect(reading.consumeOn).toBe('nextActionVsTarget');
    expect(reading.flags.wodsystem.autoRemove).toBe('consumed');
  });

  it('both have self-directed pool modifiers', () => {
    const aiming = effectMap.get('aiming');
    const reading = effectMap.get('readingOpponent');
    expect(aiming.changes.some(c => c.key === 'system.modifiers.pool' && c.direction === 'self')).toBe(true);
    expect(reading.changes.some(c => c.key === 'system.modifiers.pool' && c.direction === 'self')).toBe(true);
  });

  it('total effects count updated', () => {
    expect(statusEffectsData.effects.length).toBe(32);
  });
});

describe('Consumable Maneuvers — ManeuverRegistry', () => {
  let registry;

  beforeEach(() => {
    registry = new ManeuverRegistry();
    registerManeuvers(registry);
  });

  it('aim maneuver registered under attack-ranged', () => {
    const aim = registry.get('aim');
    expect(aim).toBeDefined();
    expect(aim.actionIds).toContain('attack-ranged');
    expect(aim.appliesEffectToSelf).toBe('aiming');
  });

  it('aim has 0 pool (no roll — preparation)', () => {
    const config = registry.compute('aim', makeSnapshot());
    expect(config.pool).toBe(0);
    expect(config.damagePool).toBe(0);
  });

  it('reading-opponent maneuver registered under attack-cqc and attack-melee', () => {
    const reading = registry.get('reading-opponent');
    expect(reading).toBeDefined();
    expect(reading.actionIds).toContain('attack-cqc');
    expect(reading.actionIds).toContain('attack-melee');
    expect(reading.appliesEffectToSelf).toBe('readingOpponent');
  });

  it('reading-opponent computes pool from perception/wits + combat ability', () => {
    const config = registry.compute('reading-opponent', makeSnapshot());
    expect(config.pool).toBeGreaterThan(0);
    expect(config.difficulty).toBe(6);
  });

  it('aim available in attack-ranged maneuver list', () => {
    const available = registry.getAvailable('attack-ranged', makeSnapshot());
    expect(available.some(m => m.id === 'aim')).toBe(true);
  });

  it('reading-opponent available in attack-cqc maneuver list', () => {
    const available = registry.getAvailable('attack-cqc', makeSnapshot());
    expect(available.some(m => m.id === 'reading-opponent')).toBe(true);
  });
});

describe('Consumable Lifecycle — getEffectsByRole', () => {
  it('getEffectsByRole("consumable") returns both new effects', () => {
    // Simulate the filtering
    const consumables = statusEffectsData.effects.filter(e => e.role === 'consumable');
    expect(consumables.length).toBe(3); // aiming + readingOpponent + jabPenalty
    expect(consumables.some(e => e.id === 'aiming')).toBe(true);
    expect(consumables.some(e => e.id === 'readingOpponent')).toBe(true);
  });
});
