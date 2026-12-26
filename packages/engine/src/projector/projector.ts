import type {
  CardInstance,
  HiddenCard,
  JokerInstance,
  PlayerPublicView,
  PlayerSelfView,
  PlayerView,
} from "@decko/shared";
import type { EngineState, ServerPlayerState } from "../index";

function cloneCard(card: CardInstance): CardInstance {
  return { ...card };
}

function cloneJoker(joker: JokerInstance): JokerInstance {
  return { ...joker };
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
  const selfPublicView = toPublicPlayerView(selfPlayer, true);
  const self: PlayerSelfView = {
    ...selfPublicView,
    hand: selfPlayer.hand.map(cloneCard),
  };
  const opponents = state.players
    .filter((player) => player.playerId !== viewerId)
    .map((player) => toPublicPlayerView(player, isShowdownPhase && !player.folded));

  return {
    roomId: state.roomId,
    hostPlayerId: state.hostPlayerId,
    round: state.round,
    maxRounds: state.maxRounds,
    phase: state.phase,
    pot: state.pot,
    currentBlind: state.currentBlind,
    highestBet: state.highestBet,
    activePlayerId: state.activePlayerId,
    dealerSeatIndex: state.dealerSeatIndex,
    self,
    opponents,
    marketCards: state.marketRow.map(cloneCard),
    marketJokers: state.jokerRow.map(cloneJoker),
  };
}
