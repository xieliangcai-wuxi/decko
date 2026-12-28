import type {
  BettingStreet,
  CardInstance,
  HandAdvice,
  HandDiscardSuggestion,
  HandDrawHint,
  RoundPhase,
} from "@decko/shared";
import type { HandEvaluation } from "./evaluator.js";
import { HandCategory, evaluateHand } from "./evaluator.js";

export interface HandAdviceInput {
  hand: readonly CardInstance[];
  communityCards: readonly CardInstance[];
  drawPile: readonly CardInstance[];
  phase: RoundPhase;
  bettingStreet: BettingStreet;
  holdemDlc: boolean;
}

type StandardSuit = Exclude<CardInstance["suit"], "wild">;

const PUBLIC_SUITS: readonly StandardSuit[] = ["spades", "hearts", "diamonds", "clubs"];
const PUBLIC_RANKS: readonly CardInstance["rank"][] = [2, 3, 4, 5, 6, 7, 8, 9, 10];

const HOLDEM_FLOP_LABEL = "4底牌+2公共牌 · 河牌可赌";
const HOLDEM_BURN_LABEL = "弃/烧1张留4底牌 · 翻牌前景";
const ORIGINAL_BURN_LABEL = "烧1补1 · 补牌可赌";
const HOLDEM_SETTLED_LABEL = "终局7选5已定型";
const ORIGINAL_SETTLED_LABEL = "当前手牌已定型";

const SUIT_SYMBOL: Record<CardInstance["suit"], string> = {
  spades: "♠",
  hearts: "♥",
  diamonds: "♦",
  clubs: "♣",
  wild: "★",
};

const SUIT_ZH: Record<StandardSuit, string> = {
  spades: "黑桃",
  hearts: "红心",
  diamonds: "方块",
  clubs: "梅花",
};

const CATEGORY_ZH_BY_NAME: Readonly<Record<string, string>> = {
  "High Card": "高牌",
  "One Pair": "一对",
  "Two Pair": "两对",
  "Three of a Kind": "三条",
  Straight: "顺子",
  Flush: "同花",
  "Full House": "葫芦",
  "Four of a Kind": "四条",
  "Straight Flush": "同花顺",
  "Five of a Kind": "五条",
};

interface DrawBucket {
  category: HandCategory;
  categoryName: string;
  cards: CardInstance[];
}

type DrawBucketMap = Map<HandCategory, DrawBucket>;

interface DiscardChoice {
  index: number;
  card: CardInstance;
  remaining: CardInstance[];
  evaluation: HandEvaluation;
  outcomes: HandEvaluation[];
  expectedScore: number;
  upgradedOuts: number;
  bestOutcomeCategory: HandCategory;
}

function chineseCategoryName(categoryName: string): string {
  return CATEGORY_ZH_BY_NAME[categoryName] ?? categoryName;
}

function isWildCard(card: CardInstance): boolean {
  return card.suit === "wild" || card.kind === "wildcard";
}

function rankLabel(rank: number): string {
  if (rank === 14) return "A";
  if (rank === 13) return "K";
  if (rank === 12) return "Q";
  if (rank === 11) return "J";
  if (rank === 0) return "";
  return String(rank);
}

function cardLabel(card: CardInstance): string {
  if (isWildCard(card) && card.rank === 0) return "万能牌";
  const rank = card.rank === 0 ? "" : rankLabel(card.rank);
  return `${SUIT_SYMBOL[card.suit]}${rank}`;
}

function cardPoolKey(card: CardInstance): string {
  return `${card.suit}:${card.rank}`;
}

function cardTrimPriority(card: CardInstance): number {
  return isWildCard(card) ? 100 : card.rank;
}

/** evaluateHand only accepts up to seven cards. */
function evaluateAtMostSeven(cards: readonly CardInstance[]): HandEvaluation {
  if (cards.length <= 7) return evaluateHand(cards);
  const selected = [...cards]
    .sort((left, right) => cardTrimPriority(right) - cardTrimPriority(left))
    .slice(0, 7);
  return evaluateHand(selected);
}

function strengthTierFor(category: HandCategory): HandAdvice["strengthTier"] {
  if (category <= HandCategory.ONE_PAIR) return "weak";
  if (category <= HandCategory.THREE_OF_A_KIND) return "medium";
  if (category <= HandCategory.FULL_HOUSE) return "strong";
  return "monster";
}

/** Public 36-card community pool (4 suits x 2-10) minus revealed community cards only. */
function buildPublicPool(communityCards: readonly CardInstance[]): CardInstance[] {
  const revealedKeys = new Set(communityCards.map(cardPoolKey));
  const pool: CardInstance[] = [];
  for (const suit of PUBLIC_SUITS) {
    for (const rank of PUBLIC_RANKS) {
      if (revealedKeys.has(`${suit}:${rank}`)) continue;
      pool.push({
        instanceId: `advisor:public:${suit}:${rank}`,
        defId: `advisor-public-${suit}-${rank}`,
        rank,
        suit,
        kind: "starting",
      });
    }
  }
  return pool;
}

function collectUpgradeBuckets(
  baseCards: readonly CardInstance[],
  candidateCards: readonly CardInstance[],
  baselineCategory: HandCategory,
): DrawBucketMap {
  const buckets: DrawBucketMap = new Map();
  for (const candidate of candidateCards) {
    const evaluation = evaluateAtMostSeven([...baseCards, candidate]);
    if (evaluation.category <= baselineCategory) continue;
    const existing = buckets.get(evaluation.category);
    if (existing !== undefined) {
      existing.cards.push(candidate);
    } else {
      buckets.set(evaluation.category, {
        category: evaluation.category,
        categoryName: evaluation.categoryName,
        cards: [candidate],
      });
    }
  }
  return buckets;
}

function describeNeededCards(bucket: DrawBucket): string {
  const outs = bucket.cards.length;
  let commonSuit: StandardSuit | undefined;
  let allStandardSameSuit = true;
  for (const card of bucket.cards) {
    if (isWildCard(card) || card.suit === "wild") {
      allStandardSameSuit = false;
      break;
    }
    if (commonSuit === undefined) {
      commonSuit = card.suit;
    } else if (commonSuit !== card.suit) {
      allStandardSameSuit = false;
      break;
    }
  }
  if (
    allStandardSameSuit &&
    commonSuit !== undefined &&
    (bucket.category === HandCategory.FLUSH || bucket.category === HandCategory.STRAIGHT_FLUSH)
  ) {
    return `${SUIT_ZH[commonSuit]}牌 (${outs}张)`;
  }

  const ranks = new Set<number>();
  let hasWild = false;
  for (const card of bucket.cards) {
    if (isWildCard(card) || card.rank === 0) {
      hasWild = true;
      continue;
    }
    ranks.add(card.rank);
  }
  const labels = [...ranks].sort((left, right) => left - right).map(rankLabel);
  if (hasWild) labels.push("万能牌");
  if (labels.length === 0) return `补牌 (${outs}张)`;
  return `来 ${labels.join(" / ")} (${outs}张)`;
}

function probabilityPctFor(outs: number, totalCandidateCount: number): number {
  if (totalCandidateCount <= 0) return 0;
  return Math.round((outs / totalCandidateCount) * 1000) / 10;
}

function buildDrawHints(buckets: DrawBucketMap, totalCandidateCount: number): HandDrawHint[] {
  const ordered = [...buckets.values()].sort(
    (left, right) => right.category - left.category || right.cards.length - left.cards.length,
  );
  return ordered.slice(0, 3).map((bucket) => {
    const outs = bucket.cards.length;
    return {
      targetCategoryName: chineseCategoryName(bucket.categoryName),
      outs,
      probabilityPct: probabilityPctFor(outs, totalCandidateCount),
      neededSummary: describeNeededCards(bucket),
    };
  });
}

function isBetterDiscard(candidate: DiscardChoice, current: DiscardChoice): boolean {
  if (candidate.expectedScore !== current.expectedScore) {
    return candidate.expectedScore > current.expectedScore;
  }
  if (candidate.evaluation.score !== current.evaluation.score) {
    return candidate.evaluation.score > current.evaluation.score;
  }
  if (candidate.upgradedOuts !== current.upgradedOuts) {
    return candidate.upgradedOuts > current.upgradedOuts;
  }
  return candidate.bestOutcomeCategory > current.bestOutcomeCategory;
}

/**
 * Exact one-card rollout over the candidate pool. The pool is treated as an
 * unordered multiset: every candidate contributes once and no array position
 * affects the result.
 */
function chooseDiscard(
  hand: readonly CardInstance[],
  candidatePool: readonly CardInstance[],
  fixedCards: readonly CardInstance[] = [],
): DiscardChoice | undefined {
  if (hand.length <= 1) return undefined;
  let best: DiscardChoice | undefined;
  for (let index = 0; index < hand.length; index += 1) {
    const card = hand[index];
    if (card === undefined) continue;
    const remaining = hand.filter((_, candidateIndex) => candidateIndex !== index);
    const baseCards = [...remaining, ...fixedCards];
    const evaluation = evaluateAtMostSeven(baseCards);
    const outcomes: HandEvaluation[] = [];
    let totalScore = 0;
    let upgradedOuts = 0;
    let bestOutcomeCategory = evaluation.category;
    for (const candidate of candidatePool) {
      const outcome = evaluateAtMostSeven([...baseCards, candidate]);
      outcomes.push(outcome);
      totalScore += outcome.score;
      if (outcome.category > evaluation.category) upgradedOuts += 1;
      if (outcome.category > bestOutcomeCategory) {
        bestOutcomeCategory = outcome.category;
      }
    }
    const expectedScore = outcomes.length > 0 ? totalScore / outcomes.length : evaluation.score;
    const choice: DiscardChoice = {
      index,
      card,
      remaining,
      evaluation,
      outcomes,
      expectedScore,
      upgradedOuts,
      bestOutcomeCategory,
    };
    if (best === undefined || isBetterDiscard(choice, best)) best = choice;
  }
  return best;
}

function describeDiscardReason(choice: DiscardChoice): string {
  const made = choice.evaluation.category >= HandCategory.ONE_PAIR;
  const hasFlushDraw = choice.outcomes.some(
    (outcome) =>
      outcome.category === HandCategory.FLUSH || outcome.category === HandCategory.STRAIGHT_FLUSH,
  );
  const hasStraightDraw = choice.outcomes.some(
    (outcome) => outcome.category === HandCategory.STRAIGHT,
  );
  const madeName = chineseCategoryName(choice.evaluation.categoryName);
  const prefix = made
    ? `保留${madeName}`
    : hasFlushDraw
      ? "保留四张同花"
      : hasStraightDraw
        ? "保留四张连牌"
        : "保留较高点数";
  if (hasFlushDraw && hasStraightDraw) return `${prefix}，兼顾同花与顺子听牌`;
  if (hasFlushDraw) return `${prefix}，搏同花听牌`;
  if (hasStraightDraw) return `${prefix}，搏顺子听牌`;
  if (made) return `${prefix}，牌型基础最稳`;
  return "弃掉低价值散牌，补牌期望最高";
}

function buildDiscardSuggestion(choice: DiscardChoice): HandDiscardSuggestion {
  return {
    cardInstanceId: choice.card.instanceId,
    cardLabel: cardLabel(choice.card),
    resultingCategoryName: chineseCategoryName(choice.evaluation.categoryName),
    reason: describeDiscardReason(choice),
  };
}

function buildHoldemFlopAdvice(
  hand: readonly CardInstance[],
  communityCards: readonly CardInstance[],
  current: HandEvaluation,
): HandAdvice {
  const publicPool = buildPublicPool(communityCards);
  const buckets = collectUpgradeBuckets([...hand, ...communityCards], publicPool, current.category);
  const draws = buildDrawHints(buckets, publicPool.length);
  const topDraw = draws[0];
  const tacticalTip =
    topDraw !== undefined
      ? `当前${chineseCategoryName(current.categoryName)}，可搏${chineseCategoryName(topDraw.targetCategoryName)}（${topDraw.outs} 张补牌，约 ${topDraw.probabilityPct}%），下注宜量力而行。`
      : `当前${chineseCategoryName(current.categoryName)}暂无升级补牌，可小注试探或控制投入。`;
  return {
    currentCategoryName: chineseCategoryName(current.categoryName),
    strengthTier: strengthTierFor(current.category),
    contextLabel: HOLDEM_FLOP_LABEL,
    draws,
    discardSuggestion: null,
    tacticalTip,
  };
}

function buildHoldemBurnAdvice(
  hand: readonly CardInstance[],
  communityCards: readonly CardInstance[],
  current: HandEvaluation,
): HandAdvice {
  const publicPool = buildPublicPool(communityCards);
  const choice = chooseDiscard(hand, publicPool, communityCards);
  const keptCards = choice?.remaining ?? [...hand];
  const baseCards = [...keptCards, ...communityCards];
  const baseCategory = choice?.evaluation.category ?? current.category;
  const discardSuggestion = choice === undefined ? null : buildDiscardSuggestion(choice);
  const buckets = collectUpgradeBuckets(baseCards, publicPool, baseCategory);
  const draws = buildDrawHints(buckets, publicPool.length);
  const topDraw = draws[0];
  let tacticalTip: string;
  if (discardSuggestion !== null) {
    tacticalTip =
      topDraw !== undefined
        ? `建议弃/烧 ${discardSuggestion.cardLabel} 留 4 张底牌，翻牌可搏${chineseCategoryName(topDraw.targetCategoryName)}。`
        : `建议弃/烧 ${discardSuggestion.cardLabel} 留 4 张底牌，先稳住当前牌型。`;
  } else {
    tacticalTip = `当前${chineseCategoryName(current.categoryName)}，谨慎处理底牌并控制下注。`;
  }
  return {
    currentCategoryName: chineseCategoryName(current.categoryName),
    strengthTier: strengthTierFor(current.category),
    contextLabel: HOLDEM_BURN_LABEL,
    draws,
    discardSuggestion,
    tacticalTip,
  };
}

function buildOriginalBurnAdvice(
  hand: readonly CardInstance[],
  drawPile: readonly CardInstance[],
  current: HandEvaluation,
): HandAdvice {
  const choice = chooseDiscard(hand, drawPile);
  const keptCards = choice?.remaining ?? [...hand];
  const discardSuggestion = choice === undefined ? null : buildDiscardSuggestion(choice);
  const buckets = collectUpgradeBuckets(keptCards, drawPile, current.category);
  const draws = buildDrawHints(buckets, drawPile.length);
  const topDraw = draws[0];
  let tacticalTip: string;
  if (discardSuggestion !== null) {
    tacticalTip =
      topDraw !== undefined
        ? `建议烧掉 ${discardSuggestion.cardLabel}，补 1 张可搏${chineseCategoryName(topDraw.targetCategoryName)}（${topDraw.outs} 张补牌）。`
        : `建议烧掉 ${discardSuggestion.cardLabel}，余下牌库暂无直接升级补牌。`;
  } else {
    tacticalTip = `当前${chineseCategoryName(current.categoryName)}，谨慎决定是否烧牌。`;
  }
  return {
    currentCategoryName: chineseCategoryName(current.categoryName),
    strengthTier: strengthTierFor(current.category),
    contextLabel: ORIGINAL_BURN_LABEL,
    draws,
    discardSuggestion,
    tacticalTip,
  };
}

function buildSettledAdvice(current: HandEvaluation, holdemDlc: boolean): HandAdvice {
  const strengthTier = strengthTierFor(current.category);
  const category = chineseCategoryName(current.categoryName);
  let tacticalTip: string;
  if (strengthTier === "weak") {
    tacticalTip = `${category}牌力偏弱，下注宜谨慎，避免高价跟注。`;
  } else if (strengthTier === "medium") {
    tacticalTip = `${category}牌力中等，可小额跟注观察，面对重注需谨慎。`;
  } else if (strengthTier === "strong") {
    tacticalTip = `${category}牌力较强，可主动加注争取底池。`;
  } else {
    tacticalTip = `${category}牌力极强，适合加注扩大收益。`;
  }
  return {
    currentCategoryName: chineseCategoryName(current.categoryName),
    strengthTier,
    contextLabel: holdemDlc ? HOLDEM_SETTLED_LABEL : ORIGINAL_SETTLED_LABEL,
    draws: [],
    discardSuggestion: null,
    tacticalTip,
  };
}

export function computeHandAdvice(input: HandAdviceInput): HandAdvice | null {
  const { hand, communityCards, drawPile, phase, bettingStreet, holdemDlc } = input;
  if (phase === "LOBBY" || phase === "GAME_OVER" || hand.length === 0) return null;

  const current = evaluateAtMostSeven([...hand, ...communityCards]);

  if (holdemDlc && phase === "BURN") {
    return buildHoldemBurnAdvice(hand, communityCards, current);
  }
  if (holdemDlc && phase === "BETTING" && bettingStreet === "FLOP") {
    return buildHoldemFlopAdvice(hand, communityCards, current);
  }
  if (!holdemDlc && phase === "BURN") {
    return buildOriginalBurnAdvice(hand, drawPile, current);
  }
  return buildSettledAdvice(current, holdemDlc);
}
