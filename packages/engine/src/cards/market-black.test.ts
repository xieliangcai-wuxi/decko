import type { JokerTrigger } from "@decko/shared";
import { describe, expect, it } from "vitest";
import type { CardHookContext, EngineState, SeededRng } from "../index";
import { MARKET_BLACK_CARDS } from "./market-black";

const TRIGGERS: readonly JokerTrigger[] = ["DEAL", "RAISE", "CALL", "BURN", "FOLD", "BUY"];

const stubRng: SeededRng = {
  next: () => 0.5,
  nextInt: (maxExclusive) => Math.floor(maxExclusive / 2),
};

function createHookContext(): CardHookContext {
  const state: EngineState = {
    roomId: "black-market-test",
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
        displayName: "Tester",
        seatIndex: 0,
        isBot: false,
        chips: 100,
        currentBet: 0,
        folded: false,
        burnedThisRound: false,
        hasLoan: false,
        connected: true,
        deck: [],
        hand: [
          {
            instanceId: "test-spade-four",
            defId: "test-spade-four",
            rank: 4,
            suit: "spades",
            kind: "starting",
          },
          {
            instanceId: "test-spade-nine",
            defId: "test-spade-nine",
            rank: 9,
            suit: "spades",
            kind: "starting",
          },
          {
            instanceId: "test-club-four",
            defId: "test-club-four",
            rank: 4,
            suit: "clubs",
            kind: "starting",
          },
          {
            instanceId: "test-club-seven",
            defId: "test-club-seven",
            rank: 7,
            suit: "clubs",
            kind: "starting",
          },
          {
            instanceId: "test-club-jack",
            defId: "test-club-jack",
            rank: 11,
            suit: "clubs",
            kind: "starting",
          },
        ],
        discard: [],
        jokers: [],
      },
    ],
    marketDeck: [],
    marketRow: [],
    jokerRow: [],
  };

  return {
    state,
    actorId: "p1",
    trigger: "DEAL",
    rng: stubRng,
    emit: () => undefined,
  };
}

describe("black-suit market card catalog", () => {
  it("contains exactly 26 cards", () => {
    expect(MARKET_BLACK_CARDS).toHaveLength(26);
  });

  it("covers spades and clubs from 2 through ace without duplicate slots", () => {
    for (const suit of ["spades", "clubs"] as const) {
      const ranks = MARKET_BLACK_CARDS.filter((card) => card.suit === suit)
        .map((card) => card.rank)
        .sort((left, right) => left - right);
      expect(ranks).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    }
    expect(
      MARKET_BLACK_CARDS.every((card) => card.suit === "spades" || card.suit === "clubs"),
    ).toBe(true);
  });

  it("keeps all defIds unique and preserves the existing black market ids", () => {
    const defIds = MARKET_BLACK_CARDS.map((card) => card.defId);
    expect(new Set(defIds).size).toBe(MARKET_BLACK_CARDS.length);
    expect(defIds).toEqual(
      expect.arrayContaining([
        "market-spade-contract",
        "market-emerald-queen",
        "market-shadow-nine",
      ]),
    );
  });

  it("provides five-to-fourteen costs and clear display metadata for every card", () => {
    for (const card of MARKET_BLACK_CARDS) {
      expect(card.title.trim().length).toBeGreaterThan(0);
      expect(card.effectText.trim().length).toBeGreaterThan(0);
      expect(card.cost).toBeGreaterThanOrEqual(5);
      expect(card.cost).toBeLessThanOrEqual(14);
    }
  });

  it("attaches executable hooks to all cards without throwing", () => {
    for (const card of MARKET_BLACK_CARDS) {
      const hook = card.hook;
      expect(hook).toBeDefined();
      if (hook === undefined) {
        continue;
      }
      expect(hook.defId).toBe(card.defId);
      expect(hook.triggers.length).toBeGreaterThan(0);
      for (const trigger of hook.triggers) {
        expect(TRIGGERS).toContain(trigger);
      }
      expect(typeof hook.apply).toBe("function");
      const context = createHookContext();
      expect(() => hook.apply(context)).not.toThrow();
    }
  });
});
