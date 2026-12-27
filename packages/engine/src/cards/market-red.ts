import type { CardInstance } from "@decko/shared";
import type { HookModifierResult } from "../hooks/pipeline.js";
import type { CardHookContext, CardHookDefinition } from "../index.js";
import type { MarketCardCatalogEntry } from "./catalog.js";

export type FullMarketCardEntry = MarketCardCatalogEntry & { hook?: CardHookDefinition };

type ModifiableHookContext = CardHookContext & { modifiers?: HookModifierResult };
type RedModifierKey = "chipDelta" | "callDiscount" | "buyDiscount" | "extraDraw" | "potBonus";
type RedSuit = "hearts" | "diamonds";

function addModifier(ctx: CardHookContext, key: RedModifierKey, delta: number): void {
  const context = ctx as ModifiableHookContext;
  if (context.modifiers === undefined) {
    context.modifiers = {};
  }
  const current = context.modifiers[key];
  context.modifiers[key] = (typeof current === "number" ? current : 0) + delta;
}

function handCards(ctx: CardHookContext): readonly CardInstance[] {
  const player = ctx.state.players.find((candidate) => candidate.playerId === ctx.actorId);
  const hand = player?.hand ?? [];
  const community = ctx.state.communityCards ?? [];
  return community.length > 0 ? [...hand, ...community] : hand;
}

function countSuit(cards: readonly CardInstance[], suit: RedSuit): number {
  return cards.filter((card) => card.suit === suit).length;
}

function redCard(
  entry: MarketCardCatalogEntry,
  triggers: CardHookDefinition["triggers"],
  apply: (ctx: CardHookContext) => void,
): FullMarketCardEntry {
  return {
    ...entry,
    hook: {
      defId: entry.defId,
      priority: 30,
      triggers,
      apply,
    },
  };
}

export const MARKET_RED_CARDS: readonly FullMarketCardEntry[] = [
  redCard(
    {
      defId: "market-velvet-whisper",
      title: "红绒耳语",
      rank: 2,
      suit: "hearts",
      cost: 5,
      effectText: "跟注时，若手牌中另有红桃，跟注费用减少 1₵；否则从银行获得 1₵ 返利。",
    },
    ["CALL"],
    (ctx) => {
      if (countSuit(handCards(ctx), "hearts") >= 2) {
        addModifier(ctx, "callDiscount", 1);
        return;
      }
      addModifier(ctx, "chipDelta", 1);
    },
  ),
  redCard(
    {
      defId: "market-crimson-pulse",
      title: "绯红心跳",
      rank: 3,
      suit: "hearts",
      cost: 6,
      effectText: "发牌时，底池奖励额外 +1₵。",
    },
    ["DEAL"],
    (ctx) => addModifier(ctx, "potBonus", 1),
  ),
  redCard(
    {
      defId: "market-velvet-promise",
      title: "丝绒誓约",
      rank: 4,
      suit: "hearts",
      cost: 6,
      effectText: "弃牌时，从银行领取 2₵ 丝绒慰藉。",
    },
    ["FOLD"],
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  redCard(
    {
      defId: "market-crimson-blush",
      title: "绯红胭脂",
      rank: 5,
      suit: "hearts",
      cost: 7,
      effectText: "跟注时，从银行获得 2₵ 返利。",
    },
    ["CALL"],
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  redCard(
    {
      defId: "market-rose-ledger",
      title: "蔷薇账簿",
      rank: 6,
      suit: "hearts",
      cost: 7,
      effectText: "购牌时减免 1₵；若手牌中另有红桃，改为减免 2₵。",
    },
    ["BUY"],
    (ctx) => addModifier(ctx, "buyDiscount", countSuit(handCards(ctx), "hearts") >= 2 ? 2 : 1),
  ),
  redCard(
    {
      defId: "market-velvet-dagger",
      title: "丝绒短匕",
      rank: 7,
      suit: "hearts",
      cost: 8,
      effectText: "加注时，底池奖励额外 +2₵。",
    },
    ["RAISE"],
    (ctx) => addModifier(ctx, "potBonus", 2),
  ),
  redCard(
    {
      defId: "market-midnight-heart",
      title: "午夜心跳",
      rank: 8,
      suit: "hearts",
      cost: 8,
      effectText: "烧牌时，从银行获得 2₵ 返利。",
    },
    ["BURN"],
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  redCard(
    {
      defId: "market-rouge-tide",
      title: "胭脂潮汐",
      rank: 9,
      suit: "hearts",
      cost: 9,
      effectText: "跟注时，底池奖励额外 +2₵；若手牌中有至少 3 张红桃，再 +1₵。",
    },
    ["CALL"],
    (ctx) => addModifier(ctx, "potBonus", countSuit(handCards(ctx), "hearts") >= 3 ? 3 : 2),
  ),
  redCard(
    {
      defId: "market-heart-mirror",
      title: "红心十倍镜",
      rank: 10,
      suit: "hearts",
      cost: 10,
      effectText: "跟注时费用减少 1₵；若手牌中另有红桃，改为减少 2₵ 且底池奖励 +2₵。",
    },
    ["CALL"],
    (ctx) => {
      const hasExtraHeart = countSuit(handCards(ctx), "hearts") >= 2;
      addModifier(ctx, "callDiscount", hasExtraHeart ? 2 : 1);
      if (hasExtraHeart) {
        addModifier(ctx, "potBonus", 2);
      }
    },
  ),
  redCard(
    {
      defId: "market-velvet-dealer",
      title: "红绒庄家",
      rank: 11,
      suit: "hearts",
      cost: 10,
      effectText: "加注时从银行获得 1₵ 返利；若手牌中另有红桃，再获得 1₵。",
    },
    ["RAISE"],
    (ctx) => addModifier(ctx, "chipDelta", countSuit(handCards(ctx), "hearts") >= 2 ? 2 : 1),
  ),
  redCard(
    {
      defId: "market-scarlet-queen",
      title: "猩红女王",
      rank: 12,
      suit: "hearts",
      cost: 11,
      effectText: "加注时，底池奖励额外 +3₵；若手牌中有至少 3 张红桃，改为 +5₵。",
    },
    ["RAISE"],
    (ctx) => addModifier(ctx, "potBonus", countSuit(handCards(ctx), "hearts") >= 3 ? 5 : 3),
  ),
  redCard(
    {
      defId: "market-crimson-double",
      title: "绯红双面",
      rank: 13,
      suit: "hearts",
      cost: 9,
      effectText:
        "比牌时可同时视为红桃或方块，并计为 13 点；加注时底池奖励额外 +1₵，若手牌同时含有红桃与方块则再 +2₵。",
    },
    ["RAISE"],
    (ctx) => {
      const cards = handCards(ctx);
      const hasBothRedSuits = countSuit(cards, "hearts") > 0 && countSuit(cards, "diamonds") > 0;
      addModifier(ctx, "potBonus", hasBothRedSuits ? 3 : 1);
    },
  ),
  redCard(
    {
      defId: "market-heart-scope",
      title: "红心窥镜",
      rank: 14,
      suit: "hearts",
      cost: 13,
      effectText: "发牌时额外多抽 1 张；跟注时从银行获得 2₵ 返利。",
    },
    ["DEAL", "CALL"],
    (ctx) => {
      if (ctx.trigger === "DEAL") {
        addModifier(ctx, "extraDraw", 1);
        return;
      }
      if (ctx.trigger === "CALL") {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  redCard(
    {
      defId: "market-gilded-thimble",
      title: "鎏金顶针",
      rank: 2,
      suit: "diamonds",
      cost: 5,
      effectText: "弃牌时，从银行领取 2₵ 缝边钱。",
    },
    ["FOLD"],
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  redCard(
    {
      defId: "market-spark-toast",
      title: "碎钻敬酒",
      rank: 3,
      suit: "diamonds",
      cost: 6,
      effectText: "加注时，底池奖励额外 +1₵。",
    },
    ["RAISE"],
    (ctx) => addModifier(ctx, "potBonus", 1),
  ),
  redCard(
    {
      defId: "market-glass-roulette",
      title: "水晶轮盘",
      rank: 4,
      suit: "diamonds",
      cost: 6,
      effectText: "烧牌时，从银行获得 2₵ 返利。",
    },
    ["BURN"],
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  redCard(
    {
      defId: "market-gilt-dice",
      title: "鎏金骰子",
      rank: 5,
      suit: "diamonds",
      cost: 7,
      effectText: "发牌时，底池奖励额外 +1₵。",
    },
    ["DEAL"],
    (ctx) => addModifier(ctx, "potBonus", 1),
  ),
  redCard(
    {
      defId: "market-diamond-tip",
      title: "钻石小费",
      rank: 6,
      suit: "diamonds",
      cost: 7,
      effectText: "购牌时减免 1₵；若手牌中有至少 2 张方块，改为减免 2₵。",
    },
    ["BUY"],
    (ctx) => addModifier(ctx, "buyDiscount", countSuit(handCards(ctx), "diamonds") >= 2 ? 2 : 1),
  ),
  redCard(
    {
      defId: "market-prism-luck",
      title: "棱镜小运",
      rank: 7,
      suit: "diamonds",
      cost: 8,
      effectText: "跟注时，若手牌中有至少 2 张方块，从银行获得 2₵ 返利；否则获得 1₵。",
    },
    ["CALL"],
    (ctx) => addModifier(ctx, "chipDelta", countSuit(handCards(ctx), "diamonds") >= 2 ? 2 : 1),
  ),
  redCard(
    {
      defId: "market-gilt-ledger",
      title: "鎏金账簿",
      rank: 8,
      suit: "diamonds",
      cost: 8,
      effectText: "加注时，底池奖励额外 +1₵；若手牌中有至少 2 张方块，改为 +2₵。",
    },
    ["RAISE"],
    (ctx) => addModifier(ctx, "potBonus", countSuit(handCards(ctx), "diamonds") >= 2 ? 2 : 1),
  ),
  redCard(
    {
      defId: "market-diamond-mascot",
      title: "钻石护符",
      rank: 9,
      suit: "diamonds",
      cost: 9,
      effectText: "弃牌时，从银行领取 2₵；若手牌中有至少 2 张方块，再领取 1₵。",
    },
    ["FOLD"],
    (ctx) => addModifier(ctx, "chipDelta", countSuit(handCards(ctx), "diamonds") >= 2 ? 3 : 2),
  ),
  redCard(
    {
      defId: "market-mirror-polish",
      title: "镜面抛光",
      rank: 10,
      suit: "diamonds",
      cost: 9,
      effectText: "购牌时，本次购买减免 2₵。",
    },
    ["BUY"],
    (ctx) => addModifier(ctx, "buyDiscount", 2),
  ),
  redCard(
    {
      defId: "market-gilded-jack",
      title: "镀金杰克",
      rank: 11,
      suit: "diamonds",
      cost: 9,
      effectText: "购牌时减免 2₵；若手牌中有至少 2 张 10 点以上大牌，改为减免 3₵ 并返利 +2₵。",
    },
    ["BUY"],
    (ctx) => {
      const highCards = handCards(ctx).filter((card) => card.rank >= 10).length;
      addModifier(ctx, "buyDiscount", highCards >= 2 ? 3 : 2);
      if (highCards >= 2) {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
  redCard(
    {
      defId: "market-gilded-crown",
      title: "鎏金王冠",
      rank: 12,
      suit: "diamonds",
      cost: 11,
      effectText: "加注时，底池奖励额外 +3₵。",
    },
    ["RAISE"],
    (ctx) => addModifier(ctx, "potBonus", 3),
  ),
  redCard(
    {
      defId: "market-black-diamond",
      title: "黑钻之约",
      rank: 13,
      suit: "diamonds",
      cost: 12,
      effectText: "跟注时，本次跟注费用减少 1₵，且底池奖励额外 +2₵。",
    },
    ["CALL"],
    (ctx) => {
      addModifier(ctx, "callDiscount", 1);
      addModifier(ctx, "potBonus", 2);
    },
  ),
  redCard(
    {
      defId: "market-gilded-ace",
      title: "鎏金王牌",
      rank: 14,
      suit: "diamonds",
      cost: 14,
      effectText: "加注时，底池奖励额外 +4₵；烧牌时，从银行获得 2₵ 返利。",
    },
    ["RAISE", "BURN"],
    (ctx) => {
      if (ctx.trigger === "RAISE") {
        addModifier(ctx, "potBonus", 4);
        return;
      }
      if (ctx.trigger === "BURN") {
        addModifier(ctx, "chipDelta", 2);
      }
    },
  ),
];
