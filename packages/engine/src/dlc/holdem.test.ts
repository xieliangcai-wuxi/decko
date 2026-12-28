import type { CardInstance } from "@decko/shared";
import { describe, expect, it } from "vitest";
import { createStartingDeck } from "../cards/catalog";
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

function combinations<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  const [first, ...rest] = items;
  if (first === undefined) return [];
  return [
    ...combinations(rest, size - 1).map((combination) => [first, ...combination]),
    ...combinations(rest, size),
  ];
}

describe("holdem DLC", () => {
  it("disables the Holdem DLC in the default room config", () => {
    expect(DEFAULT_ROOM_CONFIG).toEqual({ holdemDlc: false });
  });

  it("creates the original fourteen-card 2-to-8 starting deck with the same suit spread", () => {
    const deck = createHoldemStartingDeck("player-1");
    const originalDeck = createStartingDeck("player-1");

    expect(deck).toHaveLength(14);
    expect(deck).toEqual(originalDeck);
    expect(deck.every((card) => card.kind === "starting")).toBe(true);
    expect(new Set(deck.map((card) => card.instanceId)).size).toBe(14);
    expect(countBy(deck, (card) => String(card.rank))).toEqual({
      "2": 2,
      "3": 2,
      "4": 2,
      "5": 2,
      "6": 2,
      "7": 2,
      "8": 2,
    });
    expect(countBy(deck, (card) => card.suit)).toEqual({
      hearts: 4,
      diamonds: 4,
      spades: 3,
      clubs: 3,
    });
    expect(deck.some((card) => card.rank < 2 || card.rank > 8)).toBe(false);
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

  it("evaluates four hole cards with a two-card flop as best five of six", () => {
    const hand = [
      makeCard("hole-4-hearts", 4, "hearts"),
      makeCard("hole-5-hearts", 5, "hearts"),
      makeCard("hole-6-hearts", 6, "hearts"),
      makeCard("hole-7-hearts", 7, "hearts"),
    ];
    const flop = [
      makeCard("community:r1:hearts:8", 8, "hearts"),
      makeCard("community:r1:clubs:2", 2, "clubs"),
    ];

    expect(hand).toHaveLength(4);
    expect(flop).toHaveLength(2);
    const evaluation = evaluateHandWithCommunity(hand, flop);
    expect(evaluation.categoryName).toBe("Straight Flush");
    expect(evaluation).toEqual(evaluateHand([...hand, ...flop]));
  });

  it("finds the best category with four hole cards and three community cards", () => {
    const hand = [
      makeCard("hole-10-hearts", 10, "hearts"),
      makeCard("hole-10-diamonds", 10, "diamonds"),
      makeCard("hole-2-clubs", 2, "clubs"),
      makeCard("hole-3-clubs", 3, "clubs"),
    ];
    const flop = [
      makeCard("community:r1:hearts:9", 9, "hearts"),
      makeCard("community:r1:clubs:9", 9, "clubs"),
    ];
    const river = [...flop, makeCard("community:r1:spades:10", 10, "spades")];

    expect(hand).toHaveLength(4);
    expect(flop).toHaveLength(2);
    expect(river).toHaveLength(3);
    expect(evaluateHandWithCommunity(hand, []).categoryName).toBe("One Pair");
    expect(evaluateHandWithCommunity(hand, flop).categoryName).toBe("Two Pair");
    expect(evaluateHandWithCommunity(hand, river).categoryName).toBe("Full House");
    expect(evaluateHandWithCommunity(hand, river)).toEqual(evaluateHand([...hand, ...river]));

    const holeIds = new Set(hand.map((card) => card.instanceId));
    const fiveCardCombinations = combinations([...hand, ...river], 5);
    expect(fiveCardCombinations).toHaveLength(21);
    for (const combination of fiveCardCombinations) {
      const holeCount = combination.filter((card) => holeIds.has(card.instanceId)).length;
      expect(holeCount).toBeGreaterThanOrEqual(2);
    }
  });
});
