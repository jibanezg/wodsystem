/**
 * Starting points for new puzzles (STORY-15.3 / 15.4). Pure: texts come in through `t(key)`.
 */
import { newPiece, newLook, normalizeDefinition, makeId } from "./puzzle-model.js";
import { LOOKS } from "./kinds/monty-hall.js";

/** An empty manual board. */
export function blankPuzzle(t = (k) => k) {
  return normalizeDefinition({ name: t("NewPuzzle"), kind: "manual", pieces: [] });
}

/**
 * A ready Monty Hall gate: three controls (unlit / selected / withdrawn), a Confirm button
 * (final → the GM approves), a narration box, and editable console texts.
 */
export function montyHallPuzzle(t = (k) => k) {
  const control = (label, x) => newPiece("button", {
    id: makeId("c"),
    name: label,
    x, y: 22, w: 18, h: 30,
    text: label,
    looks: [
      newLook({ id: LOOKS.UNLIT, name: t("MH.LookUnlit"), color: "#2a2a2e" }),
      newLook({ id: LOOKS.SELECTED, name: t("MH.LookSelected"), color: "#2f9e44", glow: true }),
      newLook({ id: LOOKS.WITHDRAWN, name: t("MH.LookWithdrawn"), color: "#c92a2a", inert: true }),
    ],
    look: LOOKS.UNLIT,
  });
  const a = control("A", 12);
  const b = control("B", 41);
  const c = control("C", 70);
  const confirm = newPiece("button", {
    id: makeId("c"),
    name: t("MH.Confirm"),
    x: 38, y: 58, w: 24, h: 10,
    text: t("MH.Confirm"),
    looks: [newLook({ id: "idle", name: "Idle", color: "#5c4a2a" })],
    look: "idle",
    action: { mode: "final", reaction: "none" },
  });
  const console_ = newPiece("narration", { id: makeId("n"), name: t("MH.Console"), x: 5, y: 72, w: 90, h: 25 });
  return normalizeDefinition({
    name: t("MH.Name"),
    kind: "monty-hall",
    board: { color: "#141418", width: 800, height: 520 },
    pieces: [a, b, c, confirm, console_],
    kindConfig: {
      controls: [a.id, b.id, c.id],
      confirm: confirm.id,
      autoWithdraw: true,
      rule: "switchWins",
      texts: {
        selected: t("MH.TextSelected"),
        withdrawn: t("MH.TextWithdrawn"),
        offer: t("MH.TextOffer"),
        released: t("MH.TextReleased"),
        purged: t("MH.TextPurged"),
        reveal: t("MH.TextReveal"),
      },
    },
  });
}

export const MONTY_HALL_SECRETS = Object.freeze({ kind: { release: "random" } });
