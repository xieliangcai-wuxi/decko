import type {
  CardInstance,
  ClientIntent,
  DomainEvent,
  JokerInstance,
  JokerTrigger,
  RoundPhase,
  ShowdownSummary,
} from "@decko/shared";
import {
  CARD_HOOK_REGISTRY,
  JOKER_CATALOG,
  createInitialJokerRow,
  createInitialMarketDeck,
  createStartingDeck,
} from "../cards/catalog";
import { createCommunityDeck, createHoldemStartingDeck } from "../dlc/holdem";
import { drawWildCardForRound } from "../dlc/wild-rounds";
import type { HandEvaluation } from "../eval/evaluator";
import { compareHands, evaluateHand } from "../eval/evaluator";
import type { HookModifierResult } from "../hooks/pipeline";
import { executeTriggerHooks } from "../hooks/pipeline";
import type { EngineState, ReduceResult, SeededRng, ServerPlayerState } from "../index";
import { shuffleWithRng } from "../rng/prng";

const INITIAL_CHIPS = 20;
const DEFAULT_MAX_ROUNDS = 12;
const DEFAULT_SEED = 1;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 5;
const STARTING_HAND_SIZE = 5;
const HOLDEM_HOLE_CARD_COUNT = 5;
const HOLDEM_KEEP_CARD_COUNT = 4;
const HOLDEM_FLOP_CARD_COUNT = 2;
const HOLDEM_RIVER_CARD_COUNT = 1;
const MARKET_ROW_SIZE = 4;
const JOKER_ROW_SIZE = 3;
const LOAN_AMOUNT = 15;
const LOAN_REPAYMENT = 20;
const LOW_BLIND = 2;
const MID_BLIND = 4;
const HIGH_BLIND = 6;

type TrackingField = "actedPlayerIds" | "burnActedPlayerIds" | "marketActedPlayerIds";

/**
 * Runtime turn markers used by the reducer. They are optional on the draft type so
 * hand-built EngineState fixtures (which only know the public EngineState shape) keep working.
 */
interface DraftState extends EngineState {
  actedPlayerIds?: string[];
  burnActedPlayerIds?: string[];
  marketActedPlayerIds?: string[];
  marketEligiblePlayerIds?: string[];
}

export class EngineError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EngineError";
    this.code = code;
    Object.setPrototypeOf(this, EngineError.prototype);
  }
}

function isHoldemDlc(state: EngineState): boolean {
  return state.config?.holdemDlc === true;
}

function cloneCard(card: CardInstance): CardInstance {
  return { ...card };
}

function cloneJoker(joker: JokerInstance): JokerInstance {
  return { ...joker };
}

function clonePlayer(player: ServerPlayerState): ServerPlayerState {
  return {
    ...player,
    deck: player.deck.map(cloneCard),
    hand: player.hand.map(cloneCard),
    discard: player.discard.map(cloneCard),
    burnedCards: (player.burnedCards ?? []).map(cloneCard),
    lastFoldRewards: (player.lastFoldRewards ?? []).map(cloneCard),
    jokers: player.jokers.map(cloneJoker),
  };
}

function cloneShowdown(showdown: ShowdownSummary | null): ShowdownSummary | null {
  if (showdown === null) return null;
  return {
    ...showdown,
    winnerIds: [...showdown.winnerIds],
    entries: showdown.entries.map((entry) => ({
      ...entry,
      revealedHand: entry.revealedHand.map(cloneCard),
    })),
  };
}

function cloneEngineState(state: EngineState): DraftState {
  const tracked = state as DraftState;
  const clone: DraftState = {
    ...state,
    players: state.players.map(clonePlayer),
    marketDeck: state.marketDeck.map(cloneCard),
    marketRow: state.marketRow.map(cloneCard),
    jokerRow: state.jokerRow.map(cloneJoker),
  };
  if (state.config !== undefined) {
    clone.config = { ...state.config };
  }
  if (state.bettingStreet !== undefined) {
    clone.bettingStreet = state.bettingStreet;
  }
  if (state.communityDeck !== undefined) {
    clone.communityDeck = state.communityDeck.map(cloneCard);
  }
  if (state.communityCards !== undefined) {
    clone.communityCards = state.communityCards.map(cloneCard);
  }
  if (state.showdown !== undefined) {
    clone.showdown = cloneShowdown(state.showdown);
  }
  if (tracked.actedPlayerIds !== undefined) {
    clone.actedPlayerIds = [...tracked.actedPlayerIds];
  }
  if (tracked.burnActedPlayerIds !== undefined) {
    clone.burnActedPlayerIds = [...tracked.burnActedPlayerIds];
  }
  if (tracked.marketActedPlayerIds !== undefined) {
    clone.marketActedPlayerIds = [...tracked.marketActedPlayerIds];
  }
  if (tracked.marketEligiblePlayerIds !== undefined) {
    clone.marketEligiblePlayerIds = [...tracked.marketEligiblePlayerIds];
  }
  if (state.activeWildCard !== undefined && state.activeWildCard !== null) {
    clone.activeWildCard = { ...state.activeWildCard };
  }
  return clone;
}

function ensureTracking(state: DraftState): void {
  if (state.actedPlayerIds === undefined) state.actedPlayerIds = [];
  if (state.burnActedPlayerIds === undefined) state.burnActedPlayerIds = [];
  if (state.marketActedPlayerIds === undefined) state.marketActedPlayerIds = [];
}

function markActed(state: DraftState, field: TrackingField, playerId: string): void {
  const current = state[field];
  if (current === undefined) {
    state[field] = [playerId];
    return;
  }
  if (!current.includes(playerId)) current.push(playerId);
}

function hasActed(state: DraftState, field: TrackingField, playerId: string): boolean {
  return (state[field] ?? []).includes(playerId);
}

function createEmptyPlayer(params: {
  playerId: string;
  displayName: string;
  seatIndex: number;
  isBot: boolean;
}): ServerPlayerState {
  return {
    playerId: params.playerId,
    displayName: params.displayName,
    seatIndex: params.seatIndex,
    isBot: params.isBot,
    chips: INITIAL_CHIPS,
    currentBet: 0,
    folded: false,
    burnedThisRound: false,
    hasLoan: false,
    connected: true,
    deck: [],
    hand: [],
    discard: [],
    burnedCards: [],
    lastFoldRewards: [],
    jokers: [],
  };
}

function orderedPlayers(state: EngineState): ServerPlayerState[] {
  return [...state.players].sort(
    (left, right) =>
      left.seatIndex - right.seatIndex || left.playerId.localeCompare(right.playerId),
  );
}

function requirePlayer(state: EngineState, playerId: string): ServerPlayerState {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (player === undefined) {
    throw new EngineError("PLAYER_NOT_FOUND", `Player "${playerId}" is not in the room.`);
  }
  return player;
}

function requireActivePlayer(
  state: EngineState,
  actorId: string,
  expectedPhase: RoundPhase,
): ServerPlayerState {
  if (state.phase !== expectedPhase) {
    throw new EngineError(
      "INVALID_PHASE",
      `This action requires the ${expectedPhase} phase, but the game is in ${state.phase}.`,
    );
  }
  const player = requirePlayer(state, actorId);
  if (state.activePlayerId !== actorId) {
    throw new EngineError("NOT_YOUR_TURN", `It is not "${actorId}"'s turn.`);
  }
  if (player.folded) {
    throw new EngineError("PLAYER_FOLDED", `Player "${actorId}" has already folded this round.`);
  }
  return player;
}

function firstPlayerAfterDealer(
  state: EngineState,
  predicate: (player: ServerPlayerState) => boolean = () => true,
): ServerPlayerState | undefined {
  const players = orderedPlayers(state);
  const afterDealer = players.find(
    (player) => player.seatIndex > state.dealerSeatIndex && predicate(player),
  );
  if (afterDealer !== undefined) return afterDealer;
  return players.find(predicate);
}

function findNextPlayer(
  state: EngineState,
  actorId: string,
  predicate: (player: ServerPlayerState) => boolean,
): ServerPlayerState | undefined {
  const players = orderedPlayers(state);
  const actorIndex = players.findIndex((player) => player.playerId === actorId);
  for (let offset = 1; offset <= players.length; offset += 1) {
    const candidate = players[(actorIndex + offset) % players.length];
    if (candidate !== undefined && predicate(candidate)) return candidate;
  }
  return undefined;
}

function readNumberModifier(modifiers: HookModifierResult, key: string): number {
  const value = modifiers[key];
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0;
}

function getExtraDraw(modifiers: HookModifierResult): number {
  return Math.max(0, readNumberModifier(modifiers, "extraDraw"));
}

function getDiscount(modifiers: HookModifierResult, key: "callDiscount" | "buyDiscount"): number {
  return Math.max(0, readNumberModifier(modifiers, key));
}

function runHooks(
  state: DraftState,
  actorId: string,
  trigger: JokerTrigger,
  rng: SeededRng,
  events: DomainEvent[],
): HookModifierResult {
  const outcome = executeTriggerHooks(state, actorId, trigger, rng, CARD_HOOK_REGISTRY);
  events.push(...outcome.events);
  const potBonus = readNumberModifier(outcome.modifiers, "potBonus");
  if (potBonus > 0) state.pot += potBonus;
  return outcome.modifiers;
}

function recycleDiscardIntoDeck(player: ServerPlayerState, rng: SeededRng): void {
  if (player.deck.length > 0 || player.discard.length === 0) return;
  player.deck = shuffleWithRng(player.discard, rng);
  player.discard = [];
}

function drawCardsForPlayer(player: ServerPlayerState, count: number, rng: SeededRng): number {
  let drawn = 0;
  for (let index = 0; index < count; index += 1) {
    recycleDiscardIntoDeck(player, rng);
    const card = player.deck.shift();
    if (card === undefined) break;
    player.hand.push(card);
    drawn += 1;
  }
  return drawn;
}

function drawMarketCardsToDiscard(
  state: DraftState,
  player: ServerPlayerState,
  count: number,
): CardInstance[] {
  const drawn: CardInstance[] = [];
  for (let index = 0; index < count; index += 1) {
    const card = state.marketDeck.shift();
    if (card === undefined) break;
    player.discard.push(card);
    drawn.push(card);
  }
  return drawn;
}

function evaluateForShowdown(hand: readonly CardInstance[]): HandEvaluation | null {
  if (hand.length === 0) return null;
  let cards: CardInstance[];
  if (hand.length <= 7) {
    cards = [...hand];
  } else {
    cards = [...hand].sort((left, right) => right.rank - left.rank).slice(0, 7);
  }
  try {
    return evaluateHand(cards);
  } catch {
    return null;
  }
}

function evaluateHoldemShowdown(
  state: DraftState,
  player: ServerPlayerState,
): HandEvaluation | null {
  try {
    return evaluateHand([...player.hand, ...(state.communityCards ?? [])]);
  } catch {
    return null;
  }
}

function blindForRound(round: number): number {
  if (round <= 4) return LOW_BLIND;
  if (round <= 8) return MID_BLIND;
  return HIGH_BLIND;
}

export function createLobbyState(params: {
  roomId: string;
  hostPlayerId: string;
  hostDisplayName: string;
  seed?: number;
}): EngineState {
  return {
    roomId: params.roomId,
    hostPlayerId: params.hostPlayerId,
    config: { holdemDlc: false },
    seed: params.seed ?? DEFAULT_SEED,
    round: 0,
    maxRounds: DEFAULT_MAX_ROUNDS,
    phase: "LOBBY",
    bettingStreet: "SINGLE",
    pot: 0,
    currentBlind: 0,
    highestBet: 0,
    activePlayerId: null,
    dealerSeatIndex: 0,
    players: [
      createEmptyPlayer({
        playerId: params.hostPlayerId,
        displayName: params.hostDisplayName,
        seatIndex: 0,
        isBot: false,
      }),
    ],
    communityDeck: [],
    communityCards: [],
    marketDeck: [],
    marketRow: [],
    jokerRow: [],
    showdown: null,
  };
}

function nextFreeSeatIndex(players: readonly ServerPlayerState[]): number {
  const usedSeats = new Set(players.map((player) => player.seatIndex));
  let seatIndex = 0;
  while (usedSeats.has(seatIndex)) seatIndex += 1;
  return seatIndex;
}

export function addPlayerToLobby(
  state: EngineState,
  params: { playerId: string; displayName: string; isBot?: boolean },
): EngineState {
  if (state.phase !== "LOBBY") {
    throw new EngineError("INVALID_PHASE", "Players can only join during the LOBBY phase.");
  }
  if (state.players.length >= MAX_PLAYERS) {
    throw new EngineError("ROOM_FULL", `A room can host at most ${MAX_PLAYERS} players.`);
  }
  if (state.players.some((player) => player.playerId === params.playerId)) {
    throw new EngineError(
      "PLAYER_ALREADY_EXISTS",
      `Player "${params.playerId}" is already in the room.`,
    );
  }
  if (params.displayName.trim() === "") {
    throw new EngineError("INVALID_DISPLAY_NAME", "A player display name must not be empty.");
  }
  const next = cloneEngineState(state);
  next.players.push(
    createEmptyPlayer({
      playerId: params.playerId,
      displayName: params.displayName,
      seatIndex: nextFreeSeatIndex(next.players),
      isBot: params.isBot ?? false,
    }),
  );
  return next;
}

export function removePlayerFromLobby(state: EngineState, playerId: string): EngineState {
  if (state.phase !== "LOBBY") {
    throw new EngineError("INVALID_PHASE", "Players can only leave during the LOBBY phase.");
  }
  const leaving = state.players.find((player) => player.playerId === playerId);
  if (leaving === undefined) {
    throw new EngineError("PLAYER_NOT_FOUND", `Player "${playerId}" is not in the room.`);
  }
  const next = cloneEngineState(state);
  next.players = orderedPlayers(next)
    .filter((player) => player.playerId !== playerId)
    .map((player, seatIndex) => ({ ...player, seatIndex }));
  next.dealerSeatIndex = 0;
  next.activePlayerId = null;
  if (next.hostPlayerId === playerId) {
    const promoted = next.players[0];
    if (promoted !== undefined) next.hostPlayerId = promoted.playerId;
  }
  return next;
}

export function setPlayerConnected(
  state: EngineState,
  playerId: string,
  connected: boolean,
): EngineState {
  const next = cloneEngineState(state);
  const player = requirePlayer(next, playerId);
  player.connected = connected;
  return next;
}

function rotateDealer(state: DraftState): void {
  const players = orderedPlayers(state);
  const nextDealer =
    players.find((player) => player.seatIndex > state.dealerSeatIndex) ?? players[0];
  if (nextDealer === undefined) {
    state.dealerSeatIndex = 0;
    return;
  }
  state.dealerSeatIndex = nextDealer.seatIndex;
}

function beginRound(state: DraftState, round: number, rng: SeededRng, events: DomainEvent[]): void {
  ensureTracking(state);
  if (round > 1) rotateDealer(state);
  const holdemDlc = isHoldemDlc(state);
  state.round = round;
  state.currentBlind = blindForRound(round);
  state.phase = "DEAL";
  state.bettingStreet = holdemDlc ? "FLOP" : "SINGLE";
  state.highestBet = 0;
  state.activePlayerId = null;
  state.actedPlayerIds = [];
  state.burnActedPlayerIds = [];
  state.marketActedPlayerIds = [];
  state.marketEligiblePlayerIds = [];
  state.communityDeck = [];
  state.communityCards = [];
  state.activeWildCard = null;
  state.showdown = null;

  const players = orderedPlayers(state);
  for (const player of players) {
    if (player.hand.length > 0) {
      player.discard.push(...player.hand);
      player.hand = [];
    }
    player.currentBet = 0;
    player.folded = false;
    player.burnedThisRound = false;
    player.lastFoldRewards = [];
    player.marketSubsidy = 0;
  }

  let houseBonus = round <= 4 ? 4 : round <= 8 ? 6 : 8;
  if (state.config?.wildRounds === true) {
    const wildCard = drawWildCardForRound(round, rng);
    if (wildCard !== null) {
      state.activeWildCard = wildCard;
      events.push({ type: "WILD_ROUND_REVEALED", round, card: { ...wildCard } });
      if (wildCard.id === "red-double-house") houseBonus += 6;
      if (wildCard.id === "red-high-stakes") houseBonus += 4;
      if (wildCard.id === "blue-jackpot-pot") houseBonus += 12;
      if (wildCard.id === "blue-joker-dividend") {
        for (const player of players) {
          if (player.jokers.length > 0) {
            player.chips += player.jokers.length * 2;
          }
        }
      }
    }
  }
  state.pot += houseBonus;
  events.push({ type: "ROUND_STARTED", round, blind: state.currentBlind, houseBonus });

  for (const player of players) {
    const payment = Math.min(state.currentBlind, Math.max(0, player.chips));
    if (payment > 0) {
      player.chips -= payment;
      state.pot += payment;
    }
  }

  for (const player of players) {
    const cardsToDraw = holdemDlc ? HOLDEM_HOLE_CARD_COUNT : STARTING_HAND_SIZE;
    const drawn = drawCardsForPlayer(player, cardsToDraw, rng);
    events.push({ type: "CARD_DEALT", playerId: player.playerId, count: drawn });
    const modifiers = runHooks(state, player.playerId, "DEAL", rng, events);
    const extraDraw = getExtraDraw(modifiers);
    if (!holdemDlc && extraDraw > 0) {
      const extraDrawn = drawCardsForPlayer(player, extraDraw, rng);
      if (extraDrawn > 0) {
        events.push({ type: "CARD_DEALT", playerId: player.playerId, count: extraDrawn });
      }
    }
  }

  if (holdemDlc) {
    const communityDeck = createCommunityDeck(rng, round);
    state.communityCards = communityDeck.splice(0, HOLDEM_FLOP_CARD_COUNT);
    state.communityDeck = communityDeck;
    events.push({
      type: "COMMUNITY_DEALT",
      street: "FLOP",
      count: HOLDEM_FLOP_CARD_COUNT,
    });
  }

  state.phase = "BURN";
  const first = firstPlayerAfterDealer(state, (player) => !player.folded);
  state.activePlayerId = first?.playerId ?? null;
}

function handleStartGame(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  if (state.phase !== "LOBBY") {
    throw new EngineError("INVALID_PHASE", "The game can only start from the LOBBY phase.");
  }
  if (actorId !== state.hostPlayerId) {
    throw new EngineError("NOT_HOST", "Only the room host can start the game.");
  }
  if (state.players.length < MIN_PLAYERS) {
    throw new EngineError(
      "NOT_ENOUGH_PLAYERS",
      `At least ${MIN_PLAYERS} players are required to start the game.`,
    );
  }

  const players = orderedPlayers(state);
  const holdemDlc = isHoldemDlc(state);
  state.players = players;
  state.round = 1;
  state.phase = "DEAL";
  state.pot = 0;
  state.currentBlind = 0;
  state.highestBet = 0;
  state.activePlayerId = null;
  state.dealerSeatIndex = players[0]?.seatIndex ?? 0;

  for (const player of players) {
    player.chips = INITIAL_CHIPS;
    player.currentBet = 0;
    player.folded = false;
    player.burnedThisRound = false;
    player.hasLoan = false;
    player.deck = shuffleWithRng(
      holdemDlc ? createHoldemStartingDeck(player.playerId) : createStartingDeck(player.playerId),
      rng,
    );
    player.hand = [];
    player.discard = [];
    player.burnedCards = [];
    player.lastFoldRewards = [];
    player.jokers = [];
  }

  const marketDeck = createInitialMarketDeck(rng);
  state.marketRow = marketDeck.splice(0, MARKET_ROW_SIZE);
  state.marketDeck = marketDeck;
  state.jokerRow = createInitialJokerRow(rng, JOKER_ROW_SIZE);
  state.showdown = null;

  beginRound(state, 1, rng, events);
}

function isBurnDecisionDone(state: DraftState, playerId: string): boolean {
  if (hasActed(state, "burnActedPlayerIds", playerId)) return true;
  return state.players.some((player) => player.playerId === playerId && player.burnedThisRound);
}

function advanceAfterBettingStreet(state: DraftState, events: DomainEvent[]): void {
  if (isHoldemDlc(state) && state.bettingStreet === "FLOP") {
    advanceHoldemToRiver(state, events);
    return;
  }
  resolveShowdown(state, events);
}

function beginBetting(state: DraftState, events: DomainEvent[]): void {
  state.phase = "BETTING";
  state.highestBet = 0;
  state.actedPlayerIds = [];
  for (const player of state.players) player.currentBet = 0;
  const first = firstPlayerAfterDealer(state, (player) => !player.folded && player.chips > 0);
  state.activePlayerId = first?.playerId ?? null;
  if (first === undefined) {
    advanceAfterBettingStreet(state, events);
  }
}

function advanceHoldemToRiver(state: DraftState, events: DomainEvent[]): void {
  const communityDeck = state.communityDeck ?? [];
  const revealed = communityDeck.splice(0, HOLDEM_RIVER_CARD_COUNT);
  state.communityDeck = communityDeck;
  state.communityCards = [...(state.communityCards ?? []), ...revealed];
  state.bettingStreet = "RIVER";
  events.push({
    type: "COMMUNITY_DEALT",
    street: "RIVER",
    count: revealed.length,
  });
  beginBetting(state, events);
}

function completeBurnDecision(state: DraftState, actorId: string, events: DomainEvent[]): void {
  markActed(state, "burnActedPlayerIds", actorId);
  const next = findNextPlayer(
    state,
    actorId,
    (player) => !player.folded && !isBurnDecisionDone(state, player.playerId),
  );
  if (next !== undefined) {
    state.activePlayerId = next.playerId;
    return;
  }
  beginBetting(state, events);
}

function handleBurnCard(
  state: DraftState,
  actorId: string,
  cardInstanceId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const player = requireActivePlayer(state, actorId, "BURN");
  if (isBurnDecisionDone(state, actorId)) {
    throw new EngineError(
      "ALREADY_ACTED",
      `Player "${actorId}" has already finished the burn step this round.`,
    );
  }
  const cardIndex = player.hand.findIndex((card) => card.instanceId === cardInstanceId);
  if (cardIndex === -1) {
    throw new EngineError(
      "CARD_NOT_IN_HAND",
      `Card "${cardInstanceId}" is not in player "${actorId}"'s hand.`,
    );
  }
  const [burnedCard] = player.hand.splice(cardIndex, 1);
  if (burnedCard === undefined) {
    throw new EngineError(
      "CARD_NOT_IN_HAND",
      `Card "${cardInstanceId}" is not in player "${actorId}" hand.`,
    );
  }
  const burnedCards = player.burnedCards ?? [];
  burnedCards.push(burnedCard);
  player.burnedCards = burnedCards;
  events.push({ type: "CARD_BURNED", playerId: actorId, cardInstanceId });
  const modifiers = runHooks(state, actorId, "BURN", rng, events);
  if (!isHoldemDlc(state)) {
    const drawn = drawCardsForPlayer(player, 1 + getExtraDraw(modifiers), rng);
    if (drawn > 0) {
      events.push({ type: "CARD_DEALT", playerId: actorId, count: drawn });
    }
  }
  player.burnedThisRound = true;
  if (state.activeWildCard?.id === "red-rich-burn") {
    player.chips += 4;
  } else if (state.activeWildCard?.id === "blue-burn-jackpot") {
    player.chips += 6;
    state.pot += 4;
  }
  completeBurnDecision(state, actorId, events);
}

function handleDiscardCard(
  state: DraftState,
  actorId: string,
  cardInstanceId: string,
  events: DomainEvent[],
): void {
  const player = requireActivePlayer(state, actorId, "BURN");
  if (!isHoldemDlc(state)) {
    throw new EngineError(
      "INVALID_INTENT",
      "DISCARD_CARD is only available when the Hold'em DLC is enabled.",
    );
  }
  if (isBurnDecisionDone(state, actorId)) {
    throw new EngineError(
      "ALREADY_ACTED",
      `Player "${actorId}" has already finished the burn step this round.`,
    );
  }
  const cardIndex = player.hand.findIndex((card) => card.instanceId === cardInstanceId);
  if (cardIndex === -1) {
    throw new EngineError(
      "CARD_NOT_IN_HAND",
      `Card "${cardInstanceId}" is not in player "${actorId}"'s hand.`,
    );
  }
  const [discardedCard] = player.hand.splice(cardIndex, 1);
  if (discardedCard === undefined) {
    throw new EngineError(
      "CARD_NOT_IN_HAND",
      `Card "${cardInstanceId}" is not in player "${actorId}"'s hand.`,
    );
  }
  player.discard.push(discardedCard);
  events.push({ type: "CARD_DISCARDED", playerId: actorId, cardInstanceId });
  completeBurnDecision(state, actorId, events);
}

function handleSkipBurn(state: DraftState, actorId: string, events: DomainEvent[]): void {
  const player = requireActivePlayer(state, actorId, "BURN");
  if (isHoldemDlc(state) && player.hand.length > HOLDEM_KEEP_CARD_COUNT) {
    throw new EngineError("MUST_REDUCE_HAND", "德州模式下必须烧毁或弃置 1 张底牌，保留 4 张底牌。");
  }
  if (isBurnDecisionDone(state, actorId)) {
    throw new EngineError(
      "ALREADY_ACTED",
      `Player "${actorId}" has already finished the burn step this round.`,
    );
  }
  completeBurnDecision(state, actorId, events);
}

function resolveShowdown(state: DraftState, events: DomainEvent[]): void {
  const active = orderedPlayers(state).filter((player) => !player.folded);
  const evaluated: Array<{ player: ServerPlayerState; evaluation: HandEvaluation }> = [];
  const evaluationsByPlayerId = new Map<string, HandEvaluation>();
  const holdemDlc = isHoldemDlc(state);
  for (const player of active) {
    const evaluation = holdemDlc
      ? evaluateHoldemShowdown(state, player)
      : evaluateForShowdown(player.hand);
    if (evaluation !== null) {
      evaluated.push({ player, evaluation });
      evaluationsByPlayerId.set(player.playerId, evaluation);
    }
  }

  let winners: ServerPlayerState[];
  const firstEntry = evaluated[0];
  if (firstEntry === undefined) {
    winners = active;
  } else {
    let best = firstEntry.evaluation;
    for (const entry of evaluated) {
      if (compareHands(entry.evaluation, best) > 0) best = entry.evaluation;
    }
    winners = evaluated
      .filter((entry) => compareHands(entry.evaluation, best) === 0)
      .map((entry) => entry.player);
  }

  const pot = Math.max(0, state.pot);
  const share = winners.length > 0 ? Math.floor(pot / winners.length) : 0;
  let remainder = winners.length > 0 ? pot - share * winners.length : 0;
  for (const winner of winners) {
    let payout = share;
    if (remainder > 0) {
      payout += 1;
      remainder -= 1;
    }
    winner.chips += payout;
    const wildId = state.activeWildCard?.id;
    const winnerCards = [...winner.hand, ...(state.communityCards ?? [])];
    if (
      wildId === "red-flush-fever" &&
      winnerCards.filter((c) => c.suit === "hearts").length >= 2
    ) {
      winner.chips += 6;
    } else if (
      wildId === "blue-pair-bounty" &&
      (evaluationsByPlayerId.get(winner.playerId)?.category ?? 0) >= 2
    ) {
      winner.chips += 10;
    } else if (wildId === "blue-spade-crown" && winnerCards.some((c) => c.suit === "spades")) {
      winner.chips += 8;
    }
  }
  state.pot = 0;

  const winnerIds = winners.map((player) => player.playerId);
  const winnerSet = new Set(winnerIds);
  events.push({ type: "POT_AWARDED", winnerIds, amount: pot });

  state.showdown = {
    round: state.round,
    potAwarded: pot,
    winnerIds,
    entries: active.map((player) => ({
      playerId: player.playerId,
      displayName: player.displayName,
      handCategoryName: evaluationsByPlayerId.get(player.playerId)?.categoryName ?? "High Card",
      isWinner: winnerSet.has(player.playerId),
      revealedHand: player.hand.map(cloneCard),
    })),
    wonByFold: active.length === 1,
  };

  state.actedPlayerIds = [];
  state.burnActedPlayerIds = [];
  state.marketActedPlayerIds = [];
  const eligible = active.filter((player) => !winnerSet.has(player.playerId));
  const eligibleIds = eligible.map((player) => player.playerId);
  state.marketEligiblePlayerIds = eligibleIds;

  for (const player of state.players) {
    if (eligibleIds.includes(player.playerId)) {
      const cat = evaluationsByPlayerId.get(player.playerId)?.category ?? 0;
      player.marketSubsidy = cat >= 3 ? 5 : cat === 2 ? 4 : cat === 1 ? 3 : 2;
    } else {
      player.marketSubsidy = 0;
    }
  }

  state.phase = "SHOWDOWN";
  const ordered = orderedPlayers(state);
  const nextActor =
    ordered.find((player) => !player.isBot && player.connected) ??
    ordered.find((player) => player.isBot) ??
    ordered[0];
  state.activePlayerId = nextActor?.playerId ?? null;
}

function handleContinueShowdown(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  if (state.phase !== "SHOWDOWN") {
    throw new EngineError(
      "INVALID_PHASE",
      `This action requires the SHOWDOWN phase, but the game is in ${state.phase}.`,
    );
  }
  requirePlayer(state, actorId);

  const summary = state.showdown ?? null;
  state.showdown = null;
  state.actedPlayerIds = [];
  state.burnActedPlayerIds = [];
  state.marketActedPlayerIds = [];

  let eligibleIds = state.marketEligiblePlayerIds;
  if (eligibleIds === undefined) {
    const winnerIds = new Set(summary?.winnerIds ?? []);
    eligibleIds = orderedPlayers(state)
      .filter((player) => !player.folded && !winnerIds.has(player.playerId))
      .map((player) => player.playerId);
  }
  state.marketEligiblePlayerIds = [...eligibleIds];

  if (eligibleIds.length > 0) {
    state.phase = "MARKET";
    const eligibleSet = new Set(eligibleIds);
    const first = firstPlayerAfterDealer(state, (player) => eligibleSet.has(player.playerId));
    state.activePlayerId = first?.playerId ?? eligibleIds[0] ?? null;
    return;
  }

  state.activePlayerId = null;
  finishOrAdvanceRound(state, rng, events);
}

function finishOrAdvanceRound(state: DraftState, rng: SeededRng, events: DomainEvent[]): void {
  if (state.config?.earlyWin60 === true && state.players.some((player) => player.chips >= 60)) {
    finishGame(state, events);
    return;
  }
  if (state.round < state.maxRounds) {
    beginRound(state, state.round + 1, rng, events);
    return;
  }
  finishGame(state, events);
}

function finishGame(state: DraftState, events: DomainEvent[]): void {
  for (const player of state.players) {
    const repayment = player.hasLoan ? LOAN_REPAYMENT : 0;
    player.chips = Math.max(0, player.chips - repayment);
  }
  state.phase = "GAME_OVER";
  state.activePlayerId = null;
  state.pot = 0;
  ensureTracking(state);
  state.actedPlayerIds = [];
  state.burnActedPlayerIds = [];
  state.marketActedPlayerIds = [];
  state.marketEligiblePlayerIds = [];

  const standings = orderedPlayers(state)
    .slice()
    .sort(
      (left, right) =>
        right.chips - left.chips ||
        left.seatIndex - right.seatIndex ||
        left.playerId.localeCompare(right.playerId),
    )
    .map((player) => ({ playerId: player.playerId, chips: player.chips }));
  events.push({ type: "GAME_ENDED", standings });
}

function finishBettingAction(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const active = orderedPlayers(state).filter((player) => !player.folded);
  if (active.length <= 1) {
    resolveShowdown(state, events);
    return;
  }
  const acted = new Set(state.actedPlayerIds ?? []);
  const complete = active.every(
    (player) =>
      player.chips <= 0 || (acted.has(player.playerId) && player.currentBet >= state.highestBet),
  );
  if (complete) {
    advanceAfterBettingStreet(state, events);
    return;
  }
  const next = findNextPlayer(
    state,
    actorId,
    (player) => !player.folded && player.chips > 0 && !acted.has(player.playerId),
  );
  if (next === undefined) {
    advanceAfterBettingStreet(state, events);
    return;
  }
  state.activePlayerId = next.playerId;
}

function handleCall(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const player = requireActivePlayer(state, actorId, "BETTING");
  const modifiers = runHooks(state, actorId, "CALL", rng, events);
  const discount = getDiscount(modifiers, "callDiscount");
  const owed = Math.max(0, state.highestBet - player.currentBet);
  const fullCost = owed > 0 ? Math.max(1, owed - discount) : 0;
  const payment = Math.min(fullCost, Math.max(0, player.chips));
  player.chips -= payment;
  if (payment >= fullCost) {
    player.currentBet = Math.max(player.currentBet, state.highestBet);
  } else {
    player.currentBet += payment;
  }
  state.pot += payment;
  events.push({ type: "BET_PLACED", playerId: actorId, amount: payment, isRaise: false });
  markActed(state, "actedPlayerIds", actorId);
  finishBettingAction(state, actorId, rng, events);
}

function handleRaise(
  state: DraftState,
  actorId: string,
  amount: number,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const player = requireActivePlayer(state, actorId, "BETTING");
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new EngineError("INVALID_INTENT", "RAISE amount must be a positive integer.");
  }
  runHooks(state, actorId, "RAISE", rng, events);
  const nextHighest = state.highestBet + amount;
  const cost = nextHighest - player.currentBet;
  if (cost <= 0) {
    throw new EngineError("INVALID_INTENT", "RAISE must increase the current highest bet.");
  }
  if (cost > player.chips) {
    throw new EngineError(
      "INSUFFICIENT_CHIPS",
      `Player "${actorId}" needs ${cost} chips to raise but only has ${player.chips}.`,
    );
  }
  player.chips -= cost;
  player.currentBet = nextHighest;
  state.highestBet = nextHighest;
  state.pot += cost;
  if (state.activeWildCard?.id === "red-high-stakes") state.pot += 2;
  if (state.activeWildCard?.id === "blue-high-roller") state.pot += 3;
  events.push({ type: "BET_PLACED", playerId: actorId, amount: cost, isRaise: true });
  state.actedPlayerIds = [actorId];
  finishBettingAction(state, actorId, rng, events);
}

function handleFold(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const player = requireActivePlayer(state, actorId, "BETTING");
  player.folded = true;
  events.push({ type: "PLAYER_FOLDED", playerId: actorId });
  const modifiers = runHooks(state, actorId, "FOLD", rng, events);
  const wildFoldExtra = state.activeWildCard?.id === "red-double-fold-card" ? 1 : 0;
  if (state.activeWildCard?.id === "red-fold-windfall") {
    player.chips += 4;
  }
  player.lastFoldRewards = drawMarketCardsToDiscard(
    state,
    player,
    1 + getExtraDraw(modifiers) + wildFoldExtra,
  );
  markActed(state, "actedPlayerIds", actorId);
  finishBettingAction(state, actorId, rng, events);
}

function handleTakeLoan(state: DraftState, actorId: string): void {
  const player = requireActivePlayer(state, actorId, "BETTING");
  if (player.hasLoan) {
    throw new EngineError(
      "LOAN_ALREADY_TAKEN",
      `Player "${actorId}" has already taken a loan this game.`,
    );
  }
  player.chips += LOAN_AMOUNT;
  player.hasLoan = true;
}

function ensureMarketEligibility(state: DraftState): string[] {
  if (state.marketEligiblePlayerIds === undefined) {
    state.marketEligiblePlayerIds = orderedPlayers(state)
      .filter((player) => !player.folded)
      .map((player) => player.playerId);
  }
  return state.marketEligiblePlayerIds;
}

function requireMarketActor(
  state: DraftState,
  actorId: string,
  eligibleIds: readonly string[],
): ServerPlayerState {
  if (state.phase !== "MARKET") {
    throw new EngineError("INVALID_PHASE", "Shopping is only allowed during the MARKET phase.");
  }
  const player = requirePlayer(state, actorId);
  if (state.activePlayerId !== actorId) {
    throw new EngineError("NOT_YOUR_TURN", `It is not "${actorId}"'s turn to shop.`);
  }
  if (!eligibleIds.includes(actorId)) {
    throw new EngineError(
      "NOT_YOUR_TURN",
      `Player "${actorId}" is not eligible to shop this round.`,
    );
  }
  if (hasActed(state, "marketActedPlayerIds", actorId)) {
    throw new EngineError("ALREADY_ACTED", `Player "${actorId}" has already shopped this round.`);
  }
  if (player.folded) {
    throw new EngineError("PLAYER_FOLDED", `Player "${actorId}" folded and cannot shop.`);
  }
  return player;
}

function advanceMarket(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const eligibleIds = ensureMarketEligibility(state);
  const acted = new Set(state.marketActedPlayerIds ?? []);
  const remaining = eligibleIds.filter((playerId) => !acted.has(playerId));
  if (remaining.length === 0) {
    state.activePlayerId = null;
    state.marketEligiblePlayerIds = [];
    state.marketActedPlayerIds = [];
    finishOrAdvanceRound(state, rng, events);
    return;
  }
  const players = orderedPlayers(state);
  const actorIndex = players.findIndex((player) => player.playerId === actorId);
  let next: ServerPlayerState | undefined;
  for (let offset = 1; offset <= players.length; offset += 1) {
    const candidate = players[(actorIndex + offset) % players.length];
    if (candidate !== undefined && remaining.includes(candidate.playerId)) {
      next = candidate;
      break;
    }
  }
  if (next === undefined) {
    next = orderedPlayers(state).find((player) => remaining.includes(player.playerId));
  }
  if (next === undefined) {
    state.activePlayerId = null;
    state.marketEligiblePlayerIds = [];
    state.marketActedPlayerIds = [];
    finishOrAdvanceRound(state, rng, events);
    return;
  }
  state.activePlayerId = next.playerId;
}

function refillJokerRow(state: DraftState, rng: SeededRng): void {
  if (state.jokerRow.length >= JOKER_ROW_SIZE) return;
  const unavailable = new Set<string>();
  for (const joker of state.jokerRow) unavailable.add(joker.defId);
  for (const player of state.players) {
    for (const joker of player.jokers) unavailable.add(joker.defId);
  }
  const candidates = JOKER_CATALOG.filter((entry) => !unavailable.has(entry.defId));
  while (state.jokerRow.length < JOKER_ROW_SIZE && candidates.length > 0) {
    const [entry] = candidates.splice(rng.nextInt(candidates.length), 1);
    if (entry === undefined) break;
    state.jokerRow.push({
      instanceId: `joker:${entry.defId}`,
      defId: entry.defId,
      name: entry.name,
      trigger: entry.trigger,
      effectText: entry.effectText,
      cost: entry.cost,
    });
  }
}

function handleBuyCard(
  state: DraftState,
  actorId: string,
  targetId: string,
  targetType: "market_card" | "joker",
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const eligibleIds = ensureMarketEligibility(state);
  const player = requireMarketActor(state, actorId, eligibleIds);

  let targetIndex = -1;
  let baseCost = 0;
  let defId = "";
  if (targetType === "market_card") {
    targetIndex = state.marketRow.findIndex(
      (card) => card.instanceId === targetId || card.defId === targetId,
    );
    if (targetIndex === -1) {
      throw new EngineError("INVALID_TARGET", `Market card "${targetId}" is not available.`);
    }
    const card = state.marketRow[targetIndex];
    if (card === undefined) {
      throw new EngineError("INVALID_TARGET", `Market card "${targetId}" is not available.`);
    }
    baseCost = Math.max(0, Math.trunc(card.cost ?? 0));
    defId = card.defId;
  } else if (targetType === "joker") {
    targetIndex = state.jokerRow.findIndex(
      (joker) => joker.instanceId === targetId || joker.defId === targetId,
    );
    if (targetIndex === -1) {
      throw new EngineError("INVALID_TARGET", `Joker "${targetId}" is not available.`);
    }
    const joker = state.jokerRow[targetIndex];
    if (joker === undefined) {
      throw new EngineError("INVALID_TARGET", `Joker "${targetId}" is not available.`);
    }
    baseCost = Math.max(0, Math.trunc(joker.cost));
    defId = joker.defId;
  } else {
    throw new EngineError(
      "INVALID_INTENT",
      "BUY_CARD targetType must be either market_card or joker.",
    );
  }

  const modifiers = runHooks(state, actorId, "BUY", rng, events);
  const discount = getDiscount(modifiers, "buyDiscount");
  const subsidy = Math.max(0, Math.trunc(player.marketSubsidy ?? 0));
  const wildDiscount =
    state.activeWildCard?.id === "red-free-market"
      ? 3
      : state.activeWildCard?.id === "blue-market-spree"
        ? 5
        : 0;
  const cost = Math.max(0, baseCost - discount - subsidy - wildDiscount);
  if (player.chips < cost) {
    throw new EngineError(
      "INSUFFICIENT_CHIPS",
      `Player "${actorId}" needs ${cost} chips to buy "${defId}" but only has ${player.chips}.`,
    );
  }
  player.chips -= cost;

  if (targetType === "market_card") {
    const [bought] = state.marketRow.splice(targetIndex, 1);
    if (bought !== undefined) player.discard.push(bought);
    const restock = state.marketDeck.shift();
    if (restock !== undefined) state.marketRow.push(restock);
  } else {
    const [bought] = state.jokerRow.splice(targetIndex, 1);
    if (bought !== undefined) player.jokers.push(bought);
    refillJokerRow(state, rng);
  }

  events.push({ type: "CARD_BOUGHT", playerId: actorId, defId, cost });
  markActed(state, "marketActedPlayerIds", actorId);
  advanceMarket(state, actorId, rng, events);
}

function handleSkipBuy(
  state: DraftState,
  actorId: string,
  rng: SeededRng,
  events: DomainEvent[],
): void {
  const eligibleIds = ensureMarketEligibility(state);
  requireMarketActor(state, actorId, eligibleIds);
  markActed(state, "marketActedPlayerIds", actorId);
  advanceMarket(state, actorId, rng, events);
}

function handleSetRoomConfig(
  state: DraftState,
  actorId: string,
  patch: {
    holdemDlc?: boolean | undefined;
    earlyWin60?: boolean | undefined;
    wildRounds?: boolean | undefined;
  },
): void {
  if (state.phase !== "LOBBY") {
    throw new EngineError(
      "INVALID_PHASE",
      "Room configuration can only be changed during the LOBBY phase.",
    );
  }
  if (actorId !== state.hostPlayerId) {
    throw new EngineError("NOT_HOST", "Only the room host can change the room configuration.");
  }
  const current = state.config ?? { holdemDlc: false };
  state.config = {
    holdemDlc: patch.holdemDlc ?? current.holdemDlc,
    earlyWin60: patch.earlyWin60 ?? current.earlyWin60 ?? false,
    wildRounds: patch.wildRounds ?? current.wildRounds ?? false,
  };
}

export function reduceEngineAction(
  state: EngineState,
  actorId: string,
  intent: ClientIntent,
  rng: SeededRng,
): ReduceResult {
  const draft = cloneEngineState(state);
  ensureTracking(draft);
  const events: DomainEvent[] = [];

  switch (intent.type) {
    case "SET_ROOM_CONFIG":
      handleSetRoomConfig(draft, actorId, {
        holdemDlc: intent.holdemDlc,
        earlyWin60: intent.earlyWin60,
        wildRounds: intent.wildRounds,
      });
      break;
    case "START_GAME":
      handleStartGame(draft, actorId, rng, events);
      break;
    case "BURN_CARD":
      handleBurnCard(draft, actorId, intent.cardInstanceId, rng, events);
      break;
    case "DISCARD_CARD":
      handleDiscardCard(draft, actorId, intent.cardInstanceId, events);
      break;
    case "SKIP_BURN":
      handleSkipBurn(draft, actorId, events);
      break;
    case "CALL":
      handleCall(draft, actorId, rng, events);
      break;
    case "RAISE":
      handleRaise(draft, actorId, intent.amount, rng, events);
      break;
    case "FOLD":
      handleFold(draft, actorId, rng, events);
      break;
    case "TAKE_LOAN":
      handleTakeLoan(draft, actorId);
      break;
    case "BUY_CARD":
      handleBuyCard(draft, actorId, intent.targetId, intent.targetType, rng, events);
      break;
    case "SKIP_BUY":
      handleSkipBuy(draft, actorId, rng, events);
      break;
    case "CONTINUE_SHOWDOWN":
      handleContinueShowdown(draft, actorId, rng, events);
      break;
    case "JOIN_ROOM":
    case "ADD_BOT":
    case "REMOVE_BOT":
    case "DESTROY_ROOM":
      throw new EngineError(
        "INVALID_INTENT",
        `Intent "${intent.type}" is handled by the room layer, not the engine reducer.`,
      );
    default:
      throw new EngineError("INVALID_INTENT", "Unsupported intent.");
  }

  return { nextState: draft, events };
}
