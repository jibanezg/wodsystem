import { TurnTimer } from '../../../module/combat/ui/turn-timer.js';

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  TurnTimer.stop();
  game.wod.combat = { resolveAction: vi.fn(async () => {}) };
});

afterEach(() => {
  TurnTimer.stop();
  vi.useRealTimers();
});

function makeCombatant(id = "c1") {
  return { id, name: "Test Combatant" };
}

describe('TurnTimer', () => {

  describe('start()', () => {
    it('sets remaining to duration', () => {
      TurnTimer.start(makeCombatant(), 60);
      expect(TurnTimer.remaining).toBe(60);
      expect(TurnTimer.isRunning).toBe(true);
    });

    it('decrements each second', () => {
      TurnTimer.start(makeCombatant(), 10);
      vi.advanceTimersByTime(3000);
      expect(TurnTimer.remaining).toBe(7);
    });

    it('clears previous timer on restart', () => {
      TurnTimer.start(makeCombatant(), 60);
      vi.advanceTimersByTime(5000);
      expect(TurnTimer.remaining).toBe(55);

      TurnTimer.start(makeCombatant("c2"), 30);
      expect(TurnTimer.remaining).toBe(30);
    });

    it('calls onTick callback each second', () => {
      const onTick = vi.fn();
      TurnTimer.start(makeCombatant(), 5, { onTick });
      vi.advanceTimersByTime(3000);
      expect(onTick).toHaveBeenCalledTimes(3);
      expect(onTick).toHaveBeenLastCalledWith(2);
    });
  });

  describe('Expiry', () => {
    it('auto-passes on expiry', () => {
      const combatant = makeCombatant();
      TurnTimer.start(combatant, 3);
      vi.advanceTimersByTime(3000);

      expect(game.wod.combat.resolveAction).toHaveBeenCalledWith(
        combatant, expect.objectContaining({ actionId: "pass" })
      );
    });

    it('emits TURN_TIMER_EXPIRED hook', () => {
      TurnTimer.start(makeCombatant(), 2);
      vi.advanceTimersByTime(2000);

      expect(Hooks.callAll).toHaveBeenCalledWith(
        "wod.combat.turnTimerExpired",
        expect.objectContaining({ combatant: expect.any(Object) })
      );
    });

    it('stops running after expiry', () => {
      TurnTimer.start(makeCombatant(), 2);
      vi.advanceTimersByTime(2000);
      expect(TurnTimer.isRunning).toBe(false);
      expect(TurnTimer.remaining).toBe(0);
    });

    it('does not call resolveAction multiple times', () => {
      TurnTimer.start(makeCombatant(), 1);
      vi.advanceTimersByTime(5000);
      expect(game.wod.combat.resolveAction).toHaveBeenCalledTimes(1);
    });
  });

  describe('pause()', () => {
    it('stops decrementing but keeps remaining time', () => {
      TurnTimer.start(makeCombatant(), 10);
      vi.advanceTimersByTime(3000);
      expect(TurnTimer.remaining).toBe(7);

      TurnTimer.pause();
      expect(TurnTimer.isPaused).toBe(true);
      expect(TurnTimer.isRunning).toBe(false);

      vi.advanceTimersByTime(5000);
      expect(TurnTimer.remaining).toBe(7); // unchanged
    });

    it('does nothing if already paused', () => {
      TurnTimer.start(makeCombatant(), 10);
      TurnTimer.pause();
      TurnTimer.pause(); // second call
      expect(TurnTimer.remaining).toBe(10);
    });
  });

  describe('resume()', () => {
    it('resumes from paused state', () => {
      TurnTimer.start(makeCombatant(), 10);
      vi.advanceTimersByTime(3000);
      TurnTimer.pause();
      expect(TurnTimer.remaining).toBe(7);

      TurnTimer.resume();
      expect(TurnTimer.isRunning).toBe(true);
      expect(TurnTimer.isPaused).toBe(false);

      vi.advanceTimersByTime(2000);
      expect(TurnTimer.remaining).toBe(5);
    });

    it('does nothing if not paused', () => {
      TurnTimer.start(makeCombatant(), 10);
      TurnTimer.resume(); // not paused
      vi.advanceTimersByTime(1000);
      expect(TurnTimer.remaining).toBe(9); // normal decrement
    });

    it('paused timer expires correctly after resume', () => {
      TurnTimer.start(makeCombatant(), 5);
      vi.advanceTimersByTime(3000); // remaining = 2
      TurnTimer.pause();
      TurnTimer.resume();
      vi.advanceTimersByTime(2000); // remaining = 0

      expect(game.wod.combat.resolveAction).toHaveBeenCalledTimes(1);
      expect(TurnTimer.isRunning).toBe(false);
    });
  });

  describe('stop()', () => {
    it('clears timer without advancing', () => {
      TurnTimer.start(makeCombatant(), 5);
      vi.advanceTimersByTime(2000);
      TurnTimer.stop();

      vi.advanceTimersByTime(10000);
      expect(game.wod.combat.resolveAction).not.toHaveBeenCalled();
      expect(TurnTimer.remaining).toBe(0);
      expect(TurnTimer.isRunning).toBe(false);
    });

    it('no-ops if not running', () => {
      TurnTimer.stop();
      expect(TurnTimer.remaining).toBe(0);
    });
  });
});
