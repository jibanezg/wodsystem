/**
 * STORY-16.3 (PROP-013) — a sheet roll is recorded (traits, chosen difficulty, modifiers, dice)
 * and its record rides on the chat message.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { RollRecord } from '../../../module/record/roll-record.js';
import { WodDicePool } from '../../../module/dice/wod-dice-pool.js';

let WodActor;
beforeAll(async () => {
  ({ WodActor } = await import('../../../module/actor/data/wod-actor.js'));
});

describe("sheet rolls", () => {
  let messages;
  beforeEach(() => {
    RollRecord._reset();
    RollRecord.io.writeChunk = vi.fn(async () => true);
    game.user = { id: "ana", name: "Ana", isGM: false, update: vi.fn(async () => {}) };
    game.users = { get: () => null, contents: [] };
    game.settings.get = vi.fn(() => undefined);
    game.wod = { ...(game.wod ?? {}), record: RollRecord };
    messages = [];
    globalThis.foundry.applications ??= {};
    globalThis.foundry.applications.handlebars = { renderTemplate: vi.fn(async () => "<div></div>") };
    global.ChatMessage = { getSpeaker: vi.fn(() => ({ alias: "Raiden" })) };
    // 6 dice: 1, 8, 8, 8, 8, 8
    global.Roll = class {
      constructor(f) { this.n = parseInt(f, 10); }
      async evaluate() { this.dice = [{ results: Array.from({ length: this.n }, (_, i) => ({ result: i === 0 ? 1 : 8 })) }]; return this; }
      get total() { return 0; }
      async toMessage(data) { messages.push(data); }
    };
  });

  it("records traits, the chosen difficulty, the modifiers and the dice; the chat message carries the record", async () => {
    const actor = Object.create(WodActor.prototype);
    Object.assign(actor, { id: "r", name: "Raiden" });
    const modifiers = [{ name: "Wounded", type: "poolBonus", value: -1 }, { name: "Spotlight", type: "difficultyMod", value: 1 }];
    const pool = new WodDicePool(7, 6, { modifiers });
    const result = await pool.roll();
    await actor._sendRollToChat("Dexterity + Firearms", result, { rollType: "Dice Pool", traits: [{ name: "Dexterity", value: 4 }, { name: "Firearms", value: 3 }], modifiers });

    const rec = RollRecord.entries.at(-1);
    expect(rec).toMatchObject({ kind: "roll", type: "sheet", label: "Dexterity + Firearms", userId: "ana", actorName: "Raiden",
      pool: 7, difficulty: 6, finalPool: 6, finalDifficulty: 7, dice: [1, 8, 8, 8, 8, 8], successes: 4, ones: 1 });
    expect(rec.stepsLine.pool).toBe("Dexterity 4 · Firearms +3 · Wounded −1 = 6");
    expect(rec.stepsLine.difficulty).toBe("chosen difficulty 6 · Spotlight +1 = 7");
    expect(rec.steps.some((s) => s.unexplained)).toBe(false);
    expect(messages[0].flags.wodsystem.record.id).toBe(rec.id);
    expect(RollRecord._outbox()).toHaveLength(1); // on its way to the GM
  });
});
