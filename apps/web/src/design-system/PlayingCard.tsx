import { Sparkles } from "lucide-react";
import { type CardSuit, SuitIcon, formatRank, isRedSuit } from "./SuitIcon";

export interface PlayingCardProps {
  rank: number;
  suit: CardSuit;
  kind?: "starting" | "market" | "wildcard";
  title?: string | undefined;
  effectText?: string | undefined;
  cost?: number | undefined;
  faceDown?: boolean;
  selected?: boolean;
  burning?: boolean;
  triggerBadge?: string | undefined;
  size?: "sm" | "md" | "lg";
  onClick?: (() => void) | undefined;
}

const SIZE_CLASSES = {
  sm: "w-[74px] h-[104px] rounded-lg",
  md: "w-[138px] h-[196px] rounded-xl",
  lg: "w-[162px] h-[228px] rounded-xl",
} as const;

export function PlayingCard({
  rank,
  suit,
  kind = "starting",
  title,
  effectText,
  cost,
  faceDown = false,
  selected = false,
  burning = false,
  triggerBadge,
  size = "md",
  onClick,
}: PlayingCardProps) {
  const red = isRedSuit(suit);
  const rankLabel = suit === "wild" ? "百" : formatRank(rank);
  const needsSixNineMark = rank === 6 || rank === 9;
  const suitColor = suit === "wild" ? "text-[#a68227]" : red ? "text-[#c83e37]" : "text-[#1a1d22]";
  const isMarket = kind === "market";
  const isCompact = size === "sm";
  const isDenseMarketText = isMarket && !isCompact && (effectText?.length ?? 0) > 44;
  const tooltip = faceDown
    ? undefined
    : title && effectText
      ? `${title}：${effectText}`
      : (title ?? effectText);

  return (
    <button
      type="button"
      tabIndex={onClick ? 0 : -1}
      onClick={onClick}
      aria-label={faceDown ? "暗牌" : `${rankLabel}${suit}${title ? ` ${title}` : ""}`}
      title={tooltip}
      className={[
        "group relative text-left select-none perspective-1000 transition-transform duration-300 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e6c667] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b2e26]",
        SIZE_CLASSES[size],
        selected ? "-translate-y-4 z-20" : "hover:-translate-y-2.5",
        burning ? "animate-burn" : "",
        triggerBadge ? "animate-balatro-pop z-30" : "",
        onClick ? "cursor-pointer" : "cursor-default",
      ].join(" ")}
    >
      {triggerBadge && (
        <span className="animate-balatro-badge pointer-events-none absolute -top-4 left-1/2 z-40 whitespace-nowrap px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#d4af37] to-[#ffe27a] text-[#14171a] font-mono-num text-xs font-extrabold shadow-[0_6px_18px_rgba(212,175,55,0.65)] border border-white/60">
          {triggerBadge}
        </span>
      )}
      <div
        className={[
          "relative w-full h-full preserve-3d transition-transform duration-500 ease-out",
          faceDown ? "rotate-y-180" : "",
        ].join(" ")}
      >
        {/* FRONT FACE (hidden from a11y/DOM when faceDown) */}
        <div
          aria-hidden={faceDown}
          className={[
            "absolute inset-0 backface-hidden card-ivory overflow-hidden flex flex-col justify-between",
            SIZE_CLASSES[size],
            isMarket ? "ring-1 ring-[#d4af37]/80" : "ring-1 ring-[#d8cdb8]",
            selected ? "ring-2 ring-[#e6c667] shadow-[0_0_26px_rgba(212,175,55,0.45)]" : "",
          ].join(" ")}
        >
          {!faceDown && (
            <>
              {/* Subtle inner ornamental frame */}
              <div
                className={[
                  "pointer-events-none absolute inset-[5px] rounded-[8px] border",
                  isMarket ? "border-[#d4af37]/50" : "border-[#d9cfb9]/75",
                ].join(" ")}
              />

              {/* Top index + optional market cost */}
              <div className="relative z-10 flex items-start justify-between px-2.5 pt-2">
                <div className={`flex flex-col items-center leading-none ${suitColor}`}>
                  <span
                    className={[
                      "font-display font-bold tracking-tight",
                      isCompact ? "text-sm" : "text-xl",
                      needsSixNineMark ? "underline decoration-1 underline-offset-2" : "",
                    ].join(" ")}
                  >
                    {rankLabel}
                  </span>
                  <SuitIcon
                    suit={suit}
                    className={isCompact ? "w-2.5 h-2.5 mt-0.5" : "w-3.5 h-3.5 mt-0.5"}
                  />
                </div>

                {isMarket && !isCompact && (
                  <div className="flex items-center gap-1">
                    {typeof cost === "number" && (
                      <span className="font-mono-num text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-[#1a1d22] text-[#e6c667] border border-[#d4af37]/50 shadow-sm">
                        {cost}₵
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Center Emblem */}
              <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-2.5 py-0.5">
                {isMarket && !isCompact ? (
                  <div className="flex flex-col items-center text-center w-full">
                    <div className="w-7 h-7 rounded-full bg-gradient-to-b from-[#d4af37]/20 to-[#d4af37]/5 border border-[#d4af37]/45 flex items-center justify-center mb-1 shrink-0">
                      <SuitIcon suit={suit} className={`w-3.5 h-3.5 ${suitColor}`} />
                    </div>
                    {title && (
                      <div className="w-full break-words font-display font-bold text-[11.5px] text-[#1a1d22] leading-tight">
                        {title}
                      </div>
                    )}
                    {effectText && (
                      <p
                        className={`mt-1 w-full break-words text-[#433e35] ${
                          isDenseMarketText
                            ? "text-[9px] leading-[1.24]"
                            : "text-[10px] leading-[1.32]"
                        }`}
                      >
                        {effectText}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="relative flex items-center justify-center">
                    <SuitIcon
                      suit={suit}
                      className={[
                        suitColor,
                        isCompact
                          ? "w-6 h-6 opacity-90"
                          : "w-12 h-12 opacity-90 drop-shadow-[0_1px_1px_rgba(0,0,0,0.08)]",
                      ].join(" ")}
                    />
                  </div>
                )}
              </div>

              {/* Bottom index or compact market footer */}
              <div className="relative z-10 flex items-end justify-between px-2.5 pb-1.5">
                {isMarket && !isCompact ? (
                  <>
                    <span className="inline-flex items-center gap-1 text-[9.5px] tracking-wider font-semibold text-[#9a7b24]">
                      <Sparkles className="w-2.5 h-2.5" />
                      市场牌
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 text-[11px] font-bold ${suitColor}`}
                    >
                      {rankLabel}
                      <SuitIcon suit={suit} className="w-2.5 h-2.5" />
                    </span>
                  </>
                ) : (
                  <>
                    <span />
                    <div
                      className={`flex flex-col items-center leading-none rotate-180 ${suitColor}`}
                    >
                      <span
                        className={[
                          "font-display font-bold tracking-tight",
                          isCompact ? "text-sm" : "text-xl",
                          needsSixNineMark ? "underline decoration-1 underline-offset-2" : "",
                        ].join(" ")}
                      >
                        {rankLabel}
                      </span>
                      <SuitIcon
                        suit={suit}
                        className={isCompact ? "w-2.5 h-2.5 mt-0.5" : "w-3.5 h-3.5 mt-0.5"}
                      />
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {/* BACK FACE (Ornate Emerald & Gold Monogram) */}
        <div
          className={[
            "absolute inset-0 backface-hidden rotate-y-180 card-back-pattern overflow-hidden border-2 border-[#d4af37]/65 shadow-[0_12px_26px_rgba(0,0,0,0.55)] flex items-center justify-center",
            SIZE_CLASSES[size],
          ].join(" ")}
        >
          <div className="absolute inset-[5px] rounded-[7px] border border-[#d4af37]/35" />
          <div className="w-10 h-10 rounded-full border border-[#d4af37]/60 bg-[#0b2e26]/90 flex items-center justify-center">
            <span className="font-display font-bold text-[#e6c667] text-sm tracking-widest">D</span>
          </div>
        </div>
      </div>
    </button>
  );
}
