import type { HookModifierResult } from "../hooks/pipeline.js";
import type { CardHookContext, CardHookDefinition } from "../index.js";
import type { JokerCatalogEntry } from "./catalog.js";

export type FullJokerEntry = JokerCatalogEntry & CardHookDefinition;

type NumericModifierKey = "chipDelta" | "callDiscount" | "buyDiscount" | "extraDraw" | "potBonus";

type ModifiableHookContext = CardHookContext & { modifiers?: HookModifierResult };

function getModifiers(ctx: CardHookContext): HookModifierResult {
  const context = ctx as ModifiableHookContext;
  if (context.modifiers === undefined) {
    context.modifiers = {};
  }
  return context.modifiers;
}

function addModifier(ctx: CardHookContext, key: NumericModifierKey, delta: number): void {
  if (!Number.isFinite(delta)) return;
  const amount = Math.trunc(delta);
  if (amount === 0) return;
  const modifiers = getModifiers(ctx);
  const current = modifiers[key];
  const base = typeof current === "number" && Number.isFinite(current) ? current : 0;
  modifiers[key] = base + amount;
}

function getActor(ctx: CardHookContext) {
  return ctx.state.players.find((player) => player.playerId === ctx.actorId);
}

function effectiveCards(ctx: CardHookContext) {
  const hand = getActor(ctx)?.hand ?? [];
  const community = ctx.state.communityCards ?? [];
  return community.length > 0 ? [...hand, ...community] : hand;
}

function handSize(ctx: CardHookContext): number {
  return effectiveCards(ctx).length;
}

function deckSize(ctx: CardHookContext): number {
  return getActor(ctx)?.deck.length ?? 0;
}

function discardSize(ctx: CardHookContext): number {
  return getActor(ctx)?.discard.length ?? 0;
}

function equippedJokerCount(ctx: CardHookContext): number {
  return getActor(ctx)?.jokers.length ?? 0;
}

function suitCount(ctx: CardHookContext, suit: "hearts" | "spades"): number {
  return effectiveCards(ctx).filter((card) => card.suit === suit).length;
}

function joker(
  entry: JokerCatalogEntry,
  priority: number,
  apply: (ctx: CardHookContext) => void,
): FullJokerEntry {
  return { ...entry, priority, triggers: [entry.trigger], apply };
}

export const FULL_JOKER_PACK: readonly FullJokerEntry[] = [
  joker(
    {
      defId: "joker-dealer-cuff",
      name: "发牌官的袖口",
      trigger: "DEAL",
      effectText: "发牌阶段多抽 1 张，再将 1 张放回牌库顶。",
      cost: 8,
    },
    10,
    (ctx) => addModifier(ctx, "extraDraw", 1),
  ),
  joker(
    {
      defId: "joker-star-diviner",
      name: "星盘预言家",
      trigger: "DEAL",
      effectText: "发牌时，底池奖励额外 +2₵。",
      cost: 7,
    },
    20,
    (ctx) => addModifier(ctx, "potBonus", 2),
  ),
  joker(
    {
      defId: "joker-red-velvet-raise",
      name: "红丝绒加码",
      trigger: "RAISE",
      effectText: "每次加注时，立即从银行获得 3₵ 返利。",
      cost: 10,
    },
    10,
    (ctx) => addModifier(ctx, "chipDelta", 3),
  ),
  joker(
    {
      defId: "joker-gilded-horn",
      name: "金边号角",
      trigger: "RAISE",
      effectText: "加注时，底池奖励额外 +2₵。",
      cost: 9,
    },
    20,
    (ctx) => addModifier(ctx, "potBonus", 2),
  ),
  joker(
    {
      defId: "joker-calm-caller",
      name: "冷静跟注者",
      trigger: "CALL",
      effectText: "跟注费用减少 2₵（最低为 1₵）。",
      cost: 7,
    },
    10,
    (ctx) => addModifier(ctx, "callDiscount", 2),
  ),
  joker(
    {
      defId: "joker-echo-caller",
      name: "回声跟注者",
      trigger: "CALL",
      effectText: "跟注时，立即从银行获得 1₵ 返利。",
      cost: 6,
    },
    20,
    (ctx) => addModifier(ctx, "chipDelta", 1),
  ),
  joker(
    {
      defId: "joker-ember-alchemy",
      name: "余烬炼金术",
      trigger: "BURN",
      effectText: "每烧毁 1 张牌，获得 4₵ 并偷看牌库顶 1 张。",
      cost: 9,
    },
    10,
    (ctx) => addModifier(ctx, "chipDelta", 4),
  ),
  joker(
    {
      defId: "joker-ash-ledger",
      name: "灰烬记账员",
      trigger: "BURN",
      effectText: "烧牌时，底池奖励 +2₵，并从银行获得 1₵ 返利。",
      cost: 7,
    },
    20,
    (ctx) => {
      addModifier(ctx, "potBonus", 2);
      addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-graceful-exit",
      name: "体面退场",
      trigger: "FOLD",
      effectText: "弃牌时额外多抽 1 张免费市场牌候选。",
      cost: 6,
    },
    10,
    (ctx) => addModifier(ctx, "extraDraw", 1),
  ),
  joker(
    {
      defId: "joker-velvet-solace",
      name: "丝绒慰藉",
      trigger: "FOLD",
      effectText: "弃牌时，从银行领取 3₵ 安慰金。",
      cost: 5,
    },
    20,
    (ctx) => addModifier(ctx, "chipDelta", 3),
  ),
  joker(
    {
      defId: "joker-underground-auctioneer",
      name: "地下拍卖师",
      trigger: "BUY",
      effectText: "商店内所有市场牌价格永久 -2₵。",
      cost: 11,
    },
    10,
    (ctx) => addModifier(ctx, "buyDiscount", 2),
  ),
  joker(
    {
      defId: "joker-bargain-apprentice",
      name: "捡漏学徒",
      trigger: "BUY",
      effectText: "每次购买后，从银行获得 2₵ 返利。",
      cost: 6,
    },
    20,
    (ctx) => addModifier(ctx, "chipDelta", 2),
  ),
  joker(
    {
      defId: "joker-velvet-curtain",
      name: "丝绒帷幕",
      trigger: "DEAL",
      effectText: "发牌时，若场上至少有 3 名玩家，底池奖励 +1₵；否则多抽 1 张。",
      cost: 8,
    },
    30,
    (ctx) => {
      if (ctx.state.players.length >= 3) addModifier(ctx, "potBonus", 1);
      else addModifier(ctx, "extraDraw", 1);
    },
  ),
  joker(
    {
      defId: "joker-rose-usher",
      name: "玫瑰引座员",
      trigger: "DEAL",
      effectText: "发牌时，每有 2 张红桃使底池奖励 +1₵（最多 +3₵）；不足 2 张则多抽 1 张。",
      cost: 8,
    },
    40,
    (ctx) => {
      const hearts = suitCount(ctx, "hearts");
      if (hearts >= 2) addModifier(ctx, "potBonus", Math.min(3, Math.floor(hearts / 2)));
      else addModifier(ctx, "extraDraw", 1);
    },
  ),
  joker(
    {
      defId: "joker-obsidian-nightwatch",
      name: "黑曜守夜人",
      trigger: "DEAL",
      effectText: "发牌时，若牌库剩余至少 5 张，底池奖励 +1₵；否则多抽 1 张。",
      cost: 7,
    },
    50,
    (ctx) => {
      if (deckSize(ctx) >= 5) addModifier(ctx, "potBonus", 1);
      else addModifier(ctx, "extraDraw", 1);
    },
  ),
  joker(
    {
      defId: "joker-silver-tailor",
      name: "银线裁缝",
      trigger: "DEAL",
      effectText: "发牌时，底池奖励 +1₵；若已装备至少 4 张小丑，则额外多抽 1 张。",
      cost: 9,
    },
    60,
    (ctx) => {
      addModifier(ctx, "potBonus", 1);
      if (equippedJokerCount(ctx) >= 4) addModifier(ctx, "extraDraw", 1);
    },
  ),
  joker(
    {
      defId: "joker-plum-drummer",
      name: "紫绒鼓手",
      trigger: "RAISE",
      effectText: "加注时，偶数回合从银行获得 2₵；奇数回合底池奖励 +1₵。",
      cost: 8,
    },
    30,
    (ctx) => {
      if (ctx.state.round % 2 === 0) addModifier(ctx, "chipDelta", 2);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-champagne-booster",
      name: "香槟开瓶手",
      trigger: "RAISE",
      effectText: "加注时，若最高下注至少 4₵，从银行获得 2₵；否则底池奖励 +1₵。",
      cost: 9,
    },
    40,
    (ctx) => {
      if (ctx.state.highestBet >= 4) addModifier(ctx, "chipDelta", 2);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-black-velvet-banker",
      name: "黑绒庄家",
      trigger: "RAISE",
      effectText: "加注时，若手牌不少于 5 张，从银行获得 2₵；否则获得 1₵。",
      cost: 7,
    },
    50,
    (ctx) => addModifier(ctx, "chipDelta", handSize(ctx) >= 5 ? 2 : 1),
  ),
  joker(
    {
      defId: "joker-velvet-chipwright",
      name: "丝绒筹码师",
      trigger: "RAISE",
      effectText: "加注时，若已装备至少 4 张小丑，底池奖励 +2₵；否则 +1₵。",
      cost: 10,
    },
    60,
    (ctx) => addModifier(ctx, "potBonus", equippedJokerCount(ctx) >= 4 ? 2 : 1),
  ),
  joker(
    {
      defId: "joker-rose-waiter",
      name: "玫瑰侍者",
      trigger: "CALL",
      effectText: "跟注时，若手牌中有红桃，跟注费用减少 1₵；否则底池奖励 +1₵。",
      cost: 7,
    },
    30,
    (ctx) => {
      if (suitCount(ctx, "hearts") > 0) addModifier(ctx, "callDiscount", 1);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-amethyst-staker",
      name: "紫水晶押注师",
      trigger: "CALL",
      effectText: "跟注时，若底池不超过 10₵，从银行获得 2₵；否则获得 1₵。",
      cost: 8,
    },
    40,
    (ctx) => addModifier(ctx, "chipDelta", ctx.state.pot <= 10 ? 2 : 1),
  ),
  joker(
    {
      defId: "joker-nightingale-broker",
      name: "夜莺经纪人",
      trigger: "CALL",
      effectText: "跟注时，若牌库仍有牌，跟注费用减少 1₵；否则从银行获得 1₵。",
      cost: 8,
    },
    50,
    (ctx) => {
      if (deckSize(ctx) > 0) addModifier(ctx, "callDiscount", 1);
      else addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-velvet-negotiator",
      name: "丝绒谈判家",
      trigger: "CALL",
      effectText: "跟注时，若手牌中有至少 2 张黑桃，跟注费用减少 2₵；否则减少 1₵。",
      cost: 9,
    },
    60,
    (ctx) => addModifier(ctx, "callDiscount", suitCount(ctx, "spades") >= 2 ? 2 : 1),
  ),
  joker(
    {
      defId: "joker-spark-valet",
      name: "火花侍从",
      trigger: "BURN",
      effectText: "烧牌时，若手牌中仍有红桃，底池奖励 +2₵；否则从银行获得 2₵。",
      cost: 7,
    },
    30,
    (ctx) => {
      if (suitCount(ctx, "hearts") > 0) addModifier(ctx, "potBonus", 2);
      else addModifier(ctx, "chipDelta", 2);
    },
  ),
  joker(
    {
      defId: "joker-molten-tea-master",
      name: "熔金茶师",
      trigger: "BURN",
      effectText: "烧牌时，若手牌仍有至少 4 张，底池奖励 +2₵；否则从银行获得 1₵。",
      cost: 8,
    },
    40,
    (ctx) => {
      if (handSize(ctx) >= 4) addModifier(ctx, "potBonus", 2);
      else addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-copper-collector",
      name: "赤铜收债人",
      trigger: "BURN",
      effectText: "烧牌时，若手牌不超过 3 张，从银行获得 2₵；否则底池奖励 +1₵。",
      cost: 8,
    },
    50,
    (ctx) => {
      if (handSize(ctx) <= 3) addModifier(ctx, "chipDelta", 2);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-moonlit-pyromancer",
      name: "月影焰术师",
      trigger: "BURN",
      effectText: "烧牌时，偶数回合从银行获得 2₵；奇数回合底池奖励 +1₵。",
      cost: 9,
    },
    60,
    (ctx) => {
      if (ctx.state.round % 2 === 0) addModifier(ctx, "chipDelta", 2);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-violet-bequest",
      name: "紫罗兰遗赠",
      trigger: "FOLD",
      effectText: "弃牌时，若底池不少于 8₵，从银行获得 2₵；否则底池奖励 +1₵。",
      cost: 7,
    },
    30,
    (ctx) => {
      if (ctx.state.pot >= 8) addModifier(ctx, "chipDelta", 2);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-afternoon-troupe",
      name: "午后剧团",
      trigger: "FOLD",
      effectText: "弃牌时，若已装备至少 3 张小丑，额外多抽 1 张免费市场牌候选；否则从银行获得 1₵。",
      cost: 8,
    },
    40,
    (ctx) => {
      if (equippedJokerCount(ctx) >= 3) addModifier(ctx, "extraDraw", 1);
      else addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-dream-archive",
      name: "旧梦收藏夹",
      trigger: "FOLD",
      effectText: "弃牌时，若弃牌堆中已有牌，底池奖励 +2₵；否则从银行获得 1₵。",
      cost: 7,
    },
    50,
    (ctx) => {
      if (discardSize(ctx) > 0) addModifier(ctx, "potBonus", 2);
      else addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-curtain-riposte",
      name: "帷幕落款",
      trigger: "FOLD",
      effectText: "弃牌时，若手牌仍有至少 4 张，额外多抽 1 张免费市场牌候选；否则底池奖励 +1₵。",
      cost: 8,
    },
    60,
    (ctx) => {
      if (handSize(ctx) >= 4) addModifier(ctx, "extraDraw", 1);
      else addModifier(ctx, "potBonus", 1);
    },
  ),
  joker(
    {
      defId: "joker-ribbon-appraiser",
      name: "丝带鉴定师",
      trigger: "BUY",
      effectText: "购买时，偶数回合购买折扣 +1₵；奇数回合从银行获得 1₵。",
      cost: 7,
    },
    30,
    (ctx) => {
      if (ctx.state.round % 2 === 0) addModifier(ctx, "buyDiscount", 1);
      else addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-box-holder",
      name: "剧场包厢主",
      trigger: "BUY",
      effectText: "购买时，若手牌中有红桃，底池奖励 +1₵；否则从银行获得 1₵。",
      cost: 8,
    },
    40,
    (ctx) => {
      if (suitCount(ctx, "hearts") > 0) addModifier(ctx, "potBonus", 1);
      else addModifier(ctx, "chipDelta", 1);
    },
  ),
  joker(
    {
      defId: "joker-blue-velvet-butler",
      name: "蓝丝绒管家",
      trigger: "BUY",
      effectText: "购买时，若已装备至少 3 张小丑，从银行获得 1₵；否则购买折扣 +1₵。",
      cost: 8,
    },
    50,
    (ctx) => {
      if (equippedJokerCount(ctx) >= 3) addModifier(ctx, "chipDelta", 1);
      else addModifier(ctx, "buyDiscount", 1);
    },
  ),
  joker(
    {
      defId: "joker-midnight-bookkeeper",
      name: "午夜账房",
      trigger: "BUY",
      effectText: "购买时，若当前筹码不少于 15₵，购买折扣 +1₵；否则从银行获得 2₵。",
      cost: 9,
    },
    60,
    (ctx) => {
      const chips = getActor(ctx)?.chips ?? 0;
      if (chips >= 15) addModifier(ctx, "buyDiscount", 1);
      else addModifier(ctx, "chipDelta", 2);
    },
  ),
  joker(
    {
      defId: "joker-finale-gavel",
      name: "压轴拍卖槌",
      trigger: "BUY",
      effectText: "购买时，若本轮已是最终回合，购买折扣 +2₵；否则购买折扣 +1₵。",
      cost: 10,
    },
    70,
    (ctx) => addModifier(ctx, "buyDiscount", ctx.state.round >= ctx.state.maxRounds ? 2 : 1),
  ),
];
