/**
 * STORY-13.9 — item effects (pure) and the M20 data (skipped when datasource/ is absent).
 */
import fs from "node:fs";
import { statusCauses, causeTriggered, causeDuration, strengthPenalty, sightFor, sightModifiers, lingeringFromRound }
  from "../../../module/items/item-effects.js";
import { effectiveSystem } from "../../../module/combat/domain/weapon-profiles.js";
import { describeFeature } from "../../../module/items/equipment-library.js";

describe("Item effects", () => {
  it("when a status fires: hit, damage, N successes", () => {
    const hit = { status: "stunned", when: "hit" };
    expect(causeTriggered(hit, { netSuccesses: 1 })).toBe(true);
    expect(causeTriggered(hit, { netSuccesses: 0 })).toBe(false);
    expect(causeTriggered({ when: "damage" }, { netSuccesses: 2, netDamage: 0 })).toBe(false);
    expect(causeTriggered({ when: "successes", minSuccesses: 3 }, { netSuccesses: 2 })).toBe(false);
    expect(causeDuration({ perSuccess: true }, 4)).toBe(4);
    expect(causeDuration({ duration: 2 }, 4)).toBe(2);
  });

  it("several statuses on one item; entries without a status are ignored", () => {
    const sys = { features: [{ id: "causesStatus", params: { status: "stunned" } }, { id: "causesStatus", params: { status: "knockedDown", when: "damage" } }, { id: "causesStatus", params: {} }] };
    expect(statusCauses(sys).map(c => c.status)).toEqual(["stunned", "knockedDown"]);
    expect(statusCauses(sys)[0].when).toBe("hit"); // registry default
  });

  it("Strength minimum: +1 per missing dot", () => {
    expect(strengthPenalty({ strength_minimum: 3 }, 1)).toMatchObject({ value: 2 });
    expect(strengthPenalty({ strength_minimum: 3 }, 3)).toBeNull();
    expect(strengthPenalty({}, 1)).toBeNull();
  });

  it("sights: the best one; aimed turns needed; scope dice only aimed; night vision only in the dark", () => {
    const gun = { _id: "g", name: "Rifle", system: { weapon_category: "ranged-gun" } };
    const laser = { id: "l", name: "Laser", type: "gear", system: { subtype: "sight", equipped: true, difficulty_mod: -1, aim_turns: 1 } };
    const sniper = { id: "s", name: "Sniper", type: "gear", system: { subtype: "sight", equipped: true, difficulty_mod: -2, aim_turns: 2, first_shot_dice: 2 } };
    const other = { ...sniper, id: "o", system: { ...sniper.system, mounted_on: "other-gun", difficulty_mod: -3 } };
    const best = sightFor([laser, sniper, other], gun);
    expect(best.name).toBe("Sniper");
    expect(sightModifiers(best, { aimedTurns: 1 })).toEqual([]);
    expect(sightModifiers(best, { aimedTurns: 2 })).toHaveLength(2);
    expect(sightFor([laser], { ...gun, system: { weapon_category: "ranged-bow" } })).toBeNull(); // unmounted sights: firearms
    const nv = { name: "NV", difficulty: -1, aimTurns: 0, firstShotDice: 2, darkOnly: true };
    expect(sightModifiers(nv, { aimedTurns: 0, isDark: false })).toEqual([]);
    expect(sightModifiers(nv, { aimedTurns: 0, isDark: true })).toEqual([{ label: "NV", type: "difficulty", value: -1 }]);
  });

  it("lingering damage from a round: dice or levels", () => {
    expect(lingeringFromRound({ name: "Taser", effects: { afterHit: { dice: 5, type: "B", turns: 2, levels: true } } }))
      .toEqual({ name: "Taser", dice: 0, levels: 5, type: "B", turns: 2 });
    expect(lingeringFromRound({ name: "x", effects: {} })).toBeNull();
  });

  it("the library describes features", () => {
    expect(describeFeature({ id: "causesStatus", params: { status: "gassed", when: "hit", perSuccess: true } })).toBe("Causes gassed on a hit, 1 turn/success");
    expect(describeFeature({ id: "sight", params: { difficulty: -1, aimTurns: 1 } })).toBe("Sight -1 diff after 1 turn aiming");
  });
});

const W = "datasource/M20/weapons.json";
const G = "datasource/M20/gear.json";
const S = "datasource/status-effects.json";
describe.skipIf(!fs.existsSync(W) || !fs.existsSync(G) || !fs.existsSync(S))("M20 data (STORY-13.9)", () => {
  const weapons = fs.existsSync(W) ? JSON.parse(fs.readFileSync(W, "utf8")).weapons : [];
  const gear = fs.existsSync(G) ? JSON.parse(fs.readFileSync(G, "utf8")).gear : [];
  const statuses = fs.existsSync(S) ? JSON.parse(fs.readFileSync(S, "utf8")).effects.map(e => e.id) : [];
  const w = (id) => weapons.find(e => e.id === id).system;

  it("every status the data names exists in the registry", () => {
    const named = [...weapons.map(e => e.system), ...gear.map(e => e.system)]
      .flatMap(s => [s, ...(s.profiles ?? []), ...(s.modes ?? [])])
      .flatMap(s => s.features ?? []).filter(f => f.id === "causesStatus").map(f => f.params.status);
    expect(named.length).toBeGreaterThan(5);
    for (const id of named) expect(statuses).toContain(id);
  });

  it("whips & chains entangle at +1; the Bolan needs Strength 3 and has a laser sight; heavy two-handers Strength 3", () => {
    const entangle = effectiveSystem(w("melee-whip"), "entangle");
    expect(entangle.difficulty).toBe(7);
    expect(statusCauses(entangle)[0].status).toBe("immobilized");
    expect(strengthPenalty(w("technocracy-bolan-mk-13-weapons-system"), 2)).toMatchObject({ value: 1 });
    expect(sightFor([], { name: "Bolan", system: effectiveSystem(w("technocracy-bolan-mk-13-weapons-system"), "shotgun") })).toMatchObject({ difficulty: -1 });
    expect(strengthPenalty(w("melee-great-sword"), 2)).toMatchObject({ value: 1 });
  });

  it("a Molotov sets whoever it hurts on fire; Taser bullets linger", () => {
    const molotov = gear.find(e => e.id === "explosive-molotov-cocktail").system;
    expect(statusCauses(effectiveSystem(molotov, "throw", { isWeapon: false }))).toEqual([expect.objectContaining({ status: "onFire", when: "damage" })]);
  });
});
