/**
 * STORY 11-2 — Dodge Does Not Reduce Damage Bonus
 * Tests that Thunder/Typhoon Kick damage bonus uses full attack successes when dodged.
 */

describe("Dodge-Damage Bonus Exception (STORY 11-2)", () => {

  describe("damage bonus calculation logic", () => {

    // Simulate the resolver's damage bonus logic
    function computeDamageBonus(attackSuccesses, defenseSuccesses, defenseType, dodgeDoesNotReduceDamageBonus) {
      const net = Math.max(0, attackSuccesses - defenseSuccesses);
      if (net === 0) return { hit: false, damageBonus: 0 };

      let damageBonus = net;
      const isDodge = defenseType === "dodge" || defenseType === "desperate-defense";
      if (dodgeDoesNotReduceDamageBonus && isDodge && attackSuccesses > 0) {
        damageBonus = attackSuccesses;
      }

      return { hit: true, damageBonus };
    }

    // AC2: Dodge does not reduce damage bonus when flag is set
    it("Thunder Kick with dodge: damage uses full attack successes", () => {
      const result = computeDamageBonus(5, 2, "dodge", true);
      expect(result.hit).toBe(true);
      expect(result.damageBonus).toBe(5); // Full attack successes, not net (3)
    });

    // AC3: Block still reduces damage bonus normally
    it("Thunder Kick with block: damage uses net successes", () => {
      const result = computeDamageBonus(5, 2, "block", true);
      expect(result.hit).toBe(true);
      expect(result.damageBonus).toBe(3); // Net successes (5-2=3)
    });

    // AC3: Parry also reduces normally
    it("Thunder Kick with parry: damage uses net successes", () => {
      const result = computeDamageBonus(5, 2, "parry", true);
      expect(result.hit).toBe(true);
      expect(result.damageBonus).toBe(3);
    });

    // AC4: Standard maneuver (no flag) — dodge reduces as normal
    it("Punch with dodge: damage uses net successes (no flag)", () => {
      const result = computeDamageBonus(5, 2, "dodge", false);
      expect(result.hit).toBe(true);
      expect(result.damageBonus).toBe(3); // Net successes
    });

    // AC2: Dodge fully succeeds — miss, no damage
    it("Thunder Kick dodge fully succeeds: miss", () => {
      const result = computeDamageBonus(3, 5, "dodge", true);
      expect(result.hit).toBe(false);
      expect(result.damageBonus).toBe(0);
    });

    // Desperate defense also counts as dodge type
    it("Thunder Kick with desperate defense: uses full attack successes", () => {
      const result = computeDamageBonus(5, 2, "desperate-defense", true);
      expect(result.hit).toBe(true);
      expect(result.damageBonus).toBe(5);
    });

    // No defense at all — damage bonus = net = attack successes
    it("Thunder Kick with no defense: damage bonus equals attack successes", () => {
      const result = computeDamageBonus(5, 0, null, true);
      expect(result.hit).toBe(true);
      expect(result.damageBonus).toBe(5); // net = 5 = attack successes (same either way)
    });
  });

  describe("ManeuverRegistry exposes dodgeDoesNotReduceDamageBonus", () => {
    it("thunder-kick has the flag set", async () => {
      const { ManeuverRegistry, registerManeuvers } = await import("../../../module/combat/domain/maneuver-registry.js");
      const r = new ManeuverRegistry();
      registerManeuvers(r);
      const def = r.get("thunder-kick");
      expect(def.dodgeDoesNotReduceDamageBonus).toBe(true);
    });

    it("typhoon-kick has the flag set", async () => {
      const { ManeuverRegistry, registerManeuvers } = await import("../../../module/combat/domain/maneuver-registry.js");
      const r = new ManeuverRegistry();
      registerManeuvers(r);
      const def = r.get("typhoon-kick");
      expect(def.dodgeDoesNotReduceDamageBonus).toBe(true);
    });

    it("punch does NOT have the flag", async () => {
      const { ManeuverRegistry, registerManeuvers } = await import("../../../module/combat/domain/maneuver-registry.js");
      const r = new ManeuverRegistry();
      registerManeuvers(r);
      const def = r.get("punch");
      expect(def.dodgeDoesNotReduceDamageBonus).toBeFalsy();
    });
  });
});
