import { Flame, Layers, Palette, RotateCcw, ShoppingBag, Sparkles, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { JokerCard, type JokerTriggerType } from "../design-system/JokerCard";
import { PlayingCard } from "../design-system/PlayingCard";
import { ChipStack, PokerChip } from "../design-system/PokerChip";
import type { CardSuit } from "../design-system/SuitIcon";

interface SampleHandCard {
  id: string;
  rank: number;
  suit: CardSuit;
  kind: "starting" | "market" | "wildcard";
  title?: string;
  effectText?: string;
  cost?: number;
}

const INITIAL_HAND: SampleHandCard[] = [
  { id: "c1", rank: 8, suit: "hearts", kind: "starting" },
  {
    id: "c2",
    rank: 14,
    suit: "spades",
    kind: "market",
    title: "黑桃契约",
    effectText: "若本手牌含 2 张以上黑桃，底池奖励额外 +6₵。",
    cost: 7,
  },
  { id: "c3", rank: 7, suit: "diamonds", kind: "starting" },
  {
    id: "c4",
    rank: 13,
    suit: "hearts",
    kind: "market",
    title: "绯红双面",
    effectText: "比牌时可同时视为红桃或方块，并计为 13 点。",
    cost: 9,
  },
  {
    id: "c5",
    rank: 0,
    suit: "wild",
    kind: "wildcard",
    title: "命运百搭",
    effectText: "可视作任意花色与点数。",
  },
];

const SHOWCASE_JOKERS: Array<{
  id: string;
  name: string;
  trigger: JokerTriggerType;
  effectText: string;
  cost: number;
}> = [
  {
    id: "j1",
    name: "发牌官的袖口",
    trigger: "DEAL",
    effectText: "发牌阶段多抽 1 张，再将 1 张放回牌库顶。",
    cost: 8,
  },
  {
    id: "j2",
    name: "红丝绒加码",
    trigger: "RAISE",
    effectText: "每次加注时，立即从银行获得 3₵ 返利。",
    cost: 10,
  },
  {
    id: "j3",
    name: "冷静跟注者",
    trigger: "CALL",
    effectText: "跟注费用减少 2₵（最低为 1₵）。",
    cost: 7,
  },
  {
    id: "j4",
    name: "余烬炼金术",
    trigger: "BURN",
    effectText: "每烧毁 1 张牌，获得 4₵ 并偷看牌库顶 1 张。",
    cost: 9,
  },
  {
    id: "j5",
    name: "体面退场",
    trigger: "FOLD",
    effectText: "弃牌时额外多抽 1 张免费市场牌候选。",
    cost: 6,
  },
  {
    id: "j6",
    name: "地下拍卖师",
    trigger: "BUY",
    effectText: "商店内所有市场牌价格永久 -2₵。",
    cost: 11,
  },
];

const MARKET_STOCK: SampleHandCard[] = [
  {
    id: "m1",
    rank: 12,
    suit: "clubs",
    kind: "market",
    title: "翡翠女皇",
    effectText: "留在手牌中时，你的任意对子升级为三条。",
    cost: 12,
  },
  {
    id: "m2",
    rank: 11,
    suit: "diamonds",
    kind: "market",
    title: "镀金杰克",
    effectText: "本轮获胜时，筹码收益额外 +50%。",
    cost: 9,
  },
  {
    id: "m3",
    rank: 9,
    suit: "spades",
    kind: "market",
    title: "暗影九点",
    effectText: "可免费烧毁并立刻从弃牌堆召回 1 张市场牌。",
    cost: 8,
  },
  {
    id: "m4",
    rank: 10,
    suit: "hearts",
    kind: "market",
    title: "红心十倍镜",
    effectText: "摊牌前可指定查看一名对手的 1 张暗牌。",
    cost: 10,
  },
];

const ROUND_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const CARD_BACK_SLOTS = [0, 1, 2, 3, 4] as const;

const OPPONENTS = [
  { name: "林岚 · Seat 2", chips: 34, bet: 6, status: "已跟注", folded: false, cards: 5 },
  { name: "陈墨 · Seat 3", chips: 52, bet: 6, status: "加注领跑", folded: false, cards: 5 },
  { name: "周予 · Seat 4", chips: 19, bet: 0, status: "已弃牌", folded: true, cards: 0 },
];

export function ShowcaseApp() {
  const [tab, setTab] = useState<"table" | "system">("table");
  const [hand, setHand] = useState<SampleHandCard[]>(INITIAL_HAND);
  const [selectedId, setSelectedId] = useState<string | null>("c2");
  const [burningId, setBurningId] = useState<string | null>(null);
  const [pot, setPot] = useState(24);
  const [myChips, setMyChips] = useState(42);
  const [raiseAmount, setRaiseAmount] = useState(8);
  const [triggeredJokerId, setTriggeredJokerId] = useState<string | null>(null);
  const [flipDemo, setFlipDemo] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  const [eventLog, setEventLog] = useState<Array<{ id: number; text: string }>>([
    { id: 3, text: "第 5 轮开始 · 盲注 2₵" },
    { id: 2, text: "陈墨 加注至 6₵" },
    { id: 1, text: "林岚 跟注 6₵" },
  ]);
  const burnTimerRef = useRef<number | null>(null);
  const triggerFrameRef = useRef<number | null>(null);
  const effectiveRaiseAmount = Math.min(Math.max(6, raiseAmount), Math.max(6, myChips));

  useEffect(() => {
    return () => {
      if (burnTimerRef.current !== null) window.clearTimeout(burnTimerRef.current);
      if (triggerFrameRef.current !== null) window.cancelAnimationFrame(triggerFrameRef.current);
    };
  }, []);

  const pushLog = (msg: string) => {
    setEventLog((prev) => [{ id: Date.now() + Math.random(), text: msg }, ...prev].slice(0, 4));
  };

  const triggerJoker = (id: string, name: string) => {
    if (triggerFrameRef.current !== null) window.cancelAnimationFrame(triggerFrameRef.current);
    setTriggeredJokerId(null);
    triggerFrameRef.current = window.requestAnimationFrame(() => {
      triggerFrameRef.current = null;
      setTriggeredJokerId(id);
      pushLog(`小丑触发 · 「${name}」生效`);
    });
  };

  const handleBurn = () => {
    if (!selectedId || burningId) return;
    const burnId = selectedId;
    const card = hand.find((c) => c.id === burnId);
    if (!card) return;
    setBurningId(burnId);
    triggerJoker("j4", "余烬炼金术");
    if (burnTimerRef.current !== null) window.clearTimeout(burnTimerRef.current);
    burnTimerRef.current = window.setTimeout(() => {
      burnTimerRef.current = null;
      setHand((prev) => prev.filter((c) => c.id !== burnId));
      setSelectedId((current) => (current === burnId ? null : current));
      setBurningId((current) => (current === burnId ? null : current));
      setMyChips((c) => c + 4);
      pushLog("已烧毁卡牌 · 余烬炼金术返还 +4₵");
    }, 520);
  };

  const handleCall = () => {
    if (myChips < 4) return;
    setMyChips((c) => Math.max(0, c - 4));
    setPot((p) => p + 6);
    triggerJoker("j3", "冷静跟注者");
    pushLog("你选择跟注 · 冷静跟注者减免 2₵（实付 4₵）");
  };

  const handleRaise = () => {
    if (myChips < effectiveRaiseAmount) return;
    setMyChips((c) => c - effectiveRaiseAmount + 3);
    setPot((p) => p + effectiveRaiseAmount);
    triggerJoker("j2", "红丝绒加码");
    pushLog(`你加注至 ${effectiveRaiseAmount}₵ · 红丝绒加码返利 +3₵`);
  };

  const handleReset = () => {
    if (burnTimerRef.current !== null) {
      window.clearTimeout(burnTimerRef.current);
      burnTimerRef.current = null;
    }
    if (triggerFrameRef.current !== null) {
      window.cancelAnimationFrame(triggerFrameRef.current);
      triggerFrameRef.current = null;
    }
    setHand(INITIAL_HAND);
    setSelectedId("c2");
    setBurningId(null);
    setTriggeredJokerId(null);
    setPot(24);
    setMyChips(42);
    setRaiseAmount(8);
    setFlipDemo(false);
    setMarketOpen(false);
    setEventLog([{ id: Date.now(), text: "牌局预览已重置 · 第 5 轮下注阶段" }]);
  };

  return (
    <div className="min-h-screen velvet-felt flex flex-col">
      {/* Top Navigation Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 border-b border-[#d4af37]/20 bg-[#061814]/80 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full border border-[#d4af37]/70 bg-gradient-to-b from-[#174c3e] to-[#0b2720] flex items-center justify-center shadow-[0_0_16px_rgba(212,175,55,0.25)]">
            <span className="font-display font-bold text-[#e6c667] text-lg">D</span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display font-bold text-lg tracking-wider text-[#f7f3e9]">
                DECKO
              </h1>
              <span className="text-[10px] uppercase tracking-[0.2em] px-2 py-0.5 rounded-full border border-[#d4af37]/40 text-[#e6c667] bg-[#d4af37]/10">
                Neo-Classic Casino
              </span>
            </div>
            <p className="text-xs text-[#9eb0a8]">丝绒俱乐部 · 前端视觉样板间</p>
          </div>
        </div>

        {/* Center Round Indicator */}
        <div className="hidden md:flex items-center gap-3 px-4 py-1.5 rounded-full bg-black/30 border border-white/10">
          <span className="text-xs text-[#a5b5ad]">回合进度</span>
          <div className="flex items-center gap-1">
            {ROUND_NUMBERS.map((roundNum) => (
              <span
                key={roundNum}
                className={[
                  "w-2 h-2 rounded-full transition-all",
                  roundNum < 5
                    ? "bg-[#d4af37]/50"
                    : roundNum === 5
                      ? "bg-[#e6c667] scale-125 shadow-[0_0_8px_#e6c667]"
                      : "bg-white/15",
                ].join(" ")}
              />
            ))}
          </div>
          <span className="font-mono-num text-xs font-bold text-[#e6c667]">5 / 12</span>
        </div>

        {/* View Switcher */}
        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-full bg-black/40 border border-white/10">
            <button
              type="button"
              onClick={() => setTab("table")}
              className={[
                "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer",
                tab === "table"
                  ? "bg-[#d4af37] text-[#14171a] shadow-sm font-semibold"
                  : "text-[#c8d2cd] hover:text-white",
              ].join(" ")}
            >
              <Users className="w-3.5 h-3.5" />
              牌桌实景
            </button>
            <button
              type="button"
              onClick={() => setTab("system")}
              className={[
                "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer",
                tab === "system"
                  ? "bg-[#d4af37] text-[#14171a] shadow-sm font-semibold"
                  : "text-[#c8d2cd] hover:text-white",
              ].join(" ")}
            >
              <Palette className="w-3.5 h-3.5" />
              设计图鉴
            </button>
          </div>
          <button
            type="button"
            onClick={handleReset}
            title="重置交互演示"
            aria-label="重置交互演示"
            className="p-2 rounded-full border border-white/15 text-[#c8d2cd] hover:text-[#e6c667] hover:border-[#d4af37]/50 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      {tab === "table" ? (
        <main className="relative z-10 flex-1 flex flex-col justify-between max-w-6xl w-full mx-auto px-6 py-4 gap-4">
          {/* Opponents Arc */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {OPPONENTS.map((opp) => (
              <div
                key={opp.name}
                className={[
                  "rounded-2xl px-4 py-3 border backdrop-blur-sm flex items-center justify-between transition-all",
                  opp.folded
                    ? "bg-black/25 border-white/5 opacity-55"
                    : "bg-[#0a231d]/75 border-[#d4af37]/25 shadow-lg",
                ].join(" ")}
              >
                <div>
                  <div className="text-sm font-medium text-[#f4efe4]">{opp.name}</div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="font-mono-num text-xs text-[#e6c667]">{opp.chips} ₵</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/5 text-[#b7c4be]">
                      {opp.status}
                    </span>
                  </div>
                </div>
                <div className="flex items-center -space-x-10 pr-2">
                  {CARD_BACK_SLOTS.slice(0, opp.cards).map((slot) => (
                    <div
                      key={`${opp.name}-card-${slot}`}
                      style={{ transform: `rotate(${(slot - 2) * 5}deg)` }}
                      className="scale-[0.72] origin-right"
                    >
                      <PlayingCard rank={2} suit="spades" size="sm" faceDown />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>

          {/* Center Velvet Arena */}
          <section className="relative rounded-[2rem] border-2 border-[#d4af37]/30 bg-gradient-to-b from-[#0e3a2f]/65 to-[#09241e]/75 shadow-[inset_0_0_60px_rgba(0,0,0,0.45),0_20px_50px_rgba(0,0,0,0.45)] px-6 py-4 flex flex-col items-center gap-3.5">
            {/* Inner stitched gold oval line */}
            <div className="pointer-events-none absolute inset-3 rounded-[1.8rem] border border-dashed border-[#d4af37]/20" />

            {/* Pot + Blind + Market Trigger */}
            <div className="relative z-10 flex flex-wrap items-center justify-center gap-4">
              <ChipStack amount={pot} label="当前底池" />
              <div className="px-3.5 py-1.5 rounded-full bg-[#1a1d22]/80 border border-[#d4af37]/40 text-xs text-[#dfd8c8] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#d4af37]" />
                盲注 <span className="font-mono-num font-bold text-[#e6c667]">2 ₵</span>
              </div>
              <button
                type="button"
                onClick={() => setMarketOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#b8922b] to-[#d4af37] text-[#14171a] text-xs font-bold shadow-[0_6px_20px_rgba(212,175,55,0.35)] hover:brightness-110 transition-all cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                预览地下商店 (4 张市场牌)
              </button>
            </div>

            {/* Active Joker Slots */}
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between mb-2.5 px-1">
                <span className="text-xs uppercase tracking-[0.18em] text-[#b4c2bc] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#e6c667]" />
                  你的已装备小丑（点击测试触发光效）
                </span>
                <span className="text-[11px] text-[#8fa39b]">点击卡片触发金边脉冲</span>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-4">
                {SHOWCASE_JOKERS.slice(1, 4).map((j) => (
                  <JokerCard
                    key={j.id}
                    name={j.name}
                    trigger={j.trigger}
                    effectText={j.effectText}
                    cost={j.cost}
                    triggered={triggeredJokerId === j.id}
                    onClick={() => triggerJoker(j.id, j.name)}
                  />
                ))}
              </div>
            </div>

            {/* Domain Event Feed */}
            <div className="relative z-10 flex flex-wrap items-center justify-center gap-2 pt-1">
              {eventLog.map((entry, idx) => (
                <span
                  key={entry.id}
                  className={[
                    "text-[11px] px-3 py-1 rounded-full border",
                    idx === 0
                      ? "bg-[#d4af37]/15 border-[#d4af37]/50 text-[#f7e7b4]"
                      : "bg-black/25 border-white/10 text-[#9db0a8]",
                  ].join(" ")}
                >
                  {entry.text}
                </span>
              ))}
            </div>
          </section>

          {/* Bottom Player Station */}
          <section className="flex flex-col lg:flex-row items-center justify-between gap-6 pb-2">
            {/* Player Hand Fan */}
            <div className="flex-1 flex flex-col items-center">
              <div className="flex items-end justify-center -space-x-3 sm:-space-x-2 py-2">
                {hand.map((card, idx) => {
                  const mid = (hand.length - 1) / 2;
                  const angle = (idx - mid) * 3.5;
                  return (
                    <div
                      key={card.id}
                      style={{ transform: `rotate(${angle}deg)` }}
                      className="transition-transform duration-300"
                    >
                      <PlayingCard
                        rank={card.rank}
                        suit={card.suit}
                        kind={card.kind}
                        title={card.title}
                        effectText={card.effectText}
                        cost={card.cost}
                        selected={selectedId === card.id}
                        burning={burningId === card.id}
                        onClick={() => setSelectedId((cur) => (cur === card.id ? null : card.id))}
                      />
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-[#9eb0a8] mt-1">
                点击手牌选中，可点击右侧「烧牌」预览焚毁动效与小丑联动
              </p>
            </div>

            {/* Action Console */}
            <div className="w-full lg:w-[340px] rounded-2xl bg-[#071d18]/90 border border-[#d4af37]/30 p-4 shadow-2xl flex flex-col gap-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#9eb0a8]">你的筹码</div>
                  <div className="font-mono-num text-2xl font-bold text-[#e6c667]">{myChips} ₵</div>
                </div>
                <div className="flex items-center -space-x-2">
                  <PokerChip value={10} size="md" />
                  <PokerChip value={1} size="md" />
                </div>
              </div>

              {/* Raise Slider */}
              <div className="rounded-xl bg-black/30 border border-white/5 px-3 py-2.5">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-[#b6c2bd]">加注额度</span>
                  <span className="font-mono-num font-bold text-[#f7f3e9]">
                    {effectiveRaiseAmount} ₵
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={Math.max(6, myChips)}
                  value={effectiveRaiseAmount}
                  onChange={(e) => setRaiseAmount(Number(e.target.value))}
                  className="w-full accent-[#d4af37] cursor-pointer"
                />
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCall}
                  className="py-2.5 px-3 rounded-xl bg-[#184c3e] hover:bg-[#1f604e] border border-[#57c7aa]/35 text-sm font-semibold text-[#f7f3e9] transition-all cursor-pointer"
                >
                  跟注 6₵
                </button>
                <button
                  type="button"
                  onClick={handleRaise}
                  className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#b8922b] to-[#d4af37] hover:brightness-110 text-sm font-bold text-[#14171a] transition-all cursor-pointer"
                >
                  加注 {effectiveRaiseAmount}₵
                </button>
                <button
                  type="button"
                  onClick={handleBurn}
                  disabled={!selectedId}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#6e2d18]/75 hover:bg-[#8c3a1f] disabled:opacity-35 border border-[#eb9a52]/40 text-xs font-semibold text-[#ffd8b5] transition-all cursor-pointer disabled:cursor-not-allowed"
                >
                  <Flame className="w-3.5 h-3.5" />
                  烧毁选中牌
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerJoker("j5", "体面退场");
                    pushLog("你选择弃牌 · 获得免费抽牌补偿");
                  }}
                  className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-medium text-[#c8d2cd] transition-all cursor-pointer"
                >
                  弃牌 (免费抽牌)
                </button>
              </div>
            </div>
          </section>
        </main>
      ) : (
        /* Design System Gallery Tab */
        <main className="relative z-10 max-w-6xl w-full mx-auto px-6 py-8 flex flex-col gap-10">
          {/* Card Variants & 3D Flip */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f7f3e9]">
                  扑克牌与超自然市场牌
                </h2>
                <p className="text-xs text-[#9eb0a8] mt-1">
                  暖象牙纸基、朱砂红与曜石黑高对比花色，市场牌增加香槟金内框与效果区
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFlipDemo((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[#d4af37]/50 text-xs text-[#e6c667] hover:bg-[#d4af37]/15 transition-colors cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                {flipDemo ? "翻回正面" : "3D 翻转看卡背"}
              </button>
            </div>
            <div className="flex flex-wrap gap-5 items-center">
              {INITIAL_HAND.map((card) => (
                <PlayingCard
                  key={card.id}
                  rank={card.rank}
                  suit={card.suit}
                  kind={card.kind}
                  title={card.title}
                  effectText={card.effectText}
                  cost={card.cost}
                  faceDown={flipDemo}
                />
              ))}
            </div>
          </section>

          {/* 6 Joker Trigger Decks */}
          <section>
            <h2 className="font-display text-2xl font-bold text-[#f7f3e9]">
              六大触发时机小丑牌（低饱和宝石色系）
            </h2>
            <p className="text-xs text-[#9eb0a8] mt-1 mb-4">
              点击任意小丑牌测试触发时的香槟金光效脉冲
            </p>
            <div className="flex flex-wrap gap-4">
              {SHOWCASE_JOKERS.map((j) => (
                <JokerCard
                  key={j.id}
                  name={j.name}
                  trigger={j.trigger}
                  effectText={j.effectText}
                  cost={j.cost}
                  triggered={triggeredJokerId === j.id}
                  onClick={() => triggerJoker(j.id, j.name)}
                />
              ))}
            </div>
          </section>

          {/* Clay Chips */}
          <section className="pb-8">
            <h2 className="font-display text-2xl font-bold text-[#f7f3e9] mb-4">黏土筹码体系</h2>
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-3">
                <PokerChip value={1} size="lg" />
                <span className="text-xs text-[#c8d2cd]">黑筹码 · 1₵</span>
              </div>
              <div className="flex items-center gap-3">
                <PokerChip value={10} size="lg" />
                <span className="text-xs text-[#c8d2cd]">红筹码 · 10₵</span>
              </div>
              <div className="flex items-center gap-3">
                <PokerChip value={50} size="lg" />
                <span className="text-xs text-[#c8d2cd]">金筹码 · 50₵</span>
              </div>
              <ChipStack amount={64} label="筹码堆样式" />
            </div>
          </section>
        </main>
      )}

      {/* Market Preview Modal */}
      {marketOpen && (
        <div
          aria-label="地下牌市预览"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-3xl rounded-3xl bg-gradient-to-b from-[#102e26] to-[#081b16] border border-[#d4af37]/50 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <div>
                <h3 className="font-display text-xl font-bold text-[#f7f3e9]">
                  地下牌市 · 输家专属补强
                </h3>
                <p className="text-xs text-[#9eb0a8] mt-0.5">
                  未赢且未弃牌的玩家可在此花费筹码购入超自然市场牌
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMarketOpen(false)}
                aria-label="关闭商店预览"
                className="p-2 rounded-full hover:bg-white/10 text-[#c8d2cd] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex flex-wrap justify-center gap-5 py-6">
              {MARKET_STOCK.map((card) => (
                <PlayingCard
                  key={card.id}
                  rank={card.rank}
                  suit={card.suit}
                  kind={card.kind}
                  title={card.title}
                  effectText={card.effectText}
                  cost={card.cost}
                  onClick={() => {
                    if (card.cost && myChips >= card.cost) {
                      setMyChips((c) => c - (card.cost ?? 0));
                      pushLog(`从商店购入「${card.title}」(-${card.cost}₵)`);
                      setMarketOpen(false);
                    }
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
