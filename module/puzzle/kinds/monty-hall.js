/**
 * Puzzle kind: Monty Hall gate (STORY-15.4, PROP-012) — pure, no Foundry globals.
 *
 * Three controls, one releases, two lose. Built to the Armory "custody assessment":
 *  1. Select  — any player clicks a control (partial, live): it turns "selected". Nothing executes.
 *  2. Withdraw — EVERY run one losing control turns "withdrawn" (inert): forced when they picked a
 *     loser, random between the two losers when they picked the release. Automatic, or the GM
 *     clicks it (kindConfig.autoWithdraw).
 *  3. Keep / change — any player moves the selection between the two live controls (partial).
 *     Confirm — FINAL: a request to the GM; on approval the selection decides the outcome.
 *  GM "Purge now" ends it as a loss at any step (force / Entropy / Time on the mechanism).
 *
 * Outcome rule (kindConfig.rule):
 *  - "switchWins" (default, the Armory's own version): it LOOKS like Monty Hall, but changing away
 *    from the first selection always releases and keeping it always purges. The withdrawn control
 *    is a random one of the two not selected. No secret release is needed.
 *  - "classic": the release is fixed BEFORE anyone clicks and lives only in the GM's secrets
 *    (ctx.secrets.def.kind.release = control id | "random"; the run's pick in ctx.secrets.run.release).
 *
 * Looks on each control, by id: "unlit" · "selected" · "withdrawn".
 */

export const LOOKS = { UNLIT: "unlit", SELECTED: "selected", WITHDRAWN: "withdrawn" };
export const PHASES = { SELECT: "select", AWAIT_WITHDRAW: "awaitWithdraw", DECIDE: "decide", DONE: "done" };

const cfg = (run) => run.kindConfig ?? {};
const controls = (run) => (Array.isArray(cfg(run).controls) ? cfg(run).controls : []);
const piece = (run, id) => run.pieces.find((p) => p.id === id);
const setLook = (run, id, look) => { const p = piece(run, id); if (p && p.looks.some((l) => l.id === look)) { p.look = look; p.playerLooks = {}; } };
const say = (run, key, ctx, data = {}) => {
  let text = cfg(run).texts?.[key];
  if (!text) return;
  for (const [k, v] of Object.entries(data)) text = text.replaceAll(`{${k}}`, v);
  run.narration.push({ id: `m${run.narration.length}${Date.now().toString(36)}`, text, to: null, at: ctx?.now ?? Date.now() });
};
const rng = (ctx) => (typeof ctx?.rng === "function" ? ctx.rng : Math.random);
const pick = (list, ctx) => list[Math.min(list.length - 1, Math.floor(rng(ctx)() * list.length))];

export const RULES = { SWITCH_WINS: "switchWins", CLASSIC: "classic" };
const ruleOf = (run) => (cfg(run).rule === RULES.CLASSIC ? RULES.CLASSIC : RULES.SWITCH_WINS);
const classic = (run) => ruleOf(run) === RULES.CLASSIC;

/** The control that wins, as far as it is known on this screen (null = not decided yet / unknown). */
function releaseOf(ctx, run) {
  if (run && !classic(run)) {
    const st = run.kindState ?? {};
    if (!st.initial || !st.withdrawn) return null;
    return controls(run).find((c) => c !== st.initial && c !== st.withdrawn) ?? null;
  }
  return ctx?.secrets?.run?.release ?? null;
}

function chooseRelease(run, ctx) {
  const wanted = ctx?.secrets?.def?.kind?.release;
  const id = controls(run).includes(wanted) ? wanted : pick(controls(run), ctx);
  if (ctx?.secrets?.run) ctx.secrets.run.release = id;
  return id;
}

/** Step 2: drop a losing control that is neither the selection nor the release. */
function withdraw(run, ctx) {
  const st = run.kindState;
  const release = classic(run) ? releaseOf(ctx, run) : null;
  if (classic(run) && !release) return "NoRelease";
  const candidates = controls(run).filter((c) => c !== st.selected && c !== release);
  if (!candidates.length) return "NoCandidate";
  st.withdrawn = pick(candidates, ctx);
  setLook(run, st.withdrawn, LOOKS.WITHDRAWN);
  st.phase = PHASES.DECIDE;
  say(run, "withdrawn", ctx);
  say(run, "offer", ctx);
  return null;
}

function finish(run, outcome, ctx) {
  run.kindState.phase = PHASES.DONE;
  run.outcome = outcome;
  say(run, outcome, ctx);
}

export const MontyHallKind = {
  id: "monty-hall",
  label: "WODSYSTEM.Puzzle.KindMontyHall",

  onStart(run, ctx) {
    run.kindState = { phase: PHASES.SELECT, selected: null, initial: null, withdrawn: null };
    for (const id of controls(run)) setLook(run, id, LOOKS.UNLIT);
    if (classic(run)) chooseRelease(run, ctx);
  },

  modeOf(run, p) {
    if (p.id === cfg(run).confirm) return "final";
    if (controls(run).includes(p.id)) return "partial";
    return undefined;
  },

  isClickable(run, p) {
    const st = run.kindState ?? {};
    if (p.id === cfg(run).confirm) return st.phase === PHASES.DECIDE && !!st.selected;
    if (!controls(run).includes(p.id)) return undefined;
    if (st.phase === PHASES.SELECT) return true;
    if (st.phase === PHASES.DECIDE) return p.id !== st.withdrawn;
    return false;
  },

  onInput(run, p, input, ctx) {
    const st = run.kindState;
    if (controls(run).includes(p.id)) {
      if (st.phase === PHASES.SELECT) {
        st.selected = p.id;
        st.initial = p.id;
        setLook(run, p.id, LOOKS.SELECTED);
        say(run, "selected", ctx);
        if (cfg(run).autoWithdraw !== false) withdraw(run, ctx);
        else st.phase = PHASES.AWAIT_WITHDRAW;
        return true;
      }
      if (st.phase === PHASES.DECIDE && p.id !== st.withdrawn) {
        for (const id of controls(run)) if (id !== st.withdrawn) setLook(run, id, id === p.id ? LOOKS.SELECTED : LOOKS.UNLIT);
        st.selected = p.id;
        return true;
      }
      return true;
    }
    if (p.id === cfg(run).confirm) {
      if (st.phase !== PHASES.DECIDE || !ctx?.approved) return true;
      const release = releaseOf(ctx, run);
      finish(run, st.selected && st.selected === release ? "released" : "purged", ctx);
      return true;
    }
    return false;
  },

  onReveal(run, ctx) {
    const release = releaseOf(ctx, run);
    const p = release && piece(run, release);
    if (p) say(run, "reveal", ctx, { name: p.name || p.text || p.id });
  },

  gmMarks(run, ctx) {
    const release = releaseOf(ctx, run);
    return release ? { [release]: "release" } : {};
  },

  status(run, ctx) {
    const st = run.kindState ?? {};
    if (classic(run) && !releaseOf(ctx, run) && st.phase !== PHASES.DONE) return "noRelease";
    return st.phase ?? "";
  },

  gmActions: {
    withdraw: {
      label: "WODSYSTEM.Puzzle.MH.Withdraw",
      available: (run) => run.kindState?.phase === PHASES.AWAIT_WITHDRAW,
      run: (run, args, ctx) => withdraw(run, ctx) ?? undefined,
    },
    pickRelease: {
      label: "WODSYSTEM.Puzzle.MH.PickRelease",
      // Only when this computer lost the secret (GM moved machine) — and only before the selection.
      available: (run, ctx) => classic(run) && !releaseOf(ctx, run) && run.kindState?.phase === PHASES.SELECT,
      run: (run, args, ctx) => { chooseRelease(run, ctx); },
    },
    purge: {
      label: "WODSYSTEM.Puzzle.MH.Purge",
      danger: true,
      available: (run) => run.kindState?.phase !== PHASES.DONE,
      run: (run, args, ctx) => { for (const r of run.requests) if (r.status === "pending") r.status = "rejected"; finish(run, "purged", ctx); },
    },
  },
};
