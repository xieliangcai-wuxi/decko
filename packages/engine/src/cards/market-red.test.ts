import type { CardInstance, JokerTrigger } from "@decko/shared";
import { describe, expect, it } from "vitest";
import type { HookModifierResult } from "../hooks/pipeline.js";
import type { CardHookContext, EngineState, SeededRng } from "../index.js";
import { MARKET_RED_CARDS } from "./market-red.js";

const TRIGGERS: readonly JokerTrigger[] = ["DEAL", "RAISE", "CALL", "BURN", "FOLD", "BUY"];

const stubRng: SeededRng = {
  next: () => 0.5,
  nextInt: (maxExclusive) => (maxExclusive > 0 ? Math.floor(maxExclusive / 2) : 0),
};

type RedMarketCard = (typeof MARKET_RED_CARDS)[number];

function createMarketCard(entry: RedMarketCard): CardInstance {
  return {
    instanceId: `market-test:${entry.defId}`,
    defId: entry.defId,
    rank: entry.rank,
    suit: entry.suit,
    kind: "market",
    title: entry.title,
    effectText: entry.effectText,
    cost: entry.cost,
  };
}

function createState(hand: CardInstance[]): EngineState {
  return {
    roomId: "room-red",
    hostPlayerId: "p1",
    seed: 1,
    round: 1,
    maxRounds: 12,
    phase: "BETTING",
    pot: 0,
    currentBlind: 2,
    highestBet: 0,
    activePlayerId: "p1",
    dealerSeatIndex: 0,
    players: [
      {
        playerId: "p1",
        displayName: "Velvet Tester",
        seatIndex: 0,
        isBot: false,
        chips: 20,
        currentBet: 0,
        folded: false,
        burnedThisRound: false,
        hasLoan: false,
        connected: true,
        deck: [],
        hand,
        discard: [],
        jokers: [],
      },
    ],
    marketDeck: [],
    marketRow: [],
    jokerRow: [],
  };
}

function createContext(trigger: JokerTrigger, hand: CardInstance[]): CardHookContext {
  return {
    state: createState(hand),
    actorId: "p1",
    trigger,
    rng: stubRng,
    emit: (event) => {
      void event;
    },
  };
}

function positiveNumericModifierCount(modifiers: HookModifierResult): number {
  return Object.values(modifiers).filter((value) => typeof value === "number" && value > 0).length;
}

describe("red velvet market cards", () => {
  it("contains exactly 26 cards with every hearts and diamonds rank from 2 to 14", () => {
    expect(MARKET_RED_CARDS).toHaveLength(26);
    for (const suit of ["hearts", "diamonds"] as const) {
      const ranks = MARKET_RED_CARDS.filter((card) => card.suit === suit)
        .map((card) => card.rank)
        .sort((left, right) => left - right);
      expect(ranks).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    }
    expect(new Set(MARKET_RED_CARDS.map((card) => card.defId)).size).toBe(26);
    expect(new Set(MARKET_RED_CARDS.map((card) => `${card.suit}-${card.rank}`)).size).toBe(26);
  });

  it("preserves the existing red market defIds in their original slots", () => {
    const existingRedCards = [
      { defId: "market-crimson-double", suit: "hearts", rank: 13 },
      { defId: "market-gilded-jack", suit: "diamonds", rank: 11 },
      { defId: "market-heart-mirror", suit: "hearts", rank: 10 },
    ] as const;

    for (const expected of existingRedCards) {
      const card = MARKET_RED_CARDS.find((candidate) => candidate.defId === expected.defId);
      expect(card?.suit).toBe(expected.suit);
      expect(card?.rank).toBe(expected.rank);
    }
  });

  it("gives every card readable metadata, a reasonable cost, and a declared hook", () => {
    for (const card of MARKET_RED_CARDS) {
      expect(card.title.length).toBeGreaterThan(0);
      expect(card.effectText.length).toBeGreaterThan(0);
      expect(card.cost).toBeGreaterThanOrEqual(5);
      expect(card.cost).toBeLessThanOrEqual(14);

      const hook = card.hook;
      expect(hook).toBeDefined();
      if (hook === undefined) continue;
      expect(hook.defId).toBe(card.defId);
      expect(hook.triggers.length).toBeGreaterThan(0);
      for (const trigger of hook.triggers) {
        expect(TRIGGERS).toContain(trigger);
      }
    }
  });

  it("applies every card hook for each declared trigger without throwing", () => {
    for (const card of MARKET_RED_CARDS) {
      const hook = card.hook;
      if (hook === undefined) continue;

      for (const trigger of hook.triggers) {
        const context = createContext(trigger, [createMarketCard(card)]);
        expect(() => hook.apply(context)).not.toThrow();

        const modifiers =
          (context as CardHookContext & { modifiers?: HookModifierResult }).modifiers ?? {};
        expect(positiveNumericModifierCount(modifiers)).toBeGreaterThan(0);
      }
    }
  });
});
