import type { CardInstance } from "@decko/shared";
import { Flame, Layers, RotateCcw, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PlayingCard } from "../design-system/PlayingCard";

export interface DeckInspectorModalProps {
  open: boolean;
  onClose: () => void;
  drawPileSorted: CardInstance[];
  discardPile: CardInstance[];
  burnedCards: CardInstance[];
  hand: CardInstance[];
}

type InspectorTab = "draw" | "discard" | "burned";

export function DeckInspectorModal({
  open,
  onClose,
  drawPileSorted,
  discardPile,
  burnedCards,
  hand,
}: DeckInspectorModalProps) {
  const [tab, setTab] = useState<InspectorTab>("draw");

  useEffect(() => {
    if (!open) setTab("draw");
  }, [open]);

  if (!open) return null;

  const activeDeckTotal = drawPileSorted.length + discardPile.length + hand.length;
  const marketCount = [...drawPileSorted, ...discardPile, ...hand].filter(
    (c) => c.kind === "market",
  ).length;

  const activeList =
    tab === "draw" ? drawPileSorted : tab === "discard" ? discardPile : burnedCards;

  return (
    <div
      aria-label="我的个人牌库"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl max-h-[86vh] rounded-3xl bg-gradient-to-b from-[#102e26] to-[#071915] border border-[#d4af37]/50 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/10 bg-[#061814]/80">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-[#e6c667]" />
            <div>
              <h3 className="font-display text-lg font-bold text-[#f7f3e9]">我的个人牌库</h3>
              <p className="text-xs text-[#9eb0a8]">
                当前牌组共 <span className="font-mono-num text-[#f7f3e9]">{activeDeckTotal}</span>{" "}
                张（含 <span className="font-mono-num text-[#e6c667]">{marketCount}</span>{" "}
                张市场牌） · 已永久烧毁{" "}
                <span className="font-mono-num text-[#eb9a52]">{burnedCards.length}</span> 张
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭牌库查看器"
            className="p-2 rounded-full text-[#c8d2cd] hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 border-b border-white/5 bg-black/20">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab("draw")}
              aria-pressed={tab === "draw"}
              className={[
                "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer",
                tab === "draw"
                  ? "bg-[#d4af37] border-[#ffe27a] text-[#14171a] font-bold"
                  : "bg-black/25 border-white/10 text-[#c8d2cd] hover:bg-white/10",
              ].join(" ")}
            >
              <Layers className="w-3.5 h-3.5" />
              剩余牌库 ({drawPileSorted.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("discard")}
              aria-pressed={tab === "discard"}
              className={[
                "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer",
                tab === "discard"
                  ? "bg-[#d4af37] border-[#ffe27a] text-[#14171a] font-bold"
                  : "bg-black/25 border-white/10 text-[#c8d2cd] hover:bg-white/10",
              ].join(" ")}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              弃牌堆 ({discardPile.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("burned")}
              aria-pressed={tab === "burned"}
              className={[
                "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer",
                tab === "burned"
                  ? "bg-[#c46a24] border-[#ffb87a] text-white font-bold"
                  : "bg-black/25 border-white/10 text-[#c8d2cd] hover:bg-white/10",
              ].join(" ")}
            >
              <Flame className="w-3.5 h-3.5" />
              已永久烧毁 ({burnedCards.length})
            </button>
          </div>

          {tab === "draw" && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#a7bbb2]">
              <Sparkles className="w-3 h-3 text-[#e6c667]" />
              已按点数排序展示，绝不泄露下一张抽牌顺序
            </span>
          )}
        </div>

        {/* Cards Grid */}
        <div className="velvet-scroll flex-1 overflow-y-auto p-6">
          {activeList.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#8fa39b]">
              {tab === "draw"
                ? "剩余牌库已抽空，下次抽牌时将自动把弃牌堆洗回牌库"
                : tab === "discard"
                  ? "弃牌堆目前为空"
                  : "本局尚未烧毁任何卡牌"}
            </div>
          ) : (
            <div className="flex flex-wrap justify-center gap-4">
              {activeList.map((card) => (
                <div
                  key={card.instanceId}
                  className={tab === "burned" ? "opacity-75 grayscale-[35%]" : ""}
                >
                  <PlayingCard
                    rank={card.rank}
                    suit={card.suit}
                    kind={card.kind}
                    title={card.title}
                    effectText={card.effectText}
                    cost={card.cost}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
