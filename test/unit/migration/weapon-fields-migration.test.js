import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  migrateActorWeaponFields,
  runPlayerWeaponMigration,
  runGmWeaponValidationPass,
  _internal,
} from "../../../module/migration/weapon-fields-migration.js";

const { computeWeaponUpdates } = _internal;

function makeWeapon(overrides = {}) {
  const item = {
    id: overrides.id ?? `weapon-${Math.random().toString(36).slice(2, 8)}`,
    name: overrides.name ?? "Test Weapon",
    type: overrides.type ?? "weapon",
    system: overrides.system ?? {
      equipped: false,
      weapon_category: "ranged-gun",
      damage: "4",
      difficulty: 6,
      range: "20",
      rate: "3",
      clip: "12",
      concealment: "J",
    },
  };
  item.update = vi.fn(async (updates) => {
    for (const [path, value] of Object.entries(updates)) {
      const parts = path.split(".");
      // STORY-11.10: honour Foundry's `-=key` deletion convention in the mock.
      const last = parts[parts.length - 1];
      if (last.startsWith("-=")) {
        const deleteKey = last.slice(2);
        const parentParts = parts.slice(0, -1);
        let parent = item;
        for (const p of parentParts) {
          parent = parent[p] ?? (parent[p] = {});
        }
        delete parent[deleteKey];
        continue;
      }
      let target = item;
      for (let i = 0; i < parts.length - 1; i++) {
        target = target[parts[i]] ?? (target[parts[i]] = {});
      }
      target[last] = value;
    }
  });
  return item;
}

function makeActor(items = []) {
  return { id: "actor-1", name: "Test Actor", items };
}

describe("computeWeaponUpdates — pure transform", () => {
  // Canonical baseline: fully-correct weapon per STORY-11.10. Used throughout to
  // isolate which transform a given test is exercising.
  const CANONICAL = { rate: 3, auto_capable: false, weapon_category: "melee-blade" };

  it("adds auto_capable when missing", () => {
    const sys = { rate: 3, clip: 12, weapon_category: "melee-blade" };
    expect(computeWeaponUpdates(sys)).toEqual({ "system.auto_capable": false });
  });

  it("preserves existing auto_capable (true)", () => {
    const sys = { ...CANONICAL, auto_capable: true };
    expect(computeWeaponUpdates(sys)).toBe(null);
  });

  it("preserves existing auto_capable (false)", () => {
    const sys = { ...CANONICAL };
    expect(computeWeaponUpdates(sys)).toBe(null);
  });

  it("converts stringy rate '3' → number 3", () => {
    const sys = { ...CANONICAL, rate: "3" };
    expect(computeWeaponUpdates(sys)).toEqual({ "system.rate": 3 });
  });

  it("stringy rate '-' falls back to 1", () => {
    const sys = { ...CANONICAL, rate: "-" };
    expect(computeWeaponUpdates(sys)).toEqual({ "system.rate": 1 });
  });

  it("missing rate falls back to 1", () => {
    const sys = { auto_capable: false, weapon_category: "melee-blade" };
    expect(computeWeaponUpdates(sys)).toEqual({ "system.rate": 1 });
  });

  it("null rate falls back to 1", () => {
    const sys = { ...CANONICAL, rate: null };
    expect(computeWeaponUpdates(sys)).toEqual({ "system.rate": 1 });
  });

  it("negative rate falls back to 1", () => {
    const sys = { ...CANONICAL, rate: -3 };
    expect(computeWeaponUpdates(sys)).toEqual({ "system.rate": 1 });
  });

  it("applies BOTH rate and auto_capable transforms when both are needed", () => {
    const sys = { rate: "5", weapon_category: "melee-blade" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.rate": 5,
      "system.auto_capable": false,
    });
  });

  it("returns null when system is missing", () => {
    expect(computeWeaponUpdates(null)).toBe(null);
    expect(computeWeaponUpdates(undefined)).toBe(null);
  });

  it("returns null when system is fully canonical", () => {
    const sys = { rate: 3, auto_capable: true, weapon_category: "melee-blade" };
    expect(computeWeaponUpdates(sys)).toBe(null);
  });

  // STORY-11.10 — weapon_category inference + subtype removal

  it("STORY-11.10: infers weapon_category='melee-blade' from subtype='melee' and removes subtype", () => {
    const sys = { rate: 1, auto_capable: false, subtype: "melee" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.weapon_category": "melee-blade",
      "system.-=subtype": null,
    });
  });

  it("STORY-11.10: infers weapon_category='ranged-gun' from subtype='ranged' and removes subtype", () => {
    const sys = { rate: 1, auto_capable: false, subtype: "ranged" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.weapon_category": "ranged-gun",
      "system.-=subtype": null,
    });
  });

  it("STORY-11.10: unknown subtype falls back to melee-blade and removes subtype", () => {
    const sys = { rate: 1, auto_capable: false, subtype: "weirdo" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.weapon_category": "melee-blade",
      "system.-=subtype": null,
    });
  });

  it("STORY-11.10: existing valid weapon_category is preserved; stale subtype is removed", () => {
    const sys = { rate: 3, auto_capable: true, weapon_category: "ranged-gun", subtype: "ranged" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.-=subtype": null,
    });
  });

  it("STORY-11.10: invalid weapon_category is replaced by inference", () => {
    const sys = { rate: 1, auto_capable: false, weapon_category: "banana", subtype: "melee" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.weapon_category": "melee-blade",
      "system.-=subtype": null,
    });
  });

  it("STORY-11.10: weapon with no subtype and no weapon_category gets melee-blade default", () => {
    const sys = { rate: 1, auto_capable: false };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.weapon_category": "melee-blade",
    });
  });

  it("STORY-11.10: all transforms compose — rate string + no auto_capable + subtype → three updates", () => {
    const sys = { rate: "3", subtype: "ranged" };
    expect(computeWeaponUpdates(sys)).toEqual({
      "system.rate": 3,
      "system.auto_capable": false,
      "system.weapon_category": "ranged-gun",
      "system.-=subtype": null,
    });
  });
});

describe("migrateActorWeaponFields", () => {
  it("migrates each weapon item that needs updates", async () => {
    const w1 = makeWeapon({ system: { rate: "3", weapon_category: "melee-blade" } }); // needs rate + auto_capable
    const w2 = makeWeapon({ system: { rate: 5, auto_capable: true, weapon_category: "melee-blade" } }); // canonical
    const actor = makeActor([w1, w2]);

    const result = await migrateActorWeaponFields(actor);

    expect(result).toEqual({ migrated: 1, skipped: 1 });
    expect(w1.update).toHaveBeenCalledWith({
      "system.rate": 3,
      "system.auto_capable": false,
    });
    expect(w2.update).not.toHaveBeenCalled();
  });

  it("skips non-weapon items (armor, gear)", async () => {
    const armor = { id: "a1", type: "armor", system: { rate: "nope" }, update: vi.fn() };
    const gear = { id: "g1", type: "gear", system: { rate: null }, update: vi.fn() };
    const weapon = makeWeapon({ system: { rate: "1" } });
    const actor = makeActor([armor, gear, weapon]);

    const result = await migrateActorWeaponFields(actor);

    expect(result.migrated).toBe(1);
    expect(armor.update).not.toHaveBeenCalled();
    expect(gear.update).not.toHaveBeenCalled();
    expect(weapon.update).toHaveBeenCalled();
  });

  it("is idempotent — re-running on canonical actor produces 0 migrations", async () => {
    const w = makeWeapon({ system: { rate: 3, auto_capable: true, weapon_category: "melee-blade" } });
    const actor = makeActor([w]);

    const first = await migrateActorWeaponFields(actor);
    expect(first).toEqual({ migrated: 0, skipped: 1 });

    const second = await migrateActorWeaponFields(actor);
    expect(second).toEqual({ migrated: 0, skipped: 1 });
    expect(w.update).not.toHaveBeenCalled();
  });

  it("re-running after migration is a no-op", async () => {
    const w = makeWeapon({ system: { rate: "3" } }); // needs migration first pass
    const actor = makeActor([w]);

    await migrateActorWeaponFields(actor);
    // After first pass, the weapon should now be canonical in our mock
    expect(w.system.rate).toBe(3);
    expect(w.system.auto_capable).toBe(false);

    w.update.mockClear();
    const result = await migrateActorWeaponFields(actor);
    expect(result.migrated).toBe(0);
    expect(w.update).not.toHaveBeenCalled();
  });

  it("handles actor with no items", async () => {
    const actor = makeActor([]);
    const result = await migrateActorWeaponFields(actor);
    expect(result).toEqual({ migrated: 0, skipped: 0 });
  });

  it("handles null actor gracefully", async () => {
    expect(await migrateActorWeaponFields(null)).toEqual({ migrated: 0, skipped: 0 });
    expect(await migrateActorWeaponFields(undefined)).toEqual({ migrated: 0, skipped: 0 });
    expect(await migrateActorWeaponFields({})).toEqual({ migrated: 0, skipped: 0 });
  });

  it("counts an update-throw as skipped, does not throw", async () => {
    const w = makeWeapon({ system: { rate: "3" } });
    w.update = vi.fn(async () => { throw new Error("DB failure"); });
    const actor = makeActor([w]);

    const result = await migrateActorWeaponFields(actor);
    expect(result).toEqual({ migrated: 0, skipped: 1 });
  });
});

describe("runPlayerWeaponMigration", () => {
  it("aggregates migration counts across owned actors", async () => {
    const w1 = makeWeapon({ system: { rate: "3" } });
    const w2 = makeWeapon({ system: { rate: "5" } });
    const actor1 = makeActor([w1]);
    const actor2 = makeActor([w2]);
    const actor3 = makeActor([]); // no weapons

    const result = await runPlayerWeaponMigration([actor1, actor2, actor3]);
    expect(result).toEqual({ migrated: 2, actors: 2 });
  });

  it("returns zeros on empty input", async () => {
    expect(await runPlayerWeaponMigration([])).toEqual({ migrated: 0, actors: 0 });
    expect(await runPlayerWeaponMigration(undefined)).toEqual({ migrated: 0, actors: 0 });
  });
});

describe("runGmWeaponValidationPass", () => {
  beforeEach(() => {
    globalThis.ui = globalThis.ui ?? {};
    globalThis.ui.notifications = { info: vi.fn(), warn: vi.fn() };
  });

  it("emits an info notification when weapons are migrated", async () => {
    const w = makeWeapon({ system: { rate: "3" } });
    await runGmWeaponValidationPass([makeActor([w])]);
    expect(ui.notifications.info).toHaveBeenCalledWith(
      expect.stringContaining("1 weapon across 1 actor")
    );
  });

  it("does not emit notifications when zero weapons needed migration", async () => {
    const w = makeWeapon({ system: { rate: 3, auto_capable: true, weapon_category: "melee-blade" } });
    await runGmWeaponValidationPass([makeActor([w])]);
    expect(ui.notifications.info).not.toHaveBeenCalled();
  });

  it("no-ops on empty input", async () => {
    await runGmWeaponValidationPass([]);
    expect(ui.notifications.info).not.toHaveBeenCalled();
  });

  it("pluralises the notification correctly", async () => {
    const actors = [
      makeActor([makeWeapon({ system: { rate: "3" } }), makeWeapon({ system: { rate: "5" } })]),
      makeActor([makeWeapon({ system: { rate: "1" } })]),
    ];
    await runGmWeaponValidationPass(actors);
    expect(ui.notifications.info).toHaveBeenCalledWith(
      expect.stringContaining("3 weapons across 2 actors")
    );
  });
});
