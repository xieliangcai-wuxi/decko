import type { CardInstance, JokerInstance, JokerTrigger } from "@decko/shared";
import { describe, expect, it } from "vitest";
import type { HookModifierResult } from "../hooks/pipeline.js";
import type { CardHookContext, EngineState, SeededRng } from "../index.js";
import { JOKER_CATALOG } from "./catalog.js";
import { FULL_JOKER_PACK, type FullJokerEntry } from "./jokers-pack.js";

const TRIGGERS: readonly JokerTrigger[] = ["DEAL", "RAISE", "CALL", "BURN", "FOLD", "BUY"];

const EXPECTED_TRIGGER_COUNTS: Record<JokerTrigger, number> = {
  DEAL: 6,
  RAISE: 6,
  CALL: 6,
  BURN: 6,
  FOLD: 6,
  BUY: 7,
};

const LEGAL_MODIFIER_KEYS: Record<JokerTrigger, readonly string[]> = {
  DEAL: ["extraDraw", "potBonus", "chipDelta"],
  RAISE: ["chipDelta", "potBonus"],
  CALL: ["callDiscount", "chipDelta", "potBonus"],
  BURN: ["extraDraw", "potBonus", "chipDelta"],
  FOLD: ["extraDraw", "potBonus", "chipDelta"],
  BUY: ["buyDiscount", "chipDelta", "potBonus"],
};

const stubRng: SeededRng = {
  next: () => 0.5,
  nextInt: (maxExclusive) => Math.floor(maxExclusive / 2),
};

interface TestHookContext extends CardHookContext {
  modifiers: HookModifierResult;
}

function createCard(instanceId: string, suit: CardInstance["suit"]): CardInstance {
  return {
    instanceId,
    defId: `test-${instanceId}`,
    rank: 0,
    suit,
    kind: "wildcard",
  };
}

function createJokerInstance(entry: FullJokerEntry, index: number): JokerInstance {
  return {
    instanceId: `test-joker-${index}`,
    defId: entry.defId,
    name: entry.name,
    trigger: entry.trigger,
    effectText: entry.effectText,
    cost: entry.cost,
  };
}

function createContextFixture(): EngineState {
  const hand: CardInstance[] = [
    createCard("hand-heart-1", "hearts"),
    createCard("hand-heart-2", "hearts"),
    createCard("hand-spade-1", "spades"),
    createCard("hand-spade-2", "spades"),
    createCard("hand-diamond-1", "diamonds"),
    createCard("hand-club-1", "clubs"),
  ];
  const deck: CardInstance[] = [
    createCard("deck-1", "clubs"),
    createCard("deck-2", "clubs"),
    createCard("deck-3", "clubs"),
    createCard("deck-4", "clubs"),
    createCard("deck-5", "clubs"),
  ];
  const discard: CardInstance[] = [
    createCard("discard-1", "diamonds"),
    createCard("discard-2", "diamonds"),
  ];
  const jokers = FULL_JOKER_PACK.slice(0, 4).map(createJokerInstance);

  const otherPlayer = (playerId: string, seatIndex: number) => ({
    playerId,
    displayName: playerId,
    seatIndex,
    isBot: true,
    chips: 20,
    currentBet: 0,
    folded: false,
    burnedThisRound: false,
    hasLoan: false,
    connected: true,
    deck: [],
    hand: [],
    discard: [],
    jokers: [],
  });

  return {
    roomId: "room-test",
    hostPlayerId: "p1",
    seed: 1,
    round: 2,
    maxRounds: 12,
    phase: "BETTING",
    pot: 8,
    currentBlind: 2,
    highestBet: 4,
    activePlayerId: "p1",
    dealerSeatIndex: 0,
    players: [
      {
        playerId: "p1",
        displayName: "Tester",
        seatIndex: 0,
        isBot: false,
        chips: 20,
        currentBet: 0,
        folded: false,
        burnedThisRound: false,
        hasLoan: false,
        connected: true,
        deck,
        hand,
        discard,
        jokers,
      },
      otherPlayer("p2", 1),
      otherPlayer("p3", 2),
    ],
    marketDeck: [],
    marketRow: [],
    jokerRow: [],
  };
}

describe("full joker pack", () => {
  it("contains 37 unique defIds with the required trigger distribution", () => {
    expect(FULL_JOKER_PACK).toHaveLength(37);
    expect(new Set(FULL_JOKER_PACK.map((joker) => joker.defId)).size).toBe(37);
    for (const trigger of TRIGGERS) {
      expect(FULL_JOKER_PACK.filter((joker) => joker.trigger === trigger)).toHaveLength(
        EXPECTED_TRIGGER_COUNTS[trigger],
      );
    }
  });

  it("retains every existing catalog joker unchanged", () => {
    for (const existing of JOKER_CATALOG) {
      const full = FULL_JOKER_PACK.find((joker) => joker.defId === existing.defId);
      expect(full).toMatchObject(existing);
      expect(full?.triggers).toEqual([existing.trigger]);
      expect(full?.apply).toBeTypeOf("function");
    }
  });

  it("applies all 37 jokers without throwing and emits legal modifiers", () => {
    for (const joker of FULL_JOKER_PACK) {
      const context: TestHookContext = {
        state: createContextFixture(),
        actorId: "p1",
        trigger: joker.trigger,
        rng: stubRng,
        emit: () => {},
        modifiers: {},
      };

      expect(() => joker.apply(context)).not.toThrow();
      expect(joker.triggers).toEqual([joker.trigger]);

      const entries = Object.entries(context.modifiers);
      expect(entries.length).toBeGreaterThan(0);
      for (const [key, value] of entries) {
        expect(LEGAL_MODIFIER_KEYS[joker.trigger]).toContain(key);
        if (typeof value !== "number") {
          throw new Error(`${joker.defId} produced a non-numeric modifier: ${key}`);
        }
        expect(Number.isFinite(value)).toBe(true);
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThan(0);
      }
    }
  });
});
