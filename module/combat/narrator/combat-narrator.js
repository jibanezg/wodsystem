import { WOD_HOOKS, WodHooks } from "../../hooks/wod-hooks.js";
import { castText as tx } from "../domain/cast-text.js";

/**
 * CombatNarrator — Creates styled ChatMessages for combat results.
 * GM sees all interactions. Players see only interactions they're involved in.
 *
 * Reads result objects; does NOT import domain resolvers.
 * ADR-020: Chat messages without Roll objects — no cleanup hooks needed.
 */
export class CombatNarrator {

  // ── Narrative flavor templates ─────────────────────────────────────
  // Keyed by maneuverId. Each returns a brief evocative sentence.

  static #FLAVOR = {
    punch: (a, t, r) => r.netDamage > 0 ? `${a} lands a solid punch on ${t}.` : `${a} swings at ${t} but fails to connect.`,
    kick: (a, t, r) => r.netDamage > 0 ? `${a} delivers a powerful kick to ${t}.` : `${a} kicks at ${t} but misses the mark.`,
    tackle: (a, t, r) => r.netSuccesses > 0 ? `${a} tackles ${t} to the ground.` : `${a} lunges at ${t} but is shrugged off.`,
    grapple: (a, t, r) => r.netSuccesses > 0 ? `${a} seizes hold of ${t}, locking them in place.` : `${a} reaches for ${t} but can't get a grip.`,
    hold: (a, t, r) => r.netSuccesses > 0 ? `${a} tightens the hold on ${t}.` : `${a} struggles to maintain the hold on ${t}.`,
    clinch: (a, t, r) => r.netSuccesses > 0 ? `${a} locks ${t} in a crushing clinch.` : `${a} tries to clinch ${t} but fails to lock in.`,
    "escape-grapple": (a, t, r) => r.netSuccesses > 0 ? `${a} breaks free from ${t}'s grip!` : `${a} struggles but can't escape ${t}'s hold.`,
    "release-grapple": (a, t) => `${a} releases ${t} from the grapple.`,
    bite: (a, t, r) => r.netDamage > 0 ? `${a} sinks teeth into ${t}.` : `${a} snaps at ${t} but misses.`,
    claw: (a, t, r) => r.netDamage > 0 ? `${a} rakes ${t} with razor-sharp claws.` : `${a} swipes at ${t} but claws find only air.`,
    "joint-lock": (a, t, r) => r.netDamage > 0 ? `${a} wrenches ${t}'s joint with a sickening crack.` : `${a} attempts a joint lock but ${t} resists.`,
    shiv: (a, t, r) => r.netDamage > 0 ? `${a} drives a blade into ${t} at close range.` : `${a} tries to shiv ${t} but can't find an opening.`,
    blinding: (a, t, r) => r.netSuccesses > 0 ? `${a} throws dirt in ${t}'s eyes!` : `${a} tries to blind ${t} but misses.`,
    curbstomp: (a, t, r) => r.netDamage > 0 ? `${a} delivers a brutal stomp to ${t}.` : `${a}'s stomp misses the downed ${t}.`,
    disarm: (a, t, r) => r.netSuccesses > 0 ? `${a} knocks the weapon from ${t}'s hand!` : `${a} tries to disarm ${t} but fails.`,
    "disarm-melee": (a, t, r) => r.netSuccesses > 0 ? `${a} sweeps ${t}'s weapon aside and disarms them!` : `${a} tries to disarm ${t} with their weapon but fails.`,
    "disarm-bare": (a, t, r) => r.netSuccesses > 0 ? `${a} snatches the weapon from ${t}'s grip bare-handed!` : `${a} grabs for ${t}'s weapon but can't get a hold.`,
    sweep: (a, t, r) => r.netSuccesses > 0 ? `${a} sweeps ${t}'s legs out from under them.` : `${a} attempts a leg sweep but ${t} keeps their footing.`,
    aim: (a) => `${a} takes careful aim, steadying for the shot.`,
    "reading-opponent": (a, t) => `${a} studies ${t}'s movements, looking for an opening.`,
    _hit: (a, t, r) => {
      const type = { B: "bashing", L: "lethal", A: "aggravated" }[r.damageType] ?? "";
      return `${a} strikes ${t}${r.netDamage > 0 ? `, dealing ${r.netDamage} ${type} damage` : " but the blow is absorbed"}.`;
    },
    _miss: (a, t) => `${a}'s attack against ${t} fails to connect.`,
  };

  static #getFlavor(maneuverId, attackerName, targetName, result) {
    const fn = CombatNarrator.#FLAVOR[maneuverId];
    if (fn) return fn(attackerName, targetName, result);
    // Fallback: generic hit/miss
    if ((result.netSuccesses ?? 0) > 0) {
      return CombatNarrator.#FLAVOR._hit(attackerName, targetName, result);
    }
    return CombatNarrator.#FLAVOR._miss(attackerName, targetName);
  }

  // ── Individual resolution reports (unchanged API) ─────────────────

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

    if (result.damageRoll) {
      parts.push(CombatNarrator.#roll("Damage", result.damageRoll));
    } else if (result.isSwiftMode && (result.netDamage ?? 0) > 0) {
      parts.push(`<p class="wod-cc-stat">Swift damage: <strong>${result.netDamage}</strong> (static)</p>`);
    }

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

    const esc = (v) => foundry.utils?.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/</g, "&lt;");
    // PROP-009: a cast's classification
    if (result.vulgarity) parts.push(`<p class="wod-cc-note">${esc(tx(`Class.${result.vulgarity}`, result.vulgarity))}</p>`);
    if (result.botch) {
      parts.push(`<p class="wod-cc-botch">BOTCH!</p>`);
    } else if (result.success && result.approved === false) {
      parts.push(`<p class="wod-cc-fail">${esc(tx("Chat.Denied", "Succeeds — result denied by the GM."))}</p>`);
    } else if (result.success) {
      parts.push(`<p class="wod-cc-ok">${esc(tx("Chat.Succeeds", "Spell succeeds ({n} successes)", { n: result.successes ?? 0 }))}${result.resultText ? ` — ${esc(result.resultText)}` : ""}</p>`);
      const who = CombatNarrator.#castWho(result.applied, esc);
      if (who) parts.push(`<p class="wod-cc-note">→ ${who}</p>`);
    } else if (result.countered > 0) {
      parts.push(`<p class="wod-cc-fail">${esc(tx("Chat.Countered", "Countered (−{n}) — the Effect fails", { n: result.countered }))}</p>`);
    } else {
      parts.push(`<p class="wod-cc-fail">${esc(tx("Chat.Fails", "Spell fails"))}</p>`);
    }

    if (result.paradoxGained > 0) {
      parts.push(`<p class="wod-cc-paradox">+${result.paradoxGained} Paradox</p>`);
    }
    if (result.damageRoll) parts.push(CombatNarrator.#roll("Damage", result.damageRoll));
    if (result.netDamage > 0) parts.push(CombatNarrator.#damage(result.netDamage, result.damageType ?? "B"));

    return CombatNarrator.#send(caster, parts.join(""), result);
  }

  /** Who a cast reached, with why it didn't land on someone. */
  static #castWho(applied, esc) {
    const why = (a) => (a.gone ? tx("Who.gone", "not in the combat") : a.immune ? tx("Who.immune", "immune") : a.countered ? tx("Who.countered", "countered")
      : a.resisted ? tx("Who.resisted", "resisted") : a.already ? tx("Who.already", "already") : a.applied ? "" : tx("Who.none", "no effect"));
    return (applied ?? []).map(a => `${esc(a.name)}${why(a) ? ` (${esc(why(a))})` : ""}`).join(", ");
  }

  static #castEntry(res, attackerName) {
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/</g, "&lt;");
    const c = res.cast;
    const cls = tx(`Class.${c.vulgarity}`, { coincidental: "coincidental", vulgar: "vulgar", "vulgar-witnessed": "vulgar, witnessed" }[c.vulgarity] ?? String(c.vulgarity ?? ""));
    const parts = [`<div class="wod-rs-who"><strong>${esc(attackerName)}</strong> ✦ → <strong>${esc((res.targetNames ?? []).join(", ") || "—")}</strong> <span class="wod-rs-maneuver">${esc(res.maneuverLabel ?? "Cast")}</span></div>`];
    if (res.areteRoll) parts.push(CombatNarrator.#roundRoll("Arete", res.areteRoll));
    const cm = Object.values(c.countered ?? {}).reduce((a, b) => a + b, 0);
    parts.push(`<div class="wod-rs-line">${esc(cls)} · ${esc(tx("Chat.Line", "diff {d} · {n} successes", { d: c.difficulty, n: c.successes }))}${cm ? ` ${esc(tx("Chat.Cm", "(countermagick −{n})", { n: cm }))}` : ""} · ${esc(tx("Chat.Needs", "needs {n}", { n: c.neededTotal ?? c.needed }))}</div>`);
    // PROP-016 Q5: which book's rule was used where the books disagree
    if (c.books?.length) parts.push(`<div class="wod-rs-line wod-rs-note">⚖ ${esc(c.books.map(b => `${b.label}: ${b.source}`).join(" · "))}</div>`);
    for (const r of c.resisted ?? []) {
      if (r.kind === "binding") {
        const key = r.bound ? "Chat.BindingYes" : r.tie ? "Chat.BindingTie" : "Chat.BindingNo";
        const en = r.bound ? "{name} fights the binding ({book}): {n} successes against {mine} — bound"
          : r.tie ? "{name} fights the binding ({book}): {n} successes against {mine} — no winner yet (the struggle goes on)"
          : "{name} fights the binding ({book}): {n} successes against {mine} — breaks free";
        parts.push(`<div class="wod-rs-line">${esc(tx(key, en, { name: r.name, book: r.book, n: r.successes, mine: r.casterSuccesses }))}</div>`);
        continue;
      }
      if (r.kind === "disbelieve") {
        parts.push(`<div class="wod-rs-line">${esc(tx(r.beats ? "Chat.DisbeliefYes" : "Chat.DisbeliefNo", r.beats
          ? "{name} tries to see through the illusion ({method}, difficulty {d}): {n} successes — sees through it"
          : "{name} tries to see through the illusion ({method}, difficulty {d}): {n} successes — fooled", { name: r.name, method: r.method, d: r.difficulty, n: r.successes }))}</div>`);
        continue;
      }
      const tail = r.kind === "dodge" ? (r.successes ? ` (−${r.successes})` : "")
        : ` — ${r.beats ? (r.what === "mind" ? tx("Chat.ShrugsOff", "shrugs it off") : tx("Chat.StaysAwake", "stays awake")) : tx("Chat.NotEnough", "not enough")}`;
      parts.push(`<div class="wod-rs-line">${esc(tx("Chat.Resists", "{name} resists with Willpower: {n} successes", { name: r.name, n: r.successes }) + tail)}</div>`);
    }
    // a ritual turn: how far it has got (it isn't a failure until it ends)
    if (c.ritual && !c.success && c.resultText) parts.push(`<div class="wod-rs-line${c.ritual.outcome === "disaster" ? " wod-cc-botch" : ""}">🕯 ${esc(c.resultText)}</div>`);
    else if (c.botch) parts.push(`<div class="wod-rs-line wod-cc-botch">BOTCH!</div>`);
    else if (!c.success) parts.push(`<div class="wod-rs-line wod-cc-fail">${esc(tx("Chat.EffectFails", "The Effect fails."))}</div>`);
    else if (!c.approved) parts.push(`<div class="wod-rs-line">${esc(tx("Chat.Denied", "Succeeds — result denied by the GM."))}</div>`);
    else if (c.kind === "other") {
      const who = CombatNarrator.#castWho((c.applied ?? []).filter(a => !a.applied), esc);
      parts.push(`<div class="wod-rs-line wod-cc-ok">${esc(tx("Chat.Storyteller", "Succeeds — the Storyteller describes what happens."))}${who ? ` — ${who}` : ""}</div>`);
    } else {
      const who = CombatNarrator.#castWho(c.applied, esc);
      parts.push(`<div class="wod-rs-line wod-cc-ok">${esc(c.resultText ?? "")}${who ? ` → ${who}` : ""}</div>`);
    }
    const d = c.distributed;
    if (d?.byGm) {
      const bits = [d.strength ? tx("Chat.SpentStrength", "{n} on strength", { n: d.strength }) : "",
        d.duration ? tx("Chat.SpentDuration", "{n} on Duration", { n: d.duration }) : "",
        d.targets?.length ? tx("Chat.SpentTargets", "{n} on more targets ({names})", { n: d.targets.length, names: d.targets.join(", ") }) : "",
        d.unused ? tx("Chat.SpentUnused", "{n} unused", { n: d.unused }) : ""].filter(Boolean).join(", ");
      if (bits) parts.push(`<div class="wod-rs-line">${esc(tx("Chat.Spent", "Extra successes: {list}", { list: bits }))}</div>`);
    }
    if (c.paradox > 0) parts.push(`<div class="wod-rs-line wod-cc-paradox">+${c.paradox} Paradox${c.backlash ? ` — ${esc(tx("Chat.Backlash", "backlash may follow"))}` : ""}</div>`);
    return `<div class="wod-rs-entry wod-rs-cast">${parts.join("")}</div>`;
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
    const hasSpecialty = dice.some(d => typeof d === "object" && d.class === "specialty");
    const specialtyLabel = hasSpecialty ? `<span class="wod-cc-specialty">\u2605 Specialty</span>` : "";

    const diceHtml = dice.length > 0
      ? dice.map(d => {
          const val = typeof d === "number" ? d : (d.value ?? d);
          const cls = typeof d === "object" && d.class ? d.class : (val >= diff ? "success" : val === 1 ? "one" : "failure");
          return `<span class="wod-die wod-die-${cls}">${val}</span>`;
        }).join("")
      : `<em>${pool} dice</em>`;

    return `<div class="wod-cc-roll"><span class="wod-cc-rlabel">${label}</span> <span class="wod-cc-rinfo">${pool} dice, diff ${diff}</span>${specialtyLabel}<div class="wod-cc-dice">${diceHtml}</div><span class="wod-cc-succ">${succ} success${succ !== 1 ? "es" : ""}${botch}</span></div>`;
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

  // ── Round Summary (STORY-064 — refactored for narrative + visibility) ──

  /**
   * Report a complete round resolution as chat cards.
   * GM gets full summary. Each player gets only interactions they're involved in.
   * @param {RoundResult} roundResult — from WodCombatManager.resolveRound()
   * @param {Combat} combat — for combatant name lookups
   * @returns {Promise<ChatMessage[]>}
   */
  static async reportRound(roundResult, combat) {
    // Build the full round HTML (GM version)
    const allEntries = roundResult.resolutions.map(res =>
      CombatNarrator.#buildRoundEntry(res, combat)
    );

    // End-of-round damage (STORY-13.9) closes the GM's summary
    const ticks = CombatNarrator.#tickEntry(roundResult.tickResults);

    // GM message: full summary, no whisper
    const gmHtml = CombatNarrator.#wrapRoundSummary(roundResult.round, ticks ? [...allEntries, ticks] : allEntries);
    const gmMessage = await ChatMessage.create({
      content: gmHtml,
      whisper: CombatNarrator.#getGMUserIds(),
      flags: { wodsystem: { roundSummary: true, roundResult } },
    });

    // Player messages: filtered to relevant interactions
    const playerMessages = [];
    const playerActorMap = CombatNarrator.#buildPlayerActorMap(combat);

    for (const [userId, actorIds] of playerActorMap) {
      const relevantEntries = [];
      for (let i = 0; i < roundResult.resolutions.length; i++) {
        const res = roundResult.resolutions[i];
        // Find actor IDs for attacker and target combatants
        const attackerActorId = combat.combatants?.get(res.combatantId)?.actor?.id;
        const targetActorId = combat.combatants?.get(res.targetCombatantId)?.actor?.id;
        // Caught in a blast counts as involved too
        const caught = (res.areaVictims ?? []).some(v => actorIds.has(combat.combatants?.get(v.combatantId)?.actor?.id));
        const isInvolved = actorIds.has(attackerActorId) || actorIds.has(targetActorId) || caught;
        // Pass and move are always relevant to the actor's owner
        const isOwnAction = res.actionId === "pass" || res.actionId === "move"
          ? actorIds.has(attackerActorId) : false;
        if (isInvolved || isOwnAction) {
          relevantEntries.push(allEntries[i]);
        }
      }

      // End-of-round damage to the player's own characters (burning, bleeding, lingering)
      const myTicks = CombatNarrator.#tickEntry((roundResult.tickResults ?? []).filter(t => actorIds.has(t.actorId)));
      if (myTicks) relevantEntries.push(myTicks);

      if (relevantEntries.length > 0) {
        const playerHtml = CombatNarrator.#wrapRoundSummary(roundResult.round, relevantEntries);
        const msg = await ChatMessage.create({
          content: playerHtml,
          whisper: [userId],
          flags: { wodsystem: { roundSummary: true, playerView: true } },
        });
        playerMessages.push(msg);
      }
    }

    await WodHooks.callSequential(WOD_HOOKS.COMBAT_NARRATED, { roundResult });
    return [gmMessage, ...playerMessages];
  }

  // ── Round entry builder ────────────────────────────────────────────

  static #buildRoundEntry(res, combat) {
    const attackerName = res.attackerName ?? combat.combatants?.get(res.combatantId)?.name ?? "Unknown";
    const targetName = combat.combatants?.get(res.targetCombatantId)?.name ?? "—";

    if (res.skipped) {
      return `<div class="wod-rs-entry wod-rs-skipped"><div class="wod-rs-who"><strong>${attackerName}</strong> → ${targetName}</div><div class="wod-rs-skip-reason">${res.skipReason ?? "Skipped"}</div></div>`;
    }

    if (res.actionId === "pass") {
      return `<div class="wod-rs-entry wod-rs-pass"><div class="wod-rs-who"><strong>${attackerName}</strong></div><div class="wod-rs-flavor">Holds position, watching and waiting.</div></div>`;
    }

    if (res.actionId === "move") {
      return `<div class="wod-rs-entry wod-rs-move"><div class="wod-rs-who"><strong>${attackerName}</strong></div><div class="wod-rs-flavor">Repositions on the battlefield.</div></div>`;
    }

    // PROP-009: a cast — Arete roll, classification, countermagick, Paradox, what it did
    if (res.actionId === "cast-effect" && res.cast) return CombatNarrator.#castEntry(res, attackerName);

    const entryParts = [];

    // Title with maneuver label
    const maneuverLabel = res.maneuverLabel ?? res.maneuverId ?? res.actionId ?? "Attack";
    entryParts.push(`<div class="wod-rs-who"><strong>${attackerName}</strong> → <strong>${targetName}</strong> <span class="wod-rs-maneuver">${maneuverLabel}</span></div>`);

    // Narrative flavor
    const flavor = CombatNarrator.#getFlavor(res.maneuverId, attackerName, targetName, res);
    entryParts.push(`<div class="wod-rs-flavor">${flavor}</div>`);

    // STORY-13.8: a reload with special rounds
    if (res.actionId === "reload" && res.ammoName) {
      const esc = (v) => foundry.utils?.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/</g, "&lt;");
      entryParts.push(`<div class="wod-rs-line wod-rs-note">Loads ${esc(res.ammoName)}</div>`);
    }

    // Contested result (counter-grapple)
    if (res.contested) {
      const outcome = res.contestedWon ? "Reversal!" : "Held firm.";
      entryParts.push(`<div class="wod-rs-line wod-rs-contested">${outcome}</div>`);
    }

    // Attack roll
    if (res.attackRoll) {
      entryParts.push(CombatNarrator.#roundRoll("Attack", res.attackRoll));
      // Why the pool/difficulty is what it is (movement, wound penalty, effects)
      if (res.modifiers?.length) {
        const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
        const items = res.modifiers.map(m => {
          const v = Number(m.value) || 0;
          const unit = m.type === "difficulty" ? "diff" : "dice";
          return `${esc(m.label ?? m.source)} ${v >= 0 ? "+" : ""}${v} ${unit}`;
        }).join(" · ");
        entryParts.push(`<div class="wod-rs-line wod-rs-mods">${items}</div>`);
      }
      // Strafing: one roll for the whole spray; this target's share of it
      if (res.strafe) {
        entryParts.push(`<div class="wod-rs-line wod-rs-note">Strafe: ${res.strafe.share} of ${res.strafe.total} successes (${res.strafe.targets} targets)</div>`);
      }
      if (res.weaponName) {
        const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
        entryParts.push(`<div class="wod-rs-line wod-rs-mods">${esc(res.weaponName)}</div>`);
      }
    }

    // Defense
    if (res.defenseRoll) {
      const defLabel = res.defenseType ? res.defenseType.replace("-", " ") : "Defense";
      entryParts.push(CombatNarrator.#roundRoll(defLabel, res.defenseRoll));
    } else if (res.defenseAborted) {
      entryParts.push(`<div class="wod-rs-line wod-rs-note">Defense aborted</div>`);
    }

    // Net successes (only if there was an attack)
    if (res.attackRoll) {
      entryParts.push(`<div class="wod-rs-line wod-rs-net">${res.netSuccesses ?? 0} net success${(res.netSuccesses ?? 0) !== 1 ? "es" : ""}</div>`);
    }

    // STORY-13.7: area attack — where it went off, the blast roll, everyone it caught
    if (res.area) {
      const esc = (v) => foundry.utils?.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/</g, "&lt;");
      if (res.stray) {
        entryParts.push(`<div class="wod-rs-line wod-rs-note">Missed — ${res.blastCenter ? `the GM puts the blast next to ${esc(res.blastCenter)}` : "it goes off away from everyone"}</div>`);
      }
      if (res.blastRoll) entryParts.push(CombatNarrator.#roundRoll("Blast", res.blastRoll));
      else if (res.blastCenter) entryParts.push(`<div class="wod-rs-line wod-rs-note">Goes off next to ${esc(res.blastCenter)} — no blast damage</div>`);
      const typeL = { B: "Bashing", L: "Lethal", A: "Aggravated" }[res.damageType] ?? res.damageType ?? "";
      for (const v of res.areaVictims ?? []) {
        const where = v.distance > 0 ? ` · ${Math.round(v.distance)} yd` : "";
        if (v.caught) { // no blast dice (gas): inside the area, nothing more
          entryParts.push(`<div class="wod-rs-line wod-rs-area">☁ ${esc(v.name)}: caught${where}</div>`);
          continue;
        }
        const soak = v.soaked > 0 ? ` (soaked ${v.soaked})` : "";
        entryParts.push(`<div class="wod-rs-line wod-rs-area">💥 ${esc(v.name)}: <strong>${v.netDamage} ${typeL}</strong>${soak}${where}</div>`);
        if (v.healthUpdate?.wasStunned) entryParts.push(`<div class="wod-rs-condition">${esc(v.name)}: Stunned!</div>`);
        if (v.healthUpdate?.wasIncapacitated) entryParts.push(`<div class="wod-rs-condition">${esc(v.name)}: Incapacitated!</div>`);
      }
      if (res.blastRoll && !(res.areaVictims ?? []).length) entryParts.push(`<div class="wod-rs-line wod-rs-note">The blast catches no one.</div>`);
      entryParts.push(...CombatNarrator.#itemEffectLines(res.itemEffects));
      return `<div class="wod-rs-entry">${entryParts.join("")}</div>`;
    }

    // Damage roll
    if (res.damageRoll) {
      entryParts.push(CombatNarrator.#roundRoll("Damage", res.damageRoll));
    }

    // Soak roll
    if (res.soakRoll) {
      entryParts.push(CombatNarrator.#roundRoll("Soak", res.soakRoll));
    }
    // M20 shield: +difficulty to hit (hand-to-hand) / damage stopped (projectiles)
    if (res.shieldNote) {
      const note = foundry.utils?.escapeHTML?.(String(res.shieldNote)) ?? String(res.shieldNote).replace(/</g, "&lt;");
      entryParts.push(`<div class="wod-rs-line wod-rs-note">🛡 ${note}</div>`);
    }
    // Reliquary: no harm (location) or automatic soak (perfect)
    if (res.soakNote) {
      entryParts.push(`<div class="wod-rs-line wod-rs-note">${res.soakNote}</div>`);
    }

    // Final damage result
    const typeLabel = { B: "Bashing", L: "Lethal", A: "Aggravated" }[res.damageType] ?? res.damageType ?? "";
    if (res.netDamage > 0) {
      entryParts.push(`<div class="wod-rs-result wod-rs-hit">${res.netDamage} ${typeLabel} damage</div>`);
    } else if (res.attackRoll && !res.contested) {
      entryParts.push(`<div class="wod-rs-result wod-rs-miss">No damage</div>`);
    }

    // STORY-13.9: statuses the weapon put on, lingering damage from the round
    entryParts.push(...CombatNarrator.#itemEffectLines(res.itemEffects));

    // Conditions
    if (res.healthUpdate?.wasStunned) entryParts.push(`<div class="wod-rs-condition">Stunned!</div>`);
    if (res.healthUpdate?.wasIncapacitated) entryParts.push(`<div class="wod-rs-condition">Incapacitated!</div>`);
    if (res.healthUpdate?.isDead) entryParts.push(`<div class="wod-rs-condition wod-rs-dead">Dead!</div>`);

    return `<div class="wod-rs-entry">${entryParts.join("")}</div>`;
  }

  /** STORY-13.9: "Target: Immobilized (2 turns)", "Target resists Stunned", "Target: Incendiary 2 dice A for 1 turn". */
  static #itemEffectLines(effects) {
    if (!effects?.length) return [];
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/</g, "&lt;");
    return effects.map(e => {
      if (e.lingering) {
        const l = e.lingering;
        const amount = l.levels ? `${l.levels} levels` : `${l.dice} dice`;
        return `<div class="wod-rs-condition">${esc(e.name)}: ${esc(l.name)} — ${amount} ${esc(l.type)} for ${l.turns} turn${l.turns > 1 ? "s" : ""}</div>`;
      }
      if (e.resisted) return `<div class="wod-rs-line wod-rs-note">${esc(e.name)} resists ${esc(e.status)}</div>`;
      if (e.already) return `<div class="wod-rs-line wod-rs-note">${esc(e.name)} is already ${esc(e.status)}</div>`;
      const time = e.turns > 0 ? ` (${e.turns} turn${e.turns > 1 ? "s" : ""})` : "";
      return `<div class="wod-rs-condition">${esc(e.name)}: ${esc(e.status)}${time}</div>`;
    });
  }

  /** STORY-13.9: end-of-round damage (burning, bleeding, lingering rounds). */
  static #tickEntry(ticks) {
    if (!ticks?.length) return null;
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v ?? "")) ?? String(v ?? "").replace(/</g, "&lt;");
    const lines = ticks.map(t => `<div class="wod-rs-line">${esc(t.actorName)} — ${esc(t.effectName)}: <strong>${t.damage} ${esc(t.damageType)}</strong></div>`);
    return `<div class="wod-rs-entry wod-rs-ticks"><div class="wod-rs-who"><strong>End of round</strong></div>${lines.join("")}</div>`;
  }

  static #wrapRoundSummary(round, entries) {
    return `<div class="wod-round-summary"><div class="wod-rs-header">Round ${round}</div>${entries.join("")}</div>`;
  }

  /** Compact roll display for round summary — human-readable format. */
  static #roundRoll(label, roll) {
    const pool = roll.finalPool ?? roll.pool ?? "?";
    const diff = roll.finalDifficulty ?? roll.difficulty ?? 6;
    const succ = roll.successes ?? 0;
    const dice = roll.dice ?? [];
    const hasSpecialty = dice.some(d => typeof d === "object" && d.class === "specialty");
    const specialtyLabel = hasSpecialty ? `<span class="wod-cc-specialty">\u2605 Specialty</span> ` : "";

    const diceHtml = dice.length > 0
      ? dice.map(d => {
          const val = typeof d === "number" ? d : (d.value ?? d);
          const cls = typeof d === "object" && d.class ? d.class : (val >= diff ? "success" : val === 1 ? "one" : "failure");
          return `<span class="wod-die wod-die-${cls}">${val}</span>`;
        }).join("")
      : "";

    return `<div class="wod-rs-line"><span class="wod-rs-label">${label}</span> <span class="wod-rs-info">${pool} dice, diff ${diff}</span> ${specialtyLabel}${diceHtml} <span class="wod-rs-succ">${succ} success${succ !== 1 ? "es" : ""}</span></div>`;
  }

  // ── Visibility helpers ─────────────────────────────────────────────

  /** Get user IDs of all GM users. */
  static #getGMUserIds() {
    return game.users?.filter(u => u.isGM)?.map(u => u.id) ?? [];
  }

  /** Build a map of non-GM userId → Set of actor IDs they own. */
  static #buildPlayerActorMap(combat) {
    const map = new Map(); // userId → Set<actorId>
    combat?.combatants?.forEach?.(c => {
      const actor = c.actor;
      if (!actor) return;
      // Find player owners (non-GM users who own this actor)
      for (const [userId, perm] of Object.entries(actor.ownership ?? {})) {
        if (perm < 3) continue; // OWNER = 3
        const user = game.users?.get(userId);
        if (!user || user.isGM) continue;
        if (!map.has(userId)) map.set(userId, new Set());
        map.get(userId).add(actor.id);
      }
    });
    return map;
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
