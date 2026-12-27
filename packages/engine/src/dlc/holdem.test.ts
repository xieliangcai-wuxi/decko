import type { CardInstance } from "@decko/shared";
import { describe, expect, it } from "vitest";
import { evaluateHand } from "../eval/evaluator";
import { createSeededRng } from "../rng/prng";
import {
  DEFAULT_ROOM_CONFIG,
  createCommunityDeck,
  createHoldemStartingDeck,
  evaluateHandWithCommunity,
} from "./holdem";

const STANDARD_SUITS = ["spades", "hearts", "diamonds", "clubs"] as const;
const COMMUNITY_RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function makeCard(
  instanceId: string,
  rank: CardInstance["rank"],
  suit: CardInstance["suit"],
): CardInstance {
  return {
    instanceId,
    defId: `test-${instanceId}`,
    rank,
    suit,
    kind: "starting",
  };
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const label = key(item);
    counts[label] = (counts[label] ?? 0) + 1;
  }
  return counts;
}

describe("holdem DLC", () => {
  it("disables the Holdem DLC in the default room config", () => {
    expect(DEFAULT_ROOM_CONFIG).toEqual({ holdemDlc: false });
  });

  it("creates ten starting cards with paired ranks and a 3/3/2/2 suit spread", () => {
    const deck = createHoldemStartingDeck("player-1");

    expect(deck).toHaveLength(10);
    expect(deck.every((card) => card.kind === "starting")).toBe(true);
    expect(new Set(deck.map((card) => card.instanceId)).size).toBe(10);
    expect(countBy(deck, (card) => String(card.rank))).toEqual({
      "2": 2,
      "3": 2,
      "4": 2,
      "5": 2,
      "6": 2,
    });
    expect(countBy(deck, (card) => card.suit)).toEqual({
      hearts: 3,
      diamonds: 3,
      spades: 2,
      clubs: 2,
    });
    expect(deck.some((card) => card.rank < 2 || card.rank > 6)).toBe(false);
    expect(deck.some((card) => card.suit === "wild")).toBe(false);
  });

  it("keeps starting card instance IDs unique across players and calls", () => {
    const firstPlayer = createHoldemStartingDeck("player-1");
    const secondPlayer = createHoldemStartingDeck("player-2");

    expect(firstPlayer.map((card) => card.instanceId)).toEqual(
      createHoldemStartingDeck("player-1").map((card) => card.instanceId),
    );
    const allIds = [...firstPlayer, ...secondPlayer].map((card) => card.instanceId);
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it("builds a 36-card community deck containing only ranks 2 through 10", () => {
    const round = 4;
    const deck = createCommunityDeck(createSeededRng(42), round);

    expect(deck).toHaveLength(36);
    expect(deck.every((card) => card.kind === "starting")).toBe(true);
    expect(new Set(deck.map((card) => card.instanceId)).size).toBe(36);
    expect(deck.some((card) => card.rank < 2 || card.rank > 10)).toBe(false);
    expect(countBy(deck, (card) => String(card.rank))).toEqual({
      "2": 4,
      "3": 4,
      "4": 4,
      "5": 4,
      "6": 4,
      "7": 4,
      "8": 4,
      "9": 4,
      "10": 4,
    });
    expect(countBy(deck, (card) => card.suit)).toEqual({
      hearts: 9,
      diamonds: 9,
      spades: 9,
      clubs: 9,
    });

    const expectedIds = STANDARD_SUITS.flatMap((suit) =>
      COMMUNITY_RANKS.map((rank) => `community:r${round}:${suit}:${rank}`),
    );
    for (const card of deck) {
      expect(card.instanceId).toBe(`community:r${round}:${card.suit}:${card.rank}`);
    }
    expect(deck.map((card) => card.instanceId).sort()).toEqual(expectedIds.sort());
  });

  it("shuffles the community deck with seeded RNG Fisher-Yates draws", () => {
    const maxExclusives: number[] = [];
    const rng = {
      next: () => 0,
      nextInt(maxExclusive: number): number {
        maxExclusives.push(maxExclusive);
        return 0;
      },
    };
    const deck = createCommunityDeck(rng, 1);

    expect(deck).toHaveLength(36);
    expect(maxExclusives).toEqual(Array.from({ length: 35 }, (_, index) => 36 - index));

    const first = createCommunityDeck(createSeededRng(99), 2).map((card) => card.instanceId);
    const second = createCommunityDeck(createSeededRng(99), 2).map((card) => card.instanceId);
    const other = createCommunityDeck(createSeededRng(100), 2).map((card) => card.instanceId);
    expect(first).toEqual(second);
    expect(first).not.toEqual(other);
  });

  it("evaluates Holdem starting cards together with community cards", () => {
    const startingDeck = createHoldemStartingDeck("player-1");
    const hand = startingDeck.filter(
      (card) =>
        (card.rank === 4 && card.suit === "hearts") || (card.rank === 3 && card.suit === "spades"),
    );
    const community = [
      makeCard("community:r1:clubs:2", 2, "clubs"),
      makeCard("community:r1:spades:5", 5, "spades"),
      makeCard("community:r1:diamonds:6", 6, "diamonds"),
    ];

    expect(hand).toHaveLength(2);
    const evaluation = evaluateHandWithCommunity(hand, community);
    expect(evaluation.categoryName).toBe("Straight");
    expect(evaluation).toEqual(evaluateHand([...hand, ...community]));
  });

  it("finds the best category as community cards are added", () => {
    const hand = [
      makeCard("hole-2-hearts", 2, "hearts"),
      makeCard("hole-2-diamonds", 2, "diamonds"),
    ];
    const flop = [
      makeCard("community:r1:hearts:9", 9, "hearts"),
      makeCard("community:r1:clubs:9", 9, "clubs"),
      makeCard("community:r1:spades:10", 10, "spades"),
    ];
    const river = [
      ...flop,
      makeCard("community:r1:clubs:2", 2, "clubs"),
      makeCard("community:r1:diamonds:10", 10, "diamonds"),
    ];

    expect(evaluateHandWithCommunity(hand, []).categoryName).toBe("One Pair");
    expect(evaluateHandWithCommunity(hand, flop).categoryName).toBe("Two Pair");
    expect(evaluateHandWithCommunity(hand, river).categoryName).toBe("Full House");
  });
});
