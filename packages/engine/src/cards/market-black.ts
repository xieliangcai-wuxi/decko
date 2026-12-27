import type { CardInstance, JokerTrigger, Suit } from "@decko/shared";
import type { HookModifierResult } from "../hooks/pipeline.js";
import type { CardHookContext, CardHookDefinition } from "../index.js";
import type { MarketCardCatalogEntry } from "./catalog.js";

export type FullMarketCardEntry = MarketCardCatalogEntry & {
  hook?: CardHookDefinition;
};

type NumericModifierKey = "chipDelta" | "callDiscount" | "buyDiscount" | "extraDraw" | "potBonus";

type ModifiableHookContext = CardHookContext & { modifiers?: HookModifierResult };

function addModifier(ctx: CardHookContext, key: NumericModifierKey, delta: number): void {
  const context = ctx as ModifiableHookContext;
  if (context.modifiers === undefined) {
    context.modifiers = {};
  }
  const current = context.modifiers[key];
  context.modifiers[key] = (typeof current === "number" ? current : 0) + delta;
}

function actorHand(ctx: CardHookContext): readonly CardInstance[] {
  const actor = ctx.state.players.find((player) => player.playerId === ctx.actorId);
  const hand = actor?.hand ?? [];
  const community = ctx.state.communityCards ?? [];
  return community.length > 0 ? [...hand, ...community] : hand;
}

function countSuit(ctx: CardHookContext, suit: Suit): number {
  return actorHand(ctx).filter((card) => card.suit === suit).length;
}

function hasPair(ctx: CardHookContext): boolean {
  const ranks = new Set<number>();
  for (const card of actorHand(ctx)) {
    if (card.rank === 0) {
      continue;
    }
    if (ranks.has(card.rank)) {
      return true;
    }
    ranks.add(card.rank);
  }
  return false;
}

function withHook(
  entry: MarketCardCatalogEntry,
  trigger: JokerTrigger,
  apply: (ctx: CardHookContext) => void,
  priority = 10,
): FullMarketCardEntry {
  return {
    ...entry,
    hook: {
      defId: entry.defId,
      priority,
      triggers: [trigger],
      apply,
    },
  };
}

export const MARKET_BLACK_CARDS: readonly FullMarketCardEntry[] = [
  // 黑桃 2..14
  withHook(
    {
      defId: "market-velvet-nightfall",
      title: "夜绒初幕",
      rank: 2,
      suit: "spades",
      cost: 5,
      effectText: "发牌时，多抽 1 张牌。",
    },
    "DEAL",
    (ctx) => addModifier(ctx, "extraDraw", 1),
  ),
  withHook(
    {
      defId: "market-obsidian-sigh",
      title: "黑曜三叹",
      rank: 3,
      suit: "spades",
      cost: 6,
      effectText: "跟注时，跟注费用减少 2₵。",
    },
    "CALL",
    (ctx) => addModifier(ctx, "callDiscount", 2),
  ),
  withHook(
    {
      defId: "market-ink-quartet",
      title: "墨绒四重奏",
      rank: 4,
      suit: "spades",
      cost: 6,
      effectText: "烧牌时，底池奖励额外 +2₵。",
    },
    "BURN",
    (ctx) => addModifier(ctx, "potBonus", 2),
  ),
  withHook(
    {
      defId: "market-midnight-five",
      title: "午夜五指",
      rank: 5,
      suit: "spades",
      cost: 7,
      effectText: "加注时，立即从银行获得 2₵ 返利。",
    },
    "RAISE",
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  withHook(
    {
      defId: "market-black-veil-six",
      title: "黑纱六点",
      rank: 6,
      suit: "spades",
      cost: 7,
      effectText: "弃牌时，额外多抽 1 张免费市场牌候选。",
    },
    "FOLD",
    (ctx) => addModifier(ctx, "extraDraw", 1),
  ),
  withHook(
    {
      defId: "market-night-velvet-seven",
      title: "夜绒七折",
      rank: 7,
      suit: "spades",
      cost: 8,
      effectText: "购买时，商店价格额外减免 2₵。",
    },
    "BUY",
    (ctx) => addModifier(ctx, "buyDiscount", 2),
  ),
  withHook(
    {
      defId: "market-obsidian-gate",
      title: "黑曜之门",
      rank: 8,
      suit: "spades",
      cost: 8,
      effectText: "发牌时，若手牌中有 2 张以上黑桃，底池奖励额外 +4₵。",
    },
    "DEAL",
    (ctx) => {
      if (countSuit(ctx, "spades") >= 2) {
        addModifier(ctx, "potBonus", 4);
      }
    },
  ),
  withHook(
    {
      defId: "market-shadow-nine",
      title: "暗影九点",
      rank: 9,
      suit: "spades",
      cost: 8,
      effectText: "烧牌时，额外抽 1 张牌，并从银行获得 1₵ 返还。",
    },
    "BURN",
    (ctx) => {
      addModifier(ctx, "extraDraw", 1);
      addModifier(ctx, "chipDelta", 1);
    },
  ),
  withHook(
    {
      defId: "market-midnight-ledger",
      title: "午夜账簿",
      rank: 10,
      suit: "spades",
      cost: 9,
      effectText: "购买时，商店价格减免 2₵；若手牌中有 2 张以上黑桃，立即从银行获得 2₵ 返利。",
    },
    "BUY",
    (ctx) => {
      addModifier(ctx, "buyDiscount", 2);
      if (countSuit(ctx, "spades") >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-velvet-knave",
      title: "暗绒侍从",
      rank: 11,
      suit: "spades",
      cost: 10,
      effectText: "加注时，立即从银行获得 3₵ 返利；若手牌中有 2 张以上黑桃，底池奖励额外 +2₵。",
    },
    "RAISE",
    (ctx) => {
      addModifier(ctx, "chipDelta", 3);
      if (countSuit(ctx, "spades") >= 2) {
        addModifier(ctx, "potBonus", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-black-swan-queen",
      title: "黑天鹅皇后",
      rank: 12,
      suit: "spades",
      cost: 11,
      effectText:
        "跟注时，跟注费用减少 2₵，并从银行获得 1₵ 返利；若手牌中有 2 张以上黑桃，跟注费用再减少 2₵。",
    },
    "CALL",
    (ctx) => {
      addModifier(ctx, "callDiscount", 2);
      addModifier(ctx, "chipDelta", 1);
      if (countSuit(ctx, "spades") >= 2) {
        addModifier(ctx, "callDiscount", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-obsidian-monarch",
      title: "黑曜君主",
      rank: 13,
      suit: "spades",
      cost: 12,
      effectText:
        "加注时，立即从银行获得 3₵ 返利，且底池奖励额外 +3₵；若手牌中有 2 张以上黑桃，再获得 2₵ 返利。",
    },
    "RAISE",
    (ctx) => {
      addModifier(ctx, "chipDelta", 3);
      addModifier(ctx, "potBonus", 3);
      if (countSuit(ctx, "spades") >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-spade-contract",
      title: "黑桃契约",
      rank: 14,
      suit: "spades",
      cost: 7,
      effectText: "若本手牌含 2 张以上黑桃，底池奖励额外 +6₵。",
    },
    "DEAL",
    (ctx) => {
      if (countSuit(ctx, "spades") >= 2) {
        addModifier(ctx, "potBonus", 6);
      }
    },
  ),
  // 梅花 2..14
  withHook(
    {
      defId: "market-emerald-sprout",
      title: "翠绒初芽",
      rank: 2,
      suit: "clubs",
      cost: 5,
      effectText: "加注时，立即从银行获得 1₵ 返利；若手牌中有 2 张以上梅花，再获得 1₵ 返利。",
    },
    "RAISE",
    (ctx) => {
      addModifier(ctx, "chipDelta", 1);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "chipDelta", 1);
      }
    },
  ),
  withHook(
    {
      defId: "market-emerald-three",
      title: "翡翠三叶",
      rank: 3,
      suit: "clubs",
      cost: 6,
      effectText: "跟注时，跟注费用减少 1₵；若手牌中有 2 张以上梅花，再减少 2₵。",
    },
    "CALL",
    (ctx) => {
      addModifier(ctx, "callDiscount", 1);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "callDiscount", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-verdant-ribbon",
      title: "翠绒丝带",
      rank: 4,
      suit: "clubs",
      cost: 6,
      effectText: "弃牌时，额外多抽 1 张免费市场牌候选。",
    },
    "FOLD",
    (ctx) => addModifier(ctx, "extraDraw", 1),
  ),
  withHook(
    {
      defId: "market-moss-five",
      title: "苔影五指",
      rank: 5,
      suit: "clubs",
      cost: 7,
      effectText: "烧牌时，底池奖励额外 +2₵；若手牌中有 2 张以上梅花，额外再 +2₵。",
    },
    "BURN",
    (ctx) => {
      addModifier(ctx, "potBonus", 2);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "potBonus", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-jade-six",
      title: "翡翠六芒",
      rank: 6,
      suit: "clubs",
      cost: 7,
      effectText: "发牌时，多抽 1 张牌；若手牌中有 3 张以上梅花，从银行获得 2₵。",
    },
    "DEAL",
    (ctx) => {
      addModifier(ctx, "extraDraw", 1);
      if (countSuit(ctx, "clubs") >= 3) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-club-dealer",
      title: "翠庭荷官",
      rank: 7,
      suit: "clubs",
      cost: 8,
      effectText: "购买时，商店价格额外减免 2₵，并从银行获得 1₵ 返利。",
    },
    "BUY",
    (ctx) => {
      addModifier(ctx, "buyDiscount", 2);
      addModifier(ctx, "chipDelta", 1);
    },
  ),
  withHook(
    {
      defId: "market-verdigris-mirror",
      title: "铜绿魔镜",
      rank: 8,
      suit: "clubs",
      cost: 8,
      effectText: "跟注时，跟注费用减少 2₵；若手牌中有 2 张以上梅花，从银行获得 2₵ 返利。",
    },
    "CALL",
    (ctx) => {
      addModifier(ctx, "callDiscount", 2);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-verdant-nine",
      title: "翠影九点",
      rank: 9,
      suit: "clubs",
      cost: 9,
      effectText: "加注时，底池奖励额外 +2₵；若手牌中有 2 张以上梅花，立即从银行获得 2₵ 返利。",
    },
    "RAISE",
    (ctx) => {
      addModifier(ctx, "potBonus", 2);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-emerald-ledger",
      title: "翡翠账簿",
      rank: 10,
      suit: "clubs",
      cost: 9,
      effectText: "弃牌时，多抽 1 张免费市场牌候选，并从银行领取 2₵ 安慰金。",
    },
    "FOLD",
    (ctx) => {
      addModifier(ctx, "extraDraw", 1);
      addModifier(ctx, "chipDelta", 2);
    },
  ),
  withHook(
    {
      defId: "market-green-velvet-knave",
      title: "绿绒侍从",
      rank: 11,
      suit: "clubs",
      cost: 10,
      effectText: "购买时，商店价格额外减免 3₵；若手牌中有 2 张以上梅花，再返还 2₵。",
    },
    "BUY",
    (ctx) => {
      addModifier(ctx, "buyDiscount", 3);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-emerald-queen",
      title: "翡翠女皇",
      rank: 12,
      suit: "clubs",
      cost: 12,
      effectText: "跟注时，跟注费用减少 2₵；若手牌中有一对同点数牌，底池奖励额外 +4₵。",
    },
    "CALL",
    (ctx) => {
      addModifier(ctx, "callDiscount", 2);
      if (hasPair(ctx)) {
        addModifier(ctx, "potBonus", 4);
      }
    },
  ),
  withHook(
    {
      defId: "market-emerald-king",
      title: "翡翠国王",
      rank: 13,
      suit: "clubs",
      cost: 13,
      effectText:
        "加注时，立即从银行获得 3₵ 返利，且底池奖励额外 +3₵；若手牌中有 2 张以上梅花，再获得 2₵ 返利。",
    },
    "RAISE",
    (ctx) => {
      addModifier(ctx, "chipDelta", 3);
      addModifier(ctx, "potBonus", 3);
      if (countSuit(ctx, "clubs") >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  withHook(
    {
      defId: "market-club-ace",
      title: "翠庭王牌",
      rank: 14,
      suit: "clubs",
      cost: 14,
      effectText:
        "发牌时，多抽 1 张牌，底池奖励额外 +4₵；若手牌中有 3 张以上梅花，再从银行获得 3₵。",
    },
    "DEAL",
    (ctx) => {
      addModifier(ctx, "extraDraw", 1);
      addModifier(ctx, "potBonus", 4);
      if (countSuit(ctx, "clubs") >= 3) {
        addModifier(ctx, "chipDelta", 3);
      }
    },
  ),
];
