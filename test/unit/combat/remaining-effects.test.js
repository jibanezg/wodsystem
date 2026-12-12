import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const statusEffectsPath = resolve(__dirname, '../../../datasource/status-effects.json');
const statusEffectsData = JSON.parse(readFileSync(statusEffectsPath, 'utf-8'));
const effectMap = new Map(statusEffectsData.effects.map(e => [e.id, e]));

describe('Remaining Environmental/Resolution Effects — STORY-088', () => {

  it('total effects count is 32 (+gassed, STORY-13.9)', () => {
    expect(statusEffectsData.effects.length).toBe(32);
  });

  describe('Weapon Bound', () => {
    const effect = effectMap.get('weaponBound');

    it('exists with modifier role', () => {
      expect(effect).toBeDefined();
      expect(effect.role).toBe('modifier');
    });

    it('has weaponBound behavioral change', () => {
      const behavioral = effect.changes.find(c => c.key === 'system.behaviors.weaponBound');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
      expect(behavioral.direction).toBe('self');
    });

    it('autoRemove is gmManual', () => {
      expect(effect.flags.wodsystem.autoRemove).toBe('gmManual');
    });
  });

  describe('Curtain of Blood', () => {
    const effect = effectMap.get('curtainOfBlood');

    it('exists with modifier role', () => {
      expect(effect).toBeDefined();
      expect(effect.role).toBe('modifier');
    });

    it('has -2 pool self-directed modifier', () => {
      const change = effect.changes.find(c => c.key === 'system.modifiers.pool');
      expect(change).toBeDefined();
      expect(change.value).toBe(-2);
      expect(change.direction).toBe('self');
    });

    it('autoRemove is durationExpiry', () => {
      expect(effect.flags.wodsystem.autoRemove).toBe('durationExpiry');
    });
  });

  describe('Jab Penalty', () => {
    const effect = effectMap.get('jabPenalty');

    it('exists with consumable role', () => {
      expect(effect).toBeDefined();
      expect(effect.role).toBe('consumable');
    });

    it('consumeOn is nextAction', () => {
      expect(effect.consumeOn).toBe('nextAction');
    });

    it('has persistWhile empty (next action only)', () => {
      expect(effect.persistWhile).toEqual([]);
    });

    it('has +1 difficulty self-directed modifier', () => {
      const change = effect.changes.find(c => c.key === 'system.modifiers.difficulty');
      expect(change).toBeDefined();
      expect(change.value).toBe(1);
      expect(change.direction).toBe('self');
    });

    it('autoRemove is consumed', () => {
      expect(effect.flags.wodsystem.autoRemove).toBe('consumed');
    });
  });

  describe('Rough Terrain', () => {
    const effect = effectMap.get('roughTerrain');

    it('exists with modifier role', () => {
      expect(effect).toBeDefined();
      expect(effect.role).toBe('modifier');
    });

    it('has difficulty self-directed modifier', () => {
      const change = effect.changes.find(c => c.key === 'system.modifiers.difficulty');
      expect(change).toBeDefined();
      expect(change.direction).toBe('self');
    });

    it('has spatialCondition and dynamicValue flags', () => {
      expect(effect.flags.wodsystem.spatialCondition).toBe(true);
      expect(effect.flags.wodsystem.dynamicValue).toBe(true);
    });

    it('autoRemove is spatialReEval', () => {
      expect(effect.flags.wodsystem.autoRemove).toBe('spatialReEval');
    });
  });
});
