import type {
  CardInstance,
  JokerInstance,
  PlayerPublicView,
  PlayerView,
  RoundPhase,
  ShowdownSummary,
} from "@decko/shared";
import { describe, expect, it } from "vitest";
import type { EngineState, ServerPlayerState } from "../index";
import { projectPlayerView } from "./projector";

function makeCard(
  instanceId: string,
  rank: CardInstance["rank"],
  suit: CardInstance["suit"] = "spades",
  kind: CardInstance["kind"] = "starting",
): CardInstance {
  return {
    instanceId,
    defId: `definition-${instanceId}`,
    rank,
    suit,
    kind,
  };
}

function makeJoker(instanceId: string): JokerInstance {
  return {
    instanceId,
    defId: `definition-${instanceId}`,
    name: `Joker ${instanceId}`,
    trigger: "BUY",
    effectText: "Test effect",
    cost: 2,
  };
}

function makePlayer(
  overrides: Partial<ServerPlayerState> & Pick<ServerPlayerState, "playerId" | "seatIndex">,
): ServerPlayerState {
  return {
    playerId: overrides.playerId,
    displayName: overrides.displayName ?? overrides.playerId,
    seatIndex: overrides.seatIndex,
    isBot: overrides.isBot ?? false,
    chips: overrides.chips ?? 1000,
    currentBet: overrides.currentBet ?? 0,
    folded: overrides.folded ?? false,
    burnedThisRound: overrides.burnedThisRound ?? false,
    hasLoan: overrides.hasLoan ?? false,
    connected: overrides.connected ?? true,
    deck: overrides.deck ?? [],
    hand: overrides.hand ?? [],
    discard: overrides.discard ?? [],
    jokers: overrides.jokers ?? [],
  };
}

function makeState(overrides: Partial<EngineState> = {}): EngineState {
  const viewer = makePlayer({
    playerId: "viewer",
    displayName: "Viewer",
    seatIndex: 0,
    chips: 900,
    currentBet: 10,
    hand: [makeCard("viewer-card-1", 14), makeCard("viewer-card-2", 13)],
    deck: [makeCard("viewer-deck-secret", 2)],
    discard: [makeCard("viewer-discard-1", 3)],
    jokers: [makeJoker("viewer-joker-1")],
  });
  const openOpponent = makePlayer({
    playerId: "opponent-open",
    displayName: "Open Opponent",
    seatIndex: 1,
    chips: 850,
    currentBet: 20,
    hand: [makeCard("opponent-open-secret-a", 12), makeCard("opponent-open-secret-b", 11)],
    deck: [makeCard("opponent-open-deck-secret", 4)],
    discard: [makeCard("opponent-open-discard-1", 5)],
    jokers: [makeJoker("opponent-open-joker-1")],
  });
  const foldedOpponent = makePlayer({
    playerId: "opponent-folded",
    displayName: "Folded Opponent",
    seatIndex: 2,
    folded: true,
    hand: [makeCard("opponent-folded-secret-a", 10)],
    deck: [makeCard("opponent-folded-deck-secret", 6)],
    discard: [makeCard("opponent-folded-discard-1", 7)],
  });

  return {
    roomId: "room-velvet",
    hostPlayerId: "viewer",
    seed: 42,
    round: 3,
    maxRounds: 8,
    phase: "BETTING",
    pot: 45,
    currentBlind: 10,
    highestBet: 20,
    activePlayerId: "opponent-open",
    dealerSeatIndex: 1,
    players: [viewer, openOpponent, foldedOpponent],
    marketDeck: [makeCard("market-deck-secret", 6)],
    marketRow: [makeCard("market-card-1", 8), makeCard("market-card-2", 9)],
    jokerRow: [makeJoker("market-joker-1")],
    ...overrides,
  };
}

function getOpponent(view: PlayerView, playerId: string): PlayerPublicView {
  const opponent = view.opponents.find((candidate) => candidate.playerId === playerId);
  if (opponent === undefined) {
    throw new Error(`Missing opponent ${playerId}`);
  }
  return opponent;
}

describe("projectPlayerView", () => {
  it("maps room metadata, self hand, public counts, and market rows", () => {
    const state = makeState({
      round: 5,
      maxRounds: 12,
      pot: 77,
      currentBlind: 15,
      highestBet: 33,
      activePlayerId: "viewer",
      dealerSeatIndex: 2,
    });
    const view = projectPlayerView(state, "viewer");

    expect(view.roomId).toBe("room-velvet");
    expect(view.hostPlayerId).toBe("viewer");
    expect(view.round).toBe(5);
    expect(view.maxRounds).toBe(12);
    expect(view.phase).toBe("BETTING");
    expect(view.pot).toBe(77);
    expect(view.currentBlind).toBe(15);
    expect(view.highestBet).toBe(33);
    expect(view.activePlayerId).toBe("viewer");
    expect(view.dealerSeatIndex).toBe(2);
    expect(view.self.playerId).toBe("viewer");
    expect(view.self.hand.map((entry) => entry.instanceId)).toEqual([
      "viewer-card-1",
      "viewer-card-2",
    ]);
    expect(view.self.visibleHand).toEqual(view.self.hand);
    expect(view.self).toMatchObject({
      displayName: "Viewer",
      seatIndex: 0,
      isBot: false,
      chips: 900,
      currentBet: 10,
      folded: false,
      burnedThisRound: false,
      hasLoan: false,
      connected: true,
      handCount: 2,
      deckCount: 1,
      discardCount: 1,
    });
    expect(view.self.jokers.map((joker) => joker.instanceId)).toEqual(["viewer-joker-1"]);
    expect(view.opponents.map((player) => player.playerId)).toEqual([
      "opponent-open",
      "opponent-folded",
    ]);
    expect(getOpponent(view, "opponent-open")).toMatchObject({
      displayName: "Open Opponent",
      seatIndex: 1,
      chips: 850,
      currentBet: 20,
      handCount: 2,
      deckCount: 1,
      discardCount: 1,
    });
    expect(view.marketCards.map((entry) => entry.instanceId)).toEqual([
      "market-card-1",
      "market-card-2",
    ]);
    expect(view.marketJokers.map((entry) => entry.instanceId)).toEqual(["market-joker-1"]);
    expect(view).not.toHaveProperty("marketDeck");
    expect(view.self).not.toHaveProperty("deck");
    expect(JSON.stringify(view)).not.toContain("market-deck-secret");
    expect(JSON.stringify(view)).not.toContain("opponent-open-deck-secret");
    expect(view.self.drawPileSorted.map((entry) => entry.instanceId)).toEqual([
      "viewer-deck-secret",
    ]);
  });

  it("hides all opponent cards in every pre-showdown phase", () => {
    const hiddenPhases: readonly RoundPhase[] = ["LOBBY", "DEAL", "BURN", "BETTING", "MARKET"];

    for (const phase of hiddenPhases) {
      const view = projectPlayerView(makeState({ phase }), "viewer");

      for (const opponent of view.opponents) {
        expect(opponent.visibleHand).toEqual(
          Array.from({ length: opponent.handCount }, () => ({ hidden: true })),
        );
        expect(
          opponent.visibleHand.every(
            (entry) => Object.keys(entry).length === 1 && "hidden" in entry && entry.hidden,
          ),
        ).toBe(true);
      }
      expect(getOpponent(view, "opponent-open").visibleHand).toHaveLength(2);
      expect(getOpponent(view, "opponent-folded").visibleHand).toHaveLength(1);
    }
  });

  it("removes opponent hidden-card and deck IDs from a BETTING view", () => {
    const view = projectPlayerView(makeState({ phase: "BETTING" }), "viewer");

    for (const opponent of view.opponents) {
      expect(opponent.visibleHand).toEqual(
        Array.from({ length: opponent.handCount }, () => ({ hidden: true })),
      );
    }

    const serialized = JSON.stringify(view);
    const privateIds = [
      "opponent-open-secret-a",
      "opponent-open-secret-b",
      "opponent-folded-secret-a",
      "opponent-open-deck-secret",
      "opponent-folded-deck-secret",
      "market-deck-secret",
    ];
    for (const privateId of privateIds) {
      expect(serialized).not.toContain(privateId);
    }
    expect(serialized).not.toContain("opponent-open-secret");
    expect(serialized).not.toContain("opponent-folded-secret");
  });

  it("reveals only non-folded opponents at SHOWDOWN", () => {
    const view = projectPlayerView(makeState({ phase: "SHOWDOWN" }), "viewer");
    const open = getOpponent(view, "opponent-open");
    const folded = getOpponent(view, "opponent-folded");

    expect(
      open.visibleHand.map((entry) => ("hidden" in entry ? "hidden" : entry.instanceId)),
    ).toEqual(["opponent-open-secret-a", "opponent-open-secret-b"]);
    expect(folded.visibleHand).toEqual([{ hidden: true }]);

    const serialized = JSON.stringify(view);
    expect(serialized).toContain("opponent-open-secret-a");
    expect(serialized).not.toContain("opponent-folded-secret-a");
    expect(serialized).not.toContain("opponent-open-deck-secret");
    expect(serialized).not.toContain("opponent-folded-deck-secret");
    expect(serialized).not.toContain("market-deck-secret");
  });

  it("uses the same reveal rule at GAME_OVER", () => {
    const view = projectPlayerView(makeState({ phase: "GAME_OVER" }), "viewer");
    const open = getOpponent(view, "opponent-open");
    const folded = getOpponent(view, "opponent-folded");

    expect(open.visibleHand).toHaveLength(2);
    expect(open.visibleHand.every((entry) => !("hidden" in entry))).toBe(true);
    expect(folded.visibleHand).toEqual([{ hidden: true }]);
  });

  it("returns copies without exposing mutable state references", () => {
    const state = makeState({ phase: "SHOWDOWN" });
    const view = projectPlayerView(state, "viewer");
    const selfCard = view.self.hand[0];
    const marketCard = view.marketCards[0];
    const revealedCard = getOpponent(view, "opponent-open").visibleHand[0];

    if (selfCard === undefined || marketCard === undefined || revealedCard === undefined) {
      throw new Error("Expected projected cards to exist");
    }
    if ("hidden" in revealedCard) {
      throw new Error("Expected the non-folded opponent hand to be revealed");
    }

    selfCard.rank = 2;
    marketCard.rank = 2;
    revealedCard.rank = 2;

    const stateViewer = state.players.find((player) => player.playerId === "viewer");
    const stateOpen = state.players.find((player) => player.playerId === "opponent-open");
    expect(stateViewer?.hand[0]?.rank).toBe(14);
    expect(state.marketRow[0]?.rank).toBe(8);
    expect(stateOpen?.hand[0]?.rank).toBe(12);
  });

  it("rejects an unknown viewer", () => {
    expect(() => projectPlayerView(makeState(), "unknown-player")).toThrow(/not a player/);
  });

  it("sorts the self draw pile deterministically without leaking draw order", () => {
    const deck = [
      makeCard("diamonds-five", 5, "diamonds"),
      makeCard("wild-second", 0, "wild", "wildcard"),
      makeCard("spades-ten-b", 10, "spades"),
      makeCard("hearts-ten", 10, "hearts"),
      makeCard("clubs-ten", 10, "clubs"),
      makeCard("spades-ten-a", 10, "spades"),
      makeCard("wild-first", 0, "wild", "wildcard"),
      makeCard("diamonds-ace", 14, "diamonds"),
    ];
    const originalOrder = deck.map((card) => card.instanceId);
    const buildView = (orderedDeck: CardInstance[]): PlayerView => {
      const base = makeState();
      return projectPlayerView(
        makeState({
          players: base.players.map((player) =>
            player.playerId === "viewer" ? { ...player, deck: orderedDeck } : player,
          ),
        }),
        "viewer",
      );
    };

    const forward = buildView(deck);
    const reversed = buildView([...deck].reverse());
    const expectedOrder = [
      "wild-first",
      "wild-second",
      "diamonds-ace",
      "spades-ten-a",
      "spades-ten-b",
      "hearts-ten",
      "clubs-ten",
      "diamonds-five",
    ];

    expect(forward.self.drawPileSorted.map((card) => card.instanceId)).toEqual(expectedOrder);
    expect(reversed.self.drawPileSorted.map((card) => card.instanceId)).toEqual(expectedOrder);
    expect(forward.self.drawPileSorted).toEqual(reversed.self.drawPileSorted);
    expect(deck.map((card) => card.instanceId)).toEqual(originalOrder);

    const projectedWild = forward.self.drawPileSorted.find(
      (card) => card.instanceId === "wild-first",
    );
    const sourceWild = deck.find((card) => card.instanceId === "wild-first");
    if (projectedWild === undefined || sourceWild === undefined) {
      throw new Error("Expected the wild card to be projected");
    }
    projectedWild.rank = 2;
    expect(sourceWild.rank).toBe(0);
  });

  it("maps self private piles, fold rewards, live hand category, and showdown", () => {
    const viewerHand = [
      makeCard("viewer-pair-a", 14, "spades"),
      makeCard("viewer-pair-b", 14, "hearts"),
    ];
    const burnedCards = [makeCard("viewer-burned-1", 9, "clubs")];
    const lastFoldRewards = [makeCard("viewer-fold-reward-1", 7, "diamonds")];
    const viewerDiscard = [makeCard("viewer-discard-private", 3, "clubs")];
    const showdown: ShowdownSummary = {
      round: 3,
      potAwarded: 45,
      winnerIds: ["viewer"],
      entries: [
        {
          playerId: "viewer",
          displayName: "Viewer",
          handCategoryName: "One Pair",
          isWinner: true,
          revealedHand: [
            makeCard("viewer-showdown-a", 14, "spades"),
            makeCard("viewer-showdown-b", 14, "hearts"),
          ],
        },
        {
          playerId: "opponent-open",
          displayName: "Open Opponent",
          handCategoryName: "High Card",
          isWinner: false,
          revealedHand: [makeCard("opponent-showdown-a", 12, "spades")],
        },
      ],
      wonByFold: false,
    };
    const base = makeState({ phase: "SHOWDOWN", showdown });
    const state = makeState({
      phase: "SHOWDOWN",
      showdown,
      players: base.players.map((player) =>
        player.playerId === "viewer"
          ? {
              ...player,
              hand: viewerHand,
              discard: viewerDiscard,
              burnedCards,
              lastFoldRewards,
            }
          : player,
      ),
    });
    const view = projectPlayerView(state, "viewer");

    expect(view.self.hand.map((card) => card.instanceId)).toEqual([
      "viewer-pair-a",
      "viewer-pair-b",
    ]);
    expect(view.self.currentHandCategoryName).toBe("One Pair");
    expect(view.self.discardPile).toEqual(viewerDiscard);
    expect(view.self.discardPile).not.toBe(viewerDiscard);
    expect(view.self.burnedCards).toEqual(burnedCards);
    expect(view.self.burnedCards).not.toBe(burnedCards);
    expect(view.self.lastFoldRewards).toEqual(lastFoldRewards);
    expect(view.self.lastFoldRewards).not.toBe(lastFoldRewards);
    expect(view.showdown).toEqual(showdown);
    expect(view.showdown).not.toBe(showdown);
    expect(view.showdown?.entries).not.toBe(showdown.entries);
    expect(view.showdown?.winnerIds).not.toBe(showdown.winnerIds);
    expect(view.showdown?.entries[0]?.revealedHand).not.toBe(showdown.entries[0]?.revealedHand);
    expect(view.showdown?.entries[0]?.revealedHand[0]).not.toBe(
      showdown.entries[0]?.revealedHand[0],
    );

    for (const opponent of view.opponents) {
      expect(opponent).not.toHaveProperty("drawPileSorted");
      expect(opponent).not.toHaveProperty("discardPile");
      expect(opponent).not.toHaveProperty("burnedCards");
      expect(opponent).not.toHaveProperty("lastFoldRewards");
      expect(opponent).not.toHaveProperty("currentHandCategoryName");
    }

    const opponentSerialized = JSON.stringify(projectPlayerView(state, "opponent-open"));
    for (const privateId of [
      "viewer-discard-private",
      "viewer-burned-1",
      "viewer-fold-reward-1",
      "viewer-deck-secret",
    ]) {
      expect(opponentSerialized).not.toContain(privateId);
    }
  });

  it("uses an empty category name for an empty hand and null showdown by default", () => {
    const base = makeState();
    const view = projectPlayerView(
      makeState({
        players: base.players.map((player) =>
          player.playerId === "viewer" ? { ...player, hand: [] } : player,
        ),
      }),
      "viewer",
    );

    expect(view.self.hand).toEqual([]);
    expect(view.self.currentHandCategoryName).toBe("");
    expect(view.showdown).toBeNull();
  });

  it("defaults room config, betting street, and community cards when absent", () => {
    const view = projectPlayerView(makeState(), "viewer");

    expect(view.config).toEqual({ holdemDlc: false });
    expect(view.bettingStreet).toBe("SINGLE");
    expect(view.communityCards).toEqual([]);
    expect(view.self.currentHandCategoryName).toBe("High Card");
    expect(view).not.toHaveProperty("communityDeck");
    expect(JSON.stringify(view)).not.toContain("communityDeck");
  });

  it("maps Holdem config, street, and a cloned two-card flop without communityDeck", () => {
    const state = makeState({
      config: { holdemDlc: true },
      bettingStreet: "FLOP",
      communityCards: [
        makeCard("community:r3:hearts:2", 2, "hearts"),
        makeCard("community:r3:clubs:9", 9, "clubs"),
      ],
      communityDeck: [
        makeCard("community-deck-secret-river-1", 10, "diamonds"),
        makeCard("community-deck-secret-river-2", 4, "clubs"),
      ],
    });
    const view = projectPlayerView(state, "viewer");

    expect(view.config).toEqual({ holdemDlc: true });
    expect(view.config).not.toBe(state.config);
    expect(view.bettingStreet).toBe("FLOP");
    expect(view.communityCards.map((card) => card.instanceId)).toEqual([
      "community:r3:hearts:2",
      "community:r3:clubs:9",
    ]);
    expect(view.communityCards).not.toBe(state.communityCards);
    expect(view.communityCards[0]).not.toBe(state.communityCards?.[0]);

    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain("communityDeck");
    expect(serialized).not.toContain("community-deck-secret-river-1");
    expect(serialized).not.toContain("community-deck-secret-river-2");

    const projectedCommunityCard = view.communityCards[0];
    if (projectedCommunityCard === undefined) {
      throw new Error("Expected a projected community card");
    }
    projectedCommunityCard.rank = 14;
    expect(state.communityCards?.[0]?.rank).toBe(2);

    view.config.holdemDlc = false;
    expect(state.config).toEqual({ holdemDlc: true });
  });

  it("evaluates the self hand together with community cards in real time", () => {
    const holeCards = [
      makeCard("viewer-holdem-2-hearts", 2, "hearts"),
      makeCard("viewer-holdem-2-diamonds", 2, "diamonds"),
      makeCard("viewer-holdem-3-clubs", 3, "clubs"),
      makeCard("viewer-holdem-4-clubs", 4, "clubs"),
    ];
    const flop = [
      makeCard("community:r3:hearts:9", 9, "hearts"),
      makeCard("community:r3:clubs:9", 9, "clubs"),
    ];
    const river = [...flop, makeCard("community:r3:clubs:2", 2, "clubs")];
    const base = makeState();
    const players = base.players.map((player) =>
      player.playerId === "viewer" ? { ...player, hand: holeCards } : player,
    );

    const withoutCommunity = projectPlayerView(makeState({ players }), "viewer");
    expect(withoutCommunity.self.currentHandCategoryName).toBe("One Pair");

    const onFlop = projectPlayerView(makeState({ players, communityCards: flop }), "viewer");
    expect(onFlop.self.currentHandCategoryName).toBe("Two Pair");

    const onRiver = projectPlayerView(makeState({ players, communityCards: river }), "viewer");
    expect(onRiver.self.currentHandCategoryName).toBe("Full House");
    expect(onRiver.self.hand.map((card) => card.instanceId)).toEqual([
      "viewer-holdem-2-hearts",
      "viewer-holdem-2-diamonds",
      "viewer-holdem-3-clubs",
      "viewer-holdem-4-clubs",
    ]);
    expect(onRiver.communityCards.map((card) => card.instanceId)).toEqual([
      "community:r3:hearts:9",
      "community:r3:clubs:9",
      "community:r3:clubs:2",
    ]);
  });

  it("uses community cards for the category even when the self hand is empty", () => {
    const base = makeState();
    const players = base.players.map((player) =>
      player.playerId === "viewer" ? { ...player, hand: [] } : player,
    );
    const view = projectPlayerView(
      makeState({
        players,
        communityCards: [
          makeCard("community:r3:hearts:9", 9, "hearts"),
          makeCard("community:r3:clubs:9", 9, "clubs"),
          makeCard("community:r3:spades:10", 10, "spades"),
        ],
      }),
      "viewer",
    );

    expect(view.self.hand).toEqual([]);
    expect(view.self.currentHandCategoryName).toBe("One Pair");
  });

  it("clones private pile cards and safely projects hands with more than seven cards", () => {
    const base = makeState();
    const ranks = [14, 13, 12, 11, 10, 9, 8, 7] as const;
    const suits = [
      "spades",
      "hearts",
      "diamonds",
      "clubs",
      "spades",
      "hearts",
      "diamonds",
      "clubs",
    ] as const;
    const overflowHand: CardInstance[] = ranks.map((rank, index) =>
      makeCard(`overflow-${rank}`, rank, suits[index] ?? "spades"),
    );
    const privateDiscard = makeCard("private-discard", 3, "clubs");
    const privateBurn = makeCard("private-burn", 4, "diamonds");
    const privateReward = makeCard("private-reward", 5, "hearts");
    const state = makeState({
      players: base.players.map((player) =>
        player.playerId === "viewer"
          ? {
              ...player,
              hand: overflowHand,
              discard: [privateDiscard],
              burnedCards: [privateBurn],
              lastFoldRewards: [privateReward],
            }
          : player,
      ),
    });

    const view = projectPlayerView(state, "viewer");
    expect(view.self.currentHandCategoryName).toBe("Straight");
    expect(view.self.discardPile[0]).not.toBe(privateDiscard);
    expect(view.self.burnedCards[0]).not.toBe(privateBurn);
    expect(view.self.lastFoldRewards[0]).not.toBe(privateReward);
    const projectedDiscard = view.self.discardPile[0];
    const projectedBurn = view.self.burnedCards[0];
    const projectedReward = view.self.lastFoldRewards[0];
    if (
      projectedDiscard === undefined ||
      projectedBurn === undefined ||
      projectedReward === undefined
    ) {
      throw new Error("Expected projected private cards.");
    }
    projectedDiscard.rank = 2;
    projectedBurn.rank = 2;
    projectedReward.rank = 2;
    expect(privateDiscard.rank).toBe(3);
    expect(privateBurn.rank).toBe(4);
    expect(privateReward.rank).toBe(5);
  });

  it("computes handAdvice only for the viewer from the viewer hand and public community cards", () => {
    const base = makeState();
    const viewerHand = [
      makeCard("advice-2h", 2, "hearts"),
      makeCard("advice-4h", 4, "hearts"),
      makeCard("advice-7h", 7, "hearts"),
      makeCard("advice-10h", 10, "hearts"),
    ];
    const state = makeState({
      config: { holdemDlc: true },
      phase: "BETTING",
      bettingStreet: "FLOP",
      communityCards: [
        makeCard("community:r3:clubs:3", 3, "clubs"),
        makeCard("community:r3:diamonds:9", 9, "diamonds"),
      ],
      players: base.players.map((player) =>
        player.playerId === "viewer" ? { ...player, hand: viewerHand } : player,
      ),
    });
    const view = projectPlayerView(state, "viewer");

    expect(view.self.handAdvice).not.toBeNull();
    expect(view.self.handAdvice?.currentCategoryName).toBe("高牌");
    expect(view.self.handAdvice?.contextLabel).toBe("4底牌+2公共牌 · 河牌可赌");
    expect(
      view.self.handAdvice?.draws.some(
        (hint) => hint.targetCategoryName === "同花" && hint.outs === 9,
      ),
    ).toBe(true);
    expect(view.opponents.every((opponent) => !("handAdvice" in opponent))).toBe(true);
    expect(JSON.stringify(view.opponents)).not.toContain("handAdvice");
  });
});
