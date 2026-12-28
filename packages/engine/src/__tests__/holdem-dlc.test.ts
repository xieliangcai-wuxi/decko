import type { CardInstance, DomainEvent } from "@decko/shared";
import { describe, expect, it } from "vitest";
import { createStartingDeck } from "../cards/catalog";
import { createCommunityDeck, createHoldemStartingDeck } from "../dlc/holdem";
import {
  type EngineState,
  addPlayerToLobby,
  chooseBotIntent,
  createLobbyState,
  createSeededRng,
  evaluateHand,
  reduceEngineAction,
} from "../index";

const HOST_ID = "host";
const ROOM_ID = "holdem-targeted-room";

function makeCard(
  instanceId: string,
  rank: CardInstance["rank"],
  suit: CardInstance["suit"],
): CardInstance {
  return {
    instanceId,
    defId: `test-${instanceId}`,
    rank,
    suit,
    kind: "starting",
  };
}

function makeHoldemLobby(playerCount: number, seed: number): EngineState {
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
  return reduceEngineAction(
    state,
    HOST_ID,
    { type: "SET_ROOM_CONFIG", holdemDlc: true },
    createSeededRng(seed),
  ).nextState;
}

function startHoldemGame(playerCount: number, seed: number): EngineState {
  return reduceEngineAction(
    makeHoldemLobby(playerCount, seed),
    HOST_ID,
    { type: "START_GAME" },
    createSeededRng(seed),
  ).nextState;
}

function activePlayer(state: EngineState) {
  const player = state.players.find((candidate) => candidate.playerId === state.activePlayerId);
  if (player === undefined) {
    throw new Error(`No active player in phase ${state.phase}`);
  }
  return player;
}

function finishHoldemBurn(
  state: EngineState,
  rng: ReturnType<typeof createSeededRng>,
): EngineState {
  let current = state;
  let guard = 0;
  while (current.phase === "BURN") {
    guard += 1;
    if (guard > 32) throw new Error("Holdem BURN phase did not terminate");
    const actor = activePlayer(current);
    const card = actor.hand[actor.hand.length - 1];
    if (card === undefined) throw new Error("Expected a hole card during BURN");
    if (actor.hand.length > 4) {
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

interface BotGameRecord {
  state: EngineState;
  events: DomainEvent[];
  showdowns: number;
  steps: number;
}

function playHoldemBotGame(seed: number, playerCount: number): BotGameRecord {
  const rng = createSeededRng(seed);
  const start = reduceEngineAction(
    makeHoldemLobby(playerCount, seed),
    HOST_ID,
    { type: "START_GAME" },
    rng,
  );
  let state = start.nextState;
  const events: DomainEvent[] = [...start.events];
  let showdowns = 0;
  let steps = 0;
  while (state.phase !== "GAME_OVER") {
    steps += 1;
    if (steps > 50_000) throw new Error("Holdem bot game exceeded its step budget");
    if (state.phase === "SHOWDOWN") {
      showdowns += 1;
      expect(state.players.every((player) => player.hand.length === 4)).toBe(true);
    }
    const actorId = state.activePlayerId;
    if (actorId === null) {
      throw new Error(`No active player during ${state.phase} in round ${state.round}`);
    }
    const intent = chooseBotIntent(state, actorId, rng);
    if (intent === null) {
      throw new Error(`Bot ${actorId} returned no intent during ${state.phase}`);
    }
    const result = reduceEngineAction(state, actorId, intent, rng);
    events.push(...result.events);
    state = result.nextState;
  }
  return { state, events, showdowns, steps };
}

describe("Holdem DLC targeted contract", () => {
  it("uses the original 14-card 2-to-8 starting deck and keeps the 36-card community deck", () => {
    const deck = createHoldemStartingDeck("alice");
    expect(deck).toHaveLength(14);
    expect(deck).toEqual(createStartingDeck("alice"));
    expect(deck.every((card) => card.rank >= 2 && card.rank <= 8)).toBe(true);
    expect(new Set(deck.map((card) => card.instanceId)).size).toBe(14);

    const communityDeck = createCommunityDeck(createSeededRng(42), 1);
    expect(communityDeck).toHaveLength(36);
    expect(communityDeck.every((card) => card.rank >= 2 && card.rank <= 10)).toBe(true);
    expect(new Set(communityDeck.map((card) => card.instanceId)).size).toBe(36);
  });

  it("deals five cards, reveals a two-card FLOP, and leaves four hole cards after BURN_CARD or DISCARD_CARD", () => {
    const start = reduceEngineAction(
      makeHoldemLobby(3, 303),
      HOST_ID,
      { type: "START_GAME" },
      createSeededRng(303),
    );
    let state = start.nextState;
    expect(state.phase).toBe("BURN");
    expect(state.bettingStreet).toBe("FLOP");
    expect(state.communityCards).toHaveLength(2);
    expect(state.communityDeck).toHaveLength(34);
    expect(start.events).toContainEqual({ type: "COMMUNITY_DEALT", street: "FLOP", count: 2 });
    const dealtEvents = start.events.filter(
      (event): event is Extract<DomainEvent, { type: "CARD_DEALT" }> => event.type === "CARD_DEALT",
    );
    expect(dealtEvents).toHaveLength(3);
    expect(dealtEvents.every((event) => event.count === 5)).toBe(true);
    for (const player of state.players) {
      expect(player.hand).toHaveLength(5);
      expect(player.deck).toHaveLength(9);
    }

    const rng = createSeededRng(19);
    const first = activePlayer(state);
    const firstCard = first.hand[0];
    if (firstCard === undefined) throw new Error("Expected a card to burn");
    const firstDeckSize = first.deck.length;
    const burnResult = reduceEngineAction(
      state,
      first.playerId,
      { type: "BURN_CARD", cardInstanceId: firstCard.instanceId },
      rng,
    );
    state = burnResult.nextState;
    const afterBurn = state.players.find((player) => player.playerId === first.playerId);
    if (afterBurn === undefined) throw new Error("Missing first actor after burn");
    expect(afterBurn.hand).toHaveLength(4);
    expect(afterBurn.hand.some((card) => card.instanceId === firstCard.instanceId)).toBe(false);
    expect(afterBurn.deck).toHaveLength(firstDeckSize);
    expect(afterBurn.burnedCards?.some((card) => card.instanceId === firstCard.instanceId)).toBe(
      true,
    );
    expect(burnResult.events.some((event) => event.type === "CARD_DEALT")).toBe(false);

    const second = activePlayer(state);
    const secondCard = second.hand[1] ?? second.hand[0];
    if (secondCard === undefined) throw new Error("Expected a card to discard");
    const secondDeckSize = second.deck.length;
    const discardResult = reduceEngineAction(
      state,
      second.playerId,
      { type: "DISCARD_CARD", cardInstanceId: secondCard.instanceId },
      rng,
    );
    state = discardResult.nextState;
    const afterDiscard = state.players.find((player) => player.playerId === second.playerId);
    if (afterDiscard === undefined) throw new Error("Missing second actor after discard");
    expect(afterDiscard.hand).toHaveLength(4);
    expect(afterDiscard.hand.some((card) => card.instanceId === secondCard.instanceId)).toBe(false);
    expect(afterDiscard.discard.some((card) => card.instanceId === secondCard.instanceId)).toBe(
      true,
    );
    expect(afterDiscard.deck).toHaveLength(secondDeckSize);
    expect(afterDiscard.burnedCards?.length ?? 0).toBe(0);
    expect(discardResult.events.some((event) => event.type === "CARD_DEALT")).toBe(false);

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
    expect(state.players.every((player) => player.hand.length === 4)).toBe(true);
  });

  it("reveals exactly one extra community card when FLOP advances to RIVER (three total)", () => {
    let state = finishHoldemBurn(startHoldemGame(3, 404), createSeededRng(77));
    const rng = createSeededRng(78);
    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("FLOP");
    expect(state.communityCards).toHaveLength(2);
    const flopIds = (state.communityCards ?? []).map((card) => card.instanceId);

    let riverEvents: DomainEvent[] = [];
    let guard = 0;
    while (state.phase === "BETTING" && state.bettingStreet === "FLOP") {
      guard += 1;
      if (guard > 8) throw new Error("FLOP betting did not advance to RIVER");
      const actor = activePlayer(state);
      const result = reduceEngineAction(state, actor.playerId, { type: "CALL" }, rng);
      state = result.nextState;
      if (state.bettingStreet === "RIVER") riverEvents = result.events;
    }

    expect(state.phase).toBe("BETTING");
    expect(state.bettingStreet).toBe("RIVER");
    expect(state.communityCards).toHaveLength(3);
    expect(state.communityDeck).toHaveLength(33);
    expect(riverEvents).toContainEqual({ type: "COMMUNITY_DEALT", street: "RIVER", count: 1 });
    expect((state.communityCards ?? []).slice(0, 2).map((card) => card.instanceId)).toEqual(
      flopIds,
    );
  });

  it("settles four hole cards plus three community cards as best five of seven", () => {
    let state = finishHoldemBurn(startHoldemGame(2, 505), createSeededRng(3));
    const rng = createSeededRng(4);
    const hero = state.players[0];
    const villain = state.players[1];
    if (hero === undefined || villain === undefined) throw new Error("Expected two players");
    hero.hand = [
      makeCard("fix-13h", 13, "hearts"),
      makeCard("fix-14h", 14, "hearts"),
      makeCard("fix-2s", 2, "spades"),
      makeCard("fix-3s", 3, "spades"),
    ];
    villain.hand = [
      makeCard("fix-9h", 9, "hearts"),
      makeCard("fix-9s", 9, "spades"),
      makeCard("fix-2c", 2, "clubs"),
      makeCard("fix-3c", 3, "clubs"),
    ];
    state.communityCards = [makeCard("fix-10h", 10, "hearts"), makeCard("fix-11h", 11, "hearts")];
    state.communityDeck = [makeCard("fix-12h", 12, "hearts"), ...(state.communityDeck ?? [])];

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
    expect(hero.hand).toHaveLength(4);
    expect(villain.hand).toHaveLength(4);
    expect(state.communityCards).toHaveLength(3);
    const summary = state.showdown;
    if (summary === null || summary === undefined) throw new Error("Expected showdown summary");
    expect(summary.winnerIds).toEqual([hero.playerId]);
    const heroEntry = summary.entries.find((entry) => entry.playerId === hero.playerId);
    if (heroEntry === undefined) throw new Error("Expected hero showdown entry");
    expect(heroEntry.handCategoryName).toBe(
      evaluateHand([...hero.hand, ...(state.communityCards ?? [])]).categoryName,
    );
    expect(heroEntry.handCategoryName).toBe("Straight Flush");
  });

  it("completes a full four-player AI game over all twelve rounds", () => {
    const game = playHoldemBotGame(20240608, 4);
    expect(game.state.phase).toBe("GAME_OVER");
    expect(game.state.round).toBe(12);
    expect(game.state.config?.holdemDlc).toBe(true);
    expect(game.state.pot).toBe(0);
    expect(game.state.activePlayerId).toBeNull();
    expect(game.showdowns).toBe(12);
    expect(game.steps).toBeLessThan(50_000);

    const dealEvents = game.events.filter(
      (event): event is Extract<DomainEvent, { type: "CARD_DEALT" }> => event.type === "CARD_DEALT",
    );
    expect(dealEvents).toHaveLength(48);
    expect(dealEvents.every((event) => event.count >= 4 && event.count <= 5)).toBe(true);
    const communityEvents = game.events.filter(
      (event): event is Extract<DomainEvent, { type: "COMMUNITY_DEALT" }> =>
        event.type === "COMMUNITY_DEALT",
    );
    const flopEvents = communityEvents.filter((event) => event.street === "FLOP");
    const riverEvents = communityEvents.filter((event) => event.street === "RIVER");
    expect(flopEvents).toHaveLength(12);
    expect(flopEvents.every((event) => event.count === 2)).toBe(true);
    expect(riverEvents.every((event) => event.count === 1)).toBe(true);
  });
});
