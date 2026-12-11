/**
 * Combatant lookup that understands unlinked tokens.
 *
 * Every unlinked token of the same NPC (a pack of Assimilators, a squad of guards)
 * shares the base actor's id, so matching combatants by `actor.id` always returns the
 * FIRST one. When the actor is a synthetic token actor we match by token id instead,
 * and only fall back to the actor id for linked actors.
 */

/** Token id for a synthetic (unlinked-token) actor, else null. */
export function tokenIdOf(actor) {
  if (!actor) return null;
  if (actor.isToken && actor.token?.id) return actor.token.id;
  return null;
}

/**
 * @param {Combat} combat
 * @param {Actor} actor - linked actor or synthetic token actor
 * @returns {Combatant|null}
 */
export function findCombatantForActor(combat, actor) {
  if (!combat || !actor) return null;
  const combatants = combat.combatants;
  if (!combatants) return null;
  const tokenId = tokenIdOf(actor);
  if (tokenId) {
    const byToken = combatants.find(c => (c.tokenId ?? c.token?.id) === tokenId);
    if (byToken) return byToken;
  }
  return combatants.find(c => c.actor?.id === actor.id) ?? null;
}

/**
 * Scene token for an actor: the actor's own token when unlinked, else the first
 * token on the scene that represents it.
 * @param {Scene} scene
 * @param {Actor} actor
 * @returns {TokenDocument|null}
 */
export function findTokenForActor(scene, actor) {
  if (!scene || !actor) return null;
  const tokenId = tokenIdOf(actor);
  if (tokenId) {
    const own = scene.tokens?.get?.(tokenId) ?? scene.tokens?.find?.(t => t.id === tokenId);
    if (own) return own;
  }
  return scene.tokens?.find?.(t => t.actorId === actor.id) ?? null;
}
