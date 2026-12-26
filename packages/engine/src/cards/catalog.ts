import type { CardInstance, JokerInstance, JokerTrigger, Rank, Suit } from "@decko/shared";
import type { CardHookDefinition, SeededRng } from "../index";
import { FULL_JOKER_PACK } from "./jokers-pack";
import { MARKET_BLACK_CARDS } from "./market-black";
import { MARKET_RED_CARDS } from "./market-red";

export interface JokerCatalogEntry {
  defId: string;
  name: string;
  trigger: JokerTrigger;
  effectText: string;
  cost: number;
}

export interface MarketCardCatalogEntry {
  defId: string;
  title: string;
  rank: Rank;
  suit: Suit;
  cost: number;
  effectText: string;
}

const ALL_MARKET_CARDS = [...MARKET_RED_CARDS, ...MARKET_BLACK_CARDS] as const;

export const JOKER_CATALOG: readonly JokerCatalogEntry[] = FULL_JOKER_PACK.map((joker) => ({
  defId: joker.defId,
  name: joker.name,
  trigger: joker.trigger,
  effectText: joker.effectText,
  cost: joker.cost,
}));

export const MARKET_CARD_CATALOG: readonly MarketCardCatalogEntry[] = ALL_MARKET_CARDS.map(
  (card) => ({
    defId: card.defId,
    title: card.title,
    rank: card.rank,
    suit: card.suit,
    cost: card.cost,
    effectText: card.effectText,
  }),
);

function buildHookRegistry(): ReadonlyMap<string, CardHookDefinition> {
  const entries: Array<[string, CardHookDefinition]> = [];
  for (const joker of FULL_JOKER_PACK) {
    entries.push([joker.defId, joker]);
  }
  for (const card of ALL_MARKET_CARDS) {
    if (card.hook !== undefined) {
      entries.push([card.defId, card.hook]);
    }
  }
  return new Map<string, CardHookDefinition>(entries);
}

export const CARD_HOOK_REGISTRY: ReadonlyMap<string, CardHookDefinition> = buildHookRegistry();

const STARTING_CARD_TEMPLATES: readonly { rank: Rank; suit: Suit }[] = [
  { rank: 2, suit: "hearts" },
  { rank: 3, suit: "hearts" },
  { rank: 4, suit: "hearts" },
  { rank: 5, suit: "hearts" },
  { rank: 2, suit: "diamonds" },
  { rank: 3, suit: "diamonds" },
  { rank: 6, suit: "diamonds" },
  { rank: 7, suit: "diamonds" },
  { rank: 4, suit: "spades" },
  { rank: 5, suit: "spades" },
  { rank: 8, suit: "spades" },
  { rank: 6, suit: "clubs" },
  { rank: 7, suit: "clubs" },
  { rank: 8, suit: "clubs" },
];

export function createStartingDeck(playerId: string): CardInstance[] {
  return STARTING_CARD_TEMPLATES.map(({ rank, suit }) => ({
    instanceId: `starting:${playerId}:${suit}:${rank}`,
    defId: `starting-${suit}-${rank}`,
    rank,
    suit,
    kind: "starting",
  }));
}

function shuffle<T>(items: readonly T[], rng: SeededRng): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.min(index, Math.max(0, Math.trunc(rng.nextInt(index + 1))));
    const current = shuffled[index];
    const swap = shuffled[swapIndex];
    if (current !== undefined && swap !== undefined) {
      shuffled[index] = swap;
      shuffled[swapIndex] = current;
    }
  }
  return shuffled;
}

export function createInitialMarketDeck(rng: SeededRng): CardInstance[] {
  const deck = MARKET_CARD_CATALOG.map(
    (card): CardInstance => ({
      instanceId: `market:${card.defId}`,
      defId: card.defId,
      rank: card.rank,
      suit: card.suit,
      kind: "market",
      title: card.title,
      effectText: card.effectText,
      cost: card.cost,
    }),
  );
  return shuffle(deck, rng);
}

export const INITIAL_JOKER_ROW_SIZE = 4;

export function createInitialJokerRow(
  rng: SeededRng,
  count: number = INITIAL_JOKER_ROW_SIZE,
): JokerInstance[] {
  const shuffled = shuffle(JOKER_CATALOG, rng);
  const size = Math.min(Math.max(0, Math.trunc(count)), shuffled.length);
  return shuffled.slice(0, size).map((joker) => ({
    instanceId: `joker:${joker.defId}`,
    defId: joker.defId,
    name: joker.name,
    trigger: joker.trigger,
    effectText: joker.effectText,
    cost: joker.cost,
  }));
}
