import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";

/**
 * CombatNarrator — Creates styled ChatMessages for combat results.
 * "Nothing Hidden" principle: every roll is visible to all players.
 *
 * Reads result objects; does NOT import domain resolvers.
 * ADR-020: Chat messages without Roll objects — no cleanup hooks needed.
 */
export class CombatNarrator {
  /**
   * Report a standard combat resolution (attack → defense → damage → soak → apply).
   */
  static async reportResolution(result, attacker, target) {
    const parts = [];

    parts.push(CombatNarrator.#title(attacker.name, target.name));

    if (result.modifiers?.length > 0) {
      parts.push(CombatNarrator.#modifiers(result.modifiers));
    }

    if (result.attackRoll) parts.push(CombatNarrator.#roll("Attack", result.attackRoll));
    if (result.defenseRoll) parts.push(CombatNarrator.#roll("Defense", result.defenseRoll));
    else parts.push(`<p class="wod-cc-note">No defense declared</p>`);

    parts.push(`<p class="wod-cc-stat">Net successes: <strong>${result.netSuccesses ?? 0}</strong></p>`);

    // Damage — rolled or Swift static
    if (result.damageRoll) {
      parts.push(CombatNarrator.#roll("Damage", result.damageRoll));
    } else if (result.isSwiftMode && (result.netDamage ?? 0) > 0) {
      parts.push(`<p class="wod-cc-stat">Swift damage: <strong>${result.netDamage + (result.soakRoll ? 0 : 0)}</strong> (static)</p>`);
    }

    // Soak — rolled or Swift static
    if (result.soakRoll) {
      parts.push(CombatNarrator.#roll("Soak", result.soakRoll));
    } else if (result.isSwiftMode) {
      parts.push(`<p class="wod-cc-note">Swift soak (static rating applied)</p>`);
    } else if (result.damageRoll) {
      parts.push(`<p class="wod-cc-note">No soak</p>`);
    }

    parts.push(CombatNarrator.#damage(result.netDamage ?? 0, result.damageType ?? "B"));

    return CombatNarrator.#send(attacker, parts.join(""), result);
  }

  /** Report a spell resolution. */
  static async reportSpell(result, caster, target = null) {
    const parts = [];
    parts.push(CombatNarrator.#title(caster.name, target?.name ?? "—", "Spell"));

    if (result.areteRoll) parts.push(CombatNarrator.#roll("Arete", result.areteRoll));

    if (result.botch) {
      parts.push(`<p class="wod-cc-botch">BOTCH!</p>`);
    } else if (result.success) {
      parts.push(`<p class="wod-cc-ok">Spell succeeds (${result.successes ?? 0} successes)</p>`);
    } else {
      parts.push(`<p class="wod-cc-fail">Spell fails</p>`);
    }

    if (result.paradoxGained > 0) {
      parts.push(`<p class="wod-cc-paradox">+${result.paradoxGained} Paradox</p>`);
    }
    if (result.damageRoll) parts.push(CombatNarrator.#roll("Damage", result.damageRoll));
    if (result.netDamage > 0) parts.push(CombatNarrator.#damage(result.netDamage, result.damageType ?? "B"));

    return CombatNarrator.#send(caster, parts.join(""), result);
  }

  /** Report a botch. */
  static async reportBotch(attackRoll, attacker) {
    const parts = [];
    parts.push(`<div class="wod-cc-title"><strong>${attacker.name}</strong> — <span class="wod-cc-botch">BOTCH!</span></div>`);
    parts.push(CombatNarrator.#roll("Attack", attackRoll));
    parts.push(`<p class="wod-cc-botch">Critical failure — action backfires!</p>`);
    return CombatNarrator.#send(attacker, parts.join(""), { botch: true, attackRoll });
  }

  /** Report spirit combat. */
  static async reportSpiritCombat(result, attacker, target) {
    const parts = [];
    parts.push(CombatNarrator.#title(attacker.name, target.name, "Spirit Combat"));

    if (result.attackRoll) parts.push(CombatNarrator.#roll("Attack", result.attackRoll));
    if (result.defenseRoll) parts.push(CombatNarrator.#roll("Defense", result.defenseRoll));
    if (result.damageRoll) parts.push(CombatNarrator.#roll("Damage", result.damageRoll));
    if (result.soakRoll) parts.push(CombatNarrator.#roll("Soak", result.soakRoll));

    if (result.spiritDestroyed) {
      parts.push(`<p class="wod-cc-botch"><strong>${target.name} is destroyed!</strong></p>`);
    }

    parts.push(CombatNarrator.#damage(result.netDamage ?? 0, result.damageType ?? "B"));
    return CombatNarrator.#send(attacker, parts.join(""), result);
  }

  // ── Building blocks ────────────────────────────────────────────────

  static #title(attackerName, targetName, label = "Combat") {
    return `<div class="wod-cc-title"><strong>${attackerName}</strong> → <strong>${targetName}</strong> <span class="wod-cc-label">${label}</span></div>`;
  }

  static #roll(label, roll) {
    const pool = roll.finalPool ?? roll.pool ?? "?";
    const diff = roll.finalDifficulty ?? roll.difficulty ?? 6;
    const succ = roll.successes ?? 0;
    const dice = roll.dice ?? [];
    const botch = roll.botch ? ` <span class="wod-cc-botch">BOTCH</span>` : "";

    const diceHtml = dice.length > 0
      ? dice.map(d => {
          const val = typeof d === "number" ? d : (d.value ?? d);
          const cls = typeof d === "object" && d.class ? d.class : (val >= diff ? "success" : val === 1 ? "one" : "failure");
          return `<span class="wod-die wod-die-${cls}">${val}</span>`;
        }).join("")
      : `<em>${pool} dice</em>`;

    return `<div class="wod-cc-roll"><span class="wod-cc-rlabel">${label}</span> <span class="wod-cc-rinfo">${pool}d vs ${diff}</span><div class="wod-cc-dice">${diceHtml}</div><span class="wod-cc-succ">${succ} success${succ !== 1 ? "es" : ""}${botch}</span></div>`;
  }

  static #modifiers(modifiers) {
    const items = modifiers.map(m => {
      const sign = m.value >= 0 ? "+" : "";
      return `${m.source}: ${sign}${m.value} ${m.type}`;
    }).join(", ");
    return `<p class="wod-cc-mods">Modifiers: ${items}</p>`;
  }

  static #damage(netDamage, damageType) {
    const type = { B: "Bashing", L: "Lethal", A: "Aggravated" }[damageType] ?? damageType;
    return `<div class="wod-cc-dmg">${netDamage} ${type} damage</div>`;
  }

  // ── Round Summary (STORY-064) ───────────────────────────────────

  /**
   * Report a complete round resolution as a single chat card.
   * @param {RoundResult} roundResult — from WodCombatManager.resolveRound()
   * @param {Combat} combat — for combatant name lookups
   * @returns {Promise<ChatMessage>}
   */
  static async reportRound(roundResult, combat) {
    const parts = [];

    parts.push(`<div class="wod-rs-header">Round ${roundResult.round}</div>`);

    for (const res of roundResult.resolutions) {
      const attackerName = combat.combatants?.get(res.combatantId)?.name ?? "Unknown";
      const targetName = combat.combatants?.get(res.targetCombatantId)?.name ?? "—";

      if (res.skipped) {
        parts.push(`<div class="wod-rs-entry wod-rs-skipped"><div class="wod-rs-who"><strong>${attackerName}</strong> → ${targetName}</div><div class="wod-rs-skip-reason">${res.skipReason ?? "Skipped"}</div></div>`);
        continue;
      }

      if (res.actionId === "pass") {
        parts.push(`<div class="wod-rs-entry wod-rs-pass"><div class="wod-rs-who"><strong>${attackerName}</strong></div><div class="wod-rs-note">Passed</div></div>`);
        continue;
      }

      if (res.actionId === "move") {
        parts.push(`<div class="wod-rs-entry wod-rs-move"><div class="wod-rs-who"><strong>${attackerName}</strong></div><div class="wod-rs-note">Moved</div></div>`);
        continue;
      }

      const entryParts = [];
      entryParts.push(`<div class="wod-rs-who"><strong>${attackerName}</strong> → <strong>${targetName}</strong></div>`);

      // Attack
      if (res.attackRoll) {
        entryParts.push(CombatNarrator.#roundRoll("ATK", res.attackRoll));
      }

      // Defense
      if (res.defenseRoll) {
        const defLabel = res.defenseType ? res.defenseType.replace("-", " ") : "Defense";
        entryParts.push(CombatNarrator.#roundRoll(defLabel.toUpperCase(), res.defenseRoll));
      } else if (res.defenseAborted) {
        entryParts.push(`<div class="wod-rs-line wod-rs-note">Defense aborted (WP failed)</div>`);
      } else {
        entryParts.push(`<div class="wod-rs-line wod-rs-note">No defense</div>`);
      }

      // Net
      entryParts.push(`<div class="wod-rs-line wod-rs-net">Net: ${res.netSuccesses ?? 0}</div>`);

      // Damage
      if (res.damageRoll) {
        entryParts.push(CombatNarrator.#roundRoll("DMG", res.damageRoll));
      } else if (res.isSwiftMode && res.netDamage > 0) {
        entryParts.push(`<div class="wod-rs-line">Swift DMG: ${res.netDamage + (res.soakRoll ? 0 : 0)}</div>`);
      }

      // Soak
      if (res.soakRoll) {
        entryParts.push(CombatNarrator.#roundRoll("SOAK", res.soakRoll));
      } else if (res.isSwiftMode) {
        entryParts.push(`<div class="wod-rs-line wod-rs-note">Swift soak applied</div>`);
      }

      // Result
      const typeLabel = { B: "Bashing", L: "Lethal", A: "Aggravated" }[res.damageType] ?? res.damageType ?? "";
      if (res.netDamage > 0) {
        entryParts.push(`<div class="wod-rs-result wod-rs-hit">${res.netDamage} ${typeLabel}</div>`);
      } else if (res.attackRoll) {
        entryParts.push(`<div class="wod-rs-result wod-rs-miss">No damage</div>`);
      }

      // Health update flags (generic — reads flags, doesn't name conditions)
      if (res.healthUpdate?.wasStunned) entryParts.push(`<div class="wod-rs-condition">Target condition applied</div>`);
      if (res.healthUpdate?.wasIncapacitated) entryParts.push(`<div class="wod-rs-condition">Target incapacitated!</div>`);
      if (res.healthUpdate?.isDead) entryParts.push(`<div class="wod-rs-condition wod-rs-dead">Target is dead!</div>`);

      parts.push(`<div class="wod-rs-entry">${entryParts.join("")}</div>`);
    }

    const content = `<div class="wod-round-summary">${parts.join("")}</div>`;
    const messageData = {
      content,
      flags: { wodsystem: { roundSummary: true, roundResult: roundResult } },
    };
    const message = await ChatMessage.create(messageData);
    await WodHooks.callSequential(WOD_HOOKS.COMBAT_NARRATED, messageData);
    return message;
  }

  /** Compact roll display for round summary (one line). */
  static #roundRoll(label, roll) {
    const pool = roll.finalPool ?? roll.pool ?? "?";
    const diff = roll.finalDifficulty ?? roll.difficulty ?? 6;
    const succ = roll.successes ?? 0;
    const dice = roll.dice ?? [];

    const diceHtml = dice.length > 0
      ? dice.map(d => {
          const val = typeof d === "number" ? d : (d.value ?? d);
          const cls = typeof d === "object" && d.class ? d.class : (val >= diff ? "success" : val === 1 ? "one" : "failure");
          return `<span class="wod-die wod-die-${cls}">${val}</span>`;
        }).join("")
      : "";

    return `<div class="wod-rs-line"><span class="wod-rs-label">${label}</span> <span class="wod-rs-info">${pool}d/${diff}</span> ${diceHtml} <span class="wod-rs-succ">${succ}✓</span></div>`;
  }

  static async #send(actor, html, result) {
    const content = `<div class="wod-combat-card">${html}</div>`;
    const messageData = {
      speaker: ChatMessage.getSpeaker({ actor }),
      content,
      flags: { wodsystem: { combatResult: true, rollData: result } },
    };
    const message = await ChatMessage.create(messageData);
    await WodHooks.callSequential(WOD_HOOKS.COMBAT_NARRATED, messageData);
    return message;
  }
}
