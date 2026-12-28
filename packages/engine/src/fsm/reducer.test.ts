import type {
  CardInstance,
  ClientIntent,
  DomainEvent,
  JokerInstance,
  WildRoundCard,
} from "@decko/shared";
import { describe, expect, it } from "vitest";
import { BLUE_WILD_CARDS, RED_WILD_CARDS } from "../dlc/wild-rounds";
import {
  EngineError,
  type EngineState,
  JOKER_CATALOG,
  type ReduceResult,
  type SeededRng,
  type ServerPlayerState,
  addPlayerToLobby,
  chooseBotIntent,
  createLobbyState,
  createSeededRng,
  evaluateHand,
  reduceEngineAction,
  removePlayerFromLobby,
  setPlayerConnected,
} from "../index";

const HOST_ID = "host";
const ROOM_ID = "velvet-room";
const STRONG_HAND = [14, 14, 14, 5, 3] as const;
const WEAK_HAND = [2, 4, 6, 8, 11] as const;
const SUIT_PATTERN: readonly CardInstance["suit"][] = [
  "spades",
  "hearts",
  "clubs",
  "diamonds",
  "spades",
];

let cardSerial = 0;

function makeCard(rank: CardInstance["rank"], suit: CardInstance["suit"] = "spades"): CardInstance {
  cardSerial += 1;
  return {
    instanceId: `test-card-${cardSerial}`,
    defId: `test-def-${cardSerial}`,
    rank,
    suit,
    kind: "starting",
  };
}

function rigHand(player: ServerPlayerState, ranks: readonly CardInstance["rank"][]): void {
  player.hand = ranks.map((rank, index) => makeCard(rank, SUIT_PATTERN[index] ?? "clubs"));
}

function jokerFromCatalog(defId: string, instanceId = `test:${defId}`): JokerInstance {
  const entry = JOKER_CATALOG.find((joker) => joker.defId === defId);
  if (entry === undefined) throw new Error(`Unknown joker ${defId}`);
  return {
    instanceId,
    defId: entry.defId,
    name: entry.name,
    trigger: entry.trigger,
    effectText: entry.effectText,
    cost: entry.cost,
  };
}

function lobbyWith(playerCount: number, seed = 12345): EngineState {
  let state = createLobbyState({
    roomId: ROOM_ID,
    hostPlayerId: HOST_ID,
    hostDisplayName: "Host",
    seed,
  });
  for (let index = 1; index < playerCount; index += 1) {
    state = addPlayerToLobby(state, {
      playerId: `p${index}`,
      displayName: `Player ${index}`,
      isBot: true,
    });
  }
  return state;
}

function startedGame(playerCount: number, seed: number): EngineState {
  return reduceEngineAction(
    lobbyWith(playerCount, seed),
    HOST_ID,
    { type: "START_GAME" },
    createSeededRng(seed),
  ).nextState;
}

function playerById(state: EngineState, playerId: string): ServerPlayerState {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (player === undefined) throw new Error(`Missing player ${playerId}`);
  return player;
}

function activePlayer(state: EngineState): ServerPlayerState {
  const player = state.players.find((candidate) => candidate.playerId === state.activePlayerId);
  if (player === undefined) throw new Error(`No active player in phase ${state.phase}`);
  return player;
}

function sumChips(state: EngineState): number {
  return state.players.reduce((total, player) => total + player.chips, 0);
}

function expectEngineError(run: () => unknown, code: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe(code);
    return;
  }
  throw new Error(`Expected EngineError with code ${code}`);
}

function finishBurnPhase(state: EngineState): EngineState {
  let current = state;
  const rng = createSeededRng(1);
  let guard = 0;
  while (current.phase === "BURN") {
    guard += 1;
    if (guard > 16) throw new Error("BURN phase did not terminate");
    const actorId = current.activePlayerId;
    if (actorId === null) throw new Error("No active player during BURN");
    current = reduceEngineAction(current, actorId, { type: "SKIP_BURN" }, rng).nextState;
  }
  return current;
}

function toBetting(playerCount = 4, seed = 12345): EngineState {
  return finishBurnPhase(startedGame(playerCount, seed));
}

function rigWinningHandFor(state: EngineState, winnerId: string): void {
  for (const player of state.players) {
    rigHand(player, player.playerId === winnerId ? STRONG_HAND : WEAK_HAND);
  }
}

function playAllChecks(state: EngineState, rng: SeededRng): EngineState {
  let current = state;
  let guard = 0;
  while (current.phase === "BETTING") {
    guard += 1;
    if (guard > 16) throw new Error("BETTING phase did not terminate");
    const actorId = current.activePlayerId;
    if (actorId === null) throw new Error("No active bettor");
    current = reduceEngineAction(current, actorId, { type: "CALL" }, rng).nextState;
  }
  return current;
}

function continueShowdown(state: EngineState, rng: SeededRng, actorId?: string): EngineState {
  const actor = actorId ?? state.activePlayerId;
  if (actor === null) throw new Error("No active player during SHOWDOWN");
  return reduceEngineAction(state, actor, { type: "CONTINUE_SHOWDOWN" }, rng).nextState;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

interface BotGameRecord {
  intents: Array<ClientIntent["type"]>;
  events: DomainEvent[];
  startedRounds: Array<{ round: number; blind: number }>;
  showdownRounds: number[];
  state: EngineState;
  steps: number;
}

function playBotGame(seed: number, playerCount = 4, holdemDlc = false): BotGameRecord {
  const rng = createSeededRng(seed);
  let lobby = lobbyWith(playerCount, seed);
  if (holdemDlc) {
    lobby = reduceEngineAction(
      lobby,
      HOST_ID,
      { type: "SET_ROOM_CONFIG", holdemDlc: true },
      rng,
    ).nextState;
  }
  const startResult = reduceEngineAction(lobby, HOST_ID, { type: "START_GAME" }, rng);
  let state = startResult.nextState;
  const events: DomainEvent[] = [...startResult.events];
  const intents: Array<ClientIntent["type"]> = [];
  const showdownRounds: number[] = [];
  let steps = 0;

  while (state.phase !== "GAME_OVER") {
    steps += 1;
    if (steps > 50_000) throw new Error("Bot game exceeded its action budget");
    if (state.phase === "SHOWDOWN") showdownRounds.push(state.round);
    const actorId = state.activePlayerId;
    if (actorId === null) {
      throw new Error(`No active player during ${state.phase} in round ${state.round}`);
    }
    const intent = chooseBotIntent(state, actorId, rng);
    if (intent === null) {
      throw new Error(`Bot ${actorId} returned no intent during ${state.phase}`);
    }
    intents.push(intent.type);
    const result = reduceEngineAction(state, actorId, intent, rng);
    events.push(...result.events);
    state = result.nextState;
  }

  const startedRounds: Array<{ round: number; blind: number }> = [];
  for (const event of events) {
    if (event.type === "ROUND_STARTED") {
      startedRounds.push({ round: event.round, blind: event.blind });
    }
  }

  return { intents, events, startedRounds, showdownRounds, state, steps };
}

function holdemLobbyWith(playerCount: number, seed = 12345): EngineState {
  return reduceEngineAction(
    lobbyWith(playerCount, seed),
    HOST_ID,
    { type: "SET_ROOM_CONFIG", holdemDlc: true },
    createSeededRng(seed),
  ).nextState;
}

function startedHoldemGame(playerCount: number, seed: number): EngineState {
  return reduceEngineAction(
    holdemLobbyWith(playerCount, seed),
    HOST_ID,
    { type: "START_GAME" },
    createSeededRng(seed),
  ).nextState;
}

function finishHoldemBurnPhase(state: EngineState): EngineState {
  let current = state;
  const rng = createSeededRng(1);
  let guard = 0;
  while (current.phase === "BURN") {
    guard += 1;
    if (guard > 16) throw new Error("Hold'em BURN phase did not terminate");
    const actor = activePlayer(current);
    if (actor.hand.length > 4) {
      const card = actor.hand[actor.hand.length - 1] ?? actor.hand[0];
      if (card === undefined) throw new Error("Expected a card to discard during BURN");
      current = reduceEngineAction(
        current,
        actor.playerId,
        { type: "DISCARD_CARD", cardInstanceId: card.instanceId },
        rng,
      ).nextState;
    } else {
      current = reduceEngineAction(current, actor.playerId, { type: "SKIP_BURN" }, rng).nextState;
    }
  }
  return current;
}

function makeMarketCard(
  cost: number,
  rank: CardInstance["rank"] = 10,
  suit: CardInstance["suit"] = "clubs",
): CardInstance {
  const card = makeCard(rank, suit);
  return {
    ...card,
    defId: `test-market-${card.instanceId}`,
    kind: "market",
    title: "测试市场牌",
    effectText: "无钩子市场牌",
    cost,
  };
}

function wildCardById(id: string): WildRoundCard {
  const card = [...RED_WILD_CARDS, ...BLUE_WILD_CARDS].find((entry) => entry.id === id);
  if (card === undefined) throw new Error(`Unknown wild card ${id}`);
  return { ...card };
}

function setActiveWildRound(state: EngineState, id: string): EngineState {
  return {
    ...state,
    config: { ...(state.config ?? { holdemDlc: false }), wildRounds: true },
    activeWildCard: wildCardById(id),
  };
}

function enterNextRoundFromShowdown(
  state: EngineState,
  roundBefore: number,
  options: { wildIndex?: number } = {},
): ReduceResult {
  const prepared = {
    ...state,
    round: roundBefore,
    phase: "SHOWDOWN" as const,
    pot: 0,
    showdown: null,
    activePlayerId: HOST_ID,
    marketEligiblePlayerIds: [],
    ...(options.wildIndex === undefined ? {} : { activeWildCard: null }),
    ...(options.wildIndex === undefined
      ? {}
      : {
          config: { ...(state.config ?? { holdemDlc: false }), wildRounds: true },
        }),
  } as EngineState;
  let wildPicked = false;
  const rng: SeededRng = {
    next: () => 0,
    nextInt(maxExclusive: number): number {
      if (
        !wildPicked &&
        options.wildIndex !== undefined &&
        (maxExclusive === RED_WILD_CARDS.length || maxExclusive === BLUE_WILD_CARDS.length)
      ) {
        wildPicked = true;
        return Math.min(Math.max(0, options.wildIndex), maxExclusive - 1);
      }
      return 0;
    },
  };
  return reduceEngineAction(prepared, HOST_ID, { type: "CONTINUE_SHOWDOWN" }, rng);
}

function enterWildRound(state: EngineState, roundBefore: number, wildIndex: number): ReduceResult {
  return enterNextRoundFromShowdown(state, roundBefore, { wildIndex });
}

function marketWithTwoLosers(seed: number, wildId: string): EngineState {
  let state = toBetting(3, seed);
  rigHand(playerById(state, HOST_ID), [14, 14, 14, 13, 13]);
  rigHand(playerById(state, "p1"), WEAK_HAND);
  rigHand(playerById(state, "p2"), WEAK_HAND);
  const rng = createSeededRng(seed + 9);
  state = playAllChecks(state, rng);
  expect(state.phase).toBe("SHOWDOWN");
  expect(state.showdown?.winnerIds).toEqual([HOST_ID]);
  state = continueShowdown(state, rng, HOST_ID);
  expect(state.phase).toBe("MARKET");
  expect(state.activePlayerId).toBe("p1");
  return setActiveWildRound(state, wildId);
}

describe("lobby helpers", () => {
  it("creates a deterministic 20-chip lobby with twelve rounds and a host seat", () => {
    const state = createLobbyState({
      roomId: ROOM_ID,
      hostPlayerId: HOST_ID,
      hostDisplayName: "Host",
      seed: 7,
    });

    expect(state.roomId).toBe(ROOM_ID);
    expect(state.hostPlayerId).toBe(HOST_ID);
    expect(state.seed).toBe(7);
    expect(state.phase).toBe("LOBBY");
    expect(state.round).toBe(0);
    expect(state.maxRounds).toBe(12);
    expect(state.pot).toBe(0);
    expect(state.currentBlind).toBe(0);
    expect(state.highestBet).toBe(0);
    expect(state.activePlayerId).toBeNull();
    expect(state.dealerSeatIndex).toBe(0);
    expect(state.marketDeck).toEqual([]);
    expect(state.marketRow).toEqual([]);
    expect(state.jokerRow).toEqual([]);
    expect(state.showdown).toBeNull();
    expect(state.players).toHaveLength(1);
    expect(state.players[0]).toMatchObject({
      playerId: HOST_ID,
      displayName: "Host",
      seatIndex: 0,
      isBot: false,
      chips: 20,
      currentBet: 0,
      folded: false,
      burnedThisRound: false,
      hasLoan: false,
      connected: true,
      burnedCards: [],
      lastFoldRewards: [],
    });

    const first = createLobbyState({ roomId: "a", hostPlayerId: "h", hostDisplayName: "H" });
    const second = createLobbyState({ roomId: "a", hostPlayerId: "h", hostDisplayName: "H" });
    expect(first.seed).toBe(second.seed);
    expect(first).toEqual(second);
  });

  it("adds at most five players during LOBBY without mutating its input", () => {
    const lobby = lobbyWith(4, 7);
    expect(lobby.players).toHaveLength(4);
    const snapshot = JSON.parse(JSON.stringify(lobby)) as EngineState;

    const added = addPlayerToLobby(lobby, {
      playerId: "p4",
      displayName: "Fifth",
      isBot: true,
    });
    expect(added.players.map((player) => player.playerId)).toEqual([
      HOST_ID,
      "p1",
      "p2",
      "p3",
      "p4",
    ]);
    expect(added.players.map((player) => player.seatIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(playerById(added, "p4")).toMatchObject({
      displayName: "Fifth",
      isBot: true,
      chips: 20,
      connected: true,
    });
    expect(lobby).toEqual(snapshot);

    expectEngineError(
      () => addPlayerToLobby(added, { playerId: "p5", displayName: "Sixth" }),
      "ROOM_FULL",
    );
    expectEngineError(
      () => addPlayerToLobby(lobby, { playerId: "p1", displayName: "Duplicate" }),
      "PLAYER_ALREADY_EXISTS",
    );
    expectEngineError(
      () => addPlayerToLobby(startedGame(2, 7), { playerId: "late", displayName: "Late" }),
      "INVALID_PHASE",
    );
  });

  it("removes players, compacts seats, promotes a new host and tracks connectivity", () => {
    const lobby = lobbyWith(3, 11);
    const withoutP1 = removePlayerFromLobby(lobby, "p1");
    expect(withoutP1.players.map((player) => player.playerId)).toEqual([HOST_ID, "p2"]);
    expect(withoutP1.players.map((player) => player.seatIndex)).toEqual([0, 1]);
    expect(lobby.players).toHaveLength(3);

    const withoutHost = removePlayerFromLobby(lobby, HOST_ID);
    expect(withoutHost.hostPlayerId).toBe("p1");
    expect(withoutHost.players.map((player) => player.playerId)).toEqual(["p1", "p2"]);
    expect(withoutHost.players.map((player) => player.seatIndex)).toEqual([0, 1]);

    const rejoined = addPlayerToLobby(withoutHost, { playerId: "p9", displayName: "Nine" });
    expect(rejoined.players.map((player) => player.seatIndex)).toEqual([0, 1, 2]);

    const disconnected = setPlayerConnected(lobby, "p2", false);
    expect(playerById(disconnected, "p2").connected).toBe(false);
    expect(playerById(lobby, "p2").connected).toBe(true);

    expectEngineError(() => setPlayerConnected(lobby, "ghost", false), "PLAYER_NOT_FOUND");
    expectEngineError(() => removePlayerFromLobby(lobby, "ghost"), "PLAYER_NOT_FOUND");
    expectEngineError(() => removePlayerFromLobby(startedGame(2, 4), HOST_ID), "INVALID_PHASE");
  });
});

describe("START_GAME", () => {
  it("requires the host and at least two players", () => {
    const lobby = lobbyWith(3, 9);
    expectEngineError(
      () => reduceEngineAction(lobby, "p1", { type: "START_GAME" }, createSeededRng(1)),
      "NOT_HOST",
    );

    const solo = createLobbyState({
      roomId: "solo",
      hostPlayerId: HOST_ID,
      hostDisplayName: "Host",
      seed: 2,
    });
    expectEngineError(
      () => reduceEngineAction(solo, HOST_ID, { type: "START_GAME" }, createSeededRng(1)),
      "NOT_ENOUGH_PLAYERS",
    );

    const playing = startedGame(2, 5);
    expectEngineError(
      () => reduceEngineAction(playing, HOST_ID, { type: "START_GAME" }, createSeededRng(1)),
      "INVALID_PHASE",
    );
    expect(lobby.phase).toBe("LOBBY");
    expect(solo.phase).toBe("LOBBY");
  });

  it("deals starting decks, market rows, jokers and blinds into round-one BURN", () => {
    const lobby = lobbyWith(4, 2024);
    const result = reduceEngineAction(
      lobby,
      HOST_ID,
      { type: "START_GAME" },
      createSeededRng(2024),
    );
    const state = result.nextState;

    expect(state.phase).toBe("BURN");
    expect(state.round).toBe(1);
    expect(state.seed).toBe(2024);
    expect(state.currentBlind).toBe(2);
    expect(state.pot).toBe(12);
    expect(state.highestBet).toBe(0);
    expect(state.dealerSeatIndex).toBe(0);
    expect(state.marketRow).toHaveLength(4);
    expect(state.marketDeck).toHaveLength(48);
    expect(state.jokerRow).toHaveLength(3);
    expect(new Set(state.jokerRow.map((joker) => joker.defId)).size).toBe(3);
    expect(state.activePlayerId).toBe("p1");
    expect(state.showdown).toBeNull();

    const dealtInstanceIds = [
      ...state.players.flatMap((player) => [...player.deck, ...player.hand, ...player.discard]),
      ...state.marketRow,
      ...state.marketDeck,
    ].map((card) => card.instanceId);
    expect(new Set(dealtInstanceIds).size).toBe(108);

    for (const player of state.players) {
      expect(player.chips).toBe(18);
      expect(player.hand).toHaveLength(5);
      expect(player.deck).toHaveLength(9);
      expect(player.discard).toHaveLength(0);
      expect(player.jokers).toHaveLength(0);
      expect(player.currentBet).toBe(0);
      expect(player.folded).toBe(false);
      expect(player.burnedThisRound).toBe(false);
      expect(player.burnedCards).toEqual([]);
      expect(player.lastFoldRewards).toEqual([]);
      expect(player.hand.every((card) => card.kind === "starting")).toBe(true);
    }

    let roundStartedCount = 0;
    let cardDealtCount = 0;
    for (const event of result.events) {
      if (event.type === "ROUND_STARTED") {
        roundStartedCount += 1;
        expect(event).toEqual({ type: "ROUND_STARTED", round: 1, blind: 2, houseBonus: 4 });
      }
      if (event.type === "CARD_DEALT") {
        cardDealtCount += 1;
        expect(event.count).toBe(5);
      }
    }
    expect(roundStartedCount).toBe(1);
    expect(cardDealtCount).toBe(4);

    expect(lobby.phase).toBe("LOBBY");
    expect(lobby.pot).toBe(0);
    expect(lobby.players.every((player) => player.hand.length === 0)).toBe(true);
  });

  it("is deterministic for a given seed and reshuffles for a different seed", () => {
    const first = startedGame(4, 2024);
    const second = startedGame(4, 2024);
    const third = startedGame(4, 2025);

    expect(second).toEqual(first);
    expect(third.players[0]?.hand.map((card) => card.instanceId)).not.toEqual(
      first.players[0]?.hand.map((card) => card.instanceId),
    );
  });
});

describe("BURN phase", () => {
  it("burns a card permanently, draws a replacement and advances the active seat", () => {
    const state = startedGame(3, 77);
    const actor = activePlayer(state);
    const burnedCard = actor.hand[1];
    if (burnedCard === undefined) throw new Error("Expected a second card in hand");
    const deckBefore = actor.deck.length;
    const potBefore = state.pot;

    const result = reduceEngineAction(
      state,
      actor.playerId,
      { type: "BURN_CARD", cardInstanceId: burnedCard.instanceId },
      createSeededRng(91),
    );
    const next = result.nextState;
    const after = playerById(next, actor.playerId);

    expect(after.hand).toHaveLength(5);
    expect(after.hand.some((card) => card.instanceId === burnedCard.instanceId)).toBe(false);
    expect(after.deck).toHaveLength(deckBefore - 1);
    expect(after.discard.some((card) => card.instanceId === burnedCard.instanceId)).toBe(false);
    expect(after.burnedCards?.map((card) => card.instanceId)).toEqual([burnedCard.instanceId]);
    expect(after.burnedThisRound).toBe(true);
    expect(next.phase).toBe("BURN");
    expect(next.activePlayerId).not.toBe(actor.playerId);
    expect(next.pot).toBe(potBefore);
    expect(result.events).toContainEqual({
      type: "CARD_BURNED",
      playerId: actor.playerId,
      cardInstanceId: burnedCard.instanceId,
    });
    expect(
      result.events.some(
        (event) =>
          event.type === "CARD_DEALT" && event.playerId === actor.playerId && event.count === 1,
      ),
    ).toBe(true);

    expect(actor.hand).toHaveLength(5);
    expect(actor.burnedThisRound).toBe(false);
  });

  it("accumulates burned cards across rounds without returning them to hand or discard", () => {
    let state = startedGame(2, 90);
    const rng = createSeededRng(15);
    const firstBurner = activePlayer(state);
    const firstBurned = firstBurner.hand[0];
    if (firstBurned === undefined) throw new Error("Expected a card to burn");
    state = reduceEngineAction(
      state,
      firstBurner.playerId,
      { type: "BURN_CARD", cardInstanceId: firstBurned.instanceId },
      rng,
    ).nextState;
    expect(
      playerById(state, firstBurner.playerId).burnedCards?.map((card) => card.instanceId),
    ).toEqual([firstBurned.instanceId]);

    state = finishBurnPhase(state);
    rigWinningHandFor(state, firstBurner.playerId);
    state = playAllChecks(state, rng);
    expect(state.phase).toBe("SHOWDOWN");
    state = continueShowdown(state, rng);
    let marketGuard = 0;
    while (state.phase === "MARKET") {
      marketGuard += 1;
      if (marketGuard > 8) throw new Error("MARKET phase did not terminate");
      const buyerId = state.activePlayerId;
      if (buyerId === null) throw new Error("Expected an active shopper");
      state = reduceEngineAction(state, buyerId, { type: "SKIP_BUY" }, rng).nextState;
    }
    expect(state.phase).toBe("BURN");
    expect(state.round).toBe(2);
    expect(state.activePlayerId).not.toBe(firstBurner.playerId);
    expect(
      playerById(state, firstBurner.playerId).burnedCards?.map((card) => card.instanceId),
    ).toEqual([firstBurned.instanceId]);

    const firstActorId = state.activePlayerId;
    if (firstActorId === null) throw new Error("Expected an active burner");
    state = reduceEngineAction(state, firstActorId, { type: "SKIP_BURN" }, rng).nextState;
    expect(state.phase).toBe("BURN");
    expect(state.activePlayerId).toBe(firstBurner.playerId);
    const secondBurned = playerById(state, firstBurner.playerId).hand[0];
    if (secondBurned === undefined) throw new Error("Expected a second card to burn");
    state = reduceEngineAction(
      state,
      firstBurner.playerId,
      { type: "BURN_CARD", cardInstanceId: secondBurned.instanceId },
      rng,
    ).nextState;
    const afterSecondBurn = playerById(state, firstBurner.playerId);
    expect(afterSecondBurn.burnedCards?.map((card) => card.instanceId)).toEqual([
      firstBurned.instanceId,
      secondBurned.instanceId,
    ]);
    expect(afterSecondBurn.hand.map((card) => card.instanceId)).not.toContain(
      secondBurned.instanceId,
    );
    expect(afterSecondBurn.discard.map((card) => card.instanceId)).not.toContain(
      firstBurned.instanceId,
    );
    expect(afterSecondBurn.discard.map((card) => card.instanceId)).not.toContain(
      secondBurned.instanceId,
    );
  });

  it("applies BURN hook rewards and pot bonuses", () => {
    const state = startedGame(2, 5);
    const actor = activePlayer(state);
    actor.jokers = [jokerFromCatalog("joker-ember-alchemy")];
    const card = actor.hand[0];
    if (card === undefined) throw new Error("Expected a card in hand");
    const chipsBefore = actor.chips;
    const potBefore = state.pot;

    const result = reduceEngineAction(
      state,
      actor.playerId,
      { type: "BURN_CARD", cardInstanceId: card.instanceId },
      createSeededRng(3),
    );
    const after = playerById(result.nextState, actor.playerId);

    expect(after.chips).toBe(chipsBefore + 4);
    expect(result.nextState.pot).toBe(potBefore);
    expect(
      result.events.some(
        (event) => event.type === "JOKER_TRIGGERED" && event.playerId === actor.playerId,
      ),
    ).toBe(true);
  });

  it("opens BETTING only after every player has finished the burn decision", () => {
    let state = startedGame(3, 21);
    expect(state.phase).toBe("BURN");
    const order: string[] = [];

    for (let step = 0; step < 3; step += 1) {
      const actor = activePlayer(state);
      order.push(actor.playerId);
      const result = reduceEngineAction(
        state,
        actor.playerId,
        { type: "SKIP_BURN" },
        createSeededRng(1),
      );
      expect(result.events.some((event) => event.type === "CARD_BURNED")).toBe(false);
      state = result.nextState;
      if (step < 2) expect(state.phase).toBe("BURN");
    }

    expect(new Set(order).size).toBe(3);
    expect(state.phase).toBe("BETTING");
    expect(state.highestBet).toBe(0);
    expect(state.activePlayerId).toBe("p1");
    expect(state.players.every((player) => player.currentBet === 0)).toBe(true);
    expect(state.players.every((player) => !player.burnedThisRound)).toBe(true);
    expect(state.players.every((player) => player.hand.length === 5)).toBe(true);
  });

  it("rejects burn intents with a missing card, wrong player or wrong phase", () => {
    const state = startedGame(3, 8);
    const actor = activePlayer(state);
    const other = state.players.find((player) => player.playerId !== actor.playerId);
    if (other === undefined) throw new Error("Expected another player");
    const otherCard = other.hand[0];
    if (otherCard === undefined) throw new Error("Expected a card in the other hand");

    expectEngineError(
      () =>
        reduceEngineAction(
          state,
          actor.playerId,
          { type: "BURN_CARD", cardInstanceId: "missing-card" },
          createSeededRng(1),
        ),
      "CARD_NOT_IN_HAND",
    );
    expectEngineError(
      () =>
        reduceEngineAction(
          state,
          actor.playerId,
          { type: "BURN_CARD", cardInstanceId: otherCard.instanceId },
          createSeededRng(1),
        ),
      "CARD_NOT_IN_HAND",
    );
    expectEngineError(
      () => reduceEngineAction(state, other.playerId, { type: "SKIP_BURN" }, createSeededRng(1)),
      "NOT_YOUR_TURN",
    );

    const betting = finishBurnPhase(state);
    expectEngineError(
      () =>
        reduceEngineAction(
          betting,
          activePlayer(betting).playerId,
          { type: "SKIP_BURN" },
          createSeededRng(1),
        ),
      "INVALID_PHASE",
    );
  });
});

describe("BETTING phase", () => {
  it("raises, calls, reveals SHOWDOWN and sends only the losers to MARKET after continuing", () => {
    let state = toBetting(4, 42);
    const rng = createSeededRng(7);
    const winner = activePlayer(state);
    rigWinningHandFor(state, winner.playerId);
    const potBefore = state.pot;
    const chipsBefore = winner.chips;
    expect(potBefore).toBe(12);

    const raiseResult = reduceEngineAction(
      state,
      winner.playerId,
      { type: "RAISE", amount: 4 },
      rng,
    );
    state = raiseResult.nextState;
    const raised = playerById(state, winner.playerId);

    expect(state.highestBet).toBe(4);
    expect(raised.currentBet).toBe(4);
    expect(raised.chips).toBe(chipsBefore - 4);
    expect(state.pot).toBe(potBefore + 4);
    expect(state.phase).toBe("BETTING");
    expect(state.activePlayerId).not.toBe(winner.playerId);
    expect(raiseResult.events).toContainEqual({
      type: "BET_PLACED",
      playerId: winner.playerId,
      amount: 4,
      isRaise: true,
    });

    let showdownEvents: DomainEvent[] = [];
    for (let index = 0; index < 3; index += 1) {
      const caller = activePlayer(state);
      expect(caller.playerId).not.toBe(winner.playerId);
      const callResult = reduceEngineAction(state, caller.playerId, { type: "CALL" }, rng);
      state = callResult.nextState;
      showdownEvents = callResult.events;
      if (index < 2) expect(state.phase).toBe("BETTING");
    }

    expect(state.phase).toBe("SHOWDOWN");
    const summary = state.showdown;
    if (summary === null || summary === undefined) throw new Error("Expected a showdown summary");
    expect(summary.round).toBe(1);
    expect(summary.potAwarded).toBe(potBefore + 16);
    expect(summary.winnerIds).toEqual([winner.playerId]);
    expect(summary.wonByFold).toBe(false);
    expect(summary.entries).toHaveLength(4);
    const winnerEntry = summary.entries.find((entry) => entry.playerId === winner.playerId);
    expect(winnerEntry?.isWinner).toBe(true);
    expect(winnerEntry?.handCategoryName).toBe("Three of a Kind");
    expect(winnerEntry?.revealedHand).toEqual(playerById(state, winner.playerId).hand);
    for (const entry of summary.entries) {
      expect(entry.handCategoryName).toBe(evaluateHand(entry.revealedHand).categoryName);
      expect(entry.revealedHand).toEqual(playerById(state, entry.playerId).hand);
      expect(entry.isWinner).toBe(entry.playerId === winner.playerId);
    }
    expect(state.pot).toBe(0);
    expect(playerById(state, winner.playerId).chips).toBe(chipsBefore - 4 + potBefore + 16);
    for (const loser of state.players.filter((player) => player.playerId !== winner.playerId)) {
      expect(loser.chips).toBe(14);
    }
    expect(showdownEvents).toContainEqual({
      type: "POT_AWARDED",
      winnerIds: [winner.playerId],
      amount: potBefore + 16,
    });
    expect(state.activePlayerId).toBe(HOST_ID);
    expect(sumChips(state)).toBe(84);

    const continued = reduceEngineAction(state, HOST_ID, { type: "CONTINUE_SHOWDOWN" }, rng);
    state = continued.nextState;
    expect(state.phase).toBe("MARKET");
    expect(state.showdown).toBeNull();
    expect(state.activePlayerId).not.toBe(winner.playerId);
    expect(state.activePlayerId).not.toBeNull();
  });

  it("resets other players' action markers after a raise", () => {
    let state = toBetting(4, 43);
    const rng = createSeededRng(9);
    const first = activePlayer(state);
    rigWinningHandFor(state, first.playerId);

    state = reduceEngineAction(state, first.playerId, { type: "CALL" }, rng).nextState;
    expect(state.phase).toBe("BETTING");

    const raiser = activePlayer(state);
    expect(raiser.playerId).not.toBe(first.playerId);
    const raiserChipsBefore = raiser.chips;
    const raiseResult = reduceEngineAction(
      state,
      raiser.playerId,
      { type: "RAISE", amount: 2 },
      rng,
    );
    state = raiseResult.nextState;
    expect(state.highestBet).toBe(2);
    expect(raiseResult.events).toContainEqual({
      type: "BET_PLACED",
      playerId: raiser.playerId,
      amount: 2,
      isRaise: true,
    });

    const callerOne = activePlayer(state);
    expect(callerOne.playerId).not.toBe(first.playerId);
    expect(callerOne.playerId).not.toBe(raiser.playerId);
    state = reduceEngineAction(state, callerOne.playerId, { type: "CALL" }, rng).nextState;
    expect(state.phase).toBe("BETTING");

    const callerTwo = activePlayer(state);
    expect(callerTwo.playerId).not.toBe(first.playerId);
    state = reduceEngineAction(state, callerTwo.playerId, { type: "CALL" }, rng).nextState;
    expect(state.phase).toBe("BETTING");
    expect(state.activePlayerId).toBe(first.playerId);

    const response = reduceEngineAction(state, first.playerId, { type: "CALL" }, rng);
    state = response.nextState;
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.activePlayerId).toBe(HOST_ID);
    expect(state.showdown?.winnerIds).toEqual([first.playerId]);
    expect(state.showdown?.entries.map((entry) => entry.playerId).sort()).toEqual(
      state.players.map((player) => player.playerId).sort(),
    );
    expect(response.events.some((event) => event.type === "POT_AWARDED")).toBe(true);
    expect(playerById(state, raiser.playerId).chips).toBe(raiserChipsBefore - 2);
    expect(playerById(state, first.playerId).chips).toBe(18 - 2 + 20);
    expect(sumChips(state)).toBe(84);

    state = continueShowdown(state, rng, first.playerId);
    expect(state.phase).toBe("MARKET");
    expect(state.showdown).toBeNull();
    expect(state.activePlayerId).not.toBeNull();
  });

  it("applies callDiscount from CALL hooks while still matching the highest bet", () => {
    let state = toBetting(3, 44);
    const rng = createSeededRng(12);
    const raiser = activePlayer(state);
    state = reduceEngineAction(state, raiser.playerId, { type: "RAISE", amount: 4 }, rng).nextState;

    const caller = activePlayer(state);
    caller.jokers = [jokerFromCatalog("joker-calm-caller", "test:calm-caller")];
    const chipsBefore = caller.chips;
    const potBefore = state.pot;
    const result = reduceEngineAction(state, caller.playerId, { type: "CALL" }, rng);
    const after = playerById(result.nextState, caller.playerId);

    expect(after.currentBet).toBe(4);
    expect(after.chips).toBe(chipsBefore - 2);
    expect(result.nextState.pot).toBe(potBefore + 2);
    expect(result.nextState.highestBet).toBe(4);
    expect(result.nextState.phase).toBe("BETTING");
    expect(
      result.events.some(
        (event) => event.type === "JOKER_TRIGGERED" && event.playerId === caller.playerId,
      ),
    ).toBe(true);
    for (const event of result.events) {
      if (event.type === "BET_PLACED") expect(event.amount).toBe(2);
    }
  });

  it("folds, records the market compensation and waits for CONTINUE_SHOWDOWN before advancing", () => {
    let state = toBetting(3, 61);
    const rng = createSeededRng(5);
    const potBefore = state.pot;
    const firstFolded = activePlayer(state);
    const topBefore = state.marketDeck[0];
    if (topBefore === undefined) throw new Error("Expected a market deck card");

    const firstFold = reduceEngineAction(state, firstFolded.playerId, { type: "FOLD" }, rng);
    state = firstFold.nextState;
    const firstAfter = playerById(state, firstFolded.playerId);
    expect(firstAfter.folded).toBe(true);
    expect(firstAfter.discard.map((card) => card.instanceId)).toContain(topBefore.instanceId);
    expect(firstAfter.discard).toHaveLength(1);
    expect(firstAfter.lastFoldRewards?.map((card) => card.instanceId)).toEqual([
      topBefore.instanceId,
    ]);
    expect(state.marketDeck.some((card) => card.instanceId === topBefore.instanceId)).toBe(false);
    expect(state.marketDeck).toHaveLength(47);
    expect(state.pot).toBe(potBefore);
    expect(state.phase).toBe("BETTING");
    expect(firstFold.events).toContainEqual({
      type: "PLAYER_FOLDED",
      playerId: firstFolded.playerId,
    });
    expect(firstFolded.folded).toBe(false);

    const secondFolded = activePlayer(state);
    const survivor = state.players.find(
      (player) => !player.folded && player.playerId !== secondFolded.playerId,
    );
    if (survivor === undefined) throw new Error("Expected a surviving player");
    const secondTop = state.marketDeck[0];
    if (secondTop === undefined) throw new Error("Expected a second market deck card");

    const secondFold = reduceEngineAction(state, secondFolded.playerId, { type: "FOLD" }, rng);
    state = secondFold.nextState;

    expect(
      playerById(state, secondFolded.playerId).discard.map((card) => card.instanceId),
    ).toContain(secondTop.instanceId);
    expect(
      playerById(state, secondFolded.playerId).lastFoldRewards?.map((card) => card.instanceId),
    ).toEqual([secondTop.instanceId]);
    expect(secondFold.events).toContainEqual({
      type: "POT_AWARDED",
      winnerIds: [survivor.playerId],
      amount: potBefore,
    });
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.round).toBe(1);
    expect(state.activePlayerId).toBe(HOST_ID);
    const summary = state.showdown;
    if (summary === null || summary === undefined) throw new Error("Expected a showdown summary");
    expect(summary.round).toBe(1);
    expect(summary.potAwarded).toBe(potBefore);
    expect(summary.winnerIds).toEqual([survivor.playerId]);
    expect(summary.wonByFold).toBe(true);
    expect(summary.entries).toHaveLength(1);
    expect(summary.entries[0]?.playerId).toBe(survivor.playerId);
    expect(summary.entries[0]?.isWinner).toBe(true);
    expect(summary.entries[0]?.revealedHand).toEqual(playerById(state, survivor.playerId).hand);
    expect(summary.entries[0]?.handCategoryName).toBe(
      evaluateHand(playerById(state, survivor.playerId).hand).categoryName,
    );
    expect(state.pot).toBe(0);
    expect(playerById(state, survivor.playerId).chips).toBe(18 + potBefore);
    expect(secondFold.events.some((event) => event.type === "ROUND_STARTED")).toBe(false);
    expect(state.players.every((player) => !player.folded)).toBe(false);

    const continued = reduceEngineAction(
      state,
      firstFolded.playerId,
      { type: "CONTINUE_SHOWDOWN" },
      rng,
    );
    state = continued.nextState;

    expect(state.phase).toBe("BURN");
    expect(state.round).toBe(2);
    expect(state.currentBlind).toBe(2);
    expect(state.dealerSeatIndex).toBe(1);
    expect(state.pot).toBe(10);
    expect(state.showdown).toBeNull();
    expect(playerById(state, survivor.playerId).chips).toBe(18 + potBefore - 2);
    expect(state.players.every((player) => !player.folded)).toBe(true);
    expect(state.players.every((player) => player.hand.length === 5)).toBe(true);
    expect(state.players.every((player) => (player.lastFoldRewards ?? []).length === 0)).toBe(true);
    expect(continued.events.some((event) => event.type === "CARD_BOUGHT")).toBe(false);
    expect(
      continued.events.some(
        (event) => event.type === "ROUND_STARTED" && event.round === 2 && event.blind === 2,
      ),
    ).toBe(true);
  });

  it("applies FOLD hook rewards and records extra market compensation", () => {
    const state = toBetting(3, 62);
    const actor = activePlayer(state);
    actor.jokers = [
      jokerFromCatalog("joker-graceful-exit", "test:graceful-exit"),
      jokerFromCatalog("joker-velvet-solace", "test:velvet-solace"),
    ];
    const chipsBefore = actor.chips;
    const expectedRewards = state.marketDeck.slice(0, 2).map((card) => card.instanceId);

    const result = reduceEngineAction(state, actor.playerId, { type: "FOLD" }, createSeededRng(4));
    const after = playerById(result.nextState, actor.playerId);

    expect(after.folded).toBe(true);
    expect(after.discard).toHaveLength(2);
    expect(after.discard.map((card) => card.instanceId)).toEqual(expectedRewards);
    expect(after.lastFoldRewards?.map((card) => card.instanceId)).toEqual(expectedRewards);
    expect(result.nextState.marketDeck).toHaveLength(46);
    expect(after.chips).toBe(chipsBefore + 3);
    expect(result.events.filter((event) => event.type === "JOKER_TRIGGERED")).toHaveLength(2);
  });

  it("keeps fold compensation visible through SHOWDOWN and clears it when the next round starts", () => {
    let state = toBetting(3, 63);
    const rng = createSeededRng(23);
    const folder = activePlayer(state);
    folder.jokers = [
      jokerFromCatalog("joker-graceful-exit", "test:graceful-exit-2"),
      jokerFromCatalog("joker-velvet-solace", "test:velvet-solace-2"),
    ];
    const topCards = state.marketDeck.slice(0, 2).map((card) => card.instanceId);
    state = reduceEngineAction(state, folder.playerId, { type: "FOLD" }, rng).nextState;
    const folded = playerById(state, folder.playerId);
    expect(folded.lastFoldRewards?.map((card) => card.instanceId)).toEqual(topCards);
    expect(folded.discard.map((card) => card.instanceId)).toEqual(topCards);

    state = playAllChecks(state, rng);
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.showdown).not.toBeNull();
    expect(state.showdown?.entries.some((entry) => entry.playerId === folder.playerId)).toBe(false);
    expect(state.showdown?.entries).toHaveLength(2);
    expect(
      playerById(state, folder.playerId).lastFoldRewards?.map((card) => card.instanceId),
    ).toEqual(topCards);

    state = continueShowdown(state, rng);
    let marketGuard = 0;
    while (state.phase === "MARKET") {
      marketGuard += 1;
      if (marketGuard > 8) throw new Error("MARKET phase did not terminate");
      const buyerId = state.activePlayerId;
      if (buyerId === null) throw new Error("Expected an active shopper");
      state = reduceEngineAction(state, buyerId, { type: "SKIP_BUY" }, rng).nextState;
    }

    expect(state.phase).toBe("BURN");
    expect(state.round).toBe(2);
    expect(state.showdown).toBeNull();
    expect(state.players.every((player) => (player.lastFoldRewards ?? []).length === 0)).toBe(true);
  });

  it("grants a single 15-chip loan without consuming the player's turn", () => {
    const state = toBetting(3, 31);
    const actor = activePlayer(state);
    const chipsBefore = actor.chips;

    const loanResult = reduceEngineAction(
      state,
      actor.playerId,
      { type: "TAKE_LOAN" },
      createSeededRng(1),
    );
    const after = playerById(loanResult.nextState, actor.playerId);
    expect(loanResult.events).toEqual([]);
    expect(loanResult.nextState.activePlayerId).toBe(actor.playerId);
    expect(loanResult.nextState.phase).toBe("BETTING");
    expect(after.chips).toBe(chipsBefore + 15);
    expect(after.hasLoan).toBe(true);
    expect(actor.hasLoan).toBe(false);
    expect(actor.chips).toBe(chipsBefore);

    expectEngineError(
      () =>
        reduceEngineAction(
          loanResult.nextState,
          actor.playerId,
          { type: "TAKE_LOAN" },
          createSeededRng(1),
        ),
      "LOAN_ALREADY_TAKEN",
    );
  });

  it("rejects invalid raises and out-of-turn actions without mutating state", () => {
    const state = toBetting(2, 45);
    const actor = activePlayer(state);
    const other = state.players.find((player) => player.playerId !== actor.playerId);
    if (other === undefined) throw new Error("Expected another player");

    expectEngineError(
      () => reduceEngineAction(state, other.playerId, { type: "CALL" }, createSeededRng(1)),
      "NOT_YOUR_TURN",
    );
    expectEngineError(
      () =>
        reduceEngineAction(state, actor.playerId, { type: "RAISE", amount: 0 }, createSeededRng(1)),
      "INVALID_INTENT",
    );

    actor.chips = 1;
    const snapshot = JSON.parse(JSON.stringify(state)) as EngineState;
    expectEngineError(
      () =>
        reduceEngineAction(state, actor.playerId, { type: "RAISE", amount: 4 }, createSeededRng(1)),
      "INSUFFICIENT_CHIPS",
    );
    expect(state).toEqual(snapshot);
  });
});

describe("MARKET phase", () => {
  it("sends losers to shop, buys jokers and market cards, restocks and starts the next round", () => {
    let state = toBetting(3, 50);
    const rng = createSeededRng(77);
    const winner = activePlayer(state);
    rigWinningHandFor(state, winner.playerId);
    state = playAllChecks(state, rng);

    expect(state.phase).toBe("SHOWDOWN");
    expect(state.showdown?.winnerIds).toEqual([winner.playerId]);
    expect(state.activePlayerId).toBe(HOST_ID);
    state = continueShowdown(state, rng);
    expect(state.phase).toBe("MARKET");
    expect(state.showdown).toBeNull();
    expect(state.pot).toBe(0);
    expect(playerById(state, winner.playerId).chips).toBe(18 + 10);
    expectEngineError(
      () => reduceEngineAction(state, winner.playerId, { type: "SKIP_BUY" }, rng),
      "NOT_YOUR_TURN",
    );

    const firstBuyerId = state.activePlayerId;
    if (firstBuyerId === null) throw new Error("Expected a shopper");
    expect(firstBuyerId).not.toBe(winner.playerId);
    const firstBuyer = playerById(state, firstBuyerId);
    expect(firstBuyer.chips).toBe(18);

    const jokerTarget = state.jokerRow[0];
    if (jokerTarget === undefined) throw new Error("Expected a joker in the row");
    const firstBuyerSubsidy = playerById(state, firstBuyerId).marketSubsidy ?? 0;
    const expectedJokerCost = Math.max(0, jokerTarget.cost - firstBuyerSubsidy);
    const jokerBuy = reduceEngineAction(
      state,
      firstBuyerId,
      { type: "BUY_CARD", targetId: jokerTarget.instanceId, targetType: "joker" },
      rng,
    );
    state = jokerBuy.nextState;
    const afterJokerBuy = playerById(state, firstBuyerId);

    expect(afterJokerBuy.chips).toBe(18 - expectedJokerCost);
    expect(afterJokerBuy.jokers.map((joker) => joker.instanceId)).toContain(jokerTarget.instanceId);
    expect(state.jokerRow.map((joker) => joker.defId)).not.toContain(jokerTarget.defId);
    expect(state.jokerRow).toHaveLength(3);
    expect(new Set(state.jokerRow.map((joker) => joker.defId)).size).toBe(3);
    for (const ownedJoker of afterJokerBuy.jokers) {
      expect(state.jokerRow.map((joker) => joker.defId)).not.toContain(ownedJoker.defId);
    }
    expect(jokerBuy.events).toContainEqual({
      type: "CARD_BOUGHT",
      playerId: firstBuyerId,
      defId: jokerTarget.defId,
      cost: expectedJokerCost,
    });

    expect(state.phase).toBe("MARKET");
    const secondBuyerId = state.activePlayerId;
    if (secondBuyerId === null) throw new Error("Expected a second shopper");
    expect(secondBuyerId).not.toBe(winner.playerId);
    expect(secondBuyerId).not.toBe(firstBuyerId);

    const cardTarget = state.marketRow[0];
    if (cardTarget === undefined) throw new Error("Expected a market card in the row");
    const cardCost = cardTarget.cost ?? 0;
    const deckBefore = state.marketDeck.map((card) => card.instanceId);
    const rowBefore = state.marketRow.map((card) => card.instanceId);
    const secondBuyerBefore = playerById(state, secondBuyerId);
    const secondChipsBefore = secondBuyerBefore.chips;
    const expectedCardCost = Math.max(0, cardCost - (secondBuyerBefore.marketSubsidy ?? 0));

    const cardBuy = reduceEngineAction(
      state,
      secondBuyerId,
      { type: "BUY_CARD", targetId: cardTarget.instanceId, targetType: "market_card" },
      rng,
    );
    state = cardBuy.nextState;
    const afterCardBuy = playerById(state, secondBuyerId);

    expect(cardBuy.events).toContainEqual({
      type: "CARD_BOUGHT",
      playerId: secondBuyerId,
      defId: cardTarget.defId,
      cost: expectedCardCost,
    });
    expect(afterCardBuy.chips).toBe(secondChipsBefore - expectedCardCost - 2);
    expect(afterCardBuy.discard.map((card) => card.instanceId)).toContain(cardTarget.instanceId);
    expect(state.phase).toBe("BURN");
    expect(state.round).toBe(2);
    expect(state.currentBlind).toBe(2);
    expect(state.pot).toBe(10);
    expect(state.dealerSeatIndex).toBe(1);
    expect(state.marketRow.map((card) => card.instanceId)).not.toContain(cardTarget.instanceId);
    expect(state.marketRow).toHaveLength(4);
    expect(state.marketRow[state.marketRow.length - 1]?.instanceId).toBe(deckBefore[0]);
    expect(state.marketDeck.map((card) => card.instanceId)).toEqual(deckBefore.slice(1));
    expect(rowBefore).toContain(cardTarget.instanceId);
    expect(state.players.every((player) => !player.folded)).toBe(true);
    expect(state.players.every((player) => !player.burnedThisRound)).toBe(true);
    expect(state.players.every((player) => player.hand.length === 5)).toBe(true);
  });

  it("applies BUY hook discounts to market purchases", () => {
    let state = toBetting(3, 51);
    const rng = createSeededRng(8);
    const winner = activePlayer(state);
    rigWinningHandFor(state, winner.playerId);
    state = playAllChecks(state, rng);
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.showdown?.winnerIds).toEqual([winner.playerId]);
    expect(state.activePlayerId).toBe(HOST_ID);
    state = continueShowdown(state, rng);
    expect(state.phase).toBe("MARKET");
    expect(state.showdown).toBeNull();

    const buyerId = state.activePlayerId;
    if (buyerId === null) throw new Error("Expected a shopper");
    const buyer = playerById(state, buyerId);
    buyer.jokers = [jokerFromCatalog("joker-underground-auctioneer", "test:auctioneer")];
    const target = state.marketRow[0];
    if (target === undefined) throw new Error("Expected a market card in the row");
    const baseCost = target.cost ?? 0;
    const chipsBefore = buyer.chips;

    const result = reduceEngineAction(
      state,
      buyerId,
      { type: "BUY_CARD", targetId: target.instanceId, targetType: "market_card" },
      rng,
    );
    const after = playerById(result.nextState, buyerId);

    const subsidy = buyer.marketSubsidy ?? 0;
    const expectedCost = Math.max(0, baseCost - 2 - subsidy);
    expect(baseCost).toBeGreaterThanOrEqual(2);
    expect(subsidy).toBeGreaterThanOrEqual(2);
    expect(after.chips).toBe(chipsBefore - expectedCost);
    expect(result.events).toContainEqual({
      type: "CARD_BOUGHT",
      playerId: buyerId,
      defId: target.defId,
      cost: expectedCost,
    });
    expect(
      result.events.some(
        (event) => event.type === "JOKER_TRIGGERED" && event.jokerId === "test:auctioneer",
      ),
    ).toBe(true);
  });
});

describe("game over and loans", () => {
  it("repays an outstanding loan at GAME_OVER, ranks by chips and emits GAME_ENDED", () => {
    let state = toBetting(2, 13);
    state.round = state.maxRounds;
    const rng = createSeededRng(21);
    const borrower = activePlayer(state);
    rigWinningHandFor(state, borrower.playerId);

    const loanResult = reduceEngineAction(state, borrower.playerId, { type: "TAKE_LOAN" }, rng);
    state = loanResult.nextState;
    const afterLoan = playerById(state, borrower.playerId);
    expect(afterLoan.chips).toBe(18 + 15);
    expect(afterLoan.hasLoan).toBe(true);

    state = playAllChecks(state, rng);
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.round).toBe(12);
    expect(state.showdown?.winnerIds).toEqual([borrower.playerId]);
    expect(state.showdown?.wonByFold).toBe(false);
    expect(state.showdown?.potAwarded).toBe(8);
    expect(state.activePlayerId).toBe(HOST_ID);
    state = continueShowdown(state, rng);
    expect(state.phase).toBe("MARKET");
    expect(state.showdown).toBeNull();
    expect(playerById(state, borrower.playerId).chips).toBe(18 + 15 + 8);
    const beforeSettlement = playerById(state, borrower.playerId).chips;

    const eventsBeforeMarket: DomainEvent[] = [];
    let finalEvents: DomainEvent[] = eventsBeforeMarket;
    while (state.phase === "MARKET") {
      const actorId = state.activePlayerId;
      if (actorId === null) throw new Error("No active shopper");
      const result = reduceEngineAction(state, actorId, { type: "SKIP_BUY" }, rng);
      state = result.nextState;
      finalEvents = result.events;
    }

    expect(state.phase).toBe("GAME_OVER");
    expect(state.round).toBe(12);
    expect(state.maxRounds).toBe(12);
    expect(state.activePlayerId).toBeNull();
    expect(state.pot).toBe(0);
    const settled = playerById(state, borrower.playerId);
    expect(settled.chips).toBe(beforeSettlement - 20);
    expect(settled.hasLoan).toBe(true);
    expect(sumChips(state)).toBe(40 + 4 + 15 - 20);

    const ended: Extract<DomainEvent, { type: "GAME_ENDED" }>[] = [];
    for (const event of finalEvents) {
      if (event.type === "GAME_ENDED") ended.push(event);
    }
    expect(ended).toHaveLength(1);
    const gameEnded = ended[0];
    if (gameEnded === undefined) throw new Error("Expected GAME_ENDED");
    expect(gameEnded.standings).toHaveLength(2);
    expect(gameEnded.standings.map((entry) => entry.chips)).toEqual([21, 18]);
    expect(gameEnded.standings).toEqual(
      [...state.players]
        .sort((left, right) => right.chips - left.chips || left.seatIndex - right.seatIndex)
        .map((player) => ({ playerId: player.playerId, chips: player.chips })),
    );
  });
});

describe("chooseBotIntent", () => {
  it("burns the lowest-rank starting card during BURN", () => {
    const state = startedGame(2, 3);
    const actor = activePlayer(state);
    rigHand(actor, [8, 3, 7, 5, 2]);
    const lowest = actor.hand.find((card) => card.rank === 2);
    if (lowest === undefined) throw new Error("Expected the rank-2 card");

    const intent = chooseBotIntent(state, actor.playerId, createSeededRng(1));
    expect(intent).toEqual({ type: "BURN_CARD", cardInstanceId: lowest.instanceId });
  });

  it("returns null outside its turn or outside the running phases", () => {
    const lobby = lobbyWith(2, 3);
    expect(chooseBotIntent(lobby, HOST_ID, createSeededRng(1))).toBeNull();

    const state = startedGame(3, 3);
    const idle = state.players.find((player) => player.playerId !== state.activePlayerId);
    if (idle === undefined) throw new Error("Expected an idle player");
    expect(chooseBotIntent(state, idle.playerId, createSeededRng(1))).toBeNull();
    expect(chooseBotIntent(state, "ghost", createSeededRng(1))).toBeNull();

    const finished: EngineState = { ...state, phase: "GAME_OVER" };
    expect(
      chooseBotIntent(finished, finished.activePlayerId ?? HOST_ID, createSeededRng(1)),
    ).toBeNull();
  });

  it("bets strong hands, folds unaffordable junk and borrows for playable hands", () => {
    const strongState = toBetting(2, 14);
    const strongPlayer = activePlayer(strongState);
    rigHand(strongPlayer, [14, 14, 14, 5, 3]);
    strongPlayer.chips = 18;
    strongPlayer.currentBet = 0;
    strongState.highestBet = 0;
    expect(chooseBotIntent(strongState, strongPlayer.playerId, createSeededRng(2))?.type).toBe(
      "RAISE",
    );

    const weakState = toBetting(2, 15);
    const weakPlayer = activePlayer(weakState);
    rigHand(weakPlayer, [2, 4, 6, 8, 11]);
    weakPlayer.chips = 3;
    weakPlayer.currentBet = 0;
    weakPlayer.hasLoan = false;
    weakState.highestBet = 10;
    expect(chooseBotIntent(weakState, weakPlayer.playerId, createSeededRng(2))).toEqual({
      type: "FOLD",
    });

    const loanState = toBetting(2, 16);
    const loanPlayer = activePlayer(loanState);
    rigHand(loanPlayer, [7, 7, 9, 11, 13]);
    loanPlayer.chips = 2;
    loanPlayer.currentBet = 0;
    loanPlayer.hasLoan = false;
    loanState.highestBet = 10;
    expect(chooseBotIntent(loanState, loanPlayer.playerId, createSeededRng(2))).toEqual({
      type: "TAKE_LOAN",
    });
  });

  it("prefers a joker, then a market card, and skips when chips are tight", () => {
    const state = toBetting(2, 17);
    const shopper = activePlayer(state);
    state.phase = "MARKET";
    shopper.chips = 20;

    const jokerIntent = chooseBotIntent(state, shopper.playerId, createSeededRng(1));
    expect(jokerIntent?.type).toBe("BUY_CARD");
    if (jokerIntent?.type === "BUY_CARD") {
      expect(jokerIntent.targetType).toBe("joker");
      expect(state.jokerRow.some((joker) => joker.instanceId === jokerIntent.targetId)).toBe(true);
    }

    state.jokerRow = [];
    const cardIntent = chooseBotIntent(state, shopper.playerId, createSeededRng(1));
    expect(cardIntent?.type).toBe("BUY_CARD");
    if (cardIntent?.type === "BUY_CARD") {
      expect(cardIntent.targetType).toBe("market_card");
      expect(state.marketRow.some((card) => card.instanceId === cardIntent.targetId)).toBe(true);
    }

    shopper.chips = 2;
    expect(chooseBotIntent(state, shopper.playerId, createSeededRng(1))).toEqual({
      type: "SKIP_BUY",
    });
  });

  it("uses market subsidy and wild-round discounts when deciding purchases", () => {
    const state = toBetting(2, 95);
    const shopper = activePlayer(state);
    state.phase = "MARKET";
    state.jokerRow = [];
    state.activeWildCard = wildCardById("blue-market-spree");
    shopper.jokers = [];
    shopper.chips = 4;
    shopper.marketSubsidy = 2;
    const targetNine = makeMarketCard(9, 9, "hearts");
    state.marketRow = [targetNine];
    expect(chooseBotIntent(state, shopper.playerId, createSeededRng(1))).toEqual({
      type: "BUY_CARD",
      targetId: targetNine.instanceId,
      targetType: "market_card",
    });

    shopper.chips = 0;
    const targetSeven = makeMarketCard(7, 8, "clubs");
    state.marketRow = [targetSeven];
    expect(chooseBotIntent(state, shopper.playerId, createSeededRng(1))).toEqual({
      type: "BUY_CARD",
      targetId: targetSeven.instanceId,
      targetType: "market_card",
    });
  });

  it("continues SHOWDOWN only for the active seat", () => {
    let state = toBetting(3, 18);
    rigWinningHandFor(state, activePlayer(state).playerId);
    state = playAllChecks(state, createSeededRng(1));
    expect(state.phase).toBe("SHOWDOWN");
    const actorId = state.activePlayerId;
    if (actorId === null) throw new Error("Expected an actor in SHOWDOWN");
    expect(chooseBotIntent(state, actorId, createSeededRng(1))).toEqual({
      type: "CONTINUE_SHOWDOWN",
    });
    const idle = state.players.find((player) => player.playerId !== actorId);
    if (idle === undefined) throw new Error("Expected an idle player");
    expect(chooseBotIntent(state, idle.playerId, createSeededRng(1))).toBeNull();
  });

  it("auto-continues SHOWDOWN from the first seat when every player is a bot", () => {
    const lobby = lobbyWith(4, 24);
    const allBots: EngineState = {
      ...lobby,
      players: lobby.players.map((player) => ({ ...player, isBot: true })),
    };
    let state = reduceEngineAction(
      allBots,
      HOST_ID,
      { type: "START_GAME" },
      createSeededRng(24),
    ).nextState;
    state = playAllChecks(finishBurnPhase(state), createSeededRng(3));
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.activePlayerId).toBe(state.players[0]?.playerId);
    const actorId = state.activePlayerId;
    if (actorId === null) throw new Error("Expected an actor in SHOWDOWN");
    expect(chooseBotIntent(state, actorId, createSeededRng(5))).toEqual({
      type: "CONTINUE_SHOWDOWN",
    });
    const continued = reduceEngineAction(
      state,
      actorId,
      { type: "CONTINUE_SHOWDOWN" },
      createSeededRng(5),
    ).nextState;
    expect(continued.phase).not.toBe("SHOWDOWN");
    expect(continued.showdown).toBeNull();
  });
});

describe("full four-player bot game", () => {
  it("never mutates a deep-frozen input state", () => {
    const state = deepFreeze(startedGame(3, 88));
    const before = JSON.parse(JSON.stringify(state)) as EngineState;
    const actor = activePlayer(state);
    const card = actor.hand[0];
    if (card === undefined) throw new Error("Expected a card in hand");

    const result: ReduceResult = reduceEngineAction(
      state,
      actor.playerId,
      { type: "BURN_CARD", cardInstanceId: card.instanceId },
      createSeededRng(4),
    );

    expect(result.nextState).not.toBe(state);
    expect(result.events.some((event) => event.type === "CARD_BURNED")).toBe(true);
    expect(JSON.parse(JSON.stringify(state))).toEqual(before);
  });

  it("auto-plays twelve rounds through SHOWDOWN without deadlock and reproduces the same result for the same seed", () => {
    const first = playBotGame(20240607, 4);
    const second = playBotGame(20240607, 4);

    expect(first.state.phase).toBe("GAME_OVER");
    expect(first.state.round).toBe(12);
    expect(first.state.maxRounds).toBe(12);
    expect(first.state.pot).toBe(0);
    expect(first.state.activePlayerId).toBeNull();
    expect(first.state.players).toHaveLength(4);
    expect(first.steps).toBeLessThan(50_000);
    expect(first.intents).toContain("BURN_CARD");
    expect(first.intents).toContain("BUY_CARD");
    expect(first.intents).toContain("CONTINUE_SHOWDOWN");
    expect(first.intents.filter((intent) => intent === "CONTINUE_SHOWDOWN")).toHaveLength(12);
    expect(first.showdownRounds).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    expect(first.startedRounds.map((entry) => entry.round)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    for (const entry of first.startedRounds) {
      expect(entry.blind).toBe(entry.round <= 4 ? 2 : entry.round <= 8 ? 4 : 6);
    }

    const ended: Extract<DomainEvent, { type: "GAME_ENDED" }>[] = [];
    for (const event of first.events) {
      if (event.type === "GAME_ENDED") ended.push(event);
    }
    expect(ended).toHaveLength(1);
    const gameEnded = ended[0];
    if (gameEnded === undefined) throw new Error("Expected GAME_ENDED");
    expect(gameEnded.standings).toHaveLength(4);
    const standingsChips = gameEnded.standings.map((entry) => entry.chips);
    expect([...standingsChips].sort((left, right) => right - left)).toEqual(standingsChips);
    expect(gameEnded.standings).toEqual(
      [...first.state.players]
        .sort((left, right) => right.chips - left.chips || left.seatIndex - right.seatIndex)
        .map((player) => ({ playerId: player.playerId, chips: player.chips })),
    );

    const standingsTotal = gameEnded.standings.reduce((total, entry) => total + entry.chips, 0);
    expect(standingsTotal).toBe(sumChips(first.state));

    expect(second.steps).toBe(first.steps);
    expect(second.intents).toEqual(first.intents);
    expect(second.events).toEqual(first.events);
    expect(second.startedRounds).toEqual(first.startedRounds);
    expect(second.showdownRounds).toEqual(first.showdownRounds);
    expect(second.state).toEqual(first.state);
  });
});

describe("60-chip early win", () => {
  it("only finishes early when enabled and the threshold is reached, then settles loans and rankings", () => {
    for (const earlyWin60 of [undefined, false] as const) {
      let state = toBetting(2, 60);
      const config =
        earlyWin60 === undefined ? { holdemDlc: false } : { holdemDlc: false, earlyWin60 };
      state = {
        ...state,
        config,
        players: state.players.map((player) =>
          player.playerId === HOST_ID ? { ...player, chips: 60 } : player,
        ),
      };
      const rng = createSeededRng(11);
      state = reduceEngineAction(
        state,
        activePlayer(state).playerId,
        { type: "FOLD" },
        rng,
      ).nextState;
      expect(state.phase).toBe("SHOWDOWN");
      const result = reduceEngineAction(state, HOST_ID, { type: "CONTINUE_SHOWDOWN" }, rng);
      expect(result.nextState.phase).toBe("BURN");
      expect(result.nextState.round).toBe(2);
      expect(result.events.some((event) => event.type === "GAME_ENDED")).toBe(false);
      expect(
        result.events.some((event) => event.type === "ROUND_STARTED" && event.round === 2),
      ).toBe(true);
    }

    let below = toBetting(2, 61);
    below = {
      ...below,
      config: { holdemDlc: false, earlyWin60: true },
      players: below.players.map((player) => ({ ...player, chips: 10 })),
    };
    below = reduceEngineAction(
      below,
      activePlayer(below).playerId,
      { type: "FOLD" },
      createSeededRng(12),
    ).nextState;
    const belowResult = reduceEngineAction(
      below,
      HOST_ID,
      { type: "CONTINUE_SHOWDOWN" },
      createSeededRng(12),
    );
    expect(belowResult.nextState.phase).toBe("BURN");
    expect(belowResult.nextState.round).toBe(2);
    expect(belowResult.events.some((event) => event.type === "GAME_ENDED")).toBe(false);

    let state = toBetting(2, 62);
    state = {
      ...state,
      config: { holdemDlc: false, earlyWin60: true },
      players: state.players.map((player) => ({
        ...player,
        chips: player.playerId === HOST_ID ? 60 : player.chips,
        hasLoan: true,
      })),
    };
    const rng = createSeededRng(13);
    state = reduceEngineAction(
      state,
      activePlayer(state).playerId,
      { type: "FOLD" },
      rng,
    ).nextState;
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.activePlayerId).toBe(HOST_ID);
    const expectedStandings = state.players
      .map((player) => ({
        playerId: player.playerId,
        chips: Math.max(0, player.chips - (player.hasLoan ? 20 : 0)),
        seatIndex: player.seatIndex,
      }))
      .sort(
        (left, right) =>
          right.chips - left.chips ||
          left.seatIndex - right.seatIndex ||
          left.playerId.localeCompare(right.playerId),
      )
      .map(({ playerId, chips }) => ({ playerId, chips }));
    expect(expectedStandings).toEqual([
      { playerId: HOST_ID, chips: 48 },
      { playerId: "p1", chips: 0 },
    ]);

    const result = reduceEngineAction(state, HOST_ID, { type: "CONTINUE_SHOWDOWN" }, rng);
    expect(result.nextState.phase).toBe("GAME_OVER");
    expect(result.nextState.round).toBe(1);
    expect(result.nextState.activePlayerId).toBeNull();
    expect(result.nextState.pot).toBe(0);
    expect(result.nextState.players.every((player) => player.chips >= 0)).toBe(true);
    expect(playerById(result.nextState, HOST_ID).chips).toBe(48);
    expect(playerById(result.nextState, "p1").chips).toBe(0);
    expect(result.events.some((event) => event.type === "ROUND_STARTED")).toBe(false);
    const ended = result.events.filter(
      (event): event is Extract<DomainEvent, { type: "GAME_ENDED" }> => event.type === "GAME_ENDED",
    );
    expect(ended).toHaveLength(1);
    expect(ended[0]?.standings).toEqual(expectedStandings);
  });
});

describe("house bonus and market subsidy", () => {
  it("injects tiered house bonus into the pot and reports it on ROUND_STARTED", () => {
    const cases = [
      { roundBefore: 4, expectedRound: 5, houseBonus: 6, blind: 4 },
      { roundBefore: 8, expectedRound: 9, houseBonus: 8, blind: 6 },
    ];
    for (const entry of cases) {
      const result = enterNextRoundFromShowdown(toBetting(2, 71), entry.roundBefore);
      const next = result.nextState;
      expect(next.round).toBe(entry.expectedRound);
      expect(next.currentBlind).toBe(entry.blind);
      expect(next.pot).toBe(entry.houseBonus + entry.blind * next.players.length);
      expect(result.events.find((event) => event.type === "ROUND_STARTED")).toMatchObject({
        type: "ROUND_STARTED",
        round: entry.expectedRound,
        blind: entry.blind,
        houseBonus: entry.houseBonus,
      });
    }
  });

  it("grants a market subsidy by losing hand category and never to the winner", () => {
    const profiles: Array<{ ranks: readonly CardInstance["rank"][]; expected: number }> = [
      { ranks: WEAK_HAND, expected: 2 },
      { ranks: [2, 2, 5, 7, 9], expected: 3 },
      { ranks: [3, 3, 6, 6, 9], expected: 4 },
      { ranks: [10, 10, 10, 3, 2], expected: 5 },
    ];
    for (const profile of profiles) {
      let state = toBetting(2, 72);
      rigHand(playerById(state, HOST_ID), [14, 14, 14, 13, 13]);
      rigHand(playerById(state, "p1"), profile.ranks);
      const rng = createSeededRng(5);
      state = playAllChecks(state, rng);
      expect(state.phase).toBe("SHOWDOWN");
      expect(state.showdown?.winnerIds).toEqual([HOST_ID]);
      state = continueShowdown(state, rng, HOST_ID);
      expect(state.phase).toBe("MARKET");
      expect(state.activePlayerId).toBe("p1");
      expect(playerById(state, HOST_ID).marketSubsidy).toBe(0);
      expect(playerById(state, "p1").marketSubsidy).toBe(profile.expected);
    }
  });

  it("stacks BUY joker discount, market subsidy and wild-round discount at a zero floor", () => {
    const state = marketWithTwoLosers(73, "blue-market-spree");
    const buyer = playerById(state, "p1");
    buyer.marketSubsidy = 2;
    buyer.chips = 10;
    buyer.jokers = [jokerFromCatalog("joker-underground-auctioneer", "test:stack-auctioneer")];
    const target = makeMarketCard(2, 9, "hearts");
    const prepared: EngineState = { ...state, marketRow: [target] };
    const result = reduceEngineAction(
      prepared,
      "p1",
      { type: "BUY_CARD", targetId: target.instanceId, targetType: "market_card" },
      createSeededRng(6),
    );
    const after = playerById(result.nextState, "p1");
    expect(result.events).toContainEqual({
      type: "CARD_BOUGHT",
      playerId: "p1",
      defId: target.defId,
      cost: 0,
    });
    expect(after.chips).toBe(10);
    expect(after.discard.map((card) => card.instanceId)).toContain(target.instanceId);
    expect(result.nextState.phase).toBe("MARKET");
    expect(result.nextState.activePlayerId).toBe("p2");
  });
});

describe("red and blue wild round cards", () => {
  it("red-double-house adds +6 to the round house bonus", () => {
    const result = enterWildRound(toBetting(2, 80), 2, 0);
    expect(result.nextState.activeWildCard?.id).toBe("red-double-house");
    expect(result.events).toContainEqual({
      type: "WILD_ROUND_REVEALED",
      round: 3,
      card: wildCardById("red-double-house"),
    });
    expect(result.events.find((event) => event.type === "ROUND_STARTED")).toMatchObject({
      round: 3,
      blind: 2,
      houseBonus: 10,
    });
    expect(result.nextState.pot).toBe(14);
  });

  it("red-free-market takes 3 extra chips off market purchases", () => {
    const state = marketWithTwoLosers(81, "red-free-market");
    const buyer = playerById(state, "p1");
    buyer.marketSubsidy = 0;
    buyer.chips = 20;
    const target = makeMarketCard(10, 8, "diamonds");
    const result = reduceEngineAction(
      { ...state, marketRow: [target] },
      "p1",
      { type: "BUY_CARD", targetId: target.instanceId, targetType: "market_card" },
      createSeededRng(4),
    );
    expect(result.events).toContainEqual({
      type: "CARD_BOUGHT",
      playerId: "p1",
      defId: target.defId,
      cost: 7,
    });
    expect(playerById(result.nextState, "p1").chips).toBe(13);
    expect(result.nextState.activePlayerId).toBe("p2");
  });

  it("red-rich-burn pays +4 chips on each burn", () => {
    const state = setActiveWildRound(startedGame(2, 82), "red-rich-burn");
    const actor = activePlayer(state);
    const card = actor.hand[0];
    if (card === undefined) throw new Error("Expected a card to burn");
    const before = actor.chips;
    const potBefore = state.pot;
    const result = reduceEngineAction(
      state,
      actor.playerId,
      { type: "BURN_CARD", cardInstanceId: card.instanceId },
      createSeededRng(7),
    );
    expect(playerById(result.nextState, actor.playerId).chips).toBe(before + 4);
    expect(result.nextState.pot).toBe(potBefore);
  });

  it("red-fold-windfall pays +4 chips to the folding player", () => {
    const state = setActiveWildRound(toBetting(3, 83), "red-fold-windfall");
    const actor = activePlayer(state);
    const before = actor.chips;
    const result = reduceEngineAction(state, actor.playerId, { type: "FOLD" }, createSeededRng(8));
    expect(playerById(result.nextState, actor.playerId).chips).toBe(before + 4);
    expect(result.nextState.pot).toBe(state.pot);
  });

  it("red-high-stakes adds +4 to the pot and +2 for every raise", () => {
    const start = enterWildRound(toBetting(2, 84), 2, 4);
    expect(start.nextState.activeWildCard?.id).toBe("red-high-stakes");
    expect(start.events.find((event) => event.type === "ROUND_STARTED")).toMatchObject({
      round: 3,
      blind: 2,
      houseBonus: 8,
    });
    expect(start.nextState.pot).toBe(12);
    const state = finishBurnPhase(start.nextState);
    const actor = activePlayer(state);
    const beforePot = state.pot;
    const beforeChips = actor.chips;
    const raised = reduceEngineAction(
      state,
      actor.playerId,
      { type: "RAISE", amount: 2 },
      createSeededRng(9),
    );
    expect(playerById(raised.nextState, actor.playerId).chips).toBe(beforeChips - 2);
    expect(raised.nextState.pot).toBe(beforePot + 2 + 2);
  });

  it("red-flush-fever pays +6 when the winner has at least two hearts", () => {
    let state = toBetting(2, 85);
    playerById(state, HOST_ID).hand = [
      makeCard(14, "hearts"),
      makeCard(13, "hearts"),
      makeCard(7, "clubs"),
      makeCard(5, "diamonds"),
      makeCard(3, "spades"),
    ];
    rigHand(playerById(state, "p1"), WEAK_HAND);
    state = setActiveWildRound(state, "red-flush-fever");
    const before = playerById(state, HOST_ID).chips;
    const potBefore = state.pot;
    const result = playAllChecks(state, createSeededRng(10));
    expect(result.showdown?.winnerIds).toEqual([HOST_ID]);
    expect(playerById(result, HOST_ID).chips).toBe(before + potBefore + 6);
    expect(playerById(result, "p1").chips).toBe(18);
  });

  it("red-double-fold-card adds one extra market draw to the discard and fold rewards", () => {
    const state = setActiveWildRound(toBetting(3, 86), "red-double-fold-card");
    const actor = activePlayer(state);
    const expected = state.marketDeck.slice(0, 2).map((card) => card.instanceId);
    const deckBefore = state.marketDeck.length;
    const result = reduceEngineAction(state, actor.playerId, { type: "FOLD" }, createSeededRng(11));
    const after = playerById(result.nextState, actor.playerId);
    expect(after.lastFoldRewards?.map((card) => card.instanceId)).toEqual(expected);
    expect(after.discard.map((card) => card.instanceId)).toEqual(expected);
    expect(result.nextState.marketDeck).toHaveLength(deckBefore - 2);
  });

  it("blue-jackpot-pot injects +12 extra house bonus", () => {
    const result = enterWildRound(toBetting(2, 87), 8, 0);
    expect(result.nextState.activeWildCard?.id).toBe("blue-jackpot-pot");
    expect(result.events.find((event) => event.type === "ROUND_STARTED")).toMatchObject({
      round: 9,
      blind: 6,
      houseBonus: 20,
    });
    expect(result.nextState.pot).toBe(32);
  });

  it("blue-pair-bounty pays +10 only for two pair or better winners", () => {
    let state = toBetting(2, 88);
    playerById(state, HOST_ID).hand = [
      makeCard(14, "hearts"),
      makeCard(14, "spades"),
      makeCard(13, "clubs"),
      makeCard(13, "diamonds"),
      makeCard(2, "spades"),
    ];
    rigHand(playerById(state, "p1"), WEAK_HAND);
    state = setActiveWildRound(state, "blue-pair-bounty");
    const before = playerById(state, HOST_ID).chips;
    const potBefore = state.pot;
    const result = playAllChecks(state, createSeededRng(12));
    expect(result.showdown?.winnerIds).toEqual([HOST_ID]);
    expect(playerById(result, HOST_ID).chips).toBe(before + potBefore + 10);

    let onePair = toBetting(2, 89);
    playerById(onePair, HOST_ID).hand = [
      makeCard(14, "hearts"),
      makeCard(14, "spades"),
      makeCard(9, "clubs"),
      makeCard(6, "diamonds"),
      makeCard(3, "spades"),
    ];
    rigHand(playerById(onePair, "p1"), WEAK_HAND);
    onePair = setActiveWildRound(onePair, "blue-pair-bounty");
    const onePairBefore = playerById(onePair, HOST_ID).chips;
    const onePairPot = onePair.pot;
    const onePairResult = playAllChecks(onePair, createSeededRng(12));
    expect(onePairResult.showdown?.winnerIds).toEqual([HOST_ID]);
    expect(playerById(onePairResult, HOST_ID).chips).toBe(onePairBefore + onePairPot);
  });

  it("blue-joker-dividend pays every equipped joker before blinds are charged", () => {
    const base = toBetting(2, 90);
    const prepared: EngineState = {
      ...base,
      players: base.players.map((player) =>
        player.playerId === HOST_ID
          ? {
              ...player,
              chips: 50,
              jokers: [
                jokerFromCatalog("joker-ember-alchemy", "dividend:ember"),
                jokerFromCatalog("joker-velvet-solace", "dividend:solace"),
              ],
            }
          : { ...player, chips: 50 },
      ),
    };
    const result = enterWildRound(prepared, 8, 2);
    expect(result.nextState.activeWildCard?.id).toBe("blue-joker-dividend");
    expect(result.events.find((event) => event.type === "ROUND_STARTED")).toMatchObject({
      round: 9,
      blind: 6,
      houseBonus: 8,
    });
    expect(playerById(result.nextState, HOST_ID).chips).toBe(50 + 4 - 6);
    expect(playerById(result.nextState, "p1").chips).toBe(50 - 6);
    expect(result.nextState.pot).toBe(20);
  });

  it("blue-market-spree takes 5 extra chips off market purchases", () => {
    const state = marketWithTwoLosers(91, "blue-market-spree");
    const buyer = playerById(state, "p1");
    buyer.marketSubsidy = 0;
    buyer.chips = 20;
    const target = makeMarketCard(10, 8, "diamonds");
    const result = reduceEngineAction(
      { ...state, marketRow: [target] },
      "p1",
      { type: "BUY_CARD", targetId: target.instanceId, targetType: "market_card" },
      createSeededRng(13),
    );
    expect(result.events).toContainEqual({
      type: "CARD_BOUGHT",
      playerId: "p1",
      defId: target.defId,
      cost: 5,
    });
    expect(playerById(result.nextState, "p1").chips).toBe(15);
    expect(result.nextState.activePlayerId).toBe("p2");
  });

  it("blue-high-roller matches every raise with +3 for the pot", () => {
    const state = setActiveWildRound(toBetting(3, 92), "blue-high-roller");
    const actor = activePlayer(state);
    const beforePot = state.pot;
    const beforeChips = actor.chips;
    const result = reduceEngineAction(
      state,
      actor.playerId,
      { type: "RAISE", amount: 2 },
      createSeededRng(14),
    );
    expect(playerById(result.nextState, actor.playerId).chips).toBe(beforeChips - 2);
    expect(result.nextState.pot).toBe(beforePot + 2 + 3);
  });

  it("blue-burn-jackpot pays +6 chips and adds +4 to the pot on burn", () => {
    const state = setActiveWildRound(startedGame(2, 93), "blue-burn-jackpot");
    const actor = activePlayer(state);
    const card = actor.hand[0];
    if (card === undefined) throw new Error("Expected a card to burn");
    const before = actor.chips;
    const potBefore = state.pot;
    const result = reduceEngineAction(
      state,
      actor.playerId,
      { type: "BURN_CARD", cardInstanceId: card.instanceId },
      createSeededRng(15),
    );
    expect(playerById(result.nextState, actor.playerId).chips).toBe(before + 6);
    expect(result.nextState.pot).toBe(potBefore + 4);
  });

  it("blue-spade-crown pays +8 when the winner holds a spade", () => {
    let state = toBetting(2, 94);
    playerById(state, HOST_ID).hand = [
      makeCard(14, "spades"),
      makeCard(14, "hearts"),
      makeCard(9, "clubs"),
      makeCard(6, "diamonds"),
      makeCard(3, "clubs"),
    ];
    rigHand(playerById(state, "p1"), WEAK_HAND);
    state = setActiveWildRound(state, "blue-spade-crown");
    const before = playerById(state, HOST_ID).chips;
    const potBefore = state.pot;
    const result = playAllChecks(state, createSeededRng(16));
    expect(result.showdown?.winnerIds).toEqual([HOST_ID]);
    expect(playerById(result, HOST_ID).chips).toBe(before + potBefore + 8);
  });
});

describe("Hold'em all-in and deck recycling edges", () => {
  it("skips zero-chip players at each Hold'em street and runs river then showdown", () => {
    let state = finishHoldemBurnPhase(startedHoldemGame(3, 700));
    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("FLOP");
    for (const player of state.players) player.chips = 0;
    const actor = activePlayer(state);
    actor.chips = 10;

    const flopCall = reduceEngineAction(
      state,
      actor.playerId,
      { type: "CALL" },
      createSeededRng(17),
    );
    state = flopCall.nextState;
    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("RIVER");
    expect(state.communityCards).toHaveLength(3);
    expect(state.activePlayerId).toBe(actor.playerId);
    expect(flopCall.events).toContainEqual({
      type: "COMMUNITY_DEALT",
      street: "RIVER",
      count: 1,
    });
    expect(
      state.players.find((player) => player.playerId === state.activePlayerId)?.chips,
    ).toBeGreaterThan(0);

    const riverCall = reduceEngineAction(
      state,
      actor.playerId,
      { type: "CALL" },
      createSeededRng(18),
    );
    expect(riverCall.nextState.phase).toBe("SHOWDOWN");
    expect(riverCall.nextState.showdown?.entries).toHaveLength(3);
    expect(
      riverCall.nextState.showdown?.entries.every((entry) => entry.revealedHand.length === 4),
    ).toBe(true);
  });

  it("recycles the discard pile into the shuffled draw pile when the deck is empty", () => {
    const state = startedGame(2, 701);
    const actor = activePlayer(state);
    const recycled = [makeCard(14, "hearts"), makeCard(13, "spades"), makeCard(12, "clubs")];
    actor.deck = [];
    actor.discard = [...recycled];
    const burned = actor.hand[0];
    if (burned === undefined) throw new Error("Expected a card to burn");
    const result = reduceEngineAction(
      state,
      actor.playerId,
      { type: "BURN_CARD", cardInstanceId: burned.instanceId },
      createSeededRng(19),
    );
    const after = playerById(result.nextState, actor.playerId);
    expect(after.discard).toEqual([]);
    expect(after.deck).toHaveLength(2);
    expect(after.hand).toHaveLength(5);
    const liveIds = [...after.hand, ...after.deck].map((card) => card.instanceId);
    for (const card of recycled) expect(liveIds).toContain(card.instanceId);
    expect(after.burnedCards?.map((card) => card.instanceId)).toContain(burned.instanceId);
  });
});

describe("Hold'em DLC", () => {
  it("initializes defaults and only lets the host toggle the DLC during LOBBY without regressing standard mode", () => {
    const lobby = lobbyWith(3, 101);
    expect(lobby.config).toEqual({ holdemDlc: false });
    expect(lobby.bettingStreet).toBe("SINGLE");
    expect(lobby.communityDeck).toEqual([]);
    expect(lobby.communityCards).toEqual([]);
    const snapshot = JSON.parse(JSON.stringify(lobby)) as EngineState;

    const enabled = reduceEngineAction(
      lobby,
      HOST_ID,
      { type: "SET_ROOM_CONFIG", holdemDlc: true },
      createSeededRng(1),
    ).nextState;
    expect(enabled.config).toMatchObject({ holdemDlc: true });
    expect(enabled.bettingStreet).toBe("SINGLE");
    expect(enabled.communityDeck).toEqual([]);
    expect(lobby).toEqual(snapshot);

    expectEngineError(
      () =>
        reduceEngineAction(
          enabled,
          "p1",
          { type: "SET_ROOM_CONFIG", holdemDlc: false },
          createSeededRng(1),
        ),
      "NOT_HOST",
    );

    const disabled = reduceEngineAction(
      enabled,
      HOST_ID,
      { type: "SET_ROOM_CONFIG", holdemDlc: false },
      createSeededRng(1),
    ).nextState;
    const started = reduceEngineAction(
      disabled,
      HOST_ID,
      { type: "START_GAME" },
      createSeededRng(101),
    ).nextState;
    expect(started.phase).toBe("BURN");
    expect(started.bettingStreet).toBe("SINGLE");
    expect(started.communityCards).toEqual([]);
    expect(started.communityDeck).toEqual([]);
    for (const player of started.players) {
      expect(player.hand).toHaveLength(5);
      expect(player.deck).toHaveLength(9);
      expect([...player.hand, ...player.deck]).toHaveLength(14);
    }

    expectEngineError(
      () =>
        reduceEngineAction(
          started,
          HOST_ID,
          { type: "SET_ROOM_CONFIG", holdemDlc: true },
          createSeededRng(1),
        ),
      "INVALID_PHASE",
    );

    const standardActor = activePlayer(started);
    const standardCard = standardActor.hand[0];
    if (standardCard === undefined) throw new Error("Expected a card in hand");
    expectEngineError(
      () =>
        reduceEngineAction(
          started,
          standardActor.playerId,
          { type: "DISCARD_CARD", cardInstanceId: standardCard.instanceId },
          createSeededRng(1),
        ),
      "INVALID_INTENT",
    );
  });

  it("deals 14-card 2-to-8 starting decks, draws five hole cards and reveals a two-card flop", () => {
    const result = reduceEngineAction(
      holdemLobbyWith(4, 2025),
      HOST_ID,
      { type: "START_GAME" },
      createSeededRng(2025),
    );
    const state = result.nextState;
    expect(state.config).toMatchObject({ holdemDlc: true });
    expect(state.phase).toBe("BURN");
    expect(state.bettingStreet).toBe("FLOP");
    expect(state.round).toBe(1);
    expect(state.pot).toBe(12);
    expect(state.activePlayerId).toBe("p1");
    expect(state.communityCards).toHaveLength(2);
    expect(state.communityDeck).toHaveLength(34);
    const community = [...(state.communityCards ?? []), ...(state.communityDeck ?? [])];
    expect(community).toHaveLength(36);
    expect(new Set(community.map((card) => card.instanceId)).size).toBe(36);
    expect(community.every((card) => card.rank >= 2 && card.rank <= 10)).toBe(true);
    expect(result.events).toContainEqual({
      type: "COMMUNITY_DEALT",
      street: "FLOP",
      count: 2,
    });
    let dealtEvents = 0;
    let allDealtFive = true;
    for (const event of result.events) {
      if (event.type !== "CARD_DEALT") continue;
      dealtEvents += 1;
      if (event.count !== 5) allDealtFive = false;
    }
    expect(dealtEvents).toBe(4);
    expect(allDealtFive).toBe(true);
    for (const player of state.players) {
      expect(player.hand).toHaveLength(5);
      expect(player.deck).toHaveLength(9);
      expect(player.discard).toEqual([]);
      expect(player.burnedCards).toEqual([]);
      const cards = [...player.hand, ...player.deck];
      expect(cards).toHaveLength(14);
      expect(new Set(cards.map((card) => card.instanceId)).size).toBe(14);
      expect(cards.every((card) => card.kind === "starting")).toBe(true);
      expect(cards.every((card) => card.rank >= 2 && card.rank <= 8)).toBe(true);
    }
    expect(sumChips(state) + state.pot).toBe(84);
  });

  it("forces each player to burn or discard down to four cards during Hold'em BURN", () => {
    let state = startedHoldemGame(3, 303);
    const rng = createSeededRng(19);
    const first = activePlayer(state);
    const firstId = first.playerId;
    const burnCard = first.hand[0];
    if (burnCard === undefined) throw new Error("Expected a card to burn");
    const deckBefore = first.deck.length;
    first.jokers = [jokerFromCatalog("joker-ember-alchemy", "test:holdem-ember")];
    const chipsBefore = first.chips;

    expectEngineError(
      () => reduceEngineAction(state, firstId, { type: "SKIP_BURN" }, rng),
      "MUST_REDUCE_HAND",
    );
    try {
      reduceEngineAction(state, firstId, { type: "SKIP_BURN" }, rng);
      throw new Error("Expected MUST_REDUCE_HAND");
    } catch (error) {
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).code).toBe("MUST_REDUCE_HAND");
      expect((error as EngineError).message).toBe(
        "德州模式下必须烧毁或弃置 1 张底牌，保留 4 张底牌。",
      );
    }

    const burnResult = reduceEngineAction(
      state,
      firstId,
      { type: "BURN_CARD", cardInstanceId: burnCard.instanceId },
      rng,
    );
    state = burnResult.nextState;
    const afterBurn = playerById(state, firstId);
    expect(afterBurn.hand).toHaveLength(4);
    expect(afterBurn.hand.some((card) => card.instanceId === burnCard.instanceId)).toBe(false);
    expect(afterBurn.burnedCards?.map((card) => card.instanceId)).toEqual([burnCard.instanceId]);
    expect(afterBurn.discard.some((card) => card.instanceId === burnCard.instanceId)).toBe(false);
    expect(afterBurn.deck).toHaveLength(deckBefore);
    expect(afterBurn.burnedThisRound).toBe(true);
    expect(afterBurn.chips).toBe(chipsBefore + 4);
    expect(burnResult.events).toContainEqual({
      type: "CARD_BURNED",
      playerId: firstId,
      cardInstanceId: burnCard.instanceId,
    });
    expect(burnResult.events.some((event) => event.type === "CARD_DEALT")).toBe(false);
    expect(
      burnResult.events.some(
        (event) => event.type === "JOKER_TRIGGERED" && event.playerId === firstId,
      ),
    ).toBe(true);
    expect(state.phase).toBe("BURN");
    expect(state.activePlayerId).not.toBe(firstId);

    const second = activePlayer(state);
    const discardCard = second.hand[1] ?? second.hand[0];
    if (discardCard === undefined) throw new Error("Expected a card to discard");
    const secondDeckBefore = second.deck.length;
    const secondBurnedBefore = second.burnedCards?.length ?? 0;
    const discardResult = reduceEngineAction(
      state,
      second.playerId,
      { type: "DISCARD_CARD", cardInstanceId: discardCard.instanceId },
      rng,
    );
    state = discardResult.nextState;
    const afterDiscard = playerById(state, second.playerId);
    expect(afterDiscard.hand).toHaveLength(4);
    expect(afterDiscard.discard.map((card) => card.instanceId)).toContain(discardCard.instanceId);
    expect(afterDiscard.burnedCards?.length ?? 0).toBe(secondBurnedBefore);
    expect(afterDiscard.deck).toHaveLength(secondDeckBefore);
    expect(afterDiscard.burnedThisRound).toBe(false);
    expect(discardResult.events).toContainEqual({
      type: "CARD_DISCARDED",
      playerId: second.playerId,
      cardInstanceId: discardCard.instanceId,
    });
    expect(discardResult.events.some((event) => event.type === "CARD_DEALT")).toBe(false);
    expect(state.phase).toBe("BURN");
    expect(state.activePlayerId).not.toBe(second.playerId);

    const third = activePlayer(state);
    const thirdCard = third.hand[0];
    if (thirdCard === undefined) throw new Error("Expected a card to discard");
    state = reduceEngineAction(
      state,
      third.playerId,
      { type: "DISCARD_CARD", cardInstanceId: thirdCard.instanceId },
      rng,
    ).nextState;
    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("FLOP");
    expect(state.activePlayerId).toBe("p1");
    expect(state.players.every((player) => player.hand.length === 4)).toBe(true);
  });

  it("allows SKIP_BURN when a player already holds only four cards", () => {
    const state = startedHoldemGame(2, 304);
    const actor = activePlayer(state);
    const trimmed: EngineState = {
      ...state,
      players: state.players.map((player) =>
        player.playerId === actor.playerId ? { ...player, hand: player.hand.slice(0, 4) } : player,
      ),
    };
    const result = reduceEngineAction(
      trimmed,
      actor.playerId,
      { type: "SKIP_BURN" },
      createSeededRng(1),
    );
    expect(result.nextState.phase).toBe("BURN");
    expect(result.nextState.activePlayerId).not.toBe(actor.playerId);
    expect(playerById(result.nextState, actor.playerId).hand).toHaveLength(4);
    expect(
      result.events.some(
        (event) => event.type === "CARD_BURNED" || event.type === "CARD_DISCARDED",
      ),
    ).toBe(false);
  });

  it("transitions from FLOP to RIVER after matched bets, reveals one card and restarts action", () => {
    let state = finishHoldemBurnPhase(startedHoldemGame(3, 404));
    const rng = createSeededRng(77);
    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("FLOP");
    expect(state.communityCards).toHaveLength(2);
    const flop = (state.communityCards ?? []).map((card) => card.instanceId);
    const firstToAct = state.activePlayerId;
    expect(firstToAct).not.toBeNull();

    let riverEvents: DomainEvent[] = [];
    for (let step = 0; step < 3; step += 1) {
      const actor = activePlayer(state);
      const result = reduceEngineAction(state, actor.playerId, { type: "CALL" }, rng);
      state = result.nextState;
      if (step < 2) {
        expect(state.phase).toBe("BETTING");
        expect(state.bettingStreet).toBe("FLOP");
        expect(state.communityCards).toHaveLength(2);
      } else {
        riverEvents = result.events;
      }
    }

    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("RIVER");
    expect(state.communityCards).toHaveLength(3);
    expect(state.communityDeck).toHaveLength(33);
    expect(state.highestBet).toBe(0);
    expect(state.players.every((player) => player.currentBet === 0)).toBe(true);
    expect(state.activePlayerId).toBe(firstToAct);
    expect(riverEvents).toContainEqual({
      type: "COMMUNITY_DEALT",
      street: "RIVER",
      count: 1,
    });
    expect((state.communityCards ?? []).slice(0, 2).map((card) => card.instanceId)).toEqual(flop);
    expect((state.communityCards ?? []).every((card) => card.rank >= 2 && card.rank <= 10)).toBe(
      true,
    );

    const firstRiverCall = reduceEngineAction(
      state,
      activePlayer(state).playerId,
      { type: "CALL" },
      rng,
    );
    state = firstRiverCall.nextState;
    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("RIVER");
    expect(firstRiverCall.events.some((event) => event.type === "COMMUNITY_DEALT")).toBe(false);

    for (let step = 0; step < 2; step += 1) {
      state = reduceEngineAction(
        state,
        activePlayer(state).playerId,
        { type: "CALL" },
        rng,
      ).nextState;
    }
    expect(state.phase).toBe("SHOWDOWN");
    const summary = state.showdown;
    if (summary === null || summary === undefined) throw new Error("Expected a showdown summary");
    expect(summary.entries).toHaveLength(3);
    expect(state.communityCards).toHaveLength(3);
    for (const entry of summary.entries) {
      const player = playerById(state, entry.playerId);
      expect(entry.handCategoryName).toBe(
        evaluateHand([...player.hand, ...(state.communityCards ?? [])]).categoryName,
      );
      expect(entry.revealedHand).toHaveLength(4);
      expect(entry.revealedHand).toEqual(player.hand);
    }
  });

  it("goes straight to SHOWDOWN without revealing the river when one player remains", () => {
    let state = finishHoldemBurnPhase(startedHoldemGame(3, 405));
    const rng = createSeededRng(12);
    expect(state.bettingStreet).toBe("FLOP");
    state = reduceEngineAction(
      state,
      activePlayer(state).playerId,
      { type: "FOLD" },
      rng,
    ).nextState;
    expect(state.phase).toBe("BETTING");
    const secondFold = reduceEngineAction(
      state,
      activePlayer(state).playerId,
      { type: "FOLD" },
      rng,
    );
    state = secondFold.nextState;
    expect(state.phase).toBe("SHOWDOWN");
    expect(state.communityCards).toHaveLength(2);
    expect(state.communityDeck).toHaveLength(34);
    expect(secondFold.events.some((event) => event.type === "COMMUNITY_DEALT")).toBe(false);
    expect(state.showdown?.wonByFold).toBe(true);
    expect(state.showdown?.entries).toHaveLength(1);
    expect(state.showdown?.entries.every((entry) => entry.revealedHand.length === 4)).toBe(true);
  });

  it("evaluates the best five of all seven cards at showdown", () => {
    let state = finishHoldemBurnPhase(startedHoldemGame(2, 505));
    const rng = createSeededRng(3);
    const flop = [makeCard(10, "hearts"), makeCard(11, "hearts")];
    const turnRiver = [makeCard(12, "hearts")];
    state.communityCards = flop;
    state.communityDeck = [...turnRiver, ...(state.communityDeck ?? [])];
    playerById(state, "p1").hand = [
      makeCard(13, "hearts"),
      makeCard(14, "hearts"),
      makeCard(2, "spades"),
      makeCard(3, "spades"),
    ];
    playerById(state, "host").hand = [
      makeCard(9, "hearts"),
      makeCard(9, "spades"),
      makeCard(2, "clubs"),
      makeCard(3, "clubs"),
    ];

    for (let step = 0; step < 2; step += 1) {
      state = reduceEngineAction(
        state,
        activePlayer(state).playerId,
        { type: "CALL" },
        rng,
      ).nextState;
    }
    expect(state.bettingStreet).toBe("RIVER");
    expect((state.communityCards ?? []).map((card) => [card.rank, card.suit])).toEqual([
      [10, "hearts"],
      [11, "hearts"],
      [12, "hearts"],
    ]);
    for (let step = 0; step < 2; step += 1) {
      state = reduceEngineAction(
        state,
        activePlayer(state).playerId,
        { type: "CALL" },
        rng,
      ).nextState;
    }
    expect(state.phase).toBe("SHOWDOWN");
    const summary = state.showdown;
    if (summary === null || summary === undefined) throw new Error("Expected a showdown summary");
    expect(summary.winnerIds).toEqual(["p1"]);
    expect(summary.wonByFold).toBe(false);
    const community = state.communityCards ?? [];
    const hero = playerById(state, "p1");
    const villain = playerById(state, "host");
    expect(hero.hand).toHaveLength(4);
    expect(villain.hand).toHaveLength(4);
    expect(community).toHaveLength(3);
    const heroEntry = summary.entries.find((entry) => entry.playerId === "p1");
    const villainEntry = summary.entries.find((entry) => entry.playerId === "host");
    if (heroEntry === undefined || villainEntry === undefined) {
      throw new Error("Expected both showdown entries");
    }
    expect(heroEntry.handCategoryName).toBe(
      evaluateHand([...hero.hand, ...community]).categoryName,
    );
    expect(villainEntry.handCategoryName).toBe(
      evaluateHand([...villain.hand, ...community]).categoryName,
    );
    expect(heroEntry.isWinner).toBe(true);
    expect(villainEntry.isWinner).toBe(false);
    expect(evaluateHand(hero.hand).categoryName).toBe("High Card");
    expect(evaluateHand(villain.hand).categoryName).toBe("One Pair");
    expect(heroEntry.handCategoryName).toBe("Straight Flush");
    expect(sumChips(state)).toBe(44);
  });

  it("lets bots pick the strongest discard and burn or discard it by card kind", () => {
    const state = startedHoldemGame(2, 606);
    const actor = activePlayer(state);
    const community = [makeCard(10, "hearts"), makeCard(2, "diamonds")];
    const ace = makeCard(14, "hearts");
    const king = makeCard(13, "hearts");
    const queen = makeCard(12, "hearts");
    const jack = makeCard(11, "hearts");
    const low = makeCard(2, "clubs");
    state.communityCards = community;
    actor.hand = [ace, king, queen, jack, low];
    const rng = createSeededRng(1);
    expect(chooseBotIntent(state, actor.playerId, rng)).toEqual({
      type: "BURN_CARD",
      cardInstanceId: low.instanceId,
    });

    const marketCard: CardInstance = {
      instanceId: "test:holdem-market",
      defId: "test-holdem-market",
      rank: 2,
      suit: "clubs",
      kind: "market",
    };
    actor.hand = [ace, king, queen, jack, marketCard];
    expect(chooseBotIntent(state, actor.playerId, rng)).toEqual({
      type: "DISCARD_CARD",
      cardInstanceId: marketCard.instanceId,
    });
  });

  it("lets bots use hole cards plus community cards for betting decisions", () => {
    const state = finishHoldemBurnPhase(startedHoldemGame(2, 607));
    const actor = activePlayer(state);
    const community = [makeCard(2, "hearts"), makeCard(4, "clubs"), makeCard(4, "hearts")];
    actor.hand = [
      makeCard(2, "clubs"),
      makeCard(4, "diamonds"),
      makeCard(5, "clubs"),
      makeCard(6, "diamonds"),
    ];
    state.communityCards = community;
    state.bettingStreet = "RIVER";
    state.highestBet = 10;
    actor.currentBet = 0;
    actor.chips = 18;
    actor.hasLoan = false;
    expect(evaluateHand(actor.hand).categoryName).toBe("High Card");
    expect(evaluateHand([...actor.hand, ...community]).categoryName).toBe("Full House");
    const deterministicRng: SeededRng = { next: () => 0, nextInt: () => 0 };
    expect(chooseBotIntent(state, actor.playerId, deterministicRng)).toEqual({
      type: "RAISE",
      amount: 4,
    });
  });

  it("auto-plays twelve full four-player Hold'em rounds with bots without deadlock", () => {
    const first = playBotGame(20240608, 4, true);
    const second = playBotGame(20240608, 4, true);

    expect(first.state.phase).toBe("GAME_OVER");
    expect(first.state.round).toBe(12);
    expect(first.state.config).toMatchObject({ holdemDlc: true });
    expect(first.state.pot).toBe(0);
    expect(first.state.activePlayerId).toBeNull();
    expect(first.state.players).toHaveLength(4);
    expect(first.steps).toBeLessThan(50_000);
    expect(first.intents).toContain("BURN_CARD");
    expect(first.intents.filter((intent) => intent === "CONTINUE_SHOWDOWN")).toHaveLength(12);
    expect(first.showdownRounds).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(first.startedRounds.map((entry) => entry.round)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    for (const entry of first.startedRounds) {
      expect(entry.blind).toBe(entry.round <= 4 ? 2 : entry.round <= 8 ? 4 : 6);
    }
    let flopEvents = 0;
    for (const event of first.events) {
      if (event.type !== "COMMUNITY_DEALT") continue;
      if (event.street === "FLOP") {
        expect(event.count).toBe(2);
        flopEvents += 1;
      } else {
        expect(event.count).toBe(1);
      }
    }
    expect(flopEvents).toBe(12);
    let cardDealtEvents = 0;
    for (const event of first.events) {
      if (event.type !== "CARD_DEALT") continue;
      cardDealtEvents += 1;
      expect(event.count).toBeGreaterThanOrEqual(4);
      expect(event.count).toBeLessThanOrEqual(5);
    }
    expect(cardDealtEvents).toBe(48);

    expect(second.steps).toBe(first.steps);
    expect(second.intents).toEqual(first.intents);
    expect(second.events).toEqual(first.events);
    expect(second.showdownRounds).toEqual(first.showdownRounds);
    expect(second.state).toEqual(first.state);
  });
});
