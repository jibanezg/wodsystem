/**
 * GM Disguise setup window (STORY-14.1): a character's monster look — picture (file picker),
 * name, or drag any actor (an NPC) onto it to copy its token picture and name. GM only.
 */
import { Disguise } from "./disguise.js";
import { lookOf, FALLBACK_IMG } from "./disguise-view.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Read an Actor dropped from the sidebar / a compendium: `{ type: "Actor", uuid }`. */
export async function actorFromDrop(event) {
  let data;
  try { data = JSON.parse(event?.dataTransfer?.getData?.("text/plain") ?? ""); } catch { return null; }
  if (data?.type !== "Actor" || !data.uuid) return null;
  return (await globalThis.fromUuid?.(data.uuid)) ?? null;
}

export class WodDisguiseSetup extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["wod", "wod-disguise-setup"],
    window: { title: "WODSYSTEM.Disguise.SetupTitle", icon: "fa-solid fa-masks-theater" },
    position: { width: 380, height: "auto" },
    actions: {
      pickImage: WodDisguiseSetup.#onPickImage,
      save: WodDisguiseSetup.#onSave,
      clear: WodDisguiseSetup.#onClear,
    },
  };

  static PARTS = {
    body: { template: "systems/wodsystem/templates/apps/disguise-setup.hbs" },
  };

  /** One window per character. */
  static #open = new Map();

  static open(actor, { onSaved = null } = {}) {
    const key = actor.uuid ?? actor.id;
    let app = WodDisguiseSetup.#open.get(key);
    if (!app) {
      app = new WodDisguiseSetup({ id: `wod-disguise-setup-${String(key).replace(/\./g, "-")}` }, actor, onSaved);
      WodDisguiseSetup.#open.set(key, app);
    } else if (onSaved) app._onSaved = onSaved;
    app.render(true);
    return app;
  }

  constructor(options, actor, onSaved) {
    super(options);
    this.actor = actor;
    this._onSaved = onSaved;
    const look = lookOf(actor);
    this._draft = { img: look?.img ?? "", name: look?.name ?? "" };
  }

  async _prepareContext() {
    return {
      actorName: this.actor?.name ?? "",
      img: this._draft.img,
      preview: this._draft.img || FALLBACK_IMG,
      name: this._draft.name,
      hasLook: !!lookOf(this.actor),
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    const nameInput = root?.querySelector?.('[name="disguiseName"]');
    nameInput?.addEventListener("input", () => { this._draft.name = nameInput.value; });
    const zone = root?.querySelector?.(".wod-disguise-drop");
    if (!zone) return;
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("over"));
    zone.addEventListener("drop", async (e) => {
      e.preventDefault();
      zone.classList.remove("over");
      const look = Disguise.lookFromActor(await actorFromDrop(e));
      if (!look) return;
      this._draft = { img: look.img, name: look.name };
      this.render();
    });
  }

  async close(options) {
    WodDisguiseSetup.#open.delete(this.actor?.uuid ?? this.actor?.id);
    return super.close(options);
  }

  static #onPickImage() {
    const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) return;
    new FP({
      type: "image",
      current: this._draft.img || "",
      callback: (path) => { this._draft.img = path; this.render(); },
    }).render(true);
  }

  static async #onSave() {
    const nameInput = this.element?.querySelector?.('[name="disguiseName"]');
    if (nameInput) this._draft.name = nameInput.value;
    const result = await Disguise.setLook(this.actor, this._draft);
    if (result?.error) { ui.notifications?.warn?.(result.error); return; }
    const after = this._onSaved;
    this._onSaved = null;
    await this.close();
    if (after && !result.cleared) await after();
  }

  static async #onClear() {
    await Disguise.setLook(this.actor, null);
    this._draft = { img: "", name: "" };
    this.render();
  }
}
