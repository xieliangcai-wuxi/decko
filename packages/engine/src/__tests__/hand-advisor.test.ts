import type { BettingStreet, CardInstance, HandAdvice, RoundPhase } from "@decko/shared";
import { describe, expect, it } from "vitest";
import { evaluateHand } from "../eval/evaluator";
import { type HandAdviceInput, computeHandAdvice } from "../eval/hand-advisor";

interface AdviceCall {
  hand: readonly CardInstance[];
  communityCards?: readonly CardInstance[];
  drawPile?: readonly CardInstance[];
  phase?: RoundPhase;
  bettingStreet?: BettingStreet;
  holdemDlc?: boolean;
}

function card(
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

function wildCard(instanceId: string): CardInstance {
  return {
    instanceId,
    defId: "test-wildcard",
    rank: 0,
    suit: "wild",
    kind: "wildcard",
  };
}

function crimsonDouble(instanceId: string): CardInstance {
  return {
    instanceId,
    defId: "market-crimson-double",
    rank: 13,
    suit: "hearts",
    kind: "market",
  };
}

function buildInput(call: AdviceCall): HandAdviceInput {
  return {
    hand: call.hand,
    communityCards: call.communityCards ?? [],
    drawPile: call.drawPile ?? [],
    phase: call.phase ?? "BETTING",
    bettingStreet: call.bettingStreet ?? "SINGLE",
    holdemDlc: call.holdemDlc ?? false,
  };
}

function requiredAdvice(call: AdviceCall): HandAdvice {
  const advice = computeHandAdvice(buildInput(call));
  if (advice === null) throw new Error("Expected non-null hand advice");
  return advice;
}

describe("computeHandAdvice", () => {
  it("counts exact Holdem FLOP flush-draw outs against the 36-card public pool", () => {
    const advice = requiredAdvice({
      hand: [
        card("hole-2h", 2, "hearts"),
        card("hole-4h", 4, "hearts"),
        card("hole-7h", 7, "hearts"),
        card("hole-10h", 10, "hearts"),
      ],
      communityCards: [card("flop-3c", 3, "clubs"), card("flop-9d", 9, "diamonds")],
      phase: "BETTING",
      bettingStreet: "FLOP",
      holdemDlc: true,
    });

    expect(advice.currentCategoryName).toBe("高牌");
    expect(advice.strengthTier).toBe("weak");
    expect(advice.contextLabel).toBe("4底牌+2公共牌 · 河牌可赌");
    expect(advice.discardSuggestion).toBeNull();
    expect(advice.draws.length).toBeLessThanOrEqual(3);

    const flushHint = advice.draws.find((hint) => hint.targetCategoryName === "同花");
    if (flushHint === undefined) throw new Error("Expected a Flush draw hint");
    expect(flushHint.outs).toBe(9);
    expect(flushHint.probabilityPct).toBe(26.5);
    expect(flushHint.neededSummary).toBe("红心牌 (9张)");
    expect(advice.draws[0]).toEqual(flushHint);
  });

  it("counts exact Holdem FLOP open-ended straight-draw outs", () => {
    const advice = requiredAdvice({
      hand: [
        card("hole-5s", 5, "spades"),
        card("hole-6h", 6, "hearts"),
        card("hole-7c", 7, "clubs"),
        card("hole-8d", 8, "diamonds"),
      ],
      communityCards: [card("flop-2c", 2, "clubs"), card("flop-2d", 2, "diamonds")],
      phase: "BETTING",
      bettingStreet: "FLOP",
      holdemDlc: true,
    });

    expect(advice.currentCategoryName).toBe("一对");
    expect(advice.strengthTier).toBe("weak");
    const straightHint = advice.draws.find((hint) => hint.targetCategoryName === "顺子");
    if (straightHint === undefined) throw new Error("Expected a Straight draw hint");
    expect(straightHint.outs).toBe(8);
    expect(straightHint.probabilityPct).toBe(23.5);
    expect(straightHint.neededSummary).toBe("来 4 / 9 (8张)");
    expect(advice.draws[0]).toEqual(straightHint);
  });

  it("counts exact Holdem FLOP full-house-draw outs from two pair", () => {
    const advice = requiredAdvice({
      hand: [
        card("hole-8s", 8, "spades"),
        card("hole-8h", 8, "hearts"),
        card("hole-5c", 5, "clubs"),
        card("hole-2d", 2, "diamonds"),
      ],
      communityCards: [card("flop-5h", 5, "hearts"), card("flop-10c", 10, "clubs")],
      phase: "BETTING",
      bettingStreet: "FLOP",
      holdemDlc: true,
    });

    expect(advice.currentCategoryName).toBe("两对");
    expect(advice.strengthTier).toBe("medium");
    expect(advice.draws).toHaveLength(1);
    const fullHouseHint = advice.draws[0];
    if (fullHouseHint === undefined) throw new Error("Expected a Full House draw hint");
    expect(fullHouseHint.targetCategoryName).toBe("葫芦");
    expect(fullHouseHint.outs).toBe(7);
    expect(fullHouseHint.probabilityPct).toBe(20.6);
    expect(fullHouseHint.neededSummary).toBe("来 5 / 8 (7张)");
  });

  it("suggests a legal Holdem BURN discard that keeps four cards and the strongest draw", () => {
    const hand = [
      card("burn-2h", 2, "hearts"),
      card("burn-5h", 5, "hearts"),
      card("burn-7h", 7, "hearts"),
      card("burn-10h", 10, "hearts"),
      card("burn-3c", 3, "clubs"),
    ];
    const advice = requiredAdvice({
      hand,
      phase: "BURN",
      bettingStreet: "FLOP",
      holdemDlc: true,
    });

    expect(advice.currentCategoryName).toBe("高牌");
    expect(advice.contextLabel).toBe("弃/烧1张留4底牌 · 翻牌前景");
    const suggestion = advice.discardSuggestion;
    if (suggestion === null || suggestion === undefined) {
      throw new Error("Expected a Holdem BURN discard suggestion");
    }
    expect(hand.some((entry) => entry.instanceId === suggestion.cardInstanceId)).toBe(true);
    expect(suggestion.cardInstanceId).toBe("burn-3c");
    expect(suggestion.cardLabel).toBe("♣3");
    expect(suggestion.resultingCategoryName).toBe("高牌");
    expect(suggestion.reason).toContain("同花");
    const flushHint = advice.draws.find((hint) => hint.targetCategoryName === "同花");
    if (flushHint === undefined) throw new Error("Expected a Flush prospect hint");
    expect(flushHint.outs).toBe(9);
    expect(flushHint.probabilityPct).toBe(25);
    expect(flushHint.neededSummary).toBe("红心牌 (9张)");
    expect(advice.draws[0]).toEqual(flushHint);
  });

  it("is completely invariant to drawPile order during original BURN", () => {
    const hand = [
      card("orig-2h", 2, "hearts"),
      card("orig-5h", 5, "hearts"),
      card("orig-7h", 7, "hearts"),
      card("orig-10h", 10, "hearts"),
      card("orig-3c", 3, "clubs"),
    ];
    const drawPile = [
      card("draw-3h", 3, "hearts"),
      card("draw-4h", 4, "hearts"),
      card("draw-6h", 6, "hearts"),
      card("draw-8h", 8, "hearts"),
      card("draw-4c", 4, "clubs"),
      card("draw-6c", 6, "clubs"),
      card("draw-8c", 8, "clubs"),
      card("draw-4s", 4, "spades"),
      card("draw-6s", 6, "spades"),
    ];
    const baseCall: AdviceCall = {
      hand,
      communityCards: [],
      drawPile,
      phase: "BURN",
      bettingStreet: "SINGLE",
      holdemDlc: false,
    };
    const forward = requiredAdvice(baseCall);
    const reversedPile = [...drawPile].reverse();
    const interleavedPile = [
      ...drawPile.filter((_, index) => index % 2 === 0),
      ...drawPile.filter((_, index) => index % 2 === 1),
    ];
    const reversed = requiredAdvice({ ...baseCall, drawPile: reversedPile });
    const interleaved = requiredAdvice({ ...baseCall, drawPile: interleavedPile });

    expect(reversed).toEqual(forward);
    expect(interleaved).toEqual(forward);
    expect(forward.contextLabel).toBe("烧1补1 · 补牌可赌");
    expect(forward.discardSuggestion?.cardInstanceId).toBe("orig-3c");
    const flushHint = forward.draws.find((hint) => hint.targetCategoryName === "同花");
    if (flushHint === undefined) throw new Error("Expected a Flush replacement hint");
    expect(flushHint.outs).toBe(4);
    expect(flushHint.probabilityPct).toBe(44.4);
    expect(flushHint.neededSummary).toBe("红心牌 (4张)");
    expect(drawPile.map((entry) => entry.instanceId)).toEqual([
      "draw-3h",
      "draw-4h",
      "draw-6h",
      "draw-8h",
      "draw-4c",
      "draw-6c",
      "draw-8c",
      "draw-4s",
      "draw-6s",
    ]);
  });

  it("settles a Holdem RIVER hand as seven-card best-five with no draws", () => {
    const hand = [
      card("river-10h", 10, "hearts"),
      card("river-10d", 10, "diamonds"),
      card("river-2c", 2, "clubs"),
      card("river-3c", 3, "clubs"),
    ];
    const communityCards = [
      card("board-9h", 9, "hearts"),
      card("board-9c", 9, "clubs"),
      card("board-10s", 10, "spades"),
    ];
    const advice = requiredAdvice({
      hand,
      communityCards,
      phase: "BETTING",
      bettingStreet: "RIVER",
      holdemDlc: true,
    });

    expect(advice.currentCategoryName).toBe("葫芦");
    expect(advice.strengthTier).toBe("strong");
    expect(advice.contextLabel).toBe("终局7选5已定型");
    expect(advice.draws).toEqual([]);
    expect(advice.discardSuggestion).toBeNull();
    expect(advice.tacticalTip.length).toBeGreaterThan(0);
  });

  it("handles wildcards and market-crimson-double in a RIVER evaluation", () => {
    const hand = [
      crimsonDouble("river-double-k"),
      wildCard("river-wild"),
      card("river-10h", 10, "hearts"),
      card("river-jh", 11, "hearts"),
    ];
    const communityCards = [
      card("river-qh", 12, "hearts"),
      card("river-9c", 9, "clubs"),
      card("river-2d", 2, "diamonds"),
    ];
    const expected = evaluateHand([...hand, ...communityCards]);
    const advice = requiredAdvice({
      hand,
      communityCards,
      phase: "BETTING",
      bettingStreet: "RIVER",
      holdemDlc: true,
    });

    expect(expected.categoryName).toBe("Straight Flush");
    expect(advice.currentCategoryName).toBe("同花顺");
    expect(advice.strengthTier).toBe("monster");
    expect(advice.contextLabel).toBe("终局7选5已定型");
    expect(advice.draws).toEqual([]);
    expect(advice.tacticalTip.length).toBeGreaterThan(0);
  });

  it("returns null outside active hands and uses the original settled label", () => {
    const hand = [card("settled-2h", 2, "hearts"), card("settled-3s", 3, "spades")];
    expect(computeHandAdvice(buildInput({ hand, phase: "LOBBY" }))).toBeNull();
    expect(computeHandAdvice(buildInput({ hand, phase: "GAME_OVER" }))).toBeNull();
    expect(computeHandAdvice(buildInput({ hand: [], phase: "BETTING" }))).toBeNull();
    const settled = requiredAdvice({
      hand,
      phase: "BETTING",
      bettingStreet: "SINGLE",
      holdemDlc: false,
    });
    expect(settled.contextLabel).toBe("当前手牌已定型");
    expect(settled.draws).toEqual([]);
  });
});
