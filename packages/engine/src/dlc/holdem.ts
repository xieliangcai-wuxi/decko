import type { CardInstance, Rank, RoomConfig } from "@decko/shared";
import type { HandEvaluation } from "../eval/evaluator.js";
import { evaluateHand } from "../eval/evaluator.js";
import type { SeededRng } from "../index";
import { shuffleWithRng } from "../rng/prng.js";

export const DEFAULT_ROOM_CONFIG: RoomConfig = { holdemDlc: false };

type StandardSuit = Exclude<CardInstance["suit"], "wild">;

interface HoldemStartingTemplate {
  readonly rank: Rank;
  readonly suit: StandardSuit;
}

const HOLDEM_STARTING_TEMPLATES: readonly HoldemStartingTemplate[] = [
  { rank: 2, suit: "hearts" },
  { rank: 3, suit: "hearts" },
  { rank: 4, suit: "hearts" },
  { rank: 2, suit: "diamonds" },
  { rank: 5, suit: "diamonds" },
  { rank: 6, suit: "diamonds" },
  { rank: 3, suit: "spades" },
  { rank: 5, suit: "spades" },
  { rank: 4, suit: "clubs" },
  { rank: 6, suit: "clubs" },
];

const COMMUNITY_SUITS: readonly StandardSuit[] = ["spades", "hearts", "diamonds", "clubs"];
const COMMUNITY_RANKS: readonly Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10];

export function createHoldemStartingDeck(playerId: string): CardInstance[] {
  return HOLDEM_STARTING_TEMPLATES.map(({ rank, suit }) => ({
    instanceId: `holdem-starting:${playerId}:${suit}:${rank}`,
    defId: `holdem-starting-${suit}-${rank}`,
    rank,
    suit,
    kind: "starting",
  }));
}

export function createCommunityDeck(rng: SeededRng, round: number): CardInstance[] {
  const cards: CardInstance[] = [];

  for (const suit of COMMUNITY_SUITS) {
    for (const rank of COMMUNITY_RANKS) {
      cards.push({
        instanceId: `community:r${round}:${suit}:${rank}`,
        defId: `community-${suit}-${rank}`,
        rank,
        suit,
        kind: "starting",
      });
    }
  }

  return shuffleWithRng(cards, rng);
}

export function evaluateHandWithCommunity(
  hand: readonly CardInstance[],
  communityCards: readonly CardInstance[],
): HandEvaluation {
  return evaluateHand([...hand, ...communityCards]);
}
