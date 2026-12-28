import type { HandAdvice, RoundPhase } from "@decko/shared";
import { ChevronDown, ChevronUp, Flame, Lightbulb, Sparkles } from "lucide-react";
import { useId, useState } from "react";

export interface HandAdvisorBarProps {
  advice?: HandAdvice | null | undefined;
  phase: RoundPhase;
  folded?: boolean | undefined;
  onHighlightCardId?: ((cardId: string | null) => void) | undefined;
}

const TIER_BADGE_CLASS: Record<HandAdvice["strengthTier"], string> = {
  weak: "border-[#d0c9b8]/55 bg-[#d0c9b8]/12 text-[#ece6d6]",
  medium: "border-[#e6b45a]/65 bg-[#c98a2b]/25 text-[#ffd894]",
  strong: "border-[#57c7aa]/70 bg-[#1f7a5c]/40 text-[#b9ffe8]",
  monster:
    "border-[#ffe27a] bg-gradient-to-r from-[#b8860b]/70 via-[#ffd75e]/35 to-[#b8860b]/70 text-[#fff6c9] shadow-[0_0_16px_rgba(255,213,94,0.45)]",
};

export function HandAdvisorBar({
  advice,
  phase,
  folded = false,
  onHighlightCardId,
}: HandAdvisorBarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();

  if (!advice || folded) return null;

  const discardSuggestion = phase === "BURN" ? advice.discardSuggestion : null;

  return (
    <div className="relative w-full rounded-2xl border border-[#d4af37]/45 bg-[#061814]/80 px-3.5 py-2.5 text-[#f7f3e9] shadow-[0_10px_28px_rgba(0,0,0,0.32),inset_0_0_24px_rgba(212,175,55,0.05)] backdrop-blur-md">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-[#f5df9c]/80 to-transparent"
      />
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold tracking-wide text-[#f5df9c]">
            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-[#d4af37]/55 bg-[#d4af37]/15">
              <Sparkles className="h-3 w-3 text-[#ffe27a]" />
            </span>
            AI 牌型助手
          </span>
          <span
            title="当前最佳牌型"
            className={[
              "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-bold leading-tight",
              TIER_BADGE_CLASS[advice.strengthTier],
            ].join(" ")}
          >
            {advice.currentCategoryName}
          </span>
          <span className="min-w-0 flex-1 text-[10.5px] leading-snug text-[#a9bfb6]">
            {advice.contextLabel}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((cur) => !cur)}
          aria-expanded={!collapsed}
          aria-controls={contentId}
          aria-label={collapsed ? "展开 AI 牌型助手" : "折叠 AI 牌型助手"}
          title={collapsed ? "展开" : "折叠"}
          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#d4af37]/40 bg-black/30 text-[#f5df9c] transition-colors hover:border-[#ffe27a]/75 hover:bg-[#d4af37]/15"
        >
          {collapsed ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {!collapsed && (
        <div id={contentId} className="mt-2 flex flex-col gap-2">
          {advice.draws.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {advice.draws.map((draw, index) => (
                <span
                  key={`${draw.targetCategoryName}-${index}`}
                  title={`补牌 ${draw.outs} 张`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#57c7aa]/35 bg-[#12372f]/75 px-2 py-0.5 text-[10.5px] leading-relaxed text-[#cdeee4]"
                >
                  <span className="h-1 w-1 shrink-0 rounded-full bg-[#e6c667]" />
                  <span className="break-words">
                    {`可赌 ${draw.targetCategoryName} · ${draw.probabilityPct}% · ${draw.neededSummary}`}
                  </span>
                </span>
              ))}
            </div>
          )}

          {discardSuggestion && (
            <div
              role="note"
              onMouseEnter={() => onHighlightCardId?.(discardSuggestion.cardInstanceId)}
              onMouseLeave={() => onHighlightCardId?.(null)}
              onFocus={() => onHighlightCardId?.(discardSuggestion.cardInstanceId)}
              onBlur={() => onHighlightCardId?.(null)}
              className="flex cursor-help items-start gap-1.5 rounded-xl border border-[#d4af37]/45 bg-[#3a2a08]/55 px-2.5 py-1.5 text-[11px] leading-relaxed text-[#ffe7ac] outline-none transition-colors hover:border-[#ffe27a]/80 focus-visible:border-[#ffe27a] focus-visible:ring-1 focus-visible:ring-[#ffe27a]/60"
            >
              <Flame className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#ffb86b]" />
              <span>
                {`建议弃/烧：${discardSuggestion.cardLabel} → 保留 ${discardSuggestion.resultingCategoryName}（${discardSuggestion.reason}）`}
              </span>
            </div>
          )}

          <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#dfe8e3]">
            <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-[#e6c667]" />
            <span>
              <span className="font-semibold text-[#f5df9c]">策略：</span>
              {advice.tacticalTip}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
