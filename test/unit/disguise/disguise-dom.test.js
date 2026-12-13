/**
 * STORY-14.3 — swapping real names / pictures for the monster's inside what a player's screen shows.
 */
import { makeSwapTable, swapText, disguiseElement } from '../../../module/disguise/disguise-dom.js';
import { disguiseRecords, recordsFor } from '../../../module/disguise/disguise-view.js';
import { el, text } from '../../mocks/fake-dom.js';

const table = makeSwapTable([
  { realNames: ["Raiden", "Raiden Kade"], realImgs: ["raiden.png"], name: "Rotting Ghoul", img: "ghoul.png" },
  { realNames: ["Vera"], realImgs: [], name: "Wraith", img: "wraith.png" },
]);

describe("swapText", () => {
  it("swaps whole names only, the longest first", () => {
    expect(swapText("Raiden Kade strikes Vera.", table)).toBe("Rotting Ghoul strikes Wraith.");
    expect(swapText("Raiden's claws", table)).toBe("Rotting Ghoul's claws");
    expect(swapText("Raidens Veranda", table)).toBe("Raidens Veranda");
  });
  it("an empty table changes nothing", () => {
    expect(swapText("Raiden", makeSwapTable([]))).toBe("Raiden");
  });
});

describe("disguiseElement", () => {
  it("swaps text, tooltips and pictures; leaves inputs and editors alone", () => {
    const img = el("img", { src: "raiden.png", alt: "Raiden" });
    const input = el("input", { value: "Raiden" }, [text("Raiden")]);
    const editor = el("div", { contenteditable: "true" }, [text("Raiden")]);
    const root = el("div", { "data-tooltip": "Vera's turn" }, [text("Raiden attacks Vera"), img, input, editor]);
    disguiseElement(root, table);
    expect(root.childNodes[0].nodeValue).toBe("Rotting Ghoul attacks Wraith");
    expect(root.getAttribute("data-tooltip")).toBe("Wraith's turn");
    expect(img.getAttribute("src")).toBe("ghoul.png");
    expect(img.getAttribute("alt")).toBe("Rotting Ghoul");
    expect(input.childNodes[0].nodeValue).toBe("Raiden");
    expect(editor.childNodes[0].nodeValue).toBe("Raiden");
  });

  it("never swaps twice (a monster name containing the real one)", () => {
    const t2 = makeSwapTable([{ realNames: ["Raiden"], name: "Raiden's Shadow", img: "s.png" }]);
    const root = el("p", {}, [text("Raiden")]);
    disguiseElement(root, t2);
    disguiseElement(root, t2);
    expect(root.childNodes[0].nodeValue).toBe("Raiden's Shadow");
  });
});

describe("records", () => {
  const actor = { id: "raiden", name: "Raiden", img: "raiden.png", prototypeToken: { texture: { src: "icons/svg/mystery-man.svg" } },
    flags: { wodsystem: { disguise: { img: "ghoul.png", name: "" } } } };
  const doc = { id: "t1", name: "Raiden K", actorId: "raiden", actor, texture: { src: "raiden-token.png" }, flags: { wodsystem: { disguised: true } } };

  it("lists switched-on disguises with every real name / picture (never Foundry's shared icons)", () => {
    const [r] = disguiseRecords([doc, { ...doc, id: "t2", flags: {} }], { fallbackName: "Unknown creature", combatantNames: () => ["Raiden (fast)"] });
    expect(r).toEqual({ actorId: "raiden", tokenId: "t1", name: "Unknown creature", img: "ghoul.png",
      realNames: ["Raiden K", "Raiden", "Raiden (fast)"], realImgs: ["raiden-token.png", "raiden.png"] });
  });

  it("recordsFor: nothing for the GM, never the viewer's own character", () => {
    const recs = disguiseRecords([doc]);
    const owns = (actorId, u) => u.id === "ana" && actorId === "raiden";
    expect(recordsFor(recs, { id: "gm", isGM: true }, owns)).toEqual([]);
    expect(recordsFor(recs, { id: "ana" }, owns)).toEqual([]);
    expect(recordsFor(recs, { id: "ben" }, owns)).toHaveLength(1);
  });
});
