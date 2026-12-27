import type { CardInstance, DomainEvent, JokerInstance, JokerTrigger } from "@decko/shared";
import { describe, expect, it } from "vitest";
import { type HookExecutionContext, executeTriggerHooks } from "../hooks/pipeline";
import type { CardHookDefinition, EngineState, SeededRng } from "../index";
import {
  CARD_HOOK_REGISTRY,
  JOKER_CATALOG,
  MARKET_CARD_CATALOG,
  createInitialJokerRow,
  createInitialMarketDeck,
  createStartingDeck,
} from "./catalog";

const TRIGGERS: readonly JokerTrigger[] = ["DEAL", "RAISE", "CALL", "BURN", "FOLD", "BUY"];

const stubRng: SeededRng = {
  next: () => 0.5,
  nextInt: (maxExclusive) => Math.floor(maxExclusive / 2),
};

function seededRng(seed: number): SeededRng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return {
    next,
    nextInt: (maxExclusive) => Math.floor(next() * maxExclusive),
  };
}

interface StateOverrides {
  chips?: number;
  hand?: CardInstance[];
  jokers?: JokerInstance[];
  pot?: number;
}

function createState(overrides: StateOverrides = {}): EngineState {
  return {
    roomId: "room-test",
    hostPlayerId: "p1",
    seed: 1,
    round: 1,
    maxRounds: 12,
    phase: "BETTING",
    pot: overrides.pot ?? 0,
    currentBlind: 2,
    highestBet: 0,
    activePlayerId: "p1",
    dealerSeatIndex: 0,
    players: [
      {
        playerId: "p1",
        displayName: "Tester",
        seatIndex: 0,
        isBot: false,
        chips: overrides.chips ?? 10,
        currentBet: 0,
        folded: false,
        burnedThisRound: false,
        hasLoan: false,
        connected: true,
        deck: [],
        hand: overrides.hand ?? [],
        discard: [],
        jokers: overrides.jokers ?? [],
      },
    ],
    marketDeck: [],
    marketRow: [],
    jokerRow: [],
  };
}

function playerChips(state: EngineState): number {
  const player = state.players[0];
  if (player === undefined) throw new Error("Test state has no player");
  return player.chips;
}

function createJokerInstance(defId: string, instanceId: string): JokerInstance {
  const entry = JOKER_CATALOG.find((joker) => joker.defId === defId);
  if (entry === undefined) throw new Error(`Missing joker catalog entry: ${defId}`);
  return {
    instanceId,
    defId: entry.defId,
    name: entry.name,
    trigger: entry.trigger,
    effectText: entry.effectText,
    cost: entry.cost,
  };
}

function createTestJoker(
  defId: string,
  instanceId: string,
  trigger: JokerTrigger = "RAISE",
): JokerInstance {
  return { instanceId, defId, name: defId, trigger, effectText: `${defId} effect`, cost: 1 };
}

function createMarketInstance(defId: string, instanceId: string): CardInstance {
  const entry = MARKET_CARD_CATALOG.find((card) => card.defId === defId);
  if (entry === undefined) throw new Error(`Missing market catalog entry: ${defId}`);
  return {
    instanceId,
    defId: entry.defId,
    rank: entry.rank,
    suit: entry.suit,
    kind: "market",
    title: entry.title,
    effectText: entry.effectText,
    cost: entry.cost,
  };
}

function triggeredJokerIds(events: DomainEvent[]): string[] {
  const ids: string[] = [];
  for (const event of events) {
    if (event.type === "JOKER_TRIGGERED") {
      ids.push(event.jokerId);
    }
  }
  return ids;
}

function onlyTriggeredEvent(events: DomainEvent[], jokerId: string) {
  expect(events).toHaveLength(1);
  const event = events[0];
  if (event?.type !== "JOKER_TRIGGERED") {
    throw new Error("Expected a JOKER_TRIGGERED event");
  }
  expect(event.playerId).toBe("p1");
  expect(event.jokerId).toBe(jokerId);
  return event;
}

function numericModifierCount(modifiers: Record<string, unknown>): number {
  return Object.values(modifiers).filter((value) => typeof value === "number" && value !== 0)
    .length;
}

describe("starting deck", () => {
  const deck = createStartingDeck("player-1");

  it("creates 14 unique starting cards with the required suit distribution", () => {
    expect(deck).toHaveLength(14);
    expect(new Set(deck.map((card) => card.instanceId)).size).toBe(14);
    expect(deck.every((card) => card.kind === "starting")).toBe(true);
    expect(deck.filter((card) => card.suit === "hearts")).toHaveLength(4);
    expect(deck.filter((card) => card.suit === "diamonds")).toHaveLength(4);
    expect(deck.filter((card) => card.suit === "spades")).toHaveLength(3);
    expect(deck.filter((card) => card.suit === "clubs")).toHaveLength(3);
  });

  it("has each rank from 2 to 8 exactly twice", () => {
    for (let rank = 2; rank <= 8; rank += 1) {
      expect(deck.filter((card) => card.rank === rank)).toHaveLength(2);
    }
  });
});

describe("curated catalogs", () => {
  it("contains all 37 jokers distributed across the six triggers (6/6/6/6/6/7)", () => {
    expect(JOKER_CATALOG).toHaveLength(37);
    for (const trigger of TRIGGERS) {
      const expectedCount = trigger === "BUY" ? 7 : 6;
      expect(JOKER_CATALOG.filter((joker) => joker.trigger === trigger)).toHaveLength(
        expectedCount,
      );
    }
    expect(new Set(JOKER_CATALOG.map((joker) => joker.defId)).size).toBe(37);
  });

  it("contains all 52 market cards including the six signature cards", () => {
    expect(MARKET_CARD_CATALOG).toHaveLength(52);
    const titles = new Set(MARKET_CARD_CATALOG.map((card) => card.title));
    for (const signature of [
      "黑桃契约",
      "绯红双面",
      "翡翠女皇",
      "镀金杰克",
      "暗影九点",
      "红心十倍镜",
    ]) {
      expect(titles.has(signature)).toBe(true);
    }
    const crimsonDouble = MARKET_CARD_CATALOG.find(
      (card) => card.defId === "market-crimson-double",
    );
    expect(crimsonDouble?.title).toBe("绯红双面");
  });

  it("registers an executable hook for every joker", () => {
    for (const joker of JOKER_CATALOG) {
      const hook = CARD_HOOK_REGISTRY.get(joker.defId);
      expect(hook).toBeDefined();
      expect(hook?.triggers).toContain(joker.trigger);
      expect(typeof hook?.apply).toBe("function");
    }
  });
});

describe("initial market deck and joker row", () => {
  it("deals every market card exactly once", () => {
    const deck = createInitialMarketDeck(seededRng(7));
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map((card) => card.defId)).size).toBe(52);
    expect(new Set(deck.map((card) => card.instanceId)).size).toBe(52);
    expect(deck.every((card) => card.kind === "market")).toBe(true);
  });

  it("builds a deterministic joker row with unique catalog entries", () => {
    const first = createInitialJokerRow(seededRng(11));
    const second = createInitialJokerRow(seededRng(11));
    expect(first).toEqual(second);
    expect(first).toHaveLength(4);
    expect(new Set(first.map((joker) => joker.defId)).size).toBe(4);
    expect(first.every((joker) => CARD_HOOK_REGISTRY.has(joker.defId))).toBe(true);
  });
});

describe("trigger hook pipeline", () => {
  it("DEAL: 发牌官的袖口 adds an extra draw and emits JOKER_TRIGGERED", () => {
    const state = createState({
      jokers: [createJokerInstance("joker-dealer-cuff", "j-deal")],
    });
    const result = executeTriggerHooks(state, "p1", "DEAL", stubRng, CARD_HOOK_REGISTRY);

    expect(result.modifiers).toEqual({ extraDraw: 1 });
    const event = onlyTriggeredEvent(result.events, "j-deal");
    expect(event.summary).toContain("发牌官的袖口");
  });

  it("RAISE: 红丝绒加码 grants 3 chips from the bank", () => {
    const state = createState({
      chips: 10,
      jokers: [createJokerInstance("joker-red-velvet-raise", "j-raise")],
    });
    const result = executeTriggerHooks(state, "p1", "RAISE", stubRng, CARD_HOOK_REGISTRY);

    expect(result.modifiers).toEqual({ chipDelta: 3 });
    expect(playerChips(state)).toBe(13);
    onlyTriggeredEvent(result.events, "j-raise");
  });

  it("CALL: 冷静跟注者 reduces the call cost by 2", () => {
    const state = createState({
      chips: 10,
      jokers: [createJokerInstance("joker-calm-caller", "j-call")],
    });
    const result = executeTriggerHooks(state, "p1", "CALL", stubRng, CARD_HOOK_REGISTRY);

    expect(result.modifiers).toEqual({ callDiscount: 2 });
    expect(playerChips(state)).toBe(10);
    onlyTriggeredEvent(result.events, "j-call");
  });

  it("BURN: 余烬炼金术 grants 4 chips for burning a card", () => {
    const state = createState({
      chips: 10,
      jokers: [createJokerInstance("joker-ember-alchemy", "j-burn")],
    });
    const result = executeTriggerHooks(state, "p1", "BURN", stubRng, CARD_HOOK_REGISTRY);

    expect(result.modifiers).toEqual({ chipDelta: 4 });
    expect(playerChips(state)).toBe(14);
    onlyTriggeredEvent(result.events, "j-burn");
  });

  it("FOLD: 体面退场 grants one extra market draw", () => {
    const state = createState({
      chips: 10,
      jokers: [createJokerInstance("joker-graceful-exit", "j-fold")],
    });
    const result = executeTriggerHooks(state, "p1", "FOLD", stubRng, CARD_HOOK_REGISTRY);

    expect(result.modifiers).toEqual({ extraDraw: 1 });
    expect(playerChips(state)).toBe(10);
    onlyTriggeredEvent(result.events, "j-fold");
  });

  it("BUY: 地下拍卖师 applies a 2-chip shop discount", () => {
    const state = createState({
      chips: 10,
      jokers: [createJokerInstance("joker-underground-auctioneer", "j-buy")],
    });
    const result = executeTriggerHooks(state, "p1", "BUY", stubRng, CARD_HOOK_REGISTRY);

    expect(result.modifiers).toEqual({ buyDiscount: 2 });
    expect(playerChips(state)).toBe(10);
    onlyTriggeredEvent(result.events, "j-buy");
  });

  it("runs every curated joker hook at its declared trigger", () => {
    for (const joker of JOKER_CATALOG) {
      const state = createState({
        jokers: [createJokerInstance(joker.defId, `inst-${joker.defId}`)],
      });
      const result = executeTriggerHooks(state, "p1", joker.trigger, stubRng, CARD_HOOK_REGISTRY);
      expect(result.events).toHaveLength(1);
      expect(result.events[0]?.type).toBe("JOKER_TRIGGERED");
      expect(numericModifierCount(result.modifiers)).toBeGreaterThan(0);
    }
  });

  it("executes hooks by ascending priority and preserves equipment order for ties", () => {
    const log: string[] = [];
    const recordingHook = (
      defId: string,
      priority: number,
      chipDelta: number,
    ): CardHookDefinition => ({
      defId,
      priority,
      triggers: ["RAISE"],
      apply: (ctx) => {
        log.push(defId);
        const hookContext = ctx as HookExecutionContext;
        hookContext.modifiers.chipDelta = (hookContext.modifiers.chipDelta ?? 0) + chipDelta;
        ctx.emit({
          type: "CARD_BURNED",
          playerId: ctx.actorId,
          cardInstanceId: `card-${defId}`,
        });
      },
    });
    const registry = new Map<string, CardHookDefinition>([
      ["slow", recordingHook("slow", 30, 3)],
      ["fast", recordingHook("fast", 10, 1)],
      ["first-tie", recordingHook("first-tie", 20, 2)],
      ["second-tie", recordingHook("second-tie", 20, 4)],
    ]);
    const state = createState({
      chips: 10,
      jokers: [
        createTestJoker("slow", "inst-slow"),
        createTestJoker("first-tie", "inst-first-tie"),
        createTestJoker("fast", "inst-fast"),
        createTestJoker("second-tie", "inst-second-tie"),
      ],
    });

    const result = executeTriggerHooks(state, "p1", "RAISE", stubRng, registry);

    expect(log).toEqual(["fast", "first-tie", "second-tie", "slow"]);
    expect(playerChips(state)).toBe(20);
    expect(result.modifiers.chipDelta).toBe(10);
    expect(result.events.map((event) => event.type)).toEqual([
      "JOKER_TRIGGERED",
      "CARD_BURNED",
      "JOKER_TRIGGERED",
      "CARD_BURNED",
      "JOKER_TRIGGERED",
      "CARD_BURNED",
      "JOKER_TRIGGERED",
      "CARD_BURNED",
    ]);
    expect(triggeredJokerIds(result.events)).toEqual([
      "inst-fast",
      "inst-first-tie",
      "inst-second-tie",
      "inst-slow",
    ]);
  });

  it("ignores registered hooks whose trigger list does not include the current trigger", () => {
    const log: string[] = [];
    const raiseOnly: CardHookDefinition = {
      defId: "raise-only",
      priority: 10,
      triggers: ["RAISE"],
      apply: (ctx) => {
        log.push(ctx.trigger);
        (ctx as HookExecutionContext).modifiers.chipDelta = 5;
      },
    };
    const registry = new Map<string, CardHookDefinition>([[raiseOnly.defId, raiseOnly]]);
    const state = createState({
      jokers: [createTestJoker("raise-only", "inst-raise-only")],
    });

    const result = executeTriggerHooks(state, "p1", "CALL", stubRng, registry);

    expect(log).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.modifiers).toEqual({});
    expect(playerChips(state)).toBe(10);
  });

  it("runs registered hooks from market cards in hand without emitting joker events", () => {
    const log: string[] = [];
    const marketHook: CardHookDefinition = {
      defId: "market-spade-contract",
      priority: 5,
      triggers: ["CALL"],
      apply: (ctx) => {
        log.push(ctx.trigger);
        const hookContext = ctx as HookExecutionContext;
        hookContext.modifiers.potBonus = (hookContext.modifiers.potBonus ?? 0) + 6;
      },
    };
    const registry = new Map<string, CardHookDefinition>([[marketHook.defId, marketHook]]);
    const state = createState({
      hand: [createMarketInstance("market-spade-contract", "market-inst")],
    });

    const result = executeTriggerHooks(state, "p1", "CALL", stubRng, registry);

    expect(log).toEqual(["CALL"]);
    expect(result.modifiers).toEqual({ potBonus: 6 });
    expect(result.events.some((event) => event.type === "JOKER_TRIGGERED")).toBe(false);
    expect(result.events).toEqual([
      {
        type: "MARKET_CARD_TRIGGERED",
        playerId: "p1",
        cardInstanceId: "market-inst",
        cardTitle: "黑桃契约",
        badgeText: "底池 +6₵",
      },
    ]);
  });

  it("clamps chip losses at zero while returning the raw modifier", () => {
    const drainHook: CardHookDefinition = {
      defId: "drain",
      priority: 1,
      triggers: ["BURN"],
      apply: (ctx) => {
        const hookContext = ctx as HookExecutionContext;
        hookContext.modifiers.chipDelta = -50;
      },
    };
    const registry = new Map<string, CardHookDefinition>([[drainHook.defId, drainHook]]);
    const state = createState({
      chips: 4,
      jokers: [createTestJoker("drain", "inst-drain", "BURN")],
    });

    const result = executeTriggerHooks(state, "p1", "BURN", stubRng, registry);

    expect(result.modifiers.chipDelta).toBe(-50);
    expect(playerChips(state)).toBe(0);
    expect(result.events).toHaveLength(1);
  });
});
