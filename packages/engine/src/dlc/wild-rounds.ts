import type { WildRoundCard } from "@decko/shared";
import type { SeededRng } from "../index";

export const RED_WILD_CARDS: readonly WildRoundCard[] = [
  {
    id: "red-double-house",
    tier: "red",
    name: "双倍银行注水",
    effectText: "本轮银行向底池额外再注入 +6₵ 奖金。",
  },
  {
    id: "red-free-market",
    tier: "red",
    name: "地下黑市大促",
    effectText: "本轮地下牌市所有卡牌额外再减免 3₵。",
  },
  {
    id: "red-rich-burn",
    tier: "red",
    name: "炼金焚炉",
    effectText: "本轮每次烧牌，银行额外奖励 +4₵。",
  },
  {
    id: "red-fold-windfall",
    tier: "red",
    name: "体面退场金",
    effectText: "本轮弃牌的玩家，额外从银行领取 +4₵。",
  },
  {
    id: "red-high-stakes",
    tier: "red",
    name: "高压盲注夜",
    effectText: "本轮银行再向底池加注 +4₵，且加注时银行同步向底池匹配 +2₵。",
  },
  {
    id: "red-flush-fever",
    tier: "red",
    name: "红心狂欢夜",
    effectText: "本轮赢家若持有至少 2 张红桃（含公牌），银行额外奖励 +6₵。",
  },
  {
    id: "red-double-fold-card",
    tier: "red",
    name: "双倍弃牌补给",
    effectText: "本轮弃牌时，额外多盲抽 1 张市场牌进弃牌堆。",
  },
];

export const BLUE_WILD_CARDS: readonly WildRoundCard[] = [
  {
    id: "blue-jackpot-pot",
    tier: "blue",
    name: "黄金大奖池",
    effectText: "本轮银行直接向底池豪掷 +12₵ 超级奖金。",
  },
  {
    id: "blue-pair-bounty",
    tier: "blue",
    name: "大牌悬赏令",
    effectText: "本轮用「两对及以上」赢下底池的牌手，银行额外颁发 +10₵ 赏金。",
  },
  {
    id: "blue-joker-dividend",
    tier: "blue",
    name: "小丑分红日",
    effectText: "发牌时，每位玩家每装备 1 张小丑牌，银行直接发放 +2₵ 分红。",
  },
  {
    id: "blue-market-spree",
    tier: "blue",
    name: "终局清仓大促",
    effectText: "本轮地下牌市所有卡牌额外再减免 5₵。",
  },
  {
    id: "blue-high-roller",
    tier: "blue",
    name: "豪客加注赛",
    effectText: "本轮每次加注，银行向底池额外匹配 +3₵。",
  },
  {
    id: "blue-burn-jackpot",
    tier: "blue",
    name: "终极炼金",
    effectText: "本轮烧牌额外获得 +6₵，同时银行向底池再加 +4₵。",
  },
  {
    id: "blue-spade-crown",
    tier: "blue",
    name: "黑桃王冠",
    effectText: "本轮赢家若持有黑桃（含公牌），银行额外颁发 +8₵ 赏金。",
  },
];

export function drawWildCardForRound(round: number, rng: SeededRng): WildRoundCard | null {
  if (round === 3 || round === 5 || round === 7) {
    const picked = RED_WILD_CARDS[rng.nextInt(RED_WILD_CARDS.length)];
    return picked ? { ...picked } : null;
  }
  if (round >= 9 && round <= 12) {
    const picked = BLUE_WILD_CARDS[rng.nextInt(BLUE_WILD_CARDS.length)];
    return picked ? { ...picked } : null;
  }
  return null;
}
