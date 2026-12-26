import type { CardInstance } from "@decko/shared";

export enum HandCategory {
  HIGH_CARD = 0,
  ONE_PAIR = 1,
  TWO_PAIR = 2,
  THREE_OF_A_KIND = 3,
  STRAIGHT = 4,
  FLUSH = 5,
  FULL_HOUSE = 6,
  FOUR_OF_A_KIND = 7,
  STRAIGHT_FLUSH = 8,
  FIVE_OF_A_KIND = 9,
}

export interface HandEvaluation {
  category: HandCategory;
  categoryName: string;
  tiebreakers: number[];
  score: number;
}

const CATEGORY_NAMES: Record<HandCategory, string> = {
  [HandCategory.HIGH_CARD]: "High Card",
  [HandCategory.ONE_PAIR]: "One Pair",
  [HandCategory.TWO_PAIR]: "Two Pair",
  [HandCategory.THREE_OF_A_KIND]: "Three of a Kind",
  [HandCategory.STRAIGHT]: "Straight",
  [HandCategory.FLUSH]: "Flush",
  [HandCategory.FULL_HOUSE]: "Full House",
  [HandCategory.FOUR_OF_A_KIND]: "Four of a Kind",
  [HandCategory.STRAIGHT_FLUSH]: "Straight Flush",
  [HandCategory.FIVE_OF_A_KIND]: "Five of a Kind",
};

const STANDARD_SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
type StandardSuit = (typeof STANDARD_SUITS)[number];

interface FixedCard {
  rank: number;
  suit: StandardSuit;
}

interface RankGroup {
  rank: number;
  count: number;
}

const WILD_CARD_OPTIONS: readonly FixedCard[] = STANDARD_SUITS.flatMap((suit) => {
  const options: FixedCard[] = [];
  for (let rank = 2; rank <= 14; rank += 1) {
    options.push({ rank, suit });
  }
  return options;
});

const TIEBREAKER_SLOTS = 5;
const SCORE_BASE = 15;
const CATEGORY_SCORE_MULTIPLIER = SCORE_BASE ** TIEBREAKER_SLOTS;

function makeEvaluation(category: HandCategory, tiebreakers: readonly number[]): HandEvaluation {
  let tieScore = 0;
  for (let index = 0; index < TIEBREAKER_SLOTS; index += 1) {
    tieScore = tieScore * SCORE_BASE + (tiebreakers[index] ?? 0);
  }

  return {
    category,
    categoryName: CATEGORY_NAMES[category],
    tiebreakers: [...tiebreakers],
    score: category * CATEGORY_SCORE_MULTIPLIER + tieScore,
  };
}

export function compareHands(left: HandEvaluation, right: HandEvaluation): number {
  if (left.category !== right.category) {
    return left.category < right.category ? -1 : 1;
  }

  const length = Math.max(left.tiebreakers.length, right.tiebreakers.length);
  for (let index = 0; index < length; index += 1) {
    const leftValue = left.tiebreakers[index] ?? 0;
    const rightValue = right.tiebreakers[index] ?? 0;
    if (leftValue !== rightValue) {
      return leftValue < rightValue ? -1 : 1;
    }
  }

  return 0;
}

function findStraightHigh(rankCounts: readonly number[]): number | null {
  for (let high = 14; high >= 6; high -= 1) {
    let complete = true;
    for (let offset = 0; offset < 5; offset += 1) {
      if (rankCounts[high - offset] !== 1) {
        complete = false;
        break;
      }
    }
    if (complete) {
      return high;
    }
  }

  if ([14, 2, 3, 4, 5].every((rank) => rankCounts[rank] === 1)) {
    return 5;
  }
  return null;
}

function evaluateFixedCards(cards: readonly FixedCard[]): HandEvaluation {
  const rankCounts = new Array<number>(15).fill(0);
  const suitCounts: Record<StandardSuit, number> = {
    clubs: 0,
    diamonds: 0,
    hearts: 0,
    spades: 0,
  };

  for (const card of cards) {
    rankCounts[card.rank] = (rankCounts[card.rank] ?? 0) + 1;
    suitCounts[card.suit] += 1;
  }

  const groups: RankGroup[] = [];
  for (let rank = 14; rank >= 2; rank -= 1) {
    const count = rankCounts[rank] ?? 0;
    if (count > 0) {
      groups.push({ rank, count });
    }
  }
  groups.sort((left, right) => right.count - left.count || right.rank - left.rank);

  const firstGroup = groups[0];
  if (firstGroup === undefined) {
    return makeEvaluation(HandCategory.HIGH_CARD, []);
  }
  const secondGroup = groups[1];
  const isFlush = cards.length === 5 && STANDARD_SUITS.some((suit) => suitCounts[suit] === 5);
  const straightHigh = cards.length === 5 ? findStraightHigh(rankCounts) : null;

  if (firstGroup.count === 5) {
    return makeEvaluation(HandCategory.FIVE_OF_A_KIND, [firstGroup.rank]);
  }
  if (isFlush && straightHigh !== null) {
    return makeEvaluation(HandCategory.STRAIGHT_FLUSH, [straightHigh]);
  }
  if (firstGroup.count === 4) {
    const kicker = groups.find((group) => group.count === 1);
    return makeEvaluation(
      HandCategory.FOUR_OF_A_KIND,
      kicker === undefined ? [firstGroup.rank] : [firstGroup.rank, kicker.rank],
    );
  }
  if (firstGroup.count === 3 && secondGroup?.count === 2) {
    return makeEvaluation(HandCategory.FULL_HOUSE, [firstGroup.rank, secondGroup.rank]);
  }
  if (isFlush) {
    const ranks = cards.map((card) => card.rank).sort((left, right) => right - left);
    return makeEvaluation(HandCategory.FLUSH, ranks);
  }
  if (straightHigh !== null) {
    return makeEvaluation(HandCategory.STRAIGHT, [straightHigh]);
  }
  if (firstGroup.count === 3) {
    const kickers = groups
      .filter((group) => group.rank !== firstGroup.rank)
      .map((group) => group.rank);
    return makeEvaluation(HandCategory.THREE_OF_A_KIND, [firstGroup.rank, ...kickers]);
  }
  if (firstGroup.count === 2 && secondGroup?.count === 2) {
    const kicker = groups.find((group) => group.count === 1);
    return makeEvaluation(HandCategory.TWO_PAIR, [
      firstGroup.rank,
      secondGroup.rank,
      ...(kicker === undefined ? [] : [kicker.rank]),
    ]);
  }
  if (firstGroup.count === 2) {
    const kickers = groups
      .filter((group) => group.rank !== firstGroup.rank)
      .map((group) => group.rank);
    return makeEvaluation(HandCategory.ONE_PAIR, [firstGroup.rank, ...kickers]);
  }

  return makeEvaluation(
    HandCategory.HIGH_CARD,
    groups.map((group) => group.rank),
  );
}

function isWildCard(card: CardInstance): boolean {
  return card.suit === "wild" || card.kind === "wildcard";
}

function getCardOptions(card: CardInstance): readonly FixedCard[] {
  if (isWildCard(card)) {
    return WILD_CARD_OPTIONS;
  }

  const rank = card.rank;
  if (rank < 2 || rank > 14) {
    throw new RangeError(`Non-wild card "${card.instanceId}" must have a rank between 2 and 14.`);
  }

  const suit = card.suit;
  if (suit === "wild") {
    return WILD_CARD_OPTIONS;
  }
  if (card.defId === "market-crimson-double") {
    return [
      { rank, suit: "hearts" },
      { rank, suit: "diamonds" },
    ];
  }
  return [{ rank, suit }];
}

function combinations<T>(items: readonly T[], count: number): T[][] {
  if (count === 0) {
    return [[]];
  }
  if (count < 0 || count > items.length) {
    return [];
  }

  const result: T[][] = [];
  const current: T[] = [];

  const visit = (startIndex: number): void => {
    if (current.length === count) {
      result.push([...current]);
      return;
    }

    const needed = count - current.length;
    for (let index = startIndex; index <= items.length - needed; index += 1) {
      current.push(items[index] as T);
      visit(index + 1);
      current.pop();
    }
  };

  visit(0);
  return result;
}

function selectFiveCardGroups(cards: readonly CardInstance[]): CardInstance[][] {
  if (cards.length <= 5) {
    return [[...cards]];
  }

  const wildCards = cards.filter(isWildCard).slice(0, 5);
  const naturalCards = cards.filter((card) => !isWildCard(card));
  const naturalCount = 5 - wildCards.length;
  return combinations(naturalCards, naturalCount).map((selection) => [...wildCards, ...selection]);
}

function searchBestSubstitution(cards: readonly CardInstance[]): HandEvaluation {
  let best: HandEvaluation | undefined;
  const chosen: FixedCard[] = [];

  const visit = (index: number): void => {
    if (index === cards.length) {
      const evaluation = evaluateFixedCards(chosen);
      if (best === undefined || compareHands(evaluation, best) > 0) {
        best = evaluation;
      }
      return;
    }

    const card = cards[index];
    if (card === undefined) {
      return;
    }
    for (const option of getCardOptions(card)) {
      chosen.push(option);
      visit(index + 1);
      chosen.pop();
    }
  };

  visit(0);
  if (best === undefined) {
    throw new Error("Cannot evaluate an empty selection.");
  }
  return best;
}

export function evaluateHand(cards: readonly CardInstance[]): HandEvaluation {
  if (cards.length < 1 || cards.length > 7) {
    throw new RangeError("evaluateHand expects between 1 and 7 cards.");
  }

  let best: HandEvaluation | undefined;
  for (const selection of selectFiveCardGroups(cards)) {
    const candidate = searchBestSubstitution(selection);
    if (best === undefined || compareHands(candidate, best) > 0) {
      best = candidate;
    }
  }

  if (best === undefined) {
    throw new Error("Cannot evaluate an empty hand.");
  }
  return best;
}
