import {
  detectDeaths, deadlyDemiseConfig, deadlyDemiseTargets, muskConfig, muskAffected,
  mutagenConfig, mutagenDifficulty, hasImpediment, inRadius, netAfterSoak, remainingHealthLevels, IMPEDIMENT,
} from "../combat/domain/creature-powers.js";
import { consumedHealth } from "../combat/domain/assimilate.js";
import { SceneGeometry } from "./scene-geometry.js";
import { CombatSnapshot } from "../combat/combat-snapshot.js";
import { SoakCalculator } from "../combat/domain/soak-calculator.js";
import { DamageApplicator } from "../combat/domain/damage-applicator.js";

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const t = (key, data) => (data ? game.i18n.format(`WODSYSTEM.CreaturePowers.${key}`, data) : game.i18n.localize(`WODSYSTEM.CreaturePowers.${key}`));

/**
 * CreaturePowersService — automates Deadly Demise (with cascade), Musk and the mutagenic
 * burst on the scene the GM is viewing. Rules: combat/domain/creature-powers.js.
 * Single writer: only the active GM's client measures, rolls and writes.
 */
export class CreaturePowersService {
  static #health = new Map();   // sceneId -> Map(tokenId -> health levels left)
  static #pending = new Map();
  static #running = false;
  static #warned = new Set();

  static register() {
    Hooks.on("updateActor", (actor, changes) => {
      const sys = changes?.system;
      if (!sys?.miscellaneous?.health && !sys?.advantages?.sAdvantages) return;
      CreaturePowersService.#schedule(actor.token?.parent ?? canvas?.scene);
    });
    Hooks.on("updateToken", (tokenDoc, changes) => {
      const moved = "x" in changes || "y" in changes || "elevation" in changes;
      const delta = changes?.delta?.system;
      if (!moved && !delta?.miscellaneous?.health && !delta?.advantages) return;
      CreaturePowersService.#schedule(tokenDoc.parent);
    });
    Hooks.on("createToken", (tokenDoc) => CreaturePowersService.#schedule(tokenDoc.parent));
    Hooks.on("deleteToken", (tokenDoc) => CreaturePowersService.#schedule(tokenDoc.parent));
    Hooks.on("updateWall", (wallDoc, changes) => {
      if (!("ds" in changes) && !("move" in changes)) return;
      CreaturePowersService.#schedule(wallDoc.parent);
    });
    Hooks.on("canvasReady", () => CreaturePowersService.#schedule(canvas?.scene));
    Hooks.once("ready", () => {
      game.wod ??= {};
      game.wod.creaturePowers = CreaturePowersService;
    });
  }

  static #isWriter() {
    return !!game.users?.activeGM?.isSelf;
  }

  static #schedule(scene) {
    if (!scene || !CreaturePowersService.#isWriter()) return;
    if (CreaturePowersService.#pending.has(scene.id)) return;
    const handle = setTimeout(() => {
      CreaturePowersService.#pending.delete(scene.id);
      CreaturePowersService.run(scene).catch(err => console.error("WoD | creature powers failed", err));
    }, 80);
    CreaturePowersService.#pending.set(scene.id, handle);
  }

  /** One pass: detect deaths → resolve Deadly Demise / mutagenic bursts → refresh Musk. */
  static async run(scene) {
    if (CreaturePowersService.#running) { CreaturePowersService.#schedule(scene); return; }
    CreaturePowersService.#running = true;
    try {
      const creatures = SceneGeometry.creaturesOn(scene);
      const previous = CreaturePowersService.#health.get(scene.id) ?? new Map();
      const { died, next } = detectDeaths(previous, creatures);
      CreaturePowersService.#health.set(scene.id, next);

      if (!SceneGeometry.isViewed(scene)) {
        if (died.some(c => deadlyDemiseConfig(c.system) || mutagenConfig(c.system)) && !CreaturePowersService.#warned.has(scene.id)) {
          CreaturePowersService.#warned.add(scene.id);
          ui.notifications?.warn(t("ViewSceneWarning", { scene: scene.name }));
        }
        return;
      }

      const geometry = SceneGeometry.for(scene);
      for (const dead of died) {
        if (deadlyDemiseConfig(dead.system)) await CreaturePowersService.#detonate(dead, SceneGeometry.creaturesOn(scene), geometry);
        if (mutagenConfig(dead.system)) {
          const cfg = mutagenConfig(dead.system);
          const exposed = inRadius(dead, SceneGeometry.creaturesOn(scene), cfg.radiusMeters, geometry)
            .map(x => x.creature).filter(c => remainingHealthLevels(c.system) > 0);
          // Don't hold the board hostage while the GM decides — resolve the burst in the background
          CreaturePowersService.exposeToMutagen(exposed, { sourceName: dead.tokenDoc.name, radius: cfg.radiusMeters })
            .catch(err => console.error("WoD | mutagen exposure failed", err));
        }
      }

      await CreaturePowersService.#syncMusk(SceneGeometry.creaturesOn(scene), geometry);
    } finally {
      CreaturePowersService.#running = false;
    }
  }

  // ── Deadly Demise ────────────────────────────────────────────────────────

  static async #detonate(source, creatures, geometry) {
    const cfg = deadlyDemiseConfig(source.system);
    const { detonate, damage } = deadlyDemiseTargets(source, creatures, geometry);
    const roll = await WodDicePool.roll({ rollType: "damage", pool: cfg.dice, difficulty: 6 });
    const blast = roll.successes;
    const lines = [];

    for (const target of damage) {
      if (blast <= 0) break;
      const snapshot = CombatSnapshot.from(target.actor);
      const soak = SoakCalculator.build(snapshot, cfg.damageType, {});
      let soaked = 0;
      if (soak.canSoak) {
        if (soak.static != null) soaked = soak.static;
        else if (soak.pool > 0) soaked = (await WodDicePool.roll({ actor: target.actor, rollType: "soak", pool: soak.pool, difficulty: soak.difficulty })).successes;
      }
      const net = netAfterSoak(blast, soaked);
      if (net > 0) await DamageApplicator.apply(target.actor, net, cfg.damageType, snapshot.system?.attributes?.stamina ?? 0);
      lines.push(t("BlastHit", { name: esc(target.tokenDoc.name), soaked, net }));
    }

    for (const kin of detonate) {
      const consumed = consumedHealth(kin.system);
      await kin.actor.update({
        "system.miscellaneous.health.levels": consumed.levels,
        "system.miscellaneous.health.derived": consumed.derived,
      });
      await CreaturePowersService.#markDefeated(kin);
      lines.push(t("BlastChain", { name: esc(kin.tokenDoc.name) }));
      // Its own detonation follows on the next pass (its health change re-runs the scan)
    }

    const dice = (roll.dice ?? []).map(d => d.value).join(", ");
    await CreaturePowersService.#gmChat(
      `<strong>${t("DeadlyDemiseTitle")}</strong><br>`
      + t("BlastSummary", { name: esc(source.tokenDoc.name), dice: cfg.dice, type: cfg.damageType, radius: cfg.radiusMeters, successes: blast, rolled: dice })
      + (lines.length ? `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>` : `<br><em>${t("BlastNoOne")}</em>`)
    );
  }

  static async #markDefeated(creature) {
    try {
      const combatant = game.combat?.combatants?.find(c => (c.tokenId ?? c.token?.id) === creature.id);
      if (combatant && !combatant.defeated) await combatant.update({ defeated: true });
      const deadId = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
      if (typeof creature.actor.toggleStatusEffect === "function") {
        await creature.actor.toggleStatusEffect(deadId, { active: true, overlay: true });
      }
    } catch (err) {
      console.warn("WoD | could not mark creature defeated", err);
    }
  }

  // ── Musk ─────────────────────────────────────────────────────────────────

  static #muskEffectData() {
    return {
      name: t("MuskEffectName"),
      img: "icons/svg/poison.svg",
      description: t("MuskEffectDescription"),
      changes: [{ key: "system.modifiers.difficulty", mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: "2" }],
      flags: { wodsystem: { createdBy: "storyteller", mandatory: true, conditionScope: "always", muskAura: true } },
    };
  }

  static async #syncMusk(creatures, geometry) {
    const affected = muskAffected(creatures, geometry);
    const seenActors = new Set();
    for (const c of creatures) {
      // A linked actor with several tokens on the scene: affected if any of its tokens is
      const key = c.actor.uuid;
      const want = creatures.some(o => o.actor.uuid === key && affected.has(o.id));
      if (seenActors.has(key)) continue;
      seenActors.add(key);
      const existing = c.actor.effects.filter(e => e.getFlag?.("wodsystem", "muskAura"));
      if (want && existing.length === 0) {
        await c.actor.createEmbeddedDocuments("ActiveEffect", [CreaturePowersService.#muskEffectData()]);
      } else if (!want && existing.length > 0) {
        await c.actor.deleteEmbeddedDocuments("ActiveEffect", existing.map(e => e.id));
      }
    }
  }

  // ── Mutagen ──────────────────────────────────────────────────────────────

  static #exposureKey() {
    return game.combat?.id ?? canvas?.scene?.id ?? "none";
  }

  /**
   * Expose creatures to the mutagen. The GM ticks who had bare skin exposed (a sealed VAR
   * suit stops it outright); each exposed character rolls Stamina, difficulty 6 +1 per
   * earlier exposure this scene; failure gives Impediment (4-pt Flaw). Impediments don't stack.
   * Also usable by hand for the vomit: `game.wod.creaturePowers.exposeToMutagen()` with tokens selected.
   * @param {Array<{tokenDoc, actor, system}>} [creatures] - defaults to the GM's selected tokens
   */
  static async exposeToMutagen(creatures, { sourceName = null, radius = null } = {}) {
    if (!game.user.isGM) return;
    const list = creatures ?? (canvas?.tokens?.controlled ?? []).map(tok => ({ id: tok.id, tokenDoc: tok.document, actor: tok.actor, system: tok.actor?.system })).filter(c => c.actor);
    if (!list.length) {
      if (!creatures) ui.notifications.info(t("MutagenSelectTokens"));
      return;
    }

    const rows = list.map(c => {
      const already = hasImpediment(c.system);
      return `<label class="wod-mutagen-row" style="display:flex;gap:8px;align-items:center;margin:4px 0;">
        <input type="checkbox" name="exposed" value="${esc(c.id)}" ${already ? "disabled" : ""}/>
        <span>${esc(c.tokenDoc.name)}${already ? ` <em>(${t("MutagenAlreadyMutated")})</em>` : ""}</span></label>`;
    }).join("");
    const intro = sourceName
      ? t("MutagenBurstIntro", { name: esc(sourceName), radius })
      : t("MutagenManualIntro");

    const exposedIds = await foundry.applications.api.DialogV2.prompt({
      window: { title: t("MutagenTitle") },
      content: `<p>${intro}</p><p><small>${t("MutagenTickHint")}</small></p><div>${rows}</div>`,
      ok: {
        label: t("MutagenRoll"),
        callback: (event, button) => [...button.form.querySelectorAll('input[name="exposed"]:checked')].map(i => i.value),
      },
      rejectClose: false,
    });
    if (!exposedIds?.length) return;

    const key = CreaturePowersService.#exposureKey();
    const lines = [];
    for (const c of list.filter(x => exposedIds.includes(x.id))) {
      const record = c.actor.getFlag("wodsystem", "mutagenExposure");
      const earlier = record?.key === key ? Number(record.count) || 0 : 0;
      const difficulty = mutagenDifficulty(earlier);
      await c.actor.setFlag("wodsystem", "mutagenExposure", { key, count: earlier + 1 });

      if (hasImpediment(c.actor.system)) { lines.push(t("MutagenNoStack", { name: esc(c.tokenDoc.name) })); continue; }

      const stamina = CombatSnapshot.from(c.actor).system?.attributes?.stamina ?? 0;
      const result = await WodDicePool.roll({ actor: c.actor, rollType: "resist", pool: stamina, difficulty });
      if (result.successes > 0) {
        lines.push(t("MutagenResisted", { name: esc(c.tokenDoc.name), difficulty, successes: result.successes }));
      } else {
        const flaws = Array.isArray(c.actor.system.miscellaneous?.flaws) ? [...c.actor.system.miscellaneous.flaws] : [];
        flaws.push({ ...IMPEDIMENT });
        await c.actor.update({ "system.miscellaneous.flaws": flaws });
        lines.push(t("MutagenFailed", { name: esc(c.tokenDoc.name), difficulty }));
      }
    }
    await CreaturePowersService.#gmChat(`<strong>${t("MutagenTitle")}</strong><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`);
  }

  static async #gmChat(content) {
    await ChatMessage.create({ content: `<div class="wod-creature-power-card">${content}</div>`, whisper: game.users.filter(u => u.isGM).map(u => u.id) });
  }
}
