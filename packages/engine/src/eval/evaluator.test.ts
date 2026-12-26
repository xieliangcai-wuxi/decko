import type { CardInstance, Rank, Suit } from "@decko/shared";
import { describe, expect, it } from "vitest";
import { HandCategory, compareHands, evaluateHand } from "./evaluator";

let nextCardId = 0;

type CardOverrides = Partial<Pick<CardInstance, "defId" | "kind">>;

function card(rank: Rank | 0, suit: Suit, overrides: CardOverrides = {}): CardInstance {
  nextCardId += 1;
  return {
    instanceId: `test-card-${nextCardId}`,
    defId: overrides.defId ?? "test-card",
    rank,
    suit,
    kind: overrides.kind ?? "starting",
  };
}

function wildCard(): CardInstance {
  nextCardId += 1;
  return {
    instanceId: `test-wild-${nextCardId}`,
    defId: "test-wild",
    rank: 0,
    suit: "wild",
    kind: "wildcard",
  };
}

const CATEGORY_CASES: ReadonlyArray<{
  name: string;
  cards: CardInstance[];
  category: HandCategory;
  categoryName: string;
  tiebreakers: number[];
}> = [
  {
    name: "high card",
    cards: [
      card(14, "spades"),
      card(13, "diamonds"),
      card(9, "clubs"),
      card(5, "hearts"),
      card(3, "spades"),
    ],
    category: HandCategory.HIGH_CARD,
    categoryName: "High Card",
    tiebreakers: [14, 13, 9, 5, 3],
  },
  {
    name: "one pair",
    cards: [
      card(14, "spades"),
      card(14, "hearts"),
      card(13, "diamonds"),
      card(9, "clubs"),
      card(3, "spades"),
    ],
    category: HandCategory.ONE_PAIR,
    categoryName: "One Pair",
    tiebreakers: [14, 13, 9, 3],
  },
  {
    name: "two pair",
    cards: [
      card(13, "spades"),
      card(13, "hearts"),
      card(4, "diamonds"),
      card(4, "clubs"),
      card(14, "spades"),
    ],
    category: HandCategory.TWO_PAIR,
    categoryName: "Two Pair",
    tiebreakers: [13, 4, 14],
  },
  {
    name: "three of a kind",
    cards: [
      card(12, "spades"),
      card(12, "hearts"),
      card(12, "diamonds"),
      card(14, "clubs"),
      card(3, "spades"),
    ],
    category: HandCategory.THREE_OF_A_KIND,
    categoryName: "Three of a Kind",
    tiebreakers: [12, 14, 3],
  },
  {
    name: "straight",
    cards: [
      card(9, "spades"),
      card(10, "hearts"),
      card(11, "diamonds"),
      card(12, "clubs"),
      card(13, "spades"),
    ],
    category: HandCategory.STRAIGHT,
    categoryName: "Straight",
    tiebreakers: [13],
  },
  {
    name: "flush",
    cards: [
      card(14, "hearts"),
      card(11, "hearts"),
      card(8, "hearts"),
      card(5, "hearts"),
      card(2, "hearts"),
    ],
    category: HandCategory.FLUSH,
    categoryName: "Flush",
    tiebreakers: [14, 11, 8, 5, 2],
  },
  {
    name: "full house",
    cards: [
      card(12, "spades"),
      card(12, "hearts"),
      card(12, "diamonds"),
      card(7, "clubs"),
      card(7, "diamonds"),
    ],
    category: HandCategory.FULL_HOUSE,
    categoryName: "Full House",
    tiebreakers: [12, 7],
  },
  {
    name: "four of a kind",
    cards: [
      card(8, "spades"),
      card(8, "hearts"),
      card(8, "diamonds"),
      card(8, "clubs"),
      card(14, "spades"),
    ],
    category: HandCategory.FOUR_OF_A_KIND,
    categoryName: "Four of a Kind",
    tiebreakers: [8, 14],
  },
  {
    name: "straight flush",
    cards: [
      card(5, "clubs"),
      card(6, "clubs"),
      card(7, "clubs"),
      card(8, "clubs"),
      card(9, "clubs"),
    ],
    category: HandCategory.STRAIGHT_FLUSH,
    categoryName: "Straight Flush",
    tiebreakers: [9],
  },
  {
    name: "five of a kind",
    cards: [
      card(13, "spades"),
      card(13, "hearts"),
      card(13, "diamonds"),
      card(13, "clubs"),
      wildCard(),
    ],
    category: HandCategory.FIVE_OF_A_KIND,
    categoryName: "Five of a Kind",
    tiebreakers: [13],
  },
];

describe("evaluateHand", () => {
  it.each(CATEGORY_CASES)("classifies $name", ({ cards, category, categoryName, tiebreakers }) => {
    const result = evaluateHand(cards);
    expect(result.category).toBe(category);
    expect(result.categoryName).toBe(categoryName);
    expect(result.tiebreakers).toEqual(tiebreakers);
  });

  it("orders all ten category scores from high card to five of a kind", () => {
    const scores = CATEGORY_CASES.map(({ cards }) => evaluateHand(cards).score);
    expect(scores).toEqual([...scores].sort((left, right) => left - right));
    expect(new Set(scores).size).toBe(10);
  });

  it("treats A-2-3-4-5 as a five-high straight", () => {
    const wheel = evaluateHand([
      card(14, "spades"),
      card(2, "hearts"),
      card(3, "diamonds"),
      card(4, "clubs"),
      card(5, "spades"),
    ]);
    const sixHigh = evaluateHand([
      card(6, "spades"),
      card(2, "hearts"),
      card(3, "diamonds"),
      card(4, "clubs"),
      card(5, "spades"),
    ]);
    const wheelFlush = evaluateHand([
      card(14, "hearts"),
      card(2, "hearts"),
      card(3, "hearts"),
      card(4, "hearts"),
      card(5, "hearts"),
    ]);

    expect(wheel.category).toBe(HandCategory.STRAIGHT);
    expect(wheel.tiebreakers).toEqual([5]);
    expect(compareHands(wheel, sixHigh)).toBeLessThan(0);
    expect(wheelFlush.category).toBe(HandCategory.STRAIGHT_FLUSH);
    expect(wheelFlush.tiebreakers).toEqual([5]);
  });

  it("evaluates hands with fewer than five cards", () => {
    const highCard = evaluateHand([card(14, "spades")]);
    expect(highCard.category).toBe(HandCategory.HIGH_CARD);
    expect(highCard.tiebreakers).toEqual([14]);

    const pair = evaluateHand([card(9, "hearts"), card(9, "spades")]);
    expect(pair.category).toBe(HandCategory.ONE_PAIR);
    expect(pair.tiebreakers).toEqual([9]);

    const twoPair = evaluateHand([
      card(14, "spades"),
      card(14, "hearts"),
      card(13, "clubs"),
      card(13, "diamonds"),
    ]);
    expect(twoPair.category).toBe(HandCategory.TWO_PAIR);
    expect(twoPair.tiebreakers).toEqual([14, 13]);

    const trips = evaluateHand([card(7, "clubs"), card(7, "hearts"), card(7, "spades")]);
    expect(trips.category).toBe(HandCategory.THREE_OF_A_KIND);
    expect(trips.tiebreakers).toEqual([7]);

    const quads = evaluateHand([
      card(4, "clubs"),
      card(4, "hearts"),
      card(4, "spades"),
      card(4, "diamonds"),
    ]);
    expect(quads.category).toBe(HandCategory.FOUR_OF_A_KIND);
    expect(quads.tiebreakers).toEqual([4]);
  });

  it("selects the best five cards from hands with six or seven cards", () => {
    const sevenCardFullHouse = evaluateHand([
      card(14, "spades"),
      card(14, "hearts"),
      card(14, "diamonds"),
      card(13, "clubs"),
      card(13, "diamonds"),
      card(2, "spades"),
      card(2, "hearts"),
    ]);
    expect(sevenCardFullHouse.category).toBe(HandCategory.FULL_HOUSE);
    expect(sevenCardFullHouse.tiebreakers).toEqual([14, 13]);

    const sixCardFullHouse = evaluateHand([
      card(14, "spades"),
      card(14, "hearts"),
      card(14, "diamonds"),
      card(13, "clubs"),
      card(13, "diamonds"),
      card(13, "hearts"),
    ]);
    expect(sixCardFullHouse.category).toBe(HandCategory.FULL_HOUSE);
    expect(sixCardFullHouse.tiebreakers).toEqual([14, 13]);

    const flushOverStraight = evaluateHand([
      card(14, "hearts"),
      card(13, "hearts"),
      card(12, "hearts"),
      card(11, "hearts"),
      card(9, "hearts"),
      card(10, "clubs"),
      card(2, "diamonds"),
    ]);
    expect(flushOverStraight.category).toBe(HandCategory.FLUSH);
    expect(flushOverStraight.tiebreakers).toEqual([14, 13, 12, 11, 9]);
  });

  it("upgrades four of a kind with a wildcard to five of a kind", () => {
    const result = evaluateHand([
      card(13, "spades"),
      card(13, "hearts"),
      card(13, "diamonds"),
      card(13, "clubs"),
      wildCard(),
    ]);

    expect(result.category).toBe(HandCategory.FIVE_OF_A_KIND);
    expect(result.categoryName).toBe("Five of a Kind");
    expect(result.tiebreakers).toEqual([13]);
  });

  it("uses two wildcards to reach five of a kind", () => {
    const result = evaluateHand([
      card(10, "spades"),
      card(10, "hearts"),
      card(10, "diamonds"),
      wildCard(),
      wildCard(),
    ]);

    expect(result.category).toBe(HandCategory.FIVE_OF_A_KIND);
    expect(result.tiebreakers).toEqual([10]);
  });

  it("uses two wildcards for the best possible straight flush", () => {
    const result = evaluateHand([
      card(14, "spades"),
      card(13, "spades"),
      card(12, "spades"),
      card(2, "hearts"),
      card(2, "diamonds"),
      wildCard(),
      wildCard(),
    ]);

    expect(result.category).toBe(HandCategory.STRAIGHT_FLUSH);
    expect(result.tiebreakers).toEqual([14]);
  });

  it("completes a straight flush with a single wildcard", () => {
    const result = evaluateHand([
      card(7, "clubs"),
      card(8, "clubs"),
      card(9, "clubs"),
      card(10, "clubs"),
      wildCard(),
    ]);

    expect(result.category).toBe(HandCategory.STRAIGHT_FLUSH);
    expect(result.tiebreakers).toEqual([11]);
  });

  it("uses a wildcard to complete A-2-3-4-5", () => {
    const result = evaluateHand([
      card(14, "spades"),
      card(2, "hearts"),
      card(3, "diamonds"),
      card(4, "clubs"),
      wildCard(),
    ]);

    expect(result.category).toBe(HandCategory.STRAIGHT);
    expect(result.tiebreakers).toEqual([5]);
  });

  it("recognizes wildcards by both suit and kind markers", () => {
    const bySuit = evaluateHand([
      card(13, "spades"),
      card(13, "hearts"),
      card(13, "diamonds"),
      card(13, "clubs"),
      card(0, "wild", { kind: "market" }),
    ]);
    const byKind = evaluateHand([
      card(12, "spades"),
      card(12, "hearts"),
      card(12, "diamonds"),
      card(12, "clubs"),
      card(2, "spades", { kind: "wildcard" }),
    ]);

    expect(bySuit.category).toBe(HandCategory.FIVE_OF_A_KIND);
    expect(bySuit.tiebreakers).toEqual([13]);
    expect(byKind.category).toBe(HandCategory.FIVE_OF_A_KIND);
    expect(byKind.tiebreakers).toEqual([12]);
  });

  it("takes the better of hearts and diamonds for market-crimson-double", () => {
    const heartRoyal = evaluateHand([
      card(14, "spades", { defId: "market-crimson-double" }),
      card(13, "hearts"),
      card(12, "hearts"),
      card(11, "hearts"),
      card(10, "hearts"),
    ]);
    const diamondRoyal = evaluateHand([
      card(14, "spades", { defId: "market-crimson-double" }),
      card(13, "diamonds"),
      card(12, "diamonds"),
      card(11, "diamonds"),
      card(10, "diamonds"),
    ]);
    const ordinaryCard = evaluateHand([
      card(14, "spades"),
      card(13, "hearts"),
      card(12, "hearts"),
      card(11, "hearts"),
      card(10, "hearts"),
    ]);

    expect(heartRoyal.category).toBe(HandCategory.STRAIGHT_FLUSH);
    expect(heartRoyal.tiebreakers).toEqual([14]);
    expect(diamondRoyal.category).toBe(HandCategory.STRAIGHT_FLUSH);
    expect(diamondRoyal.tiebreakers).toEqual([14]);
    expect(ordinaryCard.category).toBe(HandCategory.STRAIGHT);
    expect(compareHands(heartRoyal, ordinaryCard)).toBeGreaterThan(0);
  });

  it("rejects empty hands and hands with more than seven cards", () => {
    expect(() => evaluateHand([])).toThrow(RangeError);
    const eightCards = Array.from({ length: 8 }, () => card(2, "spades"));
    expect(() => evaluateHand(eightCards)).toThrow(RangeError);
  });
});

describe("compareHands", () => {
  it("orders categories, pairs, two-pair blockers, and kickers", () => {
    const flush = evaluateHand([
      card(14, "hearts"),
      card(13, "hearts"),
      card(12, "hearts"),
      card(11, "hearts"),
      card(9, "hearts"),
    ]);
    const straight = evaluateHand([
      card(14, "spades"),
      card(13, "hearts"),
      card(12, "diamonds"),
      card(11, "clubs"),
      card(10, "spades"),
    ]);
    expect(compareHands(flush, straight)).toBe(1);
    expect(compareHands(straight, flush)).toBe(-1);

    const acePair = evaluateHand([
      card(14, "spades"),
      card(14, "hearts"),
      card(13, "diamonds"),
      card(5, "clubs"),
      card(2, "spades"),
    ]);
    const kingPair = evaluateHand([
      card(13, "spades"),
      card(13, "hearts"),
      card(14, "diamonds"),
      card(5, "clubs"),
      card(2, "spades"),
    ]);
    expect(compareHands(acePair, kingPair)).toBe(1);

    const aceKicker = evaluateHand([
      card(12, "spades"),
      card(12, "hearts"),
      card(14, "diamonds"),
      card(5, "clubs"),
      card(2, "spades"),
    ]);
    const kingKicker = evaluateHand([
      card(12, "spades"),
      card(12, "hearts"),
      card(13, "diamonds"),
      card(5, "clubs"),
      card(2, "spades"),
    ]);
    expect(compareHands(aceKicker, kingKicker)).toBe(1);

    const kingsAndTwos = evaluateHand([
      card(14, "spades"),
      card(14, "hearts"),
      card(13, "clubs"),
      card(13, "diamonds"),
      card(2, "spades"),
    ]);
    const queensAndJacks = evaluateHand([
      card(14, "spades"),
      card(14, "hearts"),
      card(12, "clubs"),
      card(12, "diamonds"),
      card(11, "spades"),
    ]);
    expect(compareHands(kingsAndTwos, queensAndJacks)).toBe(1);

    const kingsFull = evaluateHand([
      card(13, "spades"),
      card(13, "hearts"),
      card(13, "diamonds"),
      card(2, "clubs"),
      card(2, "diamonds"),
    ]);
    const queensFull = evaluateHand([
      card(12, "spades"),
      card(12, "hearts"),
      card(12, "diamonds"),
      card(14, "clubs"),
      card(14, "diamonds"),
    ]);
    expect(compareHands(kingsFull, queensFull)).toBe(1);

    const highCard = evaluateHand([
      card(14, "spades"),
      card(13, "diamonds"),
      card(12, "clubs"),
      card(11, "hearts"),
      card(9, "spades"),
    ]);
    const lowerHighCard = evaluateHand([
      card(14, "hearts"),
      card(13, "clubs"),
      card(12, "diamonds"),
      card(11, "spades"),
      card(8, "hearts"),
    ]);
    expect(compareHands(highCard, lowerHighCard)).toBe(1);
  });

  it("returns zero and equal scores for tied hands", () => {
    const spadeFlush = evaluateHand([
      card(14, "spades"),
      card(13, "spades"),
      card(12, "spades"),
      card(11, "spades"),
      card(9, "spades"),
    ]);
    const heartFlush = evaluateHand([
      card(14, "hearts"),
      card(13, "hearts"),
      card(12, "hearts"),
      card(11, "hearts"),
      card(9, "hearts"),
    ]);

    expect(compareHands(spadeFlush, heartFlush)).toBe(0);
    expect(compareHands(heartFlush, spadeFlush)).toBe(0);
    expect(spadeFlush.score).toBe(heartFlush.score);
    expect(spadeFlush.tiebreakers).toEqual(heartFlush.tiebreakers);
  });
});
