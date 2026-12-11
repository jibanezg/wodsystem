import { describe, it, expect } from "vitest";
import {
  shapeModalData,
  resolveTheme,
  composeModalShell,
  MODAL_SHELL_TEMPLATE,
  WodModalShellBase,
} from "../../../../module/ui-v2/components/modal-shell.js";

describe("modal-shell — shapeModalData", () => {
  it("provides defaults for all fields", () => {
    const d = shapeModalData({});
    expect(d.title).toBe("");
    expect(d.body).toBe("");
    expect(d.footer).toBe("");
    expect(d.hasFooter).toBe(false);
    expect(d.theme).toBe(null);
  });

  it("hasFooter true when footer non-empty", () => {
    const d = shapeModalData({ footer: "<button>OK</button>" });
    expect(d.hasFooter).toBe(true);
  });

  it("title + body + footer pass through as strings", () => {
    const d = shapeModalData({ title: "Cast", body: "<p>x</p>", footer: "<button>Cast</button>", theme: "mage" });
    expect(d.title).toBe("Cast");
    expect(d.body).toBe("<p>x</p>");
    expect(d.footer).toBe("<button>Cast</button>");
    expect(d.theme).toBe("mage");
  });

  it("converts non-string body/footer values defensively", () => {
    const d = shapeModalData({ body: null, footer: 42 });
    expect(typeof d.body).toBe("string");
    expect(d.footer).toBe("42");
  });
});

describe("modal-shell — resolveTheme", () => {
  it("explicit theme wins", () => {
    expect(resolveTheme({ theme: "demon", actor: { type: "Mage" } })).toBe("demon");
  });

  it("actor.type maps to slug; strips -NPC suffix", () => {
    expect(resolveTheme({ actor: { type: "Mage" } })).toBe("mage");
    expect(resolveTheme({ actor: { type: "Mortal-NPC" } })).toBe("mortal");
  });

  it("scene flag fallback", () => {
    expect(resolveTheme({ scene: { flags: { wodsystem: { theme: "Spirit" } } } })).toBe("spirit");
  });

  it("falls back to mortal when nothing provided", () => {
    expect(resolveTheme({})).toBe("mortal");
    expect(resolveTheme()).toBe("mortal");
  });
});

describe("modal-shell — composeModalShell", () => {
  it("composes against a real BaseClass", () => {
    class MyBase { constructor(opts) { this.opts = opts; } }
    const Composed = composeModalShell(MyBase);
    const inst = new Composed({ title: "Hi" });
    expect(inst).toBeInstanceOf(MyBase);
    expect(Composed.PARTS.shell.template).toBe(MODAL_SHELL_TEMPLATE);
  });

  it("composes against null (no-op base) cleanly", () => {
    const Composed = composeModalShell(null);
    const inst = new Composed({ title: "Hi" });
    expect(typeof inst._prepareContext).toBe("function");
    expect(Composed.PARTS.shell.template).toBe(MODAL_SHELL_TEMPLATE);
  });

  it("_prepareContext composes body + footer + theme into shapeModalData output", async () => {
    class MyBase { constructor(opts) { this.options = opts; } }
    const Composed = composeModalShell(MyBase);
    class MyDialog extends Composed {
      async _renderBody() { return "<p>body!</p>"; }
      async _renderFooter() { return "<button>OK</button>"; }
    }
    const dlg = new MyDialog({ title: "T", actor: { type: "Mage" } });
    const ctx = await dlg._prepareContext();
    expect(ctx.title).toBe("T");
    expect(ctx.body).toBe("<p>body!</p>");
    expect(ctx.footer).toBe("<button>OK</button>");
    expect(ctx.hasFooter).toBe(true);
    expect(ctx.theme).toBe("mage");
  });

  it("_renderBody / _renderFooter default to empty string", async () => {
    class MyBase { constructor(opts) { this.options = opts; } }
    const Composed = composeModalShell(MyBase);
    const dlg = new Composed({ title: "T" });
    expect(await dlg._renderBody()).toBe("");
    expect(await dlg._renderFooter()).toBe("");
  });
});

describe("modal-shell — WodModalShellBase exported with no-op base in test env", () => {
  it("class imports cleanly even without Foundry runtime", () => {
    expect(typeof WodModalShellBase).toBe("function");
    expect(WodModalShellBase.PARTS.shell.template).toBe(MODAL_SHELL_TEMPLATE);
  });

  it("instantiating gives a usable subclass surface", async () => {
    const inst = new WodModalShellBase({ title: "Default" });
    expect(typeof inst._prepareContext).toBe("function");
    const ctx = await inst._prepareContext();
    expect(ctx.title).toBe("Default");
  });
});
