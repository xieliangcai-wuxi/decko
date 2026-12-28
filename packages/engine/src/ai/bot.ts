import type { CardInstance, ClientIntent, JokerInstance } from "@decko/shared";
import { HandCategory, evaluateHand } from "../eval/evaluator";
import type { EngineState, SeededRng, ServerPlayerState } from "../index";

interface HandProfile {
  category: HandCategory;
  top: number;
}

const MARKET_RESERVE = 2;
const HOLDEM_KEEP_HAND_SIZE = 4;
const CALM_CALLER_ID = "joker-calm-caller";
const AUCTIONEER_ID = "joker-underground-auctioneer";
const CALM_CALLER_DISCOUNT = 2;
const AUCTIONEER_DISCOUNT = 2;
const RAISE_BASE = 2;

function profileHand(hand: readonly CardInstance[]): HandProfile {
  if (hand.length === 0) {
    return { category: HandCategory.HIGH_CARD, top: 0 };
  }
  let cards = [...hand];
  if (cards.length > 7) {
    cards = cards.sort((left, right) => right.rank - left.rank).slice(0, 7);
  }
  try {
    const evaluation = evaluateHand(cards);
    return {
      category: evaluation.category,
      top: evaluation.tiebreakers[0] ?? 0,
    };
  } catch {
    return { category: HandCategory.HIGH_CARD, top: 0 };
  }
}

function isPlayable(category: HandCategory): boolean {
  return category >= HandCategory.ONE_PAIR;
}

function isStrong(category: HandCategory): boolean {
  return category >= HandCategory.TWO_PAIR;
}

function isHoldemDlc(state: EngineState): boolean {
  return state.config?.holdemDlc === true;
}

function evaluateScore(cards: readonly CardInstance[]): number {
  if (cards.length === 0) return Number.NEGATIVE_INFINITY;
  let candidates = [...cards];
  if (candidates.length > 7) {
    candidates = candidates.sort((left, right) => right.rank - left.rank).slice(0, 7);
  }
  try {
    return evaluateHand(candidates).score;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}

function hasJoker(player: ServerPlayerState, defId: string): boolean {
  return player.jokers.some((joker) => joker.defId === defId);
}

function effectivePrice(baseCost: number, discount: number): number {
  const normalizedBase = Number.isFinite(baseCost) ? Math.trunc(baseCost) : 0;
  const normalizedDiscount = Number.isFinite(discount) ? Math.max(0, Math.trunc(discount)) : 0;
  return Math.max(0, normalizedBase - normalizedDiscount);
}

function wildMarketDiscount(state: EngineState): number {
  if (state.activeWildCard?.id === "red-free-market") return 3;
  if (state.activeWildCard?.id === "blue-market-spree") return 5;
  return 0;
}

function marketSubsidy(player: ServerPlayerState): number {
  const raw = player.marketSubsidy ?? 0;
  return Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
}

function chooseBurnIntent(player: ServerPlayerState): ClientIntent {
  if (player.burnedThisRound || player.hand.length <= 1) {
    return { type: "SKIP_BURN" };
  }
  let lowest: CardInstance | undefined;
  for (const card of player.hand) {
    if (card.kind !== "starting") continue;
    if (lowest === undefined || card.rank < lowest.rank) lowest = card;
  }
  if (lowest === undefined) return { type: "SKIP_BURN" };
  const replacementAvailable = player.deck.length + player.discard.length > 0;
  if (!replacementAvailable && player.hand.length <= 4) {
    return { type: "SKIP_BURN" };
  }
  return { type: "BURN_CARD", cardInstanceId: lowest.instanceId };
}

function chooseHoldemBurnIntent(state: EngineState, player: ServerPlayerState): ClientIntent {
  if (player.burnedThisRound || player.hand.length <= HOLDEM_KEEP_HAND_SIZE) {
    return { type: "SKIP_BURN" };
  }
  const communityCards = state.communityCards ?? [];
  let bestCard: CardInstance | undefined;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < player.hand.length; index += 1) {
    const card = player.hand[index];
    if (card === undefined) continue;
    const remaining = player.hand.filter((_, candidateIndex) => candidateIndex !== index);
    const score = evaluateScore([...remaining, ...communityCards]);
    if (bestCard === undefined || score > bestScore) {
      bestScore = score;
      bestCard = card;
    }
  }
  if (bestCard === undefined) return { type: "SKIP_BURN" };
  if (bestCard.kind === "starting") {
    return { type: "BURN_CARD", cardInstanceId: bestCard.instanceId };
  }
  return { type: "DISCARD_CARD", cardInstanceId: bestCard.instanceId };
}

function tryRaise(
  state: EngineState,
  player: ServerPlayerState,
  profile: HandProfile,
): ClientIntent | null {
  const chips = Math.max(0, player.chips);
  const base = Math.max(RAISE_BASE, state.currentBlind);
  let increment = base;
  if (profile.category >= HandCategory.THREE_OF_A_KIND) {
    increment = base * 2;
  } else if (profile.category === HandCategory.TWO_PAIR && profile.top >= 12) {
    increment = base + 1;
  }
  const owed = Math.max(0, state.highestBet - player.currentBet);
  const maxIncrement = chips - owed;
  if (maxIncrement <= 0) return null;
  if (increment > maxIncrement) increment = maxIncrement;
  if (increment <= 0) return null;
  return { type: "RAISE", amount: increment };
}

function chooseBettingIntent(
  state: EngineState,
  player: ServerPlayerState,
  rng: SeededRng,
): ClientIntent {
  const cards = isHoldemDlc(state)
    ? [...player.hand, ...(state.communityCards ?? [])]
    : player.hand;
  const profile = profileHand(cards);
  const category = profile.category;
  const top = profile.top;
  const chips = Math.max(0, player.chips);
  const owed = Math.max(0, state.highestBet - player.currentBet);
  const callDiscount = hasJoker(player, CALM_CALLER_ID) ? CALM_CALLER_DISCOUNT : 0;
  const callCost = owed > 0 ? Math.max(1, owed - callDiscount) : 0;
  const canCoverCall = chips >= callCost;

  if (owed > 0 && !canCoverCall) {
    if (!player.hasLoan && isPlayable(category)) {
      return { type: "TAKE_LOAN" };
    }
    if (chips === 0) {
      return { type: "CALL" };
    }
    if (isStrong(category)) {
      return { type: "CALL" };
    }
    return { type: "FOLD" };
  }

  if (owed === 0) {
    if (isStrong(category)) {
      return tryRaise(state, player, profile) ?? { type: "CALL" };
    }
    if (category === HandCategory.ONE_PAIR && top >= 10 && rng.next() < 0.35) {
      return tryRaise(state, player, profile) ?? { type: "CALL" };
    }
    if (category === HandCategory.HIGH_CARD && top >= 13 && rng.next() < 0.25) {
      return tryRaise(state, player, profile) ?? { type: "CALL" };
    }
    return { type: "CALL" };
  }

  if (category === HandCategory.HIGH_CARD) {
    const cheap = callCost <= Math.max(1, Math.floor(chips * 0.1));
    if (cheap && top >= 11) return { type: "CALL" };
    if (callCost <= 2 && rng.next() < 0.15) return { type: "CALL" };
    return { type: "FOLD" };
  }

  if (category === HandCategory.ONE_PAIR) {
    const expensive = callCost > Math.max(8, Math.floor(chips * 0.5));
    if (expensive && top < 12) return { type: "FOLD" };
    if (top >= 12 && rng.next() < 0.25) {
      return tryRaise(state, player, profile) ?? { type: "CALL" };
    }
    return { type: "CALL" };
  }

  if (isStrong(category)) {
    const raiseChance = category >= HandCategory.THREE_OF_A_KIND ? 0.75 : 0.55;
    if (rng.next() < raiseChance) {
      return tryRaise(state, player, profile) ?? { type: "CALL" };
    }
  }
  return { type: "CALL" };
}

function chooseMarketIntent(state: EngineState, player: ServerPlayerState): ClientIntent {
  const chips = Number.isFinite(player.chips) ? Math.max(0, Math.trunc(player.chips)) : 0;
  const budget = Math.max(0, chips - MARKET_RESERVE);

  const ownedJokerDefIds = new Set(player.jokers.map((joker) => joker.defId));
  const discount =
    (ownedJokerDefIds.has(AUCTIONEER_ID) ? AUCTIONEER_DISCOUNT : 0) +
    wildMarketDiscount(state) +
    marketSubsidy(player);

  let bestJoker: JokerInstance | undefined;
  let bestJokerValue = -1;
  for (const joker of state.jokerRow) {
    if (ownedJokerDefIds.has(joker.defId)) continue;
    if (effectivePrice(joker.cost, discount) > budget) continue;
    if (joker.cost > bestJokerValue) {
      bestJoker = joker;
      bestJokerValue = joker.cost;
    }
  }
  if (bestJoker !== undefined) {
    return { type: "BUY_CARD", targetId: bestJoker.instanceId, targetType: "joker" };
  }

  let bestCard: CardInstance | undefined;
  let bestCardRank = -1;
  let bestCardCost = Number.POSITIVE_INFINITY;
  for (const card of state.marketRow) {
    const cost = effectivePrice(card.cost ?? 0, discount);
    if (cost > budget) continue;
    if (card.rank > bestCardRank || (card.rank === bestCardRank && cost < bestCardCost)) {
      bestCard = card;
      bestCardRank = card.rank;
      bestCardCost = cost;
    }
  }
  if (bestCard !== undefined) {
    return { type: "BUY_CARD", targetId: bestCard.instanceId, targetType: "market_card" };
  }
  return { type: "SKIP_BUY" };
}

export function chooseBotIntent(
  state: EngineState,
  botPlayerId: string,
  rng: SeededRng,
): ClientIntent | null {
  if (state.activePlayerId !== botPlayerId) return null;
  const player = state.players.find((candidate) => candidate.playerId === botPlayerId);
  if (player === undefined) return null;

  switch (state.phase) {
    case "BURN":
      if (isHoldemDlc(state)) return chooseHoldemBurnIntent(state, player);
      return chooseBurnIntent(player);
    case "BETTING":
      return player.folded ? null : chooseBettingIntent(state, player, rng);
    case "MARKET":
      return player.folded ? null : chooseMarketIntent(state, player);
    case "SHOWDOWN":
      return { type: "CONTINUE_SHOWDOWN" };
    default:
      return null;
  }
}
