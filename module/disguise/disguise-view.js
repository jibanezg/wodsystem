/**
 * GM Disguise (STORY-14.1, PROP-011) — the one rule for what a viewer sees. Pure: no Foundry globals.
 *
 * For a scene the GM switches a token's disguise on; every viewer who is neither the GM nor an
 * owner of the character then sees the character's monster look (picture + name) instead of the
 * real one. The owner sees their own character; the GM always sees the truth. Visual only — the
 * token and actor are never changed.
 *
 * Everything that shows a token / actor name or picture to a player asks `viewOf` / `viewOfActor`
 * (14-2: map, tracker; 14-3: chat, combat windows, sheets, sidebar).
 */

export const FLAG_SCOPE = "wodsystem";
/** Actor flag: the remembered monster look `{ img, name }`. */
export const LOOK_FLAG = "disguise";
/** Token flag: `true` while that token is disguised (this scene only). */
export const SWITCH_FLAG = "disguised";

/** What a disguised character with no picture / name in its look shows — never the real one. */
export const FALLBACK_IMG = "icons/svg/mystery-man.svg";
export const FALLBACK_NAME = "Unknown creature";

const OWNER = 3;
const HOSTILE = -1;

const flagsOf = (doc) => doc?.flags?.[FLAG_SCOPE] ?? {};
const tokenDocOf = (token) => token?.document ?? token ?? null;

/** The actor's monster look, or null when none is set. */
export function lookOf(actor) {
  const look = actor?.getFlag?.(FLAG_SCOPE, LOOK_FLAG) ?? flagsOf(actor)[LOOK_FLAG];
  if (!look || typeof look !== "object") return null;
  const img = typeof look.img === "string" ? look.img.trim() : "";
  const name = typeof look.name === "string" ? look.name.trim() : "";
  return img || name ? { img, name } : null;
}

/** Is this token's disguise switched on? (A token or a TokenDocument.) */
export function isSwitchedOn(token) {
  const doc = tokenDocOf(token);
  const v = doc?.getFlag?.(FLAG_SCOPE, SWITCH_FLAG) ?? flagsOf(doc)[SWITCH_FLAG];
  return v === true;
}

/** Does this user own the actor (sees their own character)? */
export function ownsActor(actor, user) {
  if (!actor || !user) return false;
  if (typeof actor.testUserPermission === "function") return actor.testUserPermission(user, "OWNER") === true;
  const level = actor.ownership?.[user.id] ?? actor.ownership?.default ?? 0;
  return level >= OWNER;
}

function realView(doc, actor) {
  return {
    name: doc?.name ?? actor?.name ?? "",
    img: doc?.texture?.src ?? actor?.prototypeToken?.texture?.src ?? actor?.img ?? FALLBACK_IMG,
    disposition: doc?.disposition ?? actor?.prototypeToken?.disposition ?? 0,
  };
}

function disguisedView(look, fallbackName) {
  return { name: look.name || fallbackName, img: look.img || FALLBACK_IMG, disposition: HOSTILE, disguised: true };
}

/**
 * What `user` sees of this token.
 * @param {Object} token — a Token or TokenDocument (its `actor` is the linked / synthetic actor)
 * @param {Object} user — the viewing User ({ id, isGM })
 * @param {{ fallbackName?: string }} [opts] — localized "Unknown creature"
 * @returns {{ name: string, img: string, disposition: number, disguised: boolean, gmMarker: boolean }}
 *   `gmMarker`: the GM is looking at a disguised token (show the mask marker).
 */
export function viewOf(token, user, { fallbackName = FALLBACK_NAME } = {}) {
  const doc = tokenDocOf(token);
  const actor = doc?.actor ?? token?.actor ?? null;
  const real = realView(doc, actor);
  const look = isSwitchedOn(doc) ? lookOf(actor) : null;
  if (!look) return { ...real, disguised: false, gmMarker: false };
  if (!user || user.isGM) return { ...real, disguised: false, gmMarker: !!user?.isGM };
  if (ownsActor(actor, user)) return { ...real, disguised: false, gmMarker: false };
  return { ...disguisedView(look, fallbackName), gmMarker: false };
}

/**
 * What `user` sees of an actor with no particular token in hand (a chat speaker, a sheet):
 * disguised when one of its tokens among `tokens` (the scene's) is disguised for this viewer.
 * @param {Object} actor
 * @param {Object} user
 * @param {Array} tokens — the scene's tokens / token documents
 */
export function viewOfActor(actor, user, tokens = [], opts = {}) {
  // An unlinked token's own (synthetic) actor: its token decides
  if (actor?.isToken && actor.token) return viewOf(actor.token, user, opts);
  const actorId = actor?.id;
  const mine = (tokens ?? []).map(tokenDocOf).filter(d => d && (d.actor === actor || (d.actorLink !== false && (d.actorId ?? d.actor?.id) === actorId)));
  const on = mine.find(d => isSwitchedOn(d));
  if (on) return viewOf(on, user, opts);
  const real = realView(null, actor);
  return { ...real, img: actor?.img ?? real.img, disguised: false, gmMarker: false };
}

/** Pictures shared by many tokens (Foundry's defaults) are never swapped. */
const SHARED_IMG = /^icons\/svg\//;

/**
 * Every disguise switched on among `tokens`, viewer-independent — recorded on a chat message
 * when it is created, and used for open windows. Each says which character, the monster look,
 * and the real names / pictures to swap.
 * @param {Array} tokens — the scene's tokens / token documents
 * @param {{ fallbackName?: string, combatantNames?: (tokenId: string) => string[] }} [opts]
 * @returns {Array<{ actorId: string, tokenId: string, name: string, img: string, realNames: string[], realImgs: string[] }>}
 */
export function disguiseRecords(tokens, { fallbackName = FALLBACK_NAME, combatantNames = () => [] } = {}) {
  const out = [];
  for (const raw of tokens ?? []) {
    const doc = tokenDocOf(raw);
    if (!isSwitchedOn(doc)) continue;
    const actor = doc?.actor ?? null;
    const look = lookOf(actor);
    if (!look) continue;
    const name = look.name || fallbackName;
    const img = look.img || FALLBACK_IMG;
    const realNames = [...new Set([doc.name, actor?.name, ...(combatantNames(doc.id) ?? [])].filter(Boolean))];
    const realImgs = [...new Set([doc.texture?.src, actor?.img, actor?.prototypeToken?.texture?.src]
      .filter(src => src && !SHARED_IMG.test(src) && src !== img))];
    out.push({ actorId: doc.actorId ?? actor?.id ?? null, tokenId: doc.id ?? null, name, img, realNames, realImgs });
  }
  return out;
}

/**
 * The records this viewer is fooled by: not for the GM, never the viewer's own characters.
 * @param {Array} records — from disguiseRecords
 * @param {Object} user
 * @param {(actorId: string, user: Object) => boolean} owns
 */
export function recordsFor(records, user, owns) {
  if (!user || user.isGM) return [];
  return (records ?? []).filter(r => r?.name && !owns(r.actorId, user));
}
