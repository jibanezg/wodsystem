import { describe, it, expect } from 'vitest';
import { SurroundedDetector } from '../../../module/combat/domain/surrounded-detector.js';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const statusEffectsPath = resolve(__dirname, '../../../datasource/status-effects.json');
const statusEffectsData = JSON.parse(readFileSync(statusEffectsPath, 'utf-8'));

const GRID = 100; // 100px per grid square

function makeToken(id, x, y, disposition = 1) {
  return { id, actorId: `actor-${id}`, x, y, disposition, gridSize: GRID };
}

describe('SurroundedDetector — countAdjacentHostiles()', () => {

  it('returns 0 when alone', () => {
    const token = makeToken("a", 0, 0, 1);
    expect(SurroundedDetector.countAdjacentHostiles(token, [token])).toBe(0);
  });

  it('returns 0 for friendly adjacent tokens', () => {
    const tokens = [
      makeToken("a", 0, 0, 1),
      makeToken("b", GRID, 0, 1), // friendly, adjacent
    ];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(0);
  });

  it('returns 1 for one hostile adjacent', () => {
    const tokens = [
      makeToken("a", 0, 0, 1),
      makeToken("b", GRID, 0, -1), // hostile, adjacent
    ];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(1);
  });

  it('returns 3 for three hostiles surrounding', () => {
    const tokens = [
      makeToken("a", GRID, GRID, 1), // center
      makeToken("b", 0, GRID, -1),   // left
      makeToken("c", 2 * GRID, GRID, -1), // right
      makeToken("d", GRID, 0, -1),   // above
    ];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(3);
  });

  it('excludes hostiles beyond adjacency distance', () => {
    const tokens = [
      makeToken("a", 0, 0, 1),
      makeToken("b", 3 * GRID, 0, -1), // hostile but far
    ];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(0);
  });

  it('counts overlapping tokens (distance 0)', () => {
    const tokens = [
      makeToken("a", 0, 0, 1),
      makeToken("b", 0, 0, -1), // same position
    ];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(1);
  });

  it('counts diagonal adjacency', () => {
    const tokens = [
      makeToken("a", 0, 0, 1),
      makeToken("b", GRID, GRID, -1), // diagonal = ~141px, within 150px tolerance
    ];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(1);
  });
});

describe('SurroundedDetector — isHostile()', () => {

  it('friendly vs hostile = true', () => {
    expect(SurroundedDetector.isHostile({ disposition: 1 }, { disposition: -1 })).toBe(true);
  });

  it('hostile vs friendly = true', () => {
    expect(SurroundedDetector.isHostile({ disposition: -1 }, { disposition: 1 })).toBe(true);
  });

  it('friendly vs friendly = false', () => {
    expect(SurroundedDetector.isHostile({ disposition: 1 }, { disposition: 1 })).toBe(false);
  });

  it('hostile vs hostile = false', () => {
    expect(SurroundedDetector.isHostile({ disposition: -1 }, { disposition: -1 })).toBe(false);
  });

  it('neutral vs friendly = false', () => {
    expect(SurroundedDetector.isHostile({ disposition: 0 }, { disposition: 1 })).toBe(false);
  });

  it('neutral vs hostile = false: neutrals never surround anyone and are never surrounded (ruling 2026-12-02)', () => {
    expect(SurroundedDetector.isHostile({ disposition: 0 }, { disposition: -1 })).toBe(false);
    expect(SurroundedDetector.isHostile({ disposition: -1 }, { disposition: 0 })).toBe(false);
  });

  it('a hostile ringed by players is surrounded too (the check works both ways)', () => {
    const at = (id, x, y, disposition) => ({ id, x, y, disposition, gridSize: 100 });
    const tokens = [at("orc", 100, 100, -1), at("p1", 0, 100, 1), at("p2", 200, 100, 1), at("bystander", 100, 0, 0)];
    expect(SurroundedDetector.countAdjacentHostiles(tokens[0], tokens)).toBe(2); // the neutral doesn't count
  });

  it('neutral vs neutral = false', () => {
    expect(SurroundedDetector.isHostile({ disposition: 0 }, { disposition: 0 })).toBe(false);
  });
});

describe('SurroundedDetector — computePenalty()', () => {

  it('0 opponents = 0 penalty', () => {
    expect(SurroundedDetector.computePenalty(0)).toBe(0);
  });

  it('1 opponent = 0 penalty (need 2+ to be surrounded)', () => {
    expect(SurroundedDetector.computePenalty(1)).toBe(0);
  });

  it('2 opponents = +2', () => {
    expect(SurroundedDetector.computePenalty(2)).toBe(2);
  });

  it('4 opponents = +4 (max)', () => {
    expect(SurroundedDetector.computePenalty(4)).toBe(4);
  });

  it('6 opponents = +4 (capped at max)', () => {
    expect(SurroundedDetector.computePenalty(6)).toBe(4);
  });
});

describe('SurroundedDetector — evaluate()', () => {

  it('suggests apply for token with 2+ adjacent hostiles', () => {
    const tokens = [
      makeToken("a", GRID, GRID, 1),
      makeToken("b", 0, GRID, -1),
      makeToken("c", 2 * GRID, GRID, -1),
    ];
    const suggestions = SurroundedDetector.evaluate(tokens);
    const forA = suggestions.find(s => s.tokenId === "a");
    expect(forA.shouldApply).toBe(true);
    expect(forA.penalty).toBe(2);
    expect(forA.opponentCount).toBe(2);
  });

  it('suggests removal for token that was surrounded but no longer is', () => {
    const tokens = [
      { ...makeToken("a", 0, 0, 1), currentSurroundedPenalty: 2 }, // was surrounded
      makeToken("b", 5 * GRID, 0, -1), // far away now
    ];
    const suggestions = SurroundedDetector.evaluate(tokens);
    const forA = suggestions.find(s => s.tokenId === "a");
    expect(forA.shouldRemove).toBe(true);
    expect(forA.penalty).toBe(0);
  });

  it('no suggestion for token never surrounded and still not', () => {
    const tokens = [
      makeToken("a", 0, 0, 1),
      makeToken("b", GRID, 0, -1), // only 1 hostile = not surrounded
    ];
    const suggestions = SurroundedDetector.evaluate(tokens);
    const forA = suggestions.find(s => s.tokenId === "a");
    expect(forA).toBeUndefined(); // no suggestion needed
  });

  it('caps penalty at 4', () => {
    const tokens = [
      makeToken("a", 2 * GRID, 2 * GRID, 1),
      makeToken("b", GRID, 2 * GRID, -1),
      makeToken("c", 3 * GRID, 2 * GRID, -1),
      makeToken("d", 2 * GRID, GRID, -1),
      makeToken("e", 2 * GRID, 3 * GRID, -1),
      makeToken("f", GRID, GRID, -1),
    ];
    const suggestions = SurroundedDetector.evaluate(tokens);
    const forA = suggestions.find(s => s.tokenId === "a");
    expect(forA.penalty).toBe(4); // 5 hostiles but capped
  });

  it('evaluates multiple combatants independently', () => {
    const tokens = [
      makeToken("a", GRID, 0, 1),     // friendly center — 2 hostiles adjacent
      makeToken("b", 0, 0, -1),        // hostile left — 1 friendly adjacent
      makeToken("c", 2 * GRID, 0, -1), // hostile right — 1 friendly adjacent
    ];
    const suggestions = SurroundedDetector.evaluate(tokens);
    const forA = suggestions.find(s => s.tokenId === "a");
    expect(forA).toBeDefined();
    expect(forA.shouldApply).toBe(true);
    expect(forA.penalty).toBe(2);
  });

  it('shouldUpdate false when penalty unchanged', () => {
    const tokens = [
      { ...makeToken("a", GRID, GRID, 1), currentSurroundedPenalty: 2 },
      makeToken("b", 0, GRID, -1),
      makeToken("c", 2 * GRID, GRID, -1),
    ];
    const suggestions = SurroundedDetector.evaluate(tokens);
    const forA = suggestions.find(s => s.tokenId === "a");
    expect(forA.shouldUpdate).toBe(false); // penalty still 2
    expect(forA.shouldApply).toBe(false); // already applied
  });
});

describe('Surrounded Effect — JSON Definition', () => {
  const effect = statusEffectsData.effects.find(e => e.id === "surrounded");

  it('exists in status-effects.json', () => {
    expect(effect).toBeDefined();
  });

  it('has modifier role with self-directed difficulty change', () => {
    expect(effect.role).toBe("modifier");
    const change = effect.changes.find(c => c.key === "system.modifiers.difficulty");
    expect(change).toBeDefined();
    expect(change.direction).toBe("self");
  });

  it('has spatialTrigger for proximityCount', () => {
    expect(effect.spatialTrigger.type).toBe("proximityCount");
    expect(effect.spatialTrigger.minCount).toBe(2);
    expect(effect.spatialTrigger.requires).toBe("hostileToken");
  });

  it('has dynamicValue flag', () => {
    expect(effect.flags.wodsystem.dynamicValue).toBe(true);
  });

  it('has spatialReEval autoRemove', () => {
    expect(effect.flags.wodsystem.autoRemove).toBe("spatialReEval");
  });
});
