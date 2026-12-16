/**
 * Roll steps (STORY-16.2, PROP-013) — how a roll's dice pool and difficulty were built.
 *
 * A step list is a plain array (it travels inside contexts, declarations and records):
 *   { on: "pool" | "difficulty", op: "base" | "add" | "set" | "clamp", label, value }
 *  - base:  the starting number ("Dexterity 4", "Weapon Bolan (Shotgun) 6")
 *  - add:   a change (+1 / −2), skipped when 0
 *  - set:   a replacement ("GM changed to 5", "declared at 7")
 *  - clamp: the number had to be brought into its limits ("minimum 3")
 *
 * `replay` recomputes the number from the steps, so a record can show whether every change
 * that happened was written down (`explain` adds an "unexplained" step when it wasn't).
 * Pure — no Foundry globals.
 */

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/** Start a new step list (optionally from an existing one — copied, never shared). */
export function newSteps(from = null) {
  return Array.isArray(from) ? from.map((s) => ({ ...s })) : [];
}

export function stepBase(steps, on, label, value) {
  if (!Array.isArray(steps) || num(value) === null) return steps;
  steps.push({ on, op: "base", label: String(label ?? ""), value: num(value) });
  return steps;
}

export function stepAdd(steps, on, label, delta) {
  const d = num(delta);
  if (!Array.isArray(steps) || !d) return steps;
  steps.push({ on, op: "add", label: String(label ?? ""), value: d });
  return steps;
}

export function stepSet(steps, on, label, value) {
  if (!Array.isArray(steps) || num(value) === null) return steps;
  steps.push({ on, op: "set", label: String(label ?? ""), value: num(value) });
  return steps;
}

/**
 * A rule that was checked and did NOT change the number, so the record says why it isn't there
 * ("no fast-casting +1: martial-arts practice"). Changes nothing on replay.
 */
export function stepNote(steps, on, label) {
  if (!Array.isArray(steps) || !label) return steps;
  steps.push({ on, op: "note", label: String(label), value: 0 });
  return steps;
}

/** Record a clamp only when it changed the number. */
export function stepClamp(steps, on, before, after, label = null) {
  const b = num(before);
  const a = num(after);
  if (!Array.isArray(steps) || a === null || b === a) return steps;
  steps.push({ on, op: "clamp", label: label ?? (a > b ? `minimum ${a}` : `maximum ${a}`), value: a });
  return steps;
}

/** Recompute the pool or difficulty from its steps (null when there is no starting number). */
export function replay(steps, on) {
  let value = null;
  for (const s of steps ?? []) {
    if (s.on !== on) continue;
    if (s.op === "note") continue; // checked, changed nothing
    if (s.op === "add") value = (value ?? 0) + s.value;
    else value = s.value; // base / set / clamp
  }
  return value;
}

/**
 * Make the steps account for the number actually used. If they don't add up, an "unexplained"
 * step is added (so the record never hides a change, and the database can find it).
 */
export function explain(steps, on, actual, label = "declared / changed elsewhere") {
  const a = num(actual);
  if (!Array.isArray(steps) || a === null) return steps;
  const r = replay(steps, on);
  if (r === null) return stepBase(steps, on, label, a);
  if (r !== a) steps.push({ on, op: "set", label: `unexplained: ${label}`, value: a, unexplained: true });
  return steps;
}

/** "6 · point-blank −2 · minimum 3 = 4" — one line for a chat card or the console. */
export function stepsLine(steps, on) {
  const parts = [];
  for (const s of steps ?? []) {
    if (s.on !== on) continue;
    if (s.op === "add") parts.push(`${s.label} ${s.value > 0 ? "+" : "−"}${Math.abs(s.value)}`);
    else if (s.op === "base") parts.push(`${s.label} ${s.value}`);
    else if (s.op === "note") parts.push(`(${s.label})`);
    else parts.push(`${s.label} → ${s.value}`);
  }
  const r = replay(steps, on);
  return parts.length ? `${parts.join(" · ")} = ${r}` : "";
}

/** Steps for the modifiers a dice roll applies itself ({type, value, label/name/source}). */
export function stepsFromModifiers(steps, modifiers = []) {
  for (const m of modifiers ?? []) {
    const label = m.label ?? m.name ?? m.source ?? m.reason ?? m.type ?? "modifier";
    if (m.type === "difficulty" || m.type === "difficultyMod") stepAdd(steps, "difficulty", label, m.value);
    else if (m.type === "dice" || m.type === "poolBonus" || m.type === undefined) stepAdd(steps, "pool", label, m.value);
  }
  return steps;
}
