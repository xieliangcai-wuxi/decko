import type { CardInstance, DomainEvent, HiddenCard, PlayerView } from "@decko/shared";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  Bot,
  Copy,
  Crown,
  Flame,
  HandCoins,
  HelpCircle,
  Layers,
  LogOut,
  Play,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { soundEngine } from "../audio/soundEngine";
import { DeckInspectorModal } from "../components/DeckInspectorModal";
import { HandAdvisorBar } from "../components/HandAdvisorBar";
import { HandRankModal } from "../components/HandRankModal";
import { ManualModal } from "../components/ManualModal";
import { JokerCard } from "../design-system/JokerCard";
import { PlayingCard } from "../design-system/PlayingCard";
import { ChipStack, PokerChip } from "../design-system/PokerChip";
import { useDeckoSocket } from "../net/useDeckoSocket";

const ROUND_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

const PHASE_LABELS: Record<PlayerView["phase"], string> = {
  LOBBY: "等待开局",
  DEAL: "发牌阶段",
  BURN: "烧牌阶段",
  BETTING: "下注博弈",
  SHOWDOWN: "摊牌结算",
  MARKET: "地下牌市",
  GAME_OVER: "终局结算",
};

const ROUND_STEPS: ReadonlyArray<{ phase: PlayerView["phase"]; step: string; label: string }> = [
  { phase: "BURN", step: "1", label: "烧牌换牌" },
  { phase: "BETTING", step: "2", label: "下注博弈" },
  { phase: "SHOWDOWN", step: "3", label: "摊牌分池" },
  { phase: "MARKET", step: "4", label: "地下牌市" },
];

function eventIcon(ev: DomainEvent): string {
  switch (ev.type) {
    case "ROUND_STARTED":
      return "🃏";
    case "WILD_ROUND_REVEALED":
      return ev.card.tier === "red" ? "🔴" : "🔵";
    case "CARD_DEALT":
      return "🎴";
    case "COMMUNITY_DEALT":
      return "🌟";
    case "CARD_BURNED":
      return "🔥";
    case "CARD_DISCARDED":
      return "📥";
    case "BET_PLACED":
      return ev.isRaise ? "📈" : "🪙";
    case "PLAYER_FOLDED":
      return "🏳️";
    case "JOKER_TRIGGERED":
      return "✨";
    case "MARKET_CARD_TRIGGERED":
      return "🃏";
    case "POT_AWARDED":
      return "🏆";
    case "CARD_BOUGHT":
      return "🛍️";
    case "GAME_ENDED":
      return "👑";
  }
}

const HAND_CATEGORY_CN: Record<string, string> = {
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

function toChineseHandCategory(raw: string): string {
  return HAND_CATEGORY_CN[raw] ?? raw;
}

const COMMUNITY_CARD_SLOTS = [
  { index: 0, key: "flop-1", label: "翻牌 1", pendingHint: "翻牌圈第 1 张翻牌" },
  { index: 1, key: "flop-2", label: "翻牌 2", pendingHint: "翻牌圈第 2 张翻牌" },
  { index: 2, key: "river", label: "河牌", pendingHint: "翻牌圈下注结束后将翻开河牌" },
] as const;

function isHiddenCard(card: CardInstance | HiddenCard): card is HiddenCard {
  return "hidden" in card && card.hidden === true;
}

const SUIT_SORT_WEIGHT: Record<CardInstance["suit"], number> = {
  wild: 5,
  spades: 4,
  hearts: 3,
  clubs: 2,
  diamonds: 1,
};

function sortCardsByRankDesc(cards: readonly CardInstance[]): CardInstance[] {
  return [...cards].sort((a, b) => {
    const rankA = a.suit === "wild" ? 99 : a.rank;
    const rankB = b.suit === "wild" ? 99 : b.rank;
    if (rankB !== rankA) return rankB - rankA;
    return SUIT_SORT_WEIGHT[b.suit] - SUIT_SORT_WEIGHT[a.suit];
  });
}

const WILD_MARKET_DISCOUNTS: Record<string, number> = {
  "red-free-market": 3,
  "blue-market-spree": 5,
};

function getWildMarketDiscount(wildCardId: string | undefined): number {
  return wildCardId === undefined ? 0 : (WILD_MARKET_DISCOUNTS[wildCardId] ?? 0);
}

/** Mirrors the reducer's BUY price pipeline for the modifiers exposed on PlayerView. */
function getEffectiveMarketCost(
  baseCost: number,
  marketSubsidy: number,
  wildMarketDiscount: number,
  buyDiscount = 0,
): number {
  return Math.max(
    0,
    Math.max(0, Math.trunc(baseCost)) -
      Math.max(0, Math.trunc(buyDiscount)) -
      Math.max(0, Math.trunc(marketSubsidy)) -
      Math.max(0, wildMarketDiscount),
  );
}

interface MarketCheckoutPreview {
  buyDiscount: number;
  chipDelta: number;
}

/**
 * PlayerView does not expose evaluated hook modifiers, so mirror the BUY hooks from
 * packages/engine/src/cards/{jokers-pack,market-black,market-red}.ts here. Keep this
 * table in sync with the engine whenever a BUY trigger or its condition changes.
 */
function getMarketCheckoutPreview(view: PlayerView): MarketCheckoutPreview {
  const effectiveCards = [...view.self.hand, ...view.communityCards];
  const countSuit = (suit: CardInstance["suit"]) =>
    effectiveCards.filter((card) => card.suit === suit).length;
  const highCards = effectiveCards.filter((card) => card.rank >= 10).length;
  const equippedJokerCount = view.self.jokers.length;
  let buyDiscount = 0;
  let chipDelta = 0;

  for (const joker of view.self.jokers) {
    switch (joker.defId) {
      case "joker-underground-auctioneer":
        buyDiscount += 2;
        break;
      case "joker-bargain-apprentice":
        chipDelta += 2;
        break;
      case "joker-ribbon-appraiser":
        if (view.round % 2 === 0) buyDiscount += 1;
        else chipDelta += 1;
        break;
      case "joker-box-holder":
        if (countSuit("hearts") === 0) chipDelta += 1;
        break;
      case "joker-blue-velvet-butler":
        if (equippedJokerCount >= 3) chipDelta += 1;
        else buyDiscount += 1;
        break;
      case "joker-midnight-bookkeeper":
        if (view.self.chips >= 15) buyDiscount += 1;
        else chipDelta += 2;
        break;
      case "joker-finale-gavel":
        buyDiscount += view.round >= view.maxRounds ? 2 : 1;
        break;
      default:
        break;
    }
  }

  for (const card of view.self.hand) {
    if (card.kind !== "market") continue;
    switch (card.defId) {
      case "market-rose-ledger":
        buyDiscount += countSuit("hearts") >= 2 ? 2 : 1;
        break;
      case "market-diamond-tip":
        buyDiscount += countSuit("diamonds") >= 2 ? 2 : 1;
        break;
      case "market-mirror-polish":
        buyDiscount += 2;
        break;
      case "market-gilded-jack":
        buyDiscount += highCards >= 2 ? 3 : 2;
        if (highCards >= 2) chipDelta += 2;
        break;
      case "market-night-velvet-seven":
        buyDiscount += 2;
        break;
      case "market-midnight-ledger":
        buyDiscount += 2;
        if (countSuit("spades") >= 2) chipDelta += 2;
        break;
      case "market-club-dealer":
        buyDiscount += 2;
        chipDelta += 1;
        break;
      case "market-green-velvet-knave":
        buyDiscount += 3;
        if (countSuit("clubs") >= 2) chipDelta += 2;
        break;
      default:
        break;
    }
  }

  return { buyDiscount, chipDelta };
}

let uiNotificationSeq = 0;

function nextUiNotificationId(): number {
  uiNotificationSeq += 1;
  return uiNotificationSeq;
}

interface SeatActionBadge {
  text: string;
  tone: "gold" | "emerald" | "amber" | "purple" | "red";
}

const BADGE_TONES: Record<SeatActionBadge["tone"], string> = {
  gold: "bg-[#d4af37]/25 border-[#e6c667]/70 text-[#ffefb8]",
  emerald: "bg-[#2e7d6b]/30 border-[#57c7aa]/60 text-[#aef5e2]",
  amber: "bg-[#c46a24]/30 border-[#eb9a52]/65 text-[#ffd9b3]",
  purple: "bg-[#6d4c8c]/35 border-[#b895db]/60 text-[#ecd9ff]",
  red: "bg-[#b83b3b]/35 border-[#e67373]/65 text-[#ffd2d2]",
};

function eventToSeatBadge(ev: DomainEvent): Array<[string, SeatActionBadge]> {
  switch (ev.type) {
    case "BET_PLACED":
      return [
        [
          ev.playerId,
          {
            text: ev.isRaise ? `加注 ${ev.amount}₵` : `跟注 ${ev.amount}₵`,
            tone: ev.isRaise ? "red" : "emerald",
          },
        ],
      ];
    case "CARD_BURNED":
      return [[ev.playerId, { text: "烧牌换新", tone: "amber" }]];
    case "PLAYER_FOLDED":
      return [[ev.playerId, { text: "弃牌摸牌", tone: "purple" }]];
    case "CARD_BOUGHT":
      return [[ev.playerId, { text: `购牌 -${ev.cost}₵`, tone: "gold" }]];
    case "POT_AWARDED":
      return ev.winnerIds.map((id) => [id, { text: `赢走 ${ev.amount}₵`, tone: "gold" }]);
    default:
      return [];
  }
}

export function LiveLobbyAndTable({ onOpenShowcase }: { onOpenShowcase: () => void }) {
  const {
    status,
    view,
    eventFeed,
    lastTriggeredJokerId,
    lastError,
    connectAndJoin,
    sendIntent,
    disconnect,
  } = useDeckoSocket();

  const [roomInput, setRoomInput] = useState("VELVET-88");
  const [nameInput, setNameInput] = useState("牌手一号");
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [advisorHighlightCardId, setAdvisorHighlightCardId] = useState<string | null>(null);
  const [raiseIncrement, setRaiseIncrement] = useState(2);
  const [copiedRoom, setCopiedRoom] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [handRankOpen, setHandRankOpen] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [marketPeekOpen, setMarketPeekOpen] = useState(false);
  const [marketMinimized, setMarketMinimized] = useState(false);
  const [dismissedFoldKey, setDismissedFoldKey] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [potPulseKey, setPotPulseKey] = useState(0);
  const [potDelta, setPotDelta] = useState<{ id: number; amount: number } | null>(null);
  const [activeTriggerBadges, setActiveTriggerBadges] = useState<Record<string, string>>({});
  const [stageAlert, setStageAlert] = useState<{
    id: number;
    title: string;
    subtitle: string;
  } | null>(null);
  const [roundOutcome, setRoundOutcome] = useState<{
    id: number;
    youWon: boolean;
    winnersText: string;
    amount: number;
    yourPayout: number;
    youFolded: boolean;
  } | null>(null);
  const [handOrder, setHandOrder] = useState<string[]>([]);
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const prevPotRef = useRef<number>(0);
  const prevEventIdRef = useRef<string | null>(null);
  const prevMyTurnRef = useRef<boolean>(false);
  const prevStageKeyRef = useRef<string | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const managedTimeoutIdsRef = useRef<Set<number>>(new Set());
  const badgeRemovalTimersRef = useRef<Map<string, number>>(new Map());
  const stageAlertTimerRef = useRef<number | null>(null);
  const copiedRoomTimerRef = useRef<number | null>(null);

  const clearManagedTimeouts = useCallback(() => {
    for (const timeoutId of managedTimeoutIdsRef.current) {
      window.clearTimeout(timeoutId);
    }
    managedTimeoutIdsRef.current.clear();
    badgeRemovalTimersRef.current.clear();
  }, []);

  const scheduleManagedTimeout = useCallback((callback: () => void, delay: number): number => {
    const timeoutId = window.setTimeout(() => {
      managedTimeoutIdsRef.current.delete(timeoutId);
      callback();
    }, delay);
    managedTimeoutIdsRef.current.add(timeoutId);
    return timeoutId;
  }, []);

  const activeRoomId = view?.roomId ?? null;

  // Reset every room-scoped state machine when leaving a room or switching tables.
  useEffect(() => {
    void activeRoomId;
    prevEventIdRef.current = null;
    prevStageKeyRef.current = null;
    prevMyTurnRef.current = false;
    prevPotRef.current = 0;
    stageAlertTimerRef.current = null;
    copiedRoomTimerRef.current = null;
    setRoundOutcome(null);
    setStageAlert(null);
    setActiveTriggerBadges({});
    setHandOrder([]);
    setSelectedCardId(null);
    setAdvisorHighlightCardId(null);
    setDragCardId(null);
    setDismissedFoldKey(null);
    setPotDelta(null);
    setPotPulseKey(0);
    setMarketPeekOpen(false);
    setMarketMinimized(false);
    setCopiedRoom(false);
    setDeckOpen(false);
    setHandRankOpen(false);
    setManualOpen(false);
    setRaiseIncrement(2);
    return () => {
      clearManagedTimeouts();
    };
  }, [activeRoomId, clearManagedTimeouts]);

  const myMarketTurnKey =
    view !== null && view.phase === "MARKET" && view.activePlayerId === view.self.playerId
      ? `${view.roomId}:${view.round}`
      : null;

  useEffect(() => {
    if (myMarketTurnKey !== null) {
      setMarketMinimized(false);
    }
  }, [myMarketTurnKey]);

  const toggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      return next;
    });
  };

  useEffect(() => {
    if (eventFeed.length === 0) {
      prevEventIdRef.current = null;
      return;
    }
    const prevIdx = prevEventIdRef.current
      ? eventFeed.findIndex((item) => item.id === prevEventIdRef.current)
      : -1;
    const newItems = prevIdx >= 0 ? eventFeed.slice(prevIdx + 1) : eventFeed;
    if (newItems.length === 0) return;

    const latest = newItems[newItems.length - 1];
    if (latest) {
      prevEventIdRef.current = latest.id;
    }
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }

    let playedWin = false;
    const comboTriggers: Array<{ id: string; badge: string }> = [];
    for (const item of newItems) {
      if (item.event.type === "POT_AWARDED" && view) {
        const all = [view.self, ...view.opponents];
        const names = item.event.winnerIds.map(
          (id) => all.find((p) => p.playerId === id)?.displayName ?? "牌手",
        );
        const winnerIds = item.event.winnerIds;
        const winnerIndex = winnerIds.indexOf(view.self.playerId);
        const baseShare =
          winnerIds.length > 0 ? Math.floor(item.event.amount / winnerIds.length) : 0;
        const remainder =
          winnerIds.length > 0 ? item.event.amount - baseShare * winnerIds.length : 0;
        const yourPayout = winnerIndex >= 0 ? baseShare + (winnerIndex < remainder ? 1 : 0) : 0;
        setRoundOutcome({
          id: nextUiNotificationId(),
          youWon: winnerIndex >= 0,
          winnersText: names.join(" / "),
          amount: item.event.amount,
          yourPayout,
          youFolded: view.self.folded,
        });
        soundEngine.play("win");
        playedWin = true;
      } else if (item.event.type === "JOKER_TRIGGERED") {
        comboTriggers.push({ id: item.event.jokerId, badge: "触发!" });
      } else if (item.event.type === "MARKET_CARD_TRIGGERED") {
        comboTriggers.push({
          id: item.event.cardInstanceId,
          badge: item.event.badgeText,
        });
      }
    }

    if (comboTriggers.length > 0) {
      comboTriggers.forEach((trig, comboIdx) => {
        scheduleManagedTimeout(() => {
          soundEngine.playComboPop(comboIdx);
          setActiveTriggerBadges((prev) => ({ ...prev, [trig.id]: trig.badge }));
          const previousRemovalId = badgeRemovalTimersRef.current.get(trig.id);
          if (previousRemovalId !== undefined) {
            window.clearTimeout(previousRemovalId);
            managedTimeoutIdsRef.current.delete(previousRemovalId);
          }
          const removalId = scheduleManagedTimeout(() => {
            badgeRemovalTimersRef.current.delete(trig.id);
            setActiveTriggerBadges((prev) => {
              if (!(trig.id in prev)) return prev;
              const next = { ...prev };
              delete next[trig.id];
              return next;
            });
          }, 1300);
          badgeRemovalTimersRef.current.set(trig.id, removalId);
        }, comboIdx * 200);
      });
    }

    if (!playedWin && comboTriggers.length === 0 && latest) {
      switch (latest.event.type) {
        case "ROUND_STARTED":
        case "CARD_DEALT":
        case "COMMUNITY_DEALT":
          soundEngine.play("deal");
          break;
        case "CARD_BURNED":
          soundEngine.play("burn");
          break;
        case "CARD_DISCARDED":
          soundEngine.play("fold");
          break;
        case "BET_PLACED":
          soundEngine.play(latest.event.isRaise ? "raise" : "chip");
          break;
        case "PLAYER_FOLDED":
          soundEngine.play("fold");
          break;
        case "JOKER_TRIGGERED":
          soundEngine.play("joker");
          break;
        case "GAME_ENDED":
          soundEngine.play("win");
          break;
        case "CARD_BOUGHT":
          soundEngine.play("buy");
          break;
      }
    }
  }, [eventFeed, view, scheduleManagedTimeout]);

  useEffect(() => {
    const isNowMyTurn =
      view !== null &&
      view.phase !== "LOBBY" &&
      view.phase !== "GAME_OVER" &&
      view.activePlayerId === view.self.playerId;
    if (isNowMyTurn && !prevMyTurnRef.current) {
      soundEngine.play("turn");
    }
    prevMyTurnRef.current = isNowMyTurn;
  }, [view]);

  useEffect(() => {
    const currentPot = view?.pot ?? 0;
    const prevPot = prevPotRef.current;
    if (currentPot !== prevPot) {
      if (currentPot > prevPot) {
        const diff = currentPot - prevPot;
        setPotPulseKey((k) => k + 1);
        setPotDelta({ id: nextUiNotificationId(), amount: diff });
      } else {
        setPotDelta(null);
      }
      prevPotRef.current = currentPot;
    }
  }, [view?.pot]);

  useEffect(() => {
    if (!potDelta) return;
    const timer = window.setTimeout(() => setPotDelta(null), 1200);
    return () => window.clearTimeout(timer);
  }, [potDelta]);

  useEffect(() => {
    if (!view || view.phase === "LOBBY") {
      prevStageKeyRef.current = null;
      return;
    }
    const stageKey = `${view.round}-${view.phase}`;
    if (stageKey === prevStageKeyRef.current) return;
    prevStageKeyRef.current = stageKey;
    setSelectedCardId(null);
    setDragCardId(null);
    setAdvisorHighlightCardId(null);

    const isHoldem = view.config.holdemDlc;
    const subtitleMap: Record<PlayerView["phase"], string> = {
      LOBBY: "",
      DEAL: isHoldem
        ? "发放 5 张底牌与翻牌 2 张（翻牌 1、翻牌 2；河牌圈再翻 1 张河牌）"
        : "正在发放本轮 5 张手牌",
      BURN: isHoldem
        ? "抽 5 留 4（保留 4 张底牌）：看着翻牌 2 张，必选 1 张底牌烧毁或弃置；河牌圈再翻 1 张河牌"
        : "每位牌手可选择永久烧毁 1 张废牌并补抽 1 张",
      BETTING: isHoldem
        ? `${view.bettingStreet === "FLOP" ? "翻牌圈" : "河牌圈"} · 盲注 ${view.currentBlind}₵，轮流跟注、加注或弃牌`
        : `盲注 ${view.currentBlind}₵ · 轮流选择跟注、加注或弃牌`,
      SHOWDOWN: "留场牌手亮牌比大小，赢家拿走全部底池",
      MARKET: "本轮未赢且未弃牌的牌手进入地下牌市选购补强",
      GAME_OVER: "12 轮对局结束，正在揭晓最终筹码排名",
    };

    setStageAlert({
      id: nextUiNotificationId(),
      title:
        view.phase === "GAME_OVER"
          ? "终局结算"
          : `第 ${view.round} / ${view.maxRounds} 轮 · ${PHASE_LABELS[view.phase]}${
              isHoldem && view.phase === "BETTING"
                ? view.bettingStreet === "FLOP"
                  ? "（翻牌圈）"
                  : "（河牌圈）"
                : ""
            }`,
      subtitle: subtitleMap[view.phase],
    });
    if (stageAlertTimerRef.current !== null) {
      window.clearTimeout(stageAlertTimerRef.current);
      managedTimeoutIdsRef.current.delete(stageAlertTimerRef.current);
    }
    stageAlertTimerRef.current = scheduleManagedTimeout(() => {
      stageAlertTimerRef.current = null;
      setStageAlert(null);
    }, 2600);
  }, [view, scheduleManagedTimeout]);

  useEffect(() => {
    if (!roundOutcome) return;
    const timer = window.setTimeout(() => setRoundOutcome(null), 2600);
    return () => window.clearTimeout(timer);
  }, [roundOutcome]);

  const orderedHand = useMemo(() => {
    if (!view) return [];
    const current = view.self.hand;
    if (handOrder.length === 0) {
      return sortCardsByRankDesc(current);
    }
    const byId = new Map(current.map((c) => [c.instanceId, c]));
    const kept: CardInstance[] = [];
    for (const id of handOrder) {
      const card = byId.get(id);
      if (card) {
        kept.push(card);
        byId.delete(id);
      }
    }
    const newlyDealt = sortCardsByRankDesc([...byId.values()]);
    return [...kept, ...newlyDealt];
  }, [view, handOrder]);

  const swapHandCards = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const ids = orderedHand.map((c) => c.instanceId);
    const fromIdx = ids.indexOf(fromId);
    const toIdx = ids.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...ids];
    const fromVal = next[fromIdx];
    const toVal = next[toIdx];
    if (fromVal === undefined || toVal === undefined) return;
    next[fromIdx] = toVal;
    next[toIdx] = fromVal;
    setHandOrder(next);
  };

  const moveSelectedCard = (delta: -1 | 1) => {
    if (!selectedCardId) return;
    const ids = orderedHand.map((c) => c.instanceId);
    const idx = ids.indexOf(selectedCardId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return;
    const targetId = ids[targetIdx];
    if (targetId) {
      swapHandCards(selectedCardId, targetId);
    }
  };

  const resetHandSort = () => {
    setHandOrder([]);
  };

  const seatBadges = useMemo(() => {
    const map = new Map<string, SeatActionBadge>();
    // Only scan events from the CURRENT round so stale Round N-1 badges never linger!
    let roundStartIdx = 0;
    for (let i = eventFeed.length - 1; i >= 0; i -= 1) {
      if (eventFeed[i]?.event.type === "ROUND_STARTED") {
        roundStartIdx = i;
        break;
      }
    }
    for (let i = eventFeed.length - 1; i >= roundStartIdx; i -= 1) {
      const item = eventFeed[i];
      if (!item) continue;
      for (const [pid, badge] of eventToSeatBadge(item.event)) {
        if (!map.has(pid)) {
          map.set(pid, badge);
        }
      }
    }
    return map;
  }, [eventFeed]);

  const handleCopyRoom = () => {
    if (!view) return;
    const clipboard = navigator.clipboard;
    if (clipboard?.writeText) {
      void clipboard.writeText(view.roomId).catch(() => undefined);
    }
    setCopiedRoom(true);
    if (copiedRoomTimerRef.current !== null) {
      window.clearTimeout(copiedRoomTimerRef.current);
      managedTimeoutIdsRef.current.delete(copiedRoomTimerRef.current);
    }
    copiedRoomTimerRef.current = scheduleManagedTimeout(() => {
      copiedRoomTimerRef.current = null;
      setCopiedRoom(false);
    }, 1500);
  };

  /* 1. Entry Screen: Create or Join Room */
  if (!view) {
    return (
      <div className="min-h-screen velvet-felt flex flex-col">
        <header className="relative z-20 flex items-center justify-between px-6 py-4 border-b border-[#d4af37]/20 bg-[#061814]/80 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full border border-[#d4af37]/70 bg-gradient-to-b from-[#174c3e] to-[#0b2720] flex items-center justify-center shadow-[0_0_16px_rgba(212,175,55,0.25)]">
              <span className="font-display font-bold text-[#e6c667] text-lg">D</span>
            </div>
            <div>
              <h1 className="font-display font-bold text-lg tracking-wider text-[#f7f3e9]">
                DECKO
              </h1>
              <p className="text-xs text-[#9eb0a8]">丝绒俱乐部 · 多人在线联机</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-[#d4af37]/45 bg-[#d4af37]/10 text-xs text-[#f5df9c] hover:bg-[#d4af37]/20 transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              新手说明书
            </button>
            <button
              type="button"
              onClick={onOpenShowcase}
              className="px-4 py-1.5 rounded-full border border-white/15 text-xs text-[#c8d2cd] hover:text-white hover:border-white/30 transition-colors cursor-pointer"
            >
              设计图鉴
            </button>
          </div>
        </header>

        <main className="relative z-10 flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-3xl bg-gradient-to-b from-[#0e3229]/90 to-[#071c17]/95 border border-[#d4af37]/40 p-8 shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
            <div className="flex flex-col items-center text-center mb-7">
              <div className="flex items-center -space-x-2 mb-4">
                <PokerChip value={10} size="md" />
                <PokerChip value={50} size="md" />
                <PokerChip value={1} size="md" />
              </div>
              <h2 className="font-display text-3xl font-bold text-[#f7f3e9] tracking-wide">
                入座丝绒牌桌
              </h2>
              <p className="text-xs text-[#9eb0a8] mt-2 leading-relaxed">
                输入相同房间码即可与好友实时联机，也可在房间内一键添加 AI 陪练凑桌
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (roomInput.trim() && nameInput.trim()) {
                  connectAndJoin(roomInput, nameInput);
                }
              }}
              className="flex flex-col gap-4"
            >
              <div>
                <label
                  htmlFor="decko-name"
                  className="block text-xs text-[#c5cfc9] mb-1.5 font-medium"
                >
                  你的牌手昵称
                </label>
                <input
                  id="decko-name"
                  type="text"
                  maxLength={24}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-black/35 border border-[#d4af37]/30 text-sm text-[#f7f3e9] focus:outline-none focus:border-[#e6c667]"
                  placeholder="例如：牌手一号"
                />
              </div>

              <div>
                <label
                  htmlFor="decko-room"
                  className="block text-xs text-[#c5cfc9] mb-1.5 font-medium"
                >
                  房间码（不存在则自动创建）
                </label>
                <input
                  id="decko-room"
                  type="text"
                  maxLength={32}
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                  className="w-full px-4 py-2.5 rounded-xl bg-black/35 border border-[#d4af37]/30 font-mono-num text-sm tracking-wider text-[#e6c667] focus:outline-none focus:border-[#e6c667]"
                  placeholder="VELVET-88"
                />
              </div>

              {lastError && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#b83b3b]/20 border border-[#e67373]/40 text-xs text-[#ffd2d2]">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{lastError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={status === "connecting"}
                className="mt-2 py-3 rounded-xl bg-gradient-to-r from-[#b8922b] to-[#d4af37] hover:brightness-110 disabled:opacity-50 text-[#14171a] font-bold text-sm shadow-[0_8px_24px_rgba(212,175,55,0.35)] transition-all cursor-pointer"
              >
                {status === "connecting" ? "正在连接牌桌..." : "进入俱乐部房间"}
              </button>
            </form>
          </div>
        </main>
        <ManualModal open={manualOpen} onClose={() => setManualOpen(false)} />
      </div>
    );
  }

  const allPlayers = [view.self, ...view.opponents].sort((a, b) => a.seatIndex - b.seatIndex);
  const isHost = view.hostPlayerId === view.self.playerId;
  const isMyTurn = view.activePlayerId === view.self.playerId;
  const callDiff = Math.max(0, view.highestBet - view.self.currentBet);
  const isAllInCall = callDiff > 0 && view.self.chips > 0 && view.self.chips < callDiff;
  const isZeroChips = view.self.chips <= 0;
  const maxRaiseIncrement = Math.max(0, view.self.chips - callDiff);
  const effectiveRaiseInc =
    maxRaiseIncrement >= 1 ? Math.min(Math.max(1, raiseIncrement), maxRaiseIncrement) : 0;
  const raiseTargetTotal = view.highestBet + effectiveRaiseInc;
  const raiseActualPay = callDiff + effectiveRaiseInc;

  /* 2. Lobby Waiting Room */
  if (view.phase === "LOBBY") {
    return (
      <div className="min-h-screen velvet-felt flex flex-col">
        <header className="relative z-20 flex items-center justify-between px-6 py-3.5 border-b border-[#d4af37]/20 bg-[#061814]/80 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <span className="font-display font-bold text-lg text-[#e6c667]">DECKO</span>
            <button
              type="button"
              onClick={handleCopyRoom}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/40 border border-[#d4af37]/40 font-mono-num text-xs text-[#e6c667] hover:bg-[#d4af37]/15 cursor-pointer"
            >
              房间 {view.roomId}
              <Copy className="w-3 h-3" />
              {copiedRoom && <span className="text-[10px] text-[#57c7aa]">已复制</span>}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d4af37]/40 text-xs text-[#e6c667] hover:bg-[#d4af37]/15 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              规则说明
            </button>
            {isHost && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("确定要立即解散并销毁当前房间吗？")) {
                    sendIntent({ type: "DESTROY_ROOM" });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#e67373]/45 bg-[#b83b3b]/20 text-xs text-[#ffd2d2] hover:bg-[#b83b3b]/35 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                销毁房间
              </button>
            )}
            <button
              type="button"
              onClick={disconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/15 text-xs text-[#c8d2cd] hover:text-white cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              离开房间
            </button>
          </div>
        </header>

        <main className="relative z-10 flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-2xl rounded-3xl bg-gradient-to-b from-[#0e3229]/90 to-[#071c17]/95 border border-[#d4af37]/35 p-7 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/10">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f7f3e9]">
                  牌桌备战厅 ({allPlayers.length} / 5)
                </h2>
                <p className="text-xs text-[#9eb0a8] mt-1">
                  满 2 人即可开局；新开一个浏览器标签页输入同房间码即可双人同台测试
                </p>
              </div>
              {isHost && allPlayers.length < 5 && (
                <button
                  type="button"
                  onClick={() => sendIntent({ type: "ADD_BOT" })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[#57c7aa]/50 bg-[#2e7d6b]/25 hover:bg-[#2e7d6b]/40 text-xs font-semibold text-[#9ff0da] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加 AI 陪练
                </button>
              )}
            </div>

            {/* Room Extensions & Rule Switches Panel */}
            <div className="mt-4 space-y-2.5">
              {/* Switch 1: Hold'em DLC */}
              <div className="rounded-2xl bg-black/30 border border-[#d4af37]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#f7f3e9]">
                    <Sparkles className="w-4 h-4 text-[#e6c667] shrink-0" />
                    DLC：德州公共牌模式
                    <span
                      className={[
                        "text-[10px] px-2 py-0.5 rounded-full border font-semibold",
                        view.config.holdemDlc
                          ? "bg-[#d4af37]/25 border-[#ffe27a] text-[#ffefb8]"
                          : "bg-white/5 border-white/15 text-[#9eb0a8]",
                      ].join(" ")}
                    >
                      {view.config.holdemDlc ? "已开启" : "关闭"}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9eb0a8] mt-0.5 leading-relaxed">
                    {
                      "14张 2–8 初始牌库 / 抽5留4（保留4张底牌）/ 3张公共牌（翻牌2张 + 河牌1张）/ 7选5（天然至少用2张底牌）"
                    }
                  </p>
                </div>
                {isHost && (
                  <button
                    type="button"
                    onClick={() =>
                      sendIntent({ type: "SET_ROOM_CONFIG", holdemDlc: !view.config.holdemDlc })
                    }
                    className={[
                      "px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer shrink-0",
                      view.config.holdemDlc
                        ? "bg-[#d4af37] border-[#ffe27a] text-[#14171a]"
                        : "bg-white/8 border-white/20 text-[#e4ece8] hover:bg-white/15",
                    ].join(" ")}
                  >
                    {view.config.holdemDlc ? "关闭" : "开启"}
                  </button>
                )}
              </div>

              {/* Switch 2 & 3: 60₵ Early Win + Wild Rounds */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-2xl bg-black/30 border border-white/15 px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#f7f3e9]">
                      <Trophy className="w-3.5 h-3.5 text-[#e6c667] shrink-0" />
                      60₵ 提前获胜线
                      <span
                        className={[
                          "text-[10px] px-1.5 py-0.5 rounded-full border",
                          view.config.earlyWin60
                            ? "bg-[#d4af37]/25 border-[#ffe27a] text-[#ffefb8]"
                            : "bg-white/5 border-white/15 text-[#9eb0a8]",
                        ].join(" ")}
                      >
                        {view.config.earlyWin60 ? "已开启" : "关闭"}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-[#9eb0a8] mt-0.5">
                      任意牌手率先达 60₵ 立即触发终局结算
                    </p>
                  </div>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() =>
                        sendIntent({
                          type: "SET_ROOM_CONFIG",
                          earlyWin60: !view.config.earlyWin60,
                        })
                      }
                      className={[
                        "px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer shrink-0",
                        view.config.earlyWin60
                          ? "bg-[#d4af37] border-[#ffe27a] text-[#14171a]"
                          : "bg-white/8 border-white/20 text-[#e4ece8] hover:bg-white/15",
                      ].join(" ")}
                    >
                      {view.config.earlyWin60 ? "关闭" : "开启"}
                    </button>
                  )}
                </div>

                <div className="rounded-2xl bg-black/30 border border-white/15 px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#f7f3e9]">
                      <Flame className="w-3.5 h-3.5 text-[#ff8e8e] shrink-0" />
                      特殊万能回合
                      <span
                        className={[
                          "text-[10px] px-1.5 py-0.5 rounded-full border",
                          view.config.wildRounds
                            ? "bg-[#b83b3b]/30 border-[#ff9c9c] text-[#ffd6d6]"
                            : "bg-white/5 border-white/15 text-[#9eb0a8]",
                        ].join(" ")}
                      >
                        {view.config.wildRounds ? "已开启" : "关闭"}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-[#9eb0a8] mt-0.5">
                      第 3/5/7 轮红卡变数 · 第 9–12 轮蓝卡高额奖金
                    </p>
                  </div>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() =>
                        sendIntent({
                          type: "SET_ROOM_CONFIG",
                          wildRounds: !view.config.wildRounds,
                        })
                      }
                      className={[
                        "px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer shrink-0",
                        view.config.wildRounds
                          ? "bg-[#d4af37] border-[#ffe27a] text-[#14171a]"
                          : "bg-white/8 border-white/20 text-[#e4ece8] hover:bg-white/15",
                      ].join(" ")}
                    >
                      {view.config.wildRounds ? "关闭" : "开启"}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-6">
              {allPlayers.map((p) => (
                <div
                  key={p.playerId}
                  className="flex items-center justify-between px-4 py-3 rounded-2xl bg-black/30 border border-[#d4af37]/20"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#143d32] border border-[#d4af37]/40 flex items-center justify-center text-[#e6c667]">
                      {p.isBot ? <Bot className="w-4 h-4" /> : <Users className="w-4 h-4" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-medium text-[#f7f3e9]">
                        {p.displayName}
                        {p.playerId === view.hostPlayerId && (
                          <Crown className="w-3.5 h-3.5 text-[#e6c667]" />
                        )}
                        {p.playerId === view.self.playerId && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#d4af37]/20 text-[#e6c667]">
                            你
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#9eb0a8]">
                        {p.seatIndex + 1} 号位 ·{" "}
                        {p.isBot ? "AI 陪练" : p.connected ? "在线" : "断线"}
                      </div>
                    </div>
                  </div>
                  {isHost && p.isBot && (
                    <button
                      type="button"
                      onClick={() => sendIntent({ type: "REMOVE_BOT", botPlayerId: p.playerId })}
                      className="p-1.5 rounded-lg text-[#b9c6c0] hover:text-[#ff9c9c] hover:bg-white/5 cursor-pointer"
                      title="移除 AI"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {lastError && (
              <div className="mb-4 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#b83b3b]/20 border border-[#e67373]/40 text-xs text-[#ffd2d2]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{lastError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              {isHost ? (
                <button
                  type="button"
                  disabled={allPlayers.length < 2}
                  onClick={() => sendIntent({ type: "START_GAME" })}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#b8922b] to-[#d4af37] hover:brightness-110 disabled:opacity-40 text-[#14171a] font-bold text-sm shadow-lg transition-all cursor-pointer disabled:cursor-not-allowed"
                >
                  <Play className="w-4 h-4" />
                  开局发牌 ({allPlayers.length} 人)
                </button>
              ) : (
                <span className="text-xs text-[#9eb0a8]">等待房主点击开始游戏...</span>
              )}
            </div>
          </div>
        </main>
        <ManualModal open={manualOpen} onClose={() => setManualOpen(false)} />
      </div>
    );
  }

  const isMarketShopping = view.phase === "MARKET" && isMyTurn;
  const wildMarketDiscount = getWildMarketDiscount(view.activeWildCard?.id);
  const marketCheckout = getMarketCheckoutPreview(view);
  const affordableChips = isMarketShopping
    ? Math.max(0, view.self.chips + marketCheckout.chipDelta)
    : view.self.chips;
  const marketDiscountTags: string[] = [];
  if (isMarketShopping && marketCheckout.buyDiscount > 0) marketDiscountTags.push("含购牌折扣");
  if (isMarketShopping && wildMarketDiscount > 0) {
    marketDiscountTags.push("含特殊回合折扣");
  }
  const marketDiscountTag =
    marketDiscountTags.length > 0 ? `（${marketDiscountTags.join("、")}）` : "";
  const showMarketPriceNote =
    isMarketShopping && (view.self.marketSubsidy > 0 || marketDiscountTag.length > 0);
  const isSelfAllIn =
    view.self.chips <= 0 &&
    !view.self.folded &&
    (view.phase === "BETTING" || view.phase === "SHOWDOWN");
  const selectedCard =
    selectedCardId === null
      ? undefined
      : view.self.hand.find((card) => card.instanceId === selectedCardId);
  let marketSubtitle = "随时提前规划购买目标；轮到你进商店时即可直接点击购买";
  if (isMarketShopping) {
    const discountNotes: string[] = [];
    if (view.self.marketSubsidy > 0) {
      discountNotes.push(`🎁 落败补贴 -${view.self.marketSubsidy}₵`);
    }
    if (marketCheckout.buyDiscount > 0) {
      discountNotes.push(`🃏 小丑/手牌购牌折扣 -${marketCheckout.buyDiscount}₵`);
    }
    if (wildMarketDiscount > 0) {
      discountNotes.push(
        `🔥 特殊回合「${view.activeWildCard?.name ?? ""}」额外 -${wildMarketDiscount}₵（含特殊回合折扣）`,
      );
    }
    const subtitleParts: string[] = [];
    if (discountNotes.length > 0) {
      subtitleParts.push(`${discountNotes.join(" + ")}，已计入下方实付价`);
    }
    if (marketCheckout.chipDelta > 0) {
      subtitleParts.push(`💰 购牌返利 +${marketCheckout.chipDelta}₵，已计入可负担判断`);
    }
    marketSubtitle =
      subtitleParts.length > 0
        ? `${subtitleParts.join("；")}；点击可负担卡牌购买`
        : "点击任意可负担的市场牌或小丑牌直接购买；可随时先收起查看桌面";
  }

  /* 3. Live 12-Round Multiplayer Table */
  return (
    <div className="min-h-screen velvet-felt flex flex-col">
      {/* Top Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-[#d4af37]/20 bg-[#061814]/80 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full border border-[#d4af37]/70 bg-[#0f382e] flex items-center justify-center">
            <span className="font-display font-bold text-[#e6c667] text-base">D</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-base text-[#f7f3e9]">DECKO</span>
            <span className="font-mono-num text-[11px] px-2 py-0.5 rounded-full bg-black/40 border border-[#d4af37]/30 text-[#e6c667]">
              {view.roomId}
            </span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#d4af37]/15 border border-[#d4af37]/40 text-[#f5df9c]">
              {PHASE_LABELS[view.phase]}
              {view.config.holdemDlc && view.phase === "BETTING"
                ? view.bettingStreet === "FLOP"
                  ? " · 翻牌圈"
                  : " · 河牌圈"
                : ""}
            </span>
            {view.config.holdemDlc && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#2e7d6b]/30 border border-[#57c7aa]/50 text-[#aef5e2] font-semibold">
                德州 DLC
              </span>
            )}
            {view.config.earlyWin60 && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#d4af37]/20 border border-[#e6c667]/50 text-[#ffefb8] font-semibold">
                60₵ 撞线
              </span>
            )}
            {view.config.wildRounds && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#b83b3b]/25 border border-[#ff9c9c]/50 text-[#ffd6d6] font-semibold">
                特殊回合
              </span>
            )}
          </div>
        </div>

        {/* Round Progress */}
        <div className="hidden md:flex items-center gap-2.5 px-3.5 py-1 rounded-full bg-black/30 border border-white/10">
          <span className="text-[11px] text-[#a5b5ad]">轮次</span>
          <div className="flex items-center gap-1">
            {ROUND_NUMBERS.map((n) => (
              <span
                key={n}
                className={[
                  "w-2 h-2 rounded-full",
                  n < view.round
                    ? "bg-[#d4af37]/50"
                    : n === view.round
                      ? "bg-[#e6c667] scale-125 shadow-[0_0_8px_#e6c667]"
                      : "bg-white/15",
                ].join(" ")}
              />
            ))}
          </div>
          <span className="font-mono-num text-xs font-bold text-[#e6c667]">
            {view.round} / {view.maxRounds}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            title={muted ? "开启音效" : "静音"}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-white/15 bg-white/5 text-xs text-[#dce4e0] hover:bg-white/10 cursor-pointer"
          >
            {muted ? (
              <VolumeX className="w-3.5 h-3.5 text-[#9eb0a8]" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-[#e6c667]" />
            )}
            {muted ? "静音" : "音效"}
          </button>
          <button
            type="button"
            onClick={() => setDeckOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#57c7aa]/45 bg-[#2e7d6b]/20 text-xs font-medium text-[#b8f5e4] hover:bg-[#2e7d6b]/35 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            我的牌库 ({view.self.drawPileSorted.length})
          </button>
          <button
            type="button"
            onClick={() => setMarketPeekOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d4af37]/45 bg-[#d4af37]/12 text-xs font-medium text-[#f5df9c] hover:bg-[#d4af37]/25 cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            查看牌市
          </button>
          <button
            type="button"
            onClick={() => setHandRankOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/20 bg-white/5 text-xs text-[#dce4e0] hover:bg-white/10 cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#e6c667]" />
            牌型大小
          </button>
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d4af37]/35 text-xs text-[#e6c667] hover:bg-[#d4af37]/15 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            规则说明
          </button>
          {isHost && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm("确定要立即解散并销毁当前房间吗？所有玩家将被移出。")) {
                  sendIntent({ type: "DESTROY_ROOM" });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#e67373]/45 bg-[#b83b3b]/20 text-xs text-[#ffd2d2] hover:bg-[#b83b3b]/35 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              销毁房间
            </button>
          )}
          <button
            type="button"
            onClick={disconnect}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/15 text-xs text-[#c8d2cd] hover:text-white cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            退出
          </button>
        </div>
      </header>

      {/* Round Win / Loss Highlight Banner (z-[60], 2.6s auto-dismiss, click anywhere or button to close) */}
      {roundOutcome && (
        <div
          key={roundOutcome.id}
          aria-label="本轮胜负结果"
          className={[
            "animate-stage-alert fixed top-20 left-1/2 z-[60] w-[92vw] max-w-lg rounded-3xl px-5 py-3.5 shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-md border-2 flex items-center justify-between gap-3",
            roundOutcome.youWon
              ? "bg-gradient-to-r from-[#3a2c0a]/95 via-[#5c4512]/95 to-[#3a2c0a]/95 border-[#ffe27a] text-[#fff6d6]"
              : "bg-gradient-to-r from-[#241317]/95 via-[#381b21]/95 to-[#241317]/95 border-[#e67373]/80 text-[#ffe0e0]",
          ].join(" ")}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={[
                "w-10 h-10 rounded-full flex items-center justify-center shrink-0 border",
                roundOutcome.youWon
                  ? "bg-[#d4af37]/30 border-[#ffe27a]"
                  : "bg-[#b83b3b]/30 border-[#e67373]/70",
              ].join(" ")}
            >
              <Trophy
                className={
                  roundOutcome.youWon ? "w-5 h-5 text-[#ffe27a]" : "w-5 h-5 text-[#ff9c9c]"
                }
              />
            </div>
            <div className="min-w-0">
              <div className="font-display text-base font-bold tracking-wide truncate">
                {roundOutcome.youWon
                  ? `🎉 本轮你赢了！获得底池 +${roundOutcome.yourPayout}₵`
                  : `本轮落败 · ${roundOutcome.winnersText} 赢走 ${roundOutcome.amount}₵`}
              </div>
              <div className="text-[11px] opacity-85 mt-0.5">
                {roundOutcome.youWon
                  ? roundOutcome.amount > roundOutcome.yourPayout
                    ? `平分底池 ${roundOutcome.amount}₵，你的份额已入账（2.6 秒后自动关闭）`
                    : "筹码已入账（2.6 秒后自动关闭）"
                  : roundOutcome.youFolded
                    ? "你已弃牌，本轮无法进入地下牌市（2.6 秒后自动关闭）"
                    : "未弃牌落败者即将进地下牌市（2.6 秒后自动关闭）"}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setRoundOutcome(null)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            关闭
          </button>
        </div>
      )}

      {/* Unified Velvet-Gold Stage Transition Alert Banner (bottom-anchored so it NEVER blocks header or seats) */}
      {stageAlert && (
        <output
          key={stageAlert.id}
          className="animate-stage-alert fixed bottom-5 left-1/2 z-40 w-[92vw] max-w-md rounded-2xl bg-gradient-to-r from-[#0c2b23]/95 via-[#133d32]/95 to-[#0c2b23]/95 border border-[#e6c667]/75 px-5 py-2.5 shadow-[0_14px_40px_rgba(0,0,0,0.7),0_0_24px_rgba(212,175,55,0.28)] backdrop-blur-md flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#d4af37]/20 border border-[#e6c667]/60 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#ffe27a]" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-[#ffefb8] truncate">
                {stageAlert.title}
              </div>
              <div className="text-[11px] text-[#cfe0d8] truncate mt-0.5">
                {stageAlert.subtitle}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStageAlert(null)}
            aria-label="关闭阶段提醒"
            className="p-1 rounded-full text-[#b6c9c1] hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </output>
      )}

      <div className="relative z-10 flex-1 max-w-[1440px] w-full mx-auto px-4 lg:px-6 py-4 flex flex-col xl:flex-row gap-4 min-h-0">
        <main className="flex-1 min-w-0 flex flex-col justify-between gap-4">
          {/* Opponents with live action bubbles */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {view.opponents.map((opp) => {
              const isOppTurn = view.activePlayerId === opp.playerId;
              const badge = seatBadges.get(opp.playerId);
              const isOppAllIn =
                opp.chips <= 0 &&
                !opp.folded &&
                (view.phase === "BETTING" || view.phase === "SHOWDOWN");
              return (
                <div
                  key={opp.playerId}
                  className={[
                    "relative rounded-2xl px-4 py-3 border backdrop-blur-sm flex items-center justify-between transition-all",
                    opp.folded
                      ? "bg-black/25 border-white/5 opacity-60"
                      : isOppTurn
                        ? "bg-[#113d32]/85 border-[#e6c667] shadow-[0_0_24px_rgba(212,175,55,0.28)]"
                        : "bg-[#0a231d]/75 border-[#d4af37]/25",
                  ].join(" ")}
                >
                  {badge && (
                    <span
                      key={`${opp.playerId}-${badge.text}`}
                      className={[
                        "animate-action-pop absolute -top-2.5 right-3 z-20 px-2.5 py-0.5 rounded-full border text-[11px] font-bold shadow-lg backdrop-blur-md",
                        BADGE_TONES[badge.tone],
                      ].join(" ")}
                    >
                      {badge.text}
                    </span>
                  )}
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-medium text-[#f4efe4]">
                      {opp.isBot && <Bot className="w-3.5 h-3.5 text-[#57c7aa]" />}
                      {opp.displayName}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs">
                      <span className="font-mono-num text-[#e6c667]">{opp.chips} ₵</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/5 text-[#b7c4be]">
                        {opp.folded
                          ? "已弃牌"
                          : isOppAllIn
                            ? "全下"
                            : isOppTurn
                              ? "思考中..."
                              : opp.currentBet > 0
                                ? `已注 ${opp.currentBet}₵`
                                : `牌库 ${opp.deckCount}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center -space-x-10 pr-1">
                    {opp.visibleHand.map((card, idx) => (
                      <div
                        key={isHiddenCard(card) ? `${opp.playerId}-h-${idx}` : card.instanceId}
                        style={{ transform: `rotate(${(idx - 2) * 4}deg)` }}
                        className="scale-[0.7] origin-right"
                      >
                        {isHiddenCard(card) ? (
                          <PlayingCard rank={2} suit="spades" size="sm" faceDown />
                        ) : (
                          <PlayingCard
                            rank={card.rank}
                            suit={card.suit}
                            kind={card.kind}
                            size="sm"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>

          {/* Center Velvet Arena */}
          <section className="relative rounded-[2rem] border-2 border-[#d4af37]/30 bg-gradient-to-b from-[#0e3a2f]/65 to-[#09241e]/75 shadow-[inset_0_0_60px_rgba(0,0,0,0.45),0_20px_50px_rgba(0,0,0,0.45)] px-6 py-4 flex flex-col items-center gap-3.5">
            <div className="pointer-events-none absolute inset-3 rounded-[1.6rem] border border-dashed border-[#d4af37]/20" />

            {/* Stage Stepper & Step-by-Step Action Guide */}
            <div className="relative z-10 w-full flex flex-col items-center gap-2">
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                {ROUND_STEPS.map((s, idx) => {
                  const active = view.phase === s.phase;
                  return (
                    <div key={s.phase} className="flex items-center gap-1.5">
                      <span
                        className={[
                          "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border transition-all",
                          active
                            ? "bg-[#d4af37] border-[#ffe27a] text-[#14171a] font-bold shadow-[0_0_14px_rgba(212,175,55,0.45)]"
                            : "bg-black/25 border-white/10 text-[#96aba2]",
                        ].join(" ")}
                      >
                        <span className="font-mono-num">{s.step}</span>
                        {s.label}
                      </span>
                      {idx < ROUND_STEPS.length - 1 && <span className="text-white/20">→</span>}
                    </div>
                  );
                })}
              </div>

              <div
                className={[
                  "w-full max-w-2xl px-4 py-2 rounded-xl border text-center text-xs transition-all",
                  view.phase === "SHOWDOWN" || isMyTurn
                    ? "bg-[#d4af37]/15 border-[#e6c667]/60 text-[#fff1c2] font-medium"
                    : "bg-black/25 border-white/10 text-[#b7c7c0]",
                ].join(" ")}
              >
                {view.phase === "SHOWDOWN"
                  ? "🏆 摊牌亮底时间！查看各方手牌与牌型结果后，点击下方「继续下一阶段」推进"
                  : isMyTurn
                    ? view.phase === "BURN"
                      ? view.config.holdemDlc
                        ? "👉 德州 DLC：抽5留4（保留4张底牌）· 先看翻牌2张，河牌圈再翻河牌1张（共3张公共牌）· 选中 1 张底牌点「永久烧毁」或「普通弃置进弃牌堆」，之后 4底牌+3公共牌 7选5（天然至少用2张底牌）"
                        : "👉 轮到你【烧牌】：点击下方 1 张弱牌再点「烧毁选中牌」永久删除并补抽 1 张，或直接点「跳过烧牌」"
                      : view.phase === "BETTING"
                        ? `👉 轮到你【${view.config.holdemDlc ? (view.bettingStreet === "FLOP" ? "翻牌圈下注" : "河牌圈下注") : "下注"}】：当前最高注 ${view.highestBet}₵，可选择「跟注」「加注」或「弃牌（免费盲抽 1 张市场牌）」`
                        : view.phase === "MARKET"
                          ? "👉 轮到你【逛地下牌市】：在弹窗中挑 1 张超自然市场牌或小丑牌强化牌库"
                          : "👉 请完成当前操作"
                    : `⏳ 等待【${allPlayers.find((p) => p.playerId === view.activePlayerId)?.displayName ?? "对手"}】完成「${PHASE_LABELS[view.phase]}」...`}
              </div>
            </div>

            {/* Active Red / Blue Wild Round Card Banner */}
            {view.activeWildCard && (
              <div
                className={[
                  "relative z-10 w-full max-w-2xl rounded-2xl px-4 py-2 border flex items-center justify-between gap-3 shadow-md",
                  view.activeWildCard.tier === "red"
                    ? "bg-[#4a181c]/80 border-[#ff8e8e]/65 text-[#ffe3e3]"
                    : "bg-[#152e52]/80 border-[#79b8ff]/65 text-[#e0f0ff]",
                ].join(" ")}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                  <span
                    className={[
                      "px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0",
                      view.activeWildCard.tier === "red"
                        ? "bg-[#c83e37] text-white"
                        : "bg-[#2f6db5] text-white",
                    ].join(" ")}
                  >
                    {view.activeWildCard.tier === "red" ? "红色特殊回合" : "蓝色高奖回合"}
                  </span>
                  <span className="font-bold">{view.activeWildCard.name}</span>
                  <span className="opacity-90 break-words">· {view.activeWildCard.effectText}</span>
                </div>
              </div>
            )}

            {/* Hold'em DLC Community Cards Board (Flop 2 -> River 3) */}
            {view.config.holdemDlc && view.communityCards.length > 0 && (
              <div className="relative z-10 w-full max-w-2xl rounded-2xl bg-black/30 border border-[#d4af37]/35 px-4 py-3 flex flex-col items-center gap-2">
                <div className="w-full flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#c7d6cf]">
                  <span className="font-semibold text-[#f5df9c]">
                    {`公共牌区（${
                      view.communityCards.length >= 3 ? "河牌圈 3/3 已全翻" : "翻牌圈 2/3"
                    }）`}
                  </span>
                  <span className="text-[#9eb0a8]">
                    {"3张公共牌（翻牌2张 + 河牌1张）· 4底牌+3公共牌 7选5（天然至少用2张底牌）"}
                  </span>
                </div>
                <div className="flex items-start justify-center gap-3 flex-wrap">
                  {COMMUNITY_CARD_SLOTS.map((slot) => {
                    const card = view.communityCards[slot.index];
                    return (
                      <div key={slot.key} className="flex flex-col items-center gap-1">
                        <span
                          className={[
                            "px-2 py-0.5 rounded-full border text-[10px] font-semibold tracking-wide",
                            card
                              ? "border-[#d4af37]/55 bg-[#d4af37]/15 text-[#ffe27a]"
                              : "border-white/10 bg-black/20 text-[#8fa69c]",
                          ].join(" ")}
                        >
                          {slot.label}
                        </span>
                        {card ? (
                          <PlayingCard
                            rank={card.rank}
                            suit={card.suit}
                            kind={card.kind}
                            size="sm"
                          />
                        ) : (
                          <div className="opacity-55" title={slot.pendingHint}>
                            <PlayingCard rank={2} suit="spades" size="sm" faceDown />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Fold Compensation Private Reward Toast (shows EXACT card drawn on fold) */}
            {view.self.lastFoldRewards.length > 0 &&
              dismissedFoldKey !==
                `${view.round}-${view.self.lastFoldRewards.map((c) => c.instanceId).join(",")}` && (
                <div className="relative z-10 w-full max-w-2xl rounded-2xl bg-[#3d2854]/85 border border-[#b895db]/60 px-4 py-2.5 flex items-center justify-between gap-3 shadow-lg">
                  <div className="text-xs text-[#f2e6ff] leading-relaxed">
                    <span className="font-bold text-[#e2c6ff]">🏳️ 弃牌盲抽补偿：</span>
                    你免费获得了市场牌{" "}
                    {view.self.lastFoldRewards.map((c) => (
                      <span
                        key={c.instanceId}
                        className="inline-block mx-1 px-2 py-0.5 rounded-full bg-black/35 border border-[#d4af37]/50 text-[#ffe27a] font-semibold"
                      >
                        「{c.title ?? c.defId}」
                      </span>
                    ))}
                    ，已放入你的弃牌堆（洗牌后即可抽到）。
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDismissedFoldKey(
                        `${view.round}-${view.self.lastFoldRewards.map((c) => c.instanceId).join(",")}`,
                      )
                    }
                    aria-label="关闭弃牌补偿提示"
                    className="p-1 rounded-full text-[#d9c4f0] hover:bg-white/10 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

            {/* SHOWDOWN Dramatic Reveal Arena */}
            {view.phase === "SHOWDOWN" && view.showdown && (
              <div className="relative z-10 w-full rounded-2xl bg-black/40 border border-[#e6c667]/55 p-4 flex flex-col gap-3.5 shadow-[0_12px_36px_rgba(0,0,0,0.5)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Trophy className="w-5 h-5 text-[#ffe27a]" />
                    <span className="font-display text-base font-bold text-[#ffefb8]">
                      第 {view.showdown.round} 轮摊牌亮底 · 底池 {view.showdown.potAwarded}₵
                    </span>
                    {view.showdown.wonByFold && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-[#cbd6d0]">
                        其余对手全弃牌，不战而胜
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => sendIntent({ type: "CONTINUE_SHOWDOWN" })}
                    className="px-5 py-2 rounded-full bg-gradient-to-r from-[#b8922b] to-[#d4af37] hover:brightness-110 text-[#14171a] text-xs font-bold shadow-[0_6px_18px_rgba(212,175,55,0.4)] cursor-pointer"
                  >
                    继续下一阶段 →
                  </button>
                </div>

                {view.config.holdemDlc && view.communityCards.length > 0 && (
                  <div className="rounded-xl bg-black/30 border border-[#d4af37]/25 px-3 py-2.5">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                      <span className="font-semibold text-[#f5df9c]">
                        摊牌公共牌 · {view.communityCards.length} 张
                      </span>
                      <span className="text-[#9eb0a8]">
                        {"每位玩家用 4底牌+3公共牌 7选5 定最佳牌型（天然至少用2张底牌）"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      {view.communityCards.map((card) => (
                        <PlayingCard
                          key={`showdown-board-${card.instanceId}`}
                          rank={card.rank}
                          suit={card.suit}
                          kind={card.kind}
                          size="sm"
                        />
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {view.showdown.entries.map((entry) => (
                    <div
                      key={entry.playerId}
                      className={[
                        "rounded-xl p-3 border flex flex-col gap-2",
                        entry.isWinner
                          ? "bg-[#3a2d0c]/60 border-[#ffe27a] shadow-[0_0_20px_rgba(212,175,55,0.28)]"
                          : "bg-black/25 border-white/10",
                      ].join(" ")}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#f7f3e9] flex items-center gap-1.5">
                          {entry.isWinner && <Crown className="w-3.5 h-3.5 text-[#ffe27a]" />}
                          {entry.displayName}
                          {entry.playerId === view.self.playerId && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#d4af37]/25 text-[#ffe27a]">
                              你
                            </span>
                          )}
                        </span>
                        <span
                          className={[
                            "px-2.5 py-0.5 rounded-full text-[11px] font-bold border",
                            entry.isWinner
                              ? "bg-[#d4af37] text-[#14171a] border-[#ffe27a]"
                              : "bg-white/10 text-[#d4dfda] border-white/15",
                          ].join(" ")}
                        >
                          {toChineseHandCategory(entry.handCategoryName)}
                        </span>
                      </div>
                      {view.config.holdemDlc && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5 text-center text-[10px] leading-relaxed text-[#9eb0a8]">
                          <span className="rounded bg-[#d4af37]/15 px-1.5 py-0.5 text-[#f5df9c]">
                            底牌 {entry.revealedHand.length} 张
                          </span>
                          <span>
                            + 公共牌 {view.communityCards.length} 张 → 合计{" "}
                            {entry.revealedHand.length + view.communityCards.length} 选
                            5（天然至少用2张底牌）
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-center -space-x-2">
                        {entry.revealedHand.map((card) => (
                          <PlayingCard
                            key={card.instanceId}
                            rank={card.rank}
                            suit={card.suit}
                            kind={card.kind}
                            size="sm"
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Dynamic Betting Pot & High-Visibility Broadcast Banner */}
            <div className="relative z-10 w-full flex flex-col items-center gap-2.5">
              {eventFeed[eventFeed.length - 1] && (
                <div
                  key={eventFeed[eventFeed.length - 1]?.id}
                  className="animate-action-pop px-4 py-1.5 rounded-full bg-[#1a1d22]/90 border border-[#e6c667]/60 text-xs font-semibold text-[#ffefb8] shadow-[0_6px_20px_rgba(0,0,0,0.4)] flex items-center gap-2"
                >
                  <span className="w-2 h-2 rounded-full bg-[#e6c667] animate-pulse" />
                  {eventFeed[eventFeed.length - 1]?.text}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-4">
                <div className="relative flex items-center gap-2">
                  <div
                    key={potPulseKey}
                    className={potPulseKey > 0 ? "animate-pot-pop rounded-full" : ""}
                  >
                    <ChipStack amount={view.pot} label="动态底池" />
                  </div>
                  {potDelta && (
                    <span
                      key={potDelta.id}
                      className="animate-float-delta pointer-events-none font-mono-num text-sm font-extrabold text-[#ffe27a] drop-shadow-[0_2px_6px_rgba(0,0,0,0.8)]"
                    >
                      +{potDelta.amount}₵
                    </span>
                  )}
                </div>

                <div className="px-3.5 py-1.5 rounded-full bg-[#1a1d22]/80 border border-[#d4af37]/40 text-xs text-[#dfd8c8] flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#d4af37]" />
                  盲注{" "}
                  <span className="font-mono-num font-bold text-[#e6c667]">
                    {view.currentBlind} ₵
                  </span>
                  <span className="text-white/25">|</span>
                  最高注{" "}
                  <span className="font-mono-num font-bold text-[#f7f3e9]">
                    {view.highestBet} ₵
                  </span>
                </div>

                {isMyTurn && view.phase !== "SHOWDOWN" && (
                  <span className="px-3.5 py-1.5 rounded-full bg-[#d4af37] text-[#14171a] text-xs font-bold shadow-[0_0_20px_rgba(212,175,55,0.45)]">
                    轮到你行动 · {PHASE_LABELS[view.phase]}
                  </span>
                )}
              </div>
            </div>

            {/* Equipped Jokers */}
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-xs uppercase tracking-[0.16em] text-[#b4c2bc] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#e6c667]" />
                  你的已装备小丑 ({view.self.jokers.length})
                </span>
                <button
                  type="button"
                  onClick={() => setDeckOpen(true)}
                  className="text-[11px] text-[#a7ccc0] hover:text-[#ffe27a] underline underline-offset-4 cursor-pointer"
                >
                  牌库 {view.self.deckCount} · 弃牌堆 {view.self.discardCount} · 已烧{" "}
                  {view.self.burnedCards.length}（点击查看）
                </button>
              </div>
              {view.self.jokers.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-3.5">
                  {view.self.jokers.map((j) => (
                    <JokerCard
                      key={j.instanceId}
                      defId={j.defId}
                      name={j.name}
                      trigger={j.trigger}
                      effectText={j.effectText}
                      cost={j.cost}
                      triggered={
                        lastTriggeredJokerId === j.instanceId || lastTriggeredJokerId === j.defId
                      }
                      triggerBadge={
                        activeTriggerBadges[j.instanceId] ?? activeTriggerBadges[j.defId]
                      }
                    />
                  ))}
                </div>
              ) : (
                <div className="py-2 text-center text-[11px] text-[#8fa39b] rounded-xl border border-dashed border-white/10 bg-black/15">
                  尚未装备小丑牌 · 后续在地下牌市可购入规则改写小丑
                </div>
              )}
            </div>

            {lastError && (
              <div className="relative z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#b83b3b]/25 border border-[#e67373]/45 text-xs text-[#ffd2d2]">
                <AlertCircle className="w-3.5 h-3.5" />
                {lastError}
              </div>
            )}
          </section>

          {/* Bottom Player Station */}
          <section className="flex flex-col lg:flex-row items-center justify-between gap-5 pb-2">
            <div className="flex-1 flex flex-col items-center">
              <div className="w-full max-w-2xl mb-2.5">
                <HandAdvisorBar
                  advice={view.self.handAdvice}
                  phase={view.phase}
                  folded={view.self.folded}
                  onHighlightCardId={setAdvisorHighlightCardId}
                />
              </div>
              {/* Live Best Hand Category Pill */}
              {view.self.currentHandCategoryName && (
                <div className="mb-1.5 inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-black/40 border border-[#d4af37]/40 text-xs">
                  <span className="text-[#9eb0a8]">当前手牌牌型</span>
                  <span className="font-display font-bold text-[#ffe27a]">
                    {toChineseHandCategory(view.self.currentHandCategoryName)}
                  </span>
                </div>
              )}

              <div className="flex items-end justify-center -space-x-2 pt-4 pb-1">
                {orderedHand.map((card, idx) => {
                  const mid = (orderedHand.length - 1) / 2;
                  const angle = (idx - mid) * 3;
                  const isAdvisorTarget =
                    view.phase === "BURN" &&
                    (card.instanceId === view.self.handAdvice?.discardSuggestion?.cardInstanceId ||
                      card.instanceId === advisorHighlightCardId);
                  return (
                    <div
                      key={card.instanceId}
                      draggable
                      onDragStart={() => setDragCardId(card.instanceId)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragCardId) {
                          swapHandCards(dragCardId, card.instanceId);
                          setDragCardId(null);
                        }
                      }}
                      onDragEnd={() => setDragCardId(null)}
                      style={{ transform: `rotate(${angle}deg)` }}
                      className="relative transition-transform duration-200"
                    >
                      {isAdvisorTarget && (
                        <>
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -inset-1 z-30 rounded-xl border-2 border-dashed border-[#ffe27a]/85 shadow-[0_0_16px_rgba(255,214,94,0.32)]"
                          />
                          <span className="pointer-events-none absolute -top-4 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#ffe27a]/80 bg-gradient-to-r from-[#a8791b] via-[#ffd75e] to-[#a8791b] px-1.5 py-0.5 text-[9px] font-extrabold leading-none text-[#17130a] shadow-[0_3px_10px_rgba(0,0,0,0.45)]">
                            AI建议弃/烧
                          </span>
                        </>
                      )}
                      <PlayingCard
                        rank={card.rank}
                        suit={card.suit}
                        kind={card.kind}
                        title={card.title}
                        effectText={card.effectText}
                        cost={card.cost}
                        selected={selectedCardId === card.instanceId}
                        triggerBadge={activeTriggerBadges[card.instanceId]}
                        onClick={() =>
                          setSelectedCardId((cur) =>
                            cur === card.instanceId ? null : card.instanceId,
                          )
                        }
                      />
                    </div>
                  );
                })}
              </div>

              {/* Hand Reorder & Auto-Sort Toolbar */}
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#9eb0a8]">
                <span>支持直接拖拽手牌换位</span>
                {selectedCard && (
                  <>
                    <button
                      type="button"
                      onClick={() => moveSelectedCard(-1)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/8 hover:bg-white/15 border border-white/15 text-[#e4ece8] cursor-pointer"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      左移
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSelectedCard(1)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/8 hover:bg-white/15 border border-white/15 text-[#e4ece8] cursor-pointer"
                    >
                      右移
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </>
                )}
                {handOrder.length > 0 && (
                  <button
                    type="button"
                    onClick={resetHandSort}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#d4af37]/15 hover:bg-[#d4af37]/25 border border-[#d4af37]/40 text-[#f5df9c] cursor-pointer"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    恢复点数排序
                  </button>
                )}
              </div>
            </div>

            {/* Action Console */}
            <div className="w-full lg:w-[350px] rounded-2xl bg-[#071d18]/90 border border-[#d4af37]/30 p-4 shadow-2xl flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#9eb0a8]">
                    {view.self.displayName} {view.self.hasLoan ? "· 已借贷" : ""}
                    {isSelfAllIn ? " · 全下" : ""}
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-[#e6c667]">
                    {view.self.chips} ₵
                  </div>
                </div>
                <div className="flex items-center -space-x-2">
                  <PokerChip value={10} size="md" />
                  <PokerChip value={1} size="md" />
                </div>
              </div>

              {view.phase === "BURN" && (
                <div className="flex flex-col gap-2">
                  {isMyTurn && !selectedCard && (
                    <div className="text-[11px] text-[#ffe27a] text-center">
                      👆 请先点击左侧一张手牌再操作
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!isMyTurn || !selectedCard}
                      title={
                        view.config.holdemDlc
                          ? "抽5留4：永久删除选中底牌（触发烧牌小丑），保留 4 张底牌进入 7 选 5"
                          : "永久删除选中手牌并补抽 1 张新牌"
                      }
                      onClick={() => {
                        if (selectedCard) {
                          sendIntent({
                            type: "BURN_CARD",
                            cardInstanceId: selectedCard.instanceId,
                          });
                          setSelectedCardId(null);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[#7b3118] hover:bg-[#993f20] disabled:opacity-35 border border-[#eb9a52]/45 text-xs font-semibold text-[#ffd8b5] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      {view.config.holdemDlc ? "永久烧毁 (留4张)" : "烧毁选中牌"}
                    </button>
                    {view.config.holdemDlc ? (
                      <button
                        type="button"
                        disabled={!isMyTurn || !selectedCard}
                        title="抽5留4：不永久销毁，将选中底牌放入弃牌堆（洗牌后还能抽到），保留 4 张底牌进入 7 选 5"
                        onClick={() => {
                          if (selectedCard) {
                            sendIntent({
                              type: "DISCARD_CARD",
                              cardInstanceId: selectedCard.instanceId,
                            });
                            setSelectedCardId(null);
                          }
                        }}
                        className="py-2.5 px-3 rounded-xl bg-[#25443a] hover:bg-[#2f574b] disabled:opacity-35 border border-[#57c7aa]/40 text-xs font-medium text-[#d8f7ee] cursor-pointer disabled:cursor-not-allowed"
                      >
                        普通弃置 (留4张)
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!isMyTurn}
                        onClick={() => sendIntent({ type: "SKIP_BURN" })}
                        className="py-2.5 px-3 rounded-xl bg-white/8 hover:bg-white/15 disabled:opacity-35 border border-white/15 text-xs font-medium text-[#e3e9e5] cursor-pointer disabled:cursor-not-allowed"
                      >
                        跳过烧牌
                      </button>
                    )}
                  </div>
                </div>
              )}

              {view.phase === "BETTING" && (
                <>
                  {(isZeroChips || isAllInCall) && (
                    <div className="rounded-xl bg-[#d4af37]/12 border border-[#d4af37]/40 px-3 py-2 text-[11px] text-[#ffefb8] leading-relaxed">
                      {isZeroChips
                        ? "💡 当前筹码为 0：你不会被淘汰，仍可免费留场摊牌；"
                        : `💡 筹码不足全额跟注（差 ${callDiff}₵）：点击左侧按钮将自动「全下（All-In）」投入剩余 ${view.self.chips}₵ 留场摊牌；`}
                      {!view.self.hasLoan && "也可先点「借贷 +15₵」救急！"}
                    </div>
                  )}

                  {maxRaiseIncrement >= 1 ? (
                    <div className="rounded-xl bg-black/30 border border-white/5 px-3 py-2">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-[#b6c2bd]">
                          加注增量{" "}
                          <span className="font-mono-num text-[#ffe27a]">
                            +{effectiveRaiseInc}₵
                          </span>
                        </span>
                        <span className="font-mono-num text-[11px] text-[#dce4e0]">
                          升至 {raiseTargetTotal}₵（实付 {raiseActualPay}₵）
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={maxRaiseIncrement}
                        value={effectiveRaiseInc}
                        onChange={(e) => setRaiseIncrement(Number(e.target.value))}
                        className="w-full accent-[#d4af37] cursor-pointer"
                      />
                    </div>
                  ) : (
                    <div className="rounded-xl bg-black/25 border border-white/5 px-3 py-1.5 text-[11px] text-[#9eb0a8] text-center">
                      当前筹码不足以继续加注（可选择{isAllInCall ? "全下跟注" : "跟注"}、弃牌
                      {!view.self.hasLoan ? "或借贷" : ""}）
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!isMyTurn}
                      title={
                        isAllInCall
                          ? `全下（All-In）：投入剩余全部 ${view.self.chips}₵ 留在底池参与摊牌`
                          : isZeroChips
                            ? "0 筹码免费留场参与摊牌"
                            : "补足当前最高注并留在牌局中"
                      }
                      onClick={() => sendIntent({ type: "CALL" })}
                      className={[
                        "py-2.5 px-3 rounded-xl disabled:opacity-35 border text-xs font-semibold cursor-pointer disabled:cursor-not-allowed",
                        isAllInCall
                          ? "bg-[#8c3a1f] hover:bg-[#a84625] border-[#ffb87a]/55 text-[#fff0db]"
                          : "bg-[#184c3e] hover:bg-[#1f604e] border-[#57c7aa]/35 text-[#f7f3e9]",
                      ].join(" ")}
                    >
                      {callDiff === 0
                        ? "过牌 / 0₵ 跟注"
                        : isZeroChips
                          ? "免费留场 (0₵)"
                          : isAllInCall
                            ? `全下跟注 (${view.self.chips}₵)`
                            : `跟注 ${callDiff}₵`}
                    </button>
                    <button
                      type="button"
                      disabled={!isMyTurn || maxRaiseIncrement < 1}
                      onClick={() => sendIntent({ type: "RAISE", amount: effectiveRaiseInc })}
                      className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#b8922b] to-[#d4af37] hover:brightness-110 disabled:opacity-35 text-xs font-bold text-[#14171a] cursor-pointer disabled:cursor-not-allowed"
                    >
                      {maxRaiseIncrement >= 1 ? `加注 +${effectiveRaiseInc}₵` : "筹码不足加注"}
                    </button>
                    <button
                      type="button"
                      disabled={!isMyTurn}
                      title="弃牌：退出本轮底池争夺，免费盲抽 1 张市场牌进弃牌堆，本轮不能进商店"
                      onClick={() => sendIntent({ type: "FOLD" })}
                      className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-35 border border-white/15 text-xs text-[#c8d2cd] cursor-pointer disabled:cursor-not-allowed"
                    >
                      弃牌 (盲抽市场牌)
                    </button>
                    <button
                      type="button"
                      disabled={!isMyTurn || view.self.hasLoan}
                      title="每局限借 1 次：立刻 +15₵，第 12 轮终局结算时扣还 20₵"
                      onClick={() => sendIntent({ type: "TAKE_LOAN" })}
                      className="inline-flex items-center justify-center gap-1 py-2 px-3 rounded-xl bg-[#4f2f66]/55 hover:bg-[#663e82]/65 disabled:opacity-35 border border-[#b895db]/40 text-xs text-[#e9d8fc] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <HandCoins className="w-3.5 h-3.5" />
                      借贷 +15₵(还20)
                    </button>
                  </div>
                </>
              )}

              {view.phase === "SHOWDOWN" && (
                <div className="py-2 text-center text-xs text-[#ffefb8]">
                  🏆 请在上方摊牌区查看各方牌型，点击「继续下一阶段 →」推进
                </div>
              )}

              {view.phase === "MARKET" && isMyTurn && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMarketMinimized(false)}
                    className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#b8922b] to-[#d4af37] hover:brightness-110 text-xs font-bold text-[#14171a] cursor-pointer"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    返回地下牌市
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMarketMinimized(false);
                      sendIntent({ type: "SKIP_BUY" });
                    }}
                    className="py-2.5 px-3 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs text-[#e3e9e5] cursor-pointer"
                  >
                    跳过购牌
                  </button>
                </div>
              )}

              {view.phase === "MARKET" && !isMyTurn && (
                <div className="py-3 text-center text-xs text-[#9eb0a8]">
                  正在等待符合条件的玩家逛地下牌市...
                </div>
              )}
            </div>
          </section>
        </main>

        {/* Right Sidebar: Velvet Chronological Battle Log (Top-to-Bottom, Auto-Scroll) */}
        <aside className="w-full xl:w-[290px] shrink-0 rounded-2xl bg-[#071d18]/85 border border-[#d4af37]/25 shadow-xl flex flex-col overflow-hidden max-h-[260px] xl:max-h-[calc(100vh-92px)]">
          <div className="px-4 py-3 border-b border-[#d4af37]/20 bg-black/25 flex items-center justify-between">
            <span className="font-display text-sm font-bold text-[#f7f3e9]">牌局战报</span>
            <span className="font-mono-num text-[11px] text-[#9eb0a8]">{eventFeed.length} 条</span>
          </div>
          <div
            ref={logContainerRef}
            className="velvet-scroll flex-1 overflow-y-auto p-3 space-y-1.5"
          >
            {eventFeed.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#8fa39b]">等待牌局动态...</div>
            ) : (
              eventFeed.map((item, idx) => {
                const isLatest = idx === eventFeed.length - 1;
                return (
                  <div
                    key={item.id}
                    className={[
                      "flex items-start gap-2 text-xs px-2.5 py-2 rounded-xl border transition-all",
                      isLatest
                        ? "bg-[#d4af37]/15 border-[#d4af37]/45 text-[#ffefb8] font-medium"
                        : "bg-black/20 border-white/5 text-[#b3c4bc]",
                    ].join(" ")}
                  >
                    <span className="shrink-0 leading-snug">{eventIcon(item.event)}</span>
                    <span className="leading-snug break-words">{item.text}</span>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {/* Market Modal: buyable when it's your MARKET turn (unless minimized to view table), or read-only peek anytime */}
      {((view.phase === "MARKET" && isMyTurn && !marketMinimized) || marketPeekOpen) && (
        <div
          aria-label="地下牌市"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-4xl rounded-3xl bg-gradient-to-b from-[#102e26] to-[#081b16] border border-[#d4af37]/50 p-6 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <ShoppingBag className="w-5 h-5 text-[#e6c667]" />
                <div>
                  <h3 className="font-display text-xl font-bold text-[#f7f3e9]">
                    {isMarketShopping
                      ? `地下牌市 · 选择 1 张补强（当前筹码 ${view.self.chips}₵）`
                      : `地下牌市预览（当前货架 · 你的筹码 ${view.self.chips}₵）`}
                  </h3>
                  <p className="text-xs text-[#9eb0a8]">{marketSubtitle}</p>
                </div>
              </div>
              {isMarketShopping ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMarketPeekOpen(false);
                      setMarketMinimized(true);
                    }}
                    className="px-3.5 py-2 rounded-full border border-[#d4af37]/45 bg-[#d4af37]/10 text-xs font-medium text-[#f5df9c] hover:bg-[#d4af37]/20 cursor-pointer"
                  >
                    收起看桌面
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMarketPeekOpen(false);
                      setMarketMinimized(false);
                      sendIntent({ type: "SKIP_BUY" });
                    }}
                    className="px-4 py-2 rounded-full border border-white/20 text-xs text-[#d6deda] hover:bg-white/10 cursor-pointer"
                  >
                    跳过本次购牌
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setMarketPeekOpen(false)}
                  aria-label="关闭牌市预览"
                  className="p-2 rounded-full text-[#d6deda] hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className="py-5 space-y-5">
              <div>
                <div className="text-xs text-[#b6c2bd] mb-3">超自然市场牌</div>
                <div className="flex flex-wrap justify-center gap-4">
                  {view.marketCards.map((card) => {
                    const baseCost = Math.max(0, Math.trunc(card.cost ?? 0));
                    const effectiveCost = isMarketShopping
                      ? getEffectiveMarketCost(
                          baseCost,
                          view.self.marketSubsidy,
                          wildMarketDiscount,
                          marketCheckout.buyDiscount,
                        )
                      : baseCost;
                    const affordable = effectiveCost <= affordableChips;
                    const canBuy = isMarketShopping && affordable;
                    return (
                      <div key={card.instanceId} className="relative flex flex-col items-center">
                        <div className={!affordable && isMarketShopping ? "opacity-45" : ""}>
                          <PlayingCard
                            rank={card.rank}
                            suit={card.suit}
                            kind={card.kind}
                            title={card.title}
                            effectText={card.effectText}
                            cost={effectiveCost}
                            onClick={
                              canBuy
                                ? () => {
                                    setMarketPeekOpen(false);
                                    setMarketMinimized(false);
                                    sendIntent({
                                      type: "BUY_CARD",
                                      targetId: card.instanceId,
                                      targetType: "market_card",
                                    });
                                  }
                                : undefined
                            }
                          />
                        </div>
                        {showMarketPriceNote && (
                          <span className="mt-1 max-w-[160px] text-center text-[10px] leading-tight text-[#7ae6c8]">
                            {view.self.marketSubsidy > 0 ? "补贴价" : "实付"} {effectiveCost}₵
                            {marketDiscountTag} · 原价 {baseCost}₵
                          </span>
                        )}
                        {!affordable && isMarketShopping && (
                          <span className="mt-0.5 text-[10px] text-[#e69a9a]">筹码不足</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs text-[#b6c2bd] mb-3">规则改写小丑牌</div>
                <div className="flex flex-wrap justify-center gap-4">
                  {view.marketJokers.map((joker) => {
                    const baseCost = Math.max(0, Math.trunc(joker.cost));
                    const effectiveCost = isMarketShopping
                      ? getEffectiveMarketCost(
                          baseCost,
                          view.self.marketSubsidy,
                          wildMarketDiscount,
                          marketCheckout.buyDiscount,
                        )
                      : baseCost;
                    const affordable = effectiveCost <= affordableChips;
                    const canBuy = isMarketShopping && affordable;
                    return (
                      <div key={joker.instanceId} className="relative flex flex-col items-center">
                        <div className={!affordable && isMarketShopping ? "opacity-45" : ""}>
                          <JokerCard
                            defId={joker.defId}
                            name={joker.name}
                            trigger={joker.trigger}
                            effectText={joker.effectText}
                            cost={effectiveCost}
                            onClick={
                              canBuy
                                ? () => {
                                    setMarketPeekOpen(false);
                                    setMarketMinimized(false);
                                    sendIntent({
                                      type: "BUY_CARD",
                                      targetId: joker.instanceId,
                                      targetType: "joker",
                                    });
                                  }
                                : undefined
                            }
                          />
                        </div>
                        {showMarketPriceNote && (
                          <span className="mt-1 max-w-[160px] text-center text-[10px] leading-tight text-[#7ae6c8]">
                            {view.self.marketSubsidy > 0 ? "补贴价" : "实付"} {effectiveCost}₵
                            {marketDiscountTag} · 原价 {baseCost}₵
                          </span>
                        )}
                        {!affordable && isMarketShopping && (
                          <span className="mt-0.5 text-[10px] text-[#e69a9a]">筹码不足</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Game Over Standings Modal */}
      {view.phase === "GAME_OVER" && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-gradient-to-b from-[#12352b] to-[#081a15] border border-[#d4af37]/60 p-7 text-center shadow-2xl">
            <Trophy className="w-12 h-12 text-[#e6c667] mx-auto mb-3" />
            <h3 className="font-display text-2xl font-bold text-[#f7f3e9]">12 轮对局终局结算</h3>
            <div className="my-5 space-y-2.5 text-left">
              {[...allPlayers]
                .sort((a, b) => b.chips - a.chips)
                .map((p, idx) => (
                  <div
                    key={p.playerId}
                    className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-black/30 border border-white/10"
                  >
                    <span className="text-sm text-[#f7f3e9]">
                      #{idx + 1} {p.displayName}
                    </span>
                    <span className="font-mono-num font-bold text-[#e6c667]">{p.chips} ₵</span>
                  </div>
                ))}
            </div>
            <button
              type="button"
              onClick={disconnect}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#b8922b] to-[#d4af37] text-[#14171a] font-bold text-sm cursor-pointer"
            >
              返回俱乐部大厅
            </button>
          </div>
        </div>
      )}

      <DeckInspectorModal
        open={deckOpen}
        onClose={() => setDeckOpen(false)}
        drawPileSorted={view.self.drawPileSorted}
        discardPile={view.self.discardPile}
        burnedCards={view.self.burnedCards}
        hand={view.self.hand}
      />
      <HandRankModal open={handRankOpen} onClose={() => setHandRankOpen(false)} />
      <ManualModal open={manualOpen} onClose={() => setManualOpen(false)} />
    </div>
  );
}
