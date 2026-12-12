import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// Load status-effects.json directly for schema validation
const statusEffectsPath = resolve(__dirname, '../../../datasource/status-effects.json');
const statusEffectsData = JSON.parse(readFileSync(statusEffectsPath, 'utf-8'));

const VALID_ROLES = ['modifier', 'gate', 'bidirectional', 'consumable'];

describe('Status Effect Roles — Schema (status-effects.json)', () => {
  const effects = statusEffectsData.effects;

  it('has version 2.1.0 or higher', () => {
    const [major, minor] = statusEffectsData.version.split('.').map(Number);
    expect(major).toBeGreaterThanOrEqual(2);
    if (major === 2) expect(minor).toBeGreaterThanOrEqual(1);
  });

  it('every effect has a valid role field', () => {
    for (const effect of effects) {
      expect(VALID_ROLES).toContain(effect.role);
    }
  });

  it('defaults to "modifier" when role is absent', () => {
    // Simulate an effect without a role field
    const effectWithoutRole = { id: 'test', name: 'Test' };
    const role = effectWithoutRole.role || 'modifier';
    expect(role).toBe('modifier');
  });

  describe('role assignments match the taxonomy', () => {
    const effectMap = new Map(effects.map(e => [e.id, e]));

    it('wounded is modifier', () => {
      expect(effectMap.get('wounded').role).toBe('modifier');
    });

    it('stunned is bidirectional', () => {
      expect(effectMap.get('stunned').role).toBe('bidirectional');
    });

    it('knockedDown is bidirectional', () => {
      expect(effectMap.get('knockedDown').role).toBe('bidirectional');
    });

    it('blinded is modifier', () => {
      expect(effectMap.get('blinded').role).toBe('modifier');
    });

    it('immobilized is modifier', () => {
      expect(effectMap.get('immobilized').role).toBe('modifier');
    });

    it('grappled is gate', () => {
      expect(effectMap.get('grappled').role).toBe('gate');
    });

    it('onFire is modifier', () => {
      expect(effectMap.get('onFire').role).toBe('modifier');
    });

    it('unconscious is modifier', () => {
      expect(effectMap.get('unconscious').role).toBe('modifier');
    });

    it('poisoned is modifier', () => {
      expect(effectMap.get('poisoned').role).toBe('modifier');
    });

    it('intoxicated is modifier', () => {
      expect(effectMap.get('intoxicated').role).toBe('modifier');
    });

    it('stimulated is modifier', () => {
      expect(effectMap.get('stimulated').role).toBe('modifier');
    });

    it('crashed is modifier', () => {
      expect(effectMap.get('crashed').role).toBe('modifier');
    });
  });

  describe('gate role metadata — gatesManeuvers', () => {
    it('grappled has gatesManeuvers array', () => {
      const grappled = effects.find(e => e.id === 'grappled');
      expect(grappled.gatesManeuvers).toBeDefined();
      expect(Array.isArray(grappled.gatesManeuvers)).toBe(true);
    });

    it('non-gate effects do not require gatesManeuvers', () => {
      const nonGateEffects = effects.filter(e => e.role !== 'gate');
      for (const effect of nonGateEffects) {
        // gatesManeuvers may be absent or undefined on non-gate effects
        if (effect.gatesManeuvers !== undefined) {
          expect(Array.isArray(effect.gatesManeuvers)).toBe(true);
        }
      }
    });
  });

  describe('tick effect metadata — tickEffect', () => {
    it('onFire has tickEffect with damage, damageType, and perRound', () => {
      const onFire = effects.find(e => e.id === 'onFire');
      expect(onFire.tickEffect).toBeDefined();
      expect(onFire.tickEffect.damage).toBe('fixed:1');
      expect(onFire.tickEffect.damageType).toBe('L');
      expect(onFire.tickEffect.perRound).toBe(true);
    });

    it('effects without tickEffect default to null/undefined', () => {
      const tickIds = ['onFire', 'clinched', 'bleeding'];
      const noTickEffects = effects.filter(e => !tickIds.includes(e.id));
      for (const effect of noTickEffects) {
        expect(effect.tickEffect).toBeUndefined();
      }
    });
  });

  describe('bidirectional role validation', () => {
    it('stunned has both self-directed and opponent-directed changes', () => {
      const stunned = effects.find(e => e.id === 'stunned');
      const hasSelfChange = stunned.changes.some(c => c.direction === 'self');
      const hasOpponentChange = stunned.changes.some(c => c.direction && c.direction.startsWith('opponent'));
      expect(hasSelfChange).toBe(true);
      expect(hasOpponentChange).toBe(true);
    });

    it('stunned has behavioral blocksActions in changes[]', () => {
      const stunned = effects.find(e => e.id === 'stunned');
      const behavioral = stunned.changes.find(c => c.key === 'system.behaviors.blocksActions');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
      expect(behavioral.direction).toBe('self');
    });

    it('knockedDown has self-directed and both opponent-melee and opponent-ranged changes', () => {
      const kd = effects.find(e => e.id === 'knockedDown');
      const directions = kd.changes.map(c => c.direction).filter(Boolean);
      expect(directions).toContain('self');
      expect(directions).toContain('opponent-melee');
      expect(directions).toContain('opponent-ranged');
    });

    it('knockedDown has behavioral isImmobilized in changes[]', () => {
      const kd = effects.find(e => e.id === 'knockedDown');
      const behavioral = kd.changes.find(c => c.key === 'system.behaviors.isImmobilized');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
      expect(behavioral.direction).toBe('self');
    });
  });

  describe('behavioral changes[] entries (system.behaviors.*)', () => {
    it('blinded has blocksDefense behavioral change', () => {
      const blinded = effects.find(e => e.id === 'blinded');
      const behavioral = blinded.changes.find(c => c.key === 'system.behaviors.blocksDefense');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
    });

    it('immobilized has isImmobilized behavioral change', () => {
      const immobilized = effects.find(e => e.id === 'immobilized');
      const behavioral = immobilized.changes.find(c => c.key === 'system.behaviors.isImmobilized');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
    });

    it('grappled has isGrappled behavioral change', () => {
      const grappled = effects.find(e => e.id === 'grappled');
      const behavioral = grappled.changes.find(c => c.key === 'system.behaviors.isGrappled');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
    });

    it('unconscious has blocksActions behavioral change', () => {
      const unconscious = effects.find(e => e.id === 'unconscious');
      const behavioral = unconscious.changes.find(c => c.key === 'system.behaviors.blocksActions');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
    });
  });
});

describe('Status Effect Roles — CoreEffectsManager Propagation', () => {
  // Mock the CoreEffectsManager's _applyCoreEffect logic
  function simulateApplyCoreEffect(effectConfig, conditionResult) {
    return {
      name: `${effectConfig.name} (${conditionResult.level})`,
      img: effectConfig.icon,
      changes: effectConfig.changes.map(change => ({
        ...change,
        value: conditionResult.penalty
      })),
      flags: {
        ...effectConfig.flags,
        wodsystem: {
          ...(effectConfig.flags?.wodsystem || {}),
          coreEffectId: effectConfig.id,
          currentPenalty: conditionResult.penalty,
          currentLevel: conditionResult.level,
          role: effectConfig.role || 'modifier',
          gatesManeuvers: effectConfig.gatesManeuvers || [],
          consumeOn: effectConfig.consumeOn || null,
          tickEffect: effectConfig.tickEffect || null
        }
      },
      origin: 'actor-uuid',
      disabled: false
    };
  }

  it('propagates role to flags.wodsystem.role', () => {
    const config = { id: 'grappled', name: 'Grappled', icon: '', role: 'gate', changes: [], flags: { wodsystem: {} }, gatesManeuvers: ['hold', 'clinch'] };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.role).toBe('gate');
  });

  it('defaults role to modifier when absent', () => {
    const config = { id: 'test', name: 'Test', icon: '', changes: [], flags: { wodsystem: {} } };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.role).toBe('modifier');
  });

  it('propagates gatesManeuvers array', () => {
    const config = { id: 'grappled', name: 'Grappled', icon: '', role: 'gate', changes: [], flags: { wodsystem: {} }, gatesManeuvers: ['hold', 'clinch'] };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.gatesManeuvers).toEqual(['hold', 'clinch']);
  });

  it('defaults gatesManeuvers to empty array when absent', () => {
    const config = { id: 'test', name: 'Test', icon: '', changes: [], flags: { wodsystem: {} } };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.gatesManeuvers).toEqual([]);
  });

  it('propagates consumeOn string', () => {
    const config = { id: 'aiming', name: 'Aiming', icon: '', role: 'consumable', changes: [], flags: { wodsystem: {} }, consumeOn: 'nextRangedAttack' };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.consumeOn).toBe('nextRangedAttack');
  });

  it('defaults consumeOn to null when absent', () => {
    const config = { id: 'test', name: 'Test', icon: '', changes: [], flags: { wodsystem: {} } };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.consumeOn).toBeNull();
  });

  it('propagates tickEffect object', () => {
    const tick = { damage: 'fixed:1', damageType: 'L', perRound: true };
    const config = { id: 'onFire', name: 'On Fire', icon: '', role: 'modifier', changes: [], flags: { wodsystem: {} }, tickEffect: tick };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.tickEffect).toEqual(tick);
  });

  it('defaults tickEffect to null when absent', () => {
    const config = { id: 'test', name: 'Test', icon: '', changes: [], flags: { wodsystem: {} } };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.tickEffect).toBeNull();
  });

  it('preserves existing wodsystem flags alongside new role fields', () => {
    const config = {
      id: 'stunned', name: 'Stunned', icon: '', role: 'bidirectional',
      changes: [], flags: { wodsystem: { blocksActions: true, autoRemove: 'nextTurn', conditionId: 'stunned' } }
    };
    const result = simulateApplyCoreEffect(config, { penalty: 0, level: 'N/A' });
    expect(result.flags.wodsystem.blocksActions).toBe(true);
    expect(result.flags.wodsystem.autoRemove).toBe('nextTurn');
    expect(result.flags.wodsystem.conditionId).toBe('stunned');
    expect(result.flags.wodsystem.role).toBe('bidirectional');
  });
});

describe('Status Effect Roles — _deriveBehavioralFlags()', () => {
  // Test the static derivation logic used by both CoreEffectsManager and StatusEffectManager
  function deriveBehavioralFlags(changes) {
    if (!changes || !Array.isArray(changes)) return {};
    const flags = {};
    for (const change of changes) {
      if (!change.key || !change.key.startsWith('system.behaviors.')) continue;
      const behaviorName = change.key.replace('system.behaviors.', '');
      flags[behaviorName] = change.value;
    }
    return flags;
  }

  it('extracts blocksActions from behavioral changes', () => {
    const changes = [{ key: 'system.behaviors.blocksActions', value: true, direction: 'self' }];
    expect(deriveBehavioralFlags(changes)).toEqual({ blocksActions: true });
  });

  it('extracts multiple behavioral flags', () => {
    const changes = [
      { key: 'system.behaviors.blocksActions', value: true, direction: 'self' },
      { key: 'system.behaviors.isImmobilized', value: true, direction: 'self' },
      { key: 'system.modifiers.difficulty', value: -2, direction: 'opponent' }
    ];
    expect(deriveBehavioralFlags(changes)).toEqual({ blocksActions: true, isImmobilized: true });
  });

  it('ignores non-behavioral keys', () => {
    const changes = [{ key: 'system.modifiers.pool', value: -2 }];
    expect(deriveBehavioralFlags(changes)).toEqual({});
  });

  it('returns empty object for null/undefined/empty changes', () => {
    expect(deriveBehavioralFlags(null)).toEqual({});
    expect(deriveBehavioralFlags(undefined)).toEqual({});
    expect(deriveBehavioralFlags([])).toEqual({});
  });
});

describe('Status Effect Roles — StatusEffectManager.getEffectsByRole()', () => {
  // Simulate the filtering logic
  function getEffectsByRole(effects, role) {
    return effects.filter(e => (e.role || 'modifier') === role);
  }

  const effects = statusEffectsData.effects;

  it('returns modifier effects (19 total — +apocalypticForm, +gassed)', () => {
    const modifiers = getEffectsByRole(effects, 'modifier');
    expect(modifiers.length).toBe(19);
    expect(modifiers.every(e => e.role === 'modifier')).toBe(true);
  });

  it('returns gate effects (4 total)', () => {
    const gates = getEffectsByRole(effects, 'gate');
    expect(gates.length).toBe(4);
    expect(gates.some(e => e.id === 'grappled')).toBe(true);
    expect(gates.some(e => e.id === 'held')).toBe(true);
    expect(gates.some(e => e.id === 'clinched')).toBe(true);
    expect(gates.some(e => e.id === 'grappling')).toBe(true);
  });

  it('returns bidirectional effects (6 total)', () => {
    const bidir = getEffectsByRole(effects, 'bidirectional');
    expect(bidir.length).toBe(6);
    expect(bidir.some(e => e.id === 'stunned')).toBe(true);
    expect(bidir.some(e => e.id === 'knockedDown')).toBe(true);
    expect(bidir.some(e => e.id === 'coverLyingFlat')).toBe(true);
    expect(bidir.some(e => e.id === 'coverPartial')).toBe(true);
    expect(bidir.some(e => e.id === 'coverHeadOnly')).toBe(true);
  });

  it('returns consumable effects (3 total: aiming + readingOpponent + jabPenalty)', () => {
    const consumables = getEffectsByRole(effects, 'consumable');
    expect(consumables.length).toBe(3);
    expect(consumables.some(e => e.id === 'aiming')).toBe(true);
    expect(consumables.some(e => e.id === 'readingOpponent')).toBe(true);
  });

  it('treats effects without role field as modifier', () => {
    const effectsWithMissing = [
      ...effects,
      { id: 'noRole', name: 'No Role' }
    ];
    const modifiers = getEffectsByRole(effectsWithMissing, 'modifier');
    expect(modifiers.some(e => e.id === 'noRole')).toBe(true);
  });
});

describe('Core Combat Status Effects — STORY-076 New Effects', () => {
  const effects = statusEffectsData.effects;
  const effectMap = new Map(effects.map(e => [e.id, e]));

  it('has 32 total effects', () => {
    expect(effects.length).toBe(32);
  });

  it('version is 2.2.0', () => {
    expect(statusEffectsData.version).toBe('2.2.0');
  });

  describe('Grapple chain', () => {
    it('grappled gates escape-grapple and restricts to gated maneuvers only', () => {
      const grappled = effectMap.get('grappled');
      expect(grappled.gatesManeuvers).toEqual(['escape-grapple', 'grapple']);
      expect(grappled.restrictsToGated).toBe(true);
    });

    it('held is a gate effect with correct maneuvers', () => {
      const held = effectMap.get('held');
      expect(held.role).toBe('gate');
      expect(held.gatesManeuvers).toContain('joint-lock');
      expect(held.gatesManeuvers).toContain('shiv');
      expect(held.gatesManeuvers).toContain('curbstomp');
      expect(held.gatesManeuvers).toContain('escape-grapple');
      expect(held.gatesManeuvers.length).toBe(5);
    });

    it('held has isImmobilized behavioral change', () => {
      const held = effectMap.get('held');
      const behavioral = held.changes.find(c => c.key === 'system.behaviors.isImmobilized');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
      expect(behavioral.direction).toBe('self');
    });

    it('clinched is a gate effect with tickEffect', () => {
      const clinched = effectMap.get('clinched');
      expect(clinched.role).toBe('gate');
      expect(clinched.gatesManeuvers).toContain('escape-grapple');
      expect(clinched.tickEffect).toEqual({ damage: 'strength', damageType: 'B', perRound: true });
    });

    it('clinched has isImmobilized behavioral change', () => {
      const clinched = effectMap.get('clinched');
      const behavioral = clinched.changes.find(c => c.key === 'system.behaviors.isImmobilized');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
    });

    it('grappling (initiator) is gate with isImmobilized and isGrappling', () => {
      const grappling = effectMap.get('grappling');
      expect(grappling.role).toBe('gate');
      expect(grappling.gatesManeuvers).toContain('hold');
      expect(grappling.gatesManeuvers).toContain('clinch');
      expect(grappling.gatesManeuvers).toContain('release-grapple');
      const immob = grappling.changes.find(c => c.key === 'system.behaviors.isImmobilized');
      const grap = grappling.changes.find(c => c.key === 'system.behaviors.isGrappling');
      expect(immob).toBeDefined();
      expect(grap).toBeDefined();
      expect(immob.value).toBe(true);
      expect(grap.value).toBe(true);
    });
  });

  describe('Combat conditions', () => {
    it('bleeding has tickEffect for lethal damage', () => {
      const bleeding = effectMap.get('bleeding');
      expect(bleeding.role).toBe('modifier');
      expect(bleeding.tickEffect).toEqual({ damage: 'fixed:1', damageType: 'L', perRound: true });
    });

    it('disarmed has disarmed behavioral change', () => {
      const disarmed = effectMap.get('disarmed');
      expect(disarmed.role).toBe('modifier');
      const behavioral = disarmed.changes.find(c => c.key === 'system.behaviors.disarmed');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
    });
  });

  describe('Cover effects (bidirectional)', () => {
    it('coverLyingFlat has self (0) and opponent-ranged (+1) modifiers', () => {
      const cover = effectMap.get('coverLyingFlat');
      expect(cover.role).toBe('bidirectional');
      const selfChange = cover.changes.find(c => c.direction === 'self');
      const opponentChange = cover.changes.find(c => c.direction === 'opponent-ranged');
      expect(selfChange).toBeDefined();
      expect(selfChange.value).toBe(0);
      expect(opponentChange).toBeDefined();
      expect(opponentChange.value).toBe(1);
    });

    it('coverPartial has both self and opponent-ranged modifiers', () => {
      const cover = effectMap.get('coverPartial');
      expect(cover.role).toBe('bidirectional');
      const selfChange = cover.changes.find(c => c.direction === 'self');
      const opponentChange = cover.changes.find(c => c.direction === 'opponent-ranged');
      expect(selfChange).toBeDefined();
      expect(selfChange.value).toBe(1);
      expect(opponentChange).toBeDefined();
      expect(opponentChange.value).toBe(2);
    });

    it('coverHeadOnly has both self and opponent-ranged modifiers', () => {
      const cover = effectMap.get('coverHeadOnly');
      expect(cover.role).toBe('bidirectional');
      const selfChange = cover.changes.find(c => c.direction === 'self');
      const opponentChange = cover.changes.find(c => c.direction === 'opponent-ranged');
      expect(selfChange).toBeDefined();
      expect(selfChange.value).toBe(2);
      expect(opponentChange).toBeDefined();
      expect(opponentChange.value).toBe(3);
    });
  });

  describe('Spatial effects', () => {
    it('flanked has opponent-melee modifier and spatialTrigger', () => {
      const flanked = effectMap.get('flanked');
      expect(flanked.role).toBe('modifier');
      const opponentChange = flanked.changes.find(c => c.direction === 'opponent-melee');
      expect(opponentChange).toBeDefined();
      expect(opponentChange.value).toBe(-1);
      expect(flanked.spatialTrigger).toBeDefined();
      expect(flanked.spatialTrigger.type).toBe('angle');
      expect(flanked.spatialTrigger.min).toBe(90);
      expect(flanked.spatialTrigger.max).toBe(135);
    });

    it('rearExposed has opponent-melee modifier, behavioral flag, and spatialTrigger', () => {
      const rear = effectMap.get('rearExposed');
      expect(rear.role).toBe('modifier');
      const opponentChange = rear.changes.find(c => c.direction === 'opponent-melee');
      expect(opponentChange).toBeDefined();
      expect(opponentChange.value).toBe(-2);
      const behavioral = rear.changes.find(c => c.key === 'system.behaviors.blocksDefenseFromBehind');
      expect(behavioral).toBeDefined();
      expect(behavioral.value).toBe(true);
      expect(rear.spatialTrigger).toBeDefined();
      expect(rear.spatialTrigger.type).toBe('angle');
      expect(rear.spatialTrigger.min).toBe(135);
      expect(rear.spatialTrigger.max).toBe(180);
    });
  });

  describe('All new effects have required fields', () => {
    const newEffectIds = ['held', 'clinched', 'grappling', 'bleeding', 'disarmed',
      'coverLyingFlat', 'coverPartial', 'coverHeadOnly', 'flanked', 'rearExposed'];

    for (const id of newEffectIds) {
      it(`${id} has isCore, documentTypes, flags, and conditionId`, () => {
        const effect = effectMap.get(id);
        expect(effect).toBeDefined();
        expect(effect.isCore).toBe(true);
        expect(effect.documentTypes).toEqual(['actor']);
        expect(effect.flags?.wodsystem?.conditionId).toBe(id);
        expect(effect.flags?.wodsystem?.autoRemove).toBeDefined();
      });
    }

    it('gate effects have non-empty gatesManeuvers', () => {
      const gates = effects.filter(e => e.role === 'gate');
      for (const gate of gates) {
        expect(gate.gatesManeuvers.length).toBeGreaterThan(0);
      }
    });

    it('effects with tickEffect have all required fields', () => {
      const tickEffects = effects.filter(e => e.tickEffect);
      for (const effect of tickEffects) {
        expect(effect.tickEffect.damage).toBeDefined();
        expect(effect.tickEffect.damageType).toBeDefined();
        expect(effect.tickEffect.perRound).toBe(true);
      }
    });
  });
});
