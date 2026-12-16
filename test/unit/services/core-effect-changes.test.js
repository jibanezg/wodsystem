/**
 * Code review Group 3 (2026-12-16): a status effect's changes for a condition result — the self penalty
 * never overwrites a change aimed at the opponents (vulnerability, stunned) or a behaviour flag.
 */
import { describe, it, expect } from 'vitest';
import { CoreEffectsManager } from '../../../module/services/core-effects-manager.js';

const VULNERABILITY = { id: "vulnerability", changes: [
  { key: "system.modifiers.difficulty", mode: 2, value: 0, direction: "self" },
  { key: "system.modifiers.difficulty", mode: 2, value: -1, direction: "opponent" },
] };
const STUNNED = { id: "stunned", changes: [
  { key: "system.behaviors.blocksActions", mode: 5, value: true, direction: "self" },
  { key: "system.modifiers.difficulty", mode: 2, value: -2, direction: "opponent" },
] };

describe("CoreEffectsManager._changesFor", () => {
  const m = new CoreEffectsManager();

  it("a maneuver's modifier sets how much easier she is to hit (BoS Shiv −2, Great Blow −1)", () => {
    const out = m._changesFor(VULNERABILITY, { penalty: 0, modifier: -2 });
    expect(out[1].value).toBe(-2);
    expect(out[0].value).toBe(0);
  });

  it("without a modifier the opponent change keeps its own value, not the self penalty", () => {
    expect(m._changesFor(VULNERABILITY, { penalty: 0 })[1].value).toBe(-1);
    // stunned applied with a duration: the fallback penalty is Number(true) = 1 — it mustn't become +1
    const s = m._changesFor(STUNNED, { penalty: 1, duration: 1 });
    expect(s[0].value).toBe(true);
    expect(s[1].value).toBe(-2);
  });

  it("the wound penalty still drives a self modifier", () => {
    const wounded = { id: "wounded", changes: [{ key: "system.modifiers.pool", mode: 2, value: 0 }] };
    expect(m._changesFor(wounded, { penalty: -2 })[0].value).toBe(-2);
  });
});
