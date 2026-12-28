import type {
  CardInstance,
  HiddenCard,
  JokerInstance,
  PlayerPublicView,
  PlayerSelfView,
  PlayerView,
  ShowdownSummary,
} from "@decko/shared";
import { evaluateHand } from "../eval/evaluator.js";
import { computeHandAdvice } from "../eval/hand-advisor.js";
import type { EngineState, ServerPlayerState } from "../index";

function cloneCard(card: CardInstance): CardInstance {
  return { ...card };
}

function cloneJoker(joker: JokerInstance): JokerInstance {
  return { ...joker };
}

const SUIT_DRAW_ORDER: Record<CardInstance["suit"], number> = {
  wild: 5,
  spades: 4,
  hearts: 3,
  clubs: 2,
  diamonds: 1,
};

function drawSortRank(card: CardInstance): number {
  if (card.suit === "wild" || card.kind === "wildcard" || card.rank === 0) {
    return 99;
  }
  return card.rank;
}

function compareDrawPileCards(left: CardInstance, right: CardInstance): number {
  const rankDifference = drawSortRank(right) - drawSortRank(left);
  if (rankDifference !== 0) {
    return rankDifference;
  }

  const suitDifference = SUIT_DRAW_ORDER[right.suit] - SUIT_DRAW_ORDER[left.suit];
  if (suitDifference !== 0) {
    return suitDifference;
  }

  if (left.instanceId < right.instanceId) {
    return -1;
  }
  if (left.instanceId > right.instanceId) {
    return 1;
  }
  return 0;
}

function cloneShowdown(showdown: ShowdownSummary): ShowdownSummary {
  return {
    round: showdown.round,
    potAwarded: showdown.potAwarded,
    winnerIds: [...showdown.winnerIds],
    entries: showdown.entries.map((entry) => ({
      playerId: entry.playerId,
      displayName: entry.displayName,
      handCategoryName: entry.handCategoryName,
      isWinner: entry.isWinner,
      revealedHand: entry.revealedHand.map(cloneCard),
    })),
    wonByFold: showdown.wonByFold,
  };
}

function evaluateHandCategoryName(cards: readonly CardInstance[]): string {
  if (cards.length === 0) return "";
  const evaluable =
    cards.length <= 7
      ? [...cards]
      : [...cards].sort((left, right) => right.rank - left.rank).slice(0, 7);
  try {
    return evaluateHand(evaluable).categoryName;
  } catch {
    return "";
  }
}

function toPublicPlayerView(player: ServerPlayerState, revealHand: boolean): PlayerPublicView {
  const visibleHand: Array<CardInstance | HiddenCard> = revealHand
    ? player.hand.map(cloneCard)
    : player.hand.map(() => ({ hidden: true }));

  return {
    playerId: player.playerId,
    displayName: player.displayName,
    seatIndex: player.seatIndex,
    isBot: player.isBot,
    chips: player.chips,
    currentBet: player.currentBet,
    folded: player.folded,
    burnedThisRound: player.burnedThisRound,
    hasLoan: player.hasLoan,
    connected: player.connected,
    handCount: player.hand.length,
    deckCount: player.deck.length,
    discardCount: player.discard.length,
    visibleHand,
    jokers: player.jokers.map(cloneJoker),
  };
}

export function projectPlayerView(state: EngineState, viewerId: string): PlayerView {
  const selfPlayer = state.players.find((player) => player.playerId === viewerId);
  if (selfPlayer === undefined) {
    throw new Error(`Viewer "${viewerId}" is not a player in room "${state.roomId}".`);
  }

  const isShowdownPhase = state.phase === "SHOWDOWN" || state.phase === "GAME_OVER";
  const communityCards = state.communityCards ?? [];
  const handWithCommunity = [...selfPlayer.hand, ...communityCards];
  const handAdvice = computeHandAdvice({
    hand: selfPlayer.hand,
    communityCards,
    drawPile: selfPlayer.deck,
    phase: state.phase,
    bettingStreet: state.bettingStreet ?? "SINGLE",
    holdemDlc: state.config?.holdemDlc === true,
  });
  const selfPublicView = toPublicPlayerView(selfPlayer, true);
  const self: PlayerSelfView = {
    ...selfPublicView,
    hand: selfPlayer.hand.map(cloneCard),
    drawPileSorted: selfPlayer.deck.map(cloneCard).sort(compareDrawPileCards),
    discardPile: selfPlayer.discard.map(cloneCard),
    burnedCards: (selfPlayer.burnedCards ?? []).map(cloneCard),
    currentHandCategoryName: evaluateHandCategoryName(handWithCommunity),
    lastFoldRewards: (selfPlayer.lastFoldRewards ?? []).map(cloneCard),
    marketSubsidy: Math.max(0, Math.trunc(selfPlayer.marketSubsidy ?? 0)),
    handAdvice,
  };
  const opponents = state.players
    .filter((player) => player.playerId !== viewerId)
    .map((player) => toPublicPlayerView(player, isShowdownPhase && !player.folded));

  return {
    roomId: state.roomId,
    hostPlayerId: state.hostPlayerId,
    config: state.config ? { ...state.config } : { holdemDlc: false },
    round: state.round,
    maxRounds: state.maxRounds,
    phase: state.phase,
    bettingStreet: state.bettingStreet ?? "SINGLE",
    pot: state.pot,
    currentBlind: state.currentBlind,
    highestBet: state.highestBet,
    activePlayerId: state.activePlayerId,
    dealerSeatIndex: state.dealerSeatIndex,
    communityCards: (state.communityCards ?? []).map((card) => ({ ...card })),
    self,
    opponents,
    marketCards: state.marketRow.map(cloneCard),
    marketJokers: state.jokerRow.map(cloneJoker),
    activeWildCard: state.activeWildCard ? { ...state.activeWildCard } : null,
    showdown: state.showdown == null ? null : cloneShowdown(state.showdown),
  };
}
