import type { CardInstance, Rank, RoomConfig } from "@decko/shared";
import { createStartingDeck } from "../cards/catalog.js";
import type { HandEvaluation } from "../eval/evaluator.js";
import { evaluateHand } from "../eval/evaluator.js";
import type { SeededRng } from "../index";
import { shuffleWithRng } from "../rng/prng.js";

export const DEFAULT_ROOM_CONFIG: RoomConfig = { holdemDlc: false };

type StandardSuit = Exclude<CardInstance["suit"], "wild">;

const COMMUNITY_SUITS: readonly StandardSuit[] = ["spades", "hearts", "diamonds", "clubs"];
const COMMUNITY_RANKS: readonly Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10];

export function createHoldemStartingDeck(playerId: string): CardInstance[] {
  return createStartingDeck(playerId);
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
