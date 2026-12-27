import { Flame, HandCoins, Layers, ShieldCheck, ShoppingBag, TrendingUp } from "lucide-react";
import { useState } from "react";

export type JokerTriggerType = "DEAL" | "RAISE" | "CALL" | "BURN" | "FOLD" | "BUY";

export interface JokerCardProps {
  defId?: string | undefined;
  name: string;
  trigger: JokerTriggerType;
  effectText: string;
  cost?: number;
  triggered?: boolean;
  triggerBadge?: string | undefined;
  onClick?: (() => void) | undefined;
}

const TRIGGER_META: Record<
  JokerTriggerType,
  { label: string; cn: string; color: string; bg: string; border: string; Icon: typeof Layers }
> = {
  DEAL: {
    label: "DEAL",
    cn: "发牌触发",
    color: "#57c7aa",
    bg: "rgba(46, 125, 107, 0.22)",
    border: "rgba(87, 199, 170, 0.45)",
    Icon: Layers,
  },
  RAISE: {
    label: "RAISE",
    cn: "加注触发",
    color: "#e67373",
    bg: "rgba(184, 59, 59, 0.24)",
    border: "rgba(230, 115, 115, 0.45)",
    Icon: TrendingUp,
  },
  CALL: {
    label: "CALL",
    cn: "跟注触发",
    color: "#6ea8dc",
    bg: "rgba(47, 93, 138, 0.24)",
    border: "rgba(110, 168, 220, 0.45)",
    Icon: ShieldCheck,
  },
  BURN: {
    label: "BURN",
    cn: "烧牌触发",
    color: "#eb9a52",
    bg: "rgba(196, 106, 36, 0.24)",
    border: "rgba(235, 154, 82, 0.45)",
    Icon: Flame,
  },
  FOLD: {
    label: "FOLD",
    cn: "弃牌触发",
    color: "#b895db",
    bg: "rgba(109, 76, 140, 0.24)",
    border: "rgba(184, 149, 219, 0.45)",
    Icon: HandCoins,
  },
  BUY: {
    label: "BUY",
    cn: "购牌触发",
    color: "#e6c667",
    bg: "rgba(166, 130, 39, 0.24)",
    border: "rgba(230, 198, 103, 0.5)",
    Icon: ShoppingBag,
  },
};

export function JokerCard({
  defId,
  name,
  trigger,
  effectText,
  cost,
  triggered = false,
  triggerBadge,
  onClick,
}: JokerCardProps) {
  const meta = TRIGGER_META[trigger];
  const Icon = meta.Icon;
  const [artState, setArtState] = useState<{
    defId: string;
    status: "loaded" | "failed";
  } | null>(null);
  const artDefId = defId ?? null;
  const artFailed = artState?.defId === artDefId && artState.status === "failed";
  const artLoaded = artState?.defId === artDefId && artState.status === "loaded";
  const artSrc = artDefId !== null && !artFailed ? `/art/jokers/${artDefId}.png` : null;

  return (
    <button
      type="button"
      tabIndex={onClick ? 0 : -1}
      onClick={onClick}
      title={`${name}（${meta.cn}）：${effectText}`}
      className={[
        "group relative w-[158px] min-h-[208px] rounded-xl text-left select-none transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e6c667] focus-visible:ring-offset-2 focus-visible:ring-offset-[#071e19]",
        "bg-gradient-to-b from-[#17211f] via-[#101817] to-[#0a100f]",
        "border border-[#d4af37]/50 shadow-[0_14px_28px_rgba(0,0,0,0.58)]",
        "hover:-translate-y-2 hover:border-[#e6c667]",
        triggered || triggerBadge ? "animate-balatro-pop border-[#ffe27a] z-30" : "",
        onClick ? "cursor-pointer" : "cursor-default",
      ].join(" ")}
    >
      {triggerBadge && (
        <span className="animate-balatro-badge pointer-events-none absolute -top-4 left-1/2 z-40 whitespace-nowrap px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2e7d6b] to-[#57c7aa] text-[#061814] font-mono-num text-xs font-extrabold shadow-[0_6px_18px_rgba(87,199,170,0.65)] border border-white/60">
          {triggerBadge}
        </span>
      )}
      {/* Optional custom illustration background (drop PNG in public/art/jokers/<defId>.png) */}
      {artSrc && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[11px]">
          <img
            src={artSrc}
            alt=""
            onLoad={() => {
              if (artDefId !== null) setArtState({ defId: artDefId, status: "loaded" });
            }}
            onError={() => {
              if (artDefId !== null) setArtState({ defId: artDefId, status: "failed" });
            }}
            className={[
              "pointer-events-none absolute inset-0 w-full h-full object-cover transition-opacity duration-300",
              artLoaded ? "opacity-90 group-hover:scale-105 transition-transform" : "opacity-0",
            ].join(" ")}
          />
          {artLoaded && (
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/75 via-black/25 to-black/90" />
          )}
        </div>
      )}

      {/* Inner brass frame */}
      <div className="pointer-events-none absolute inset-[5px] rounded-[8px] border border-[#d4af37]/30 z-10" />

      <div className="relative z-10 h-full flex flex-col justify-between p-3">
        {/* Top Trigger Ribbon (Pure Chinese) */}
        <div className="flex items-center justify-between gap-1">
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold tracking-wide border backdrop-blur-sm"
            style={{
              color: meta.color,
              backgroundColor: meta.bg,
              borderColor: meta.border,
            }}
          >
            <Icon className="w-2.5 h-2.5" />
            {meta.cn}
          </span>
          {typeof cost === "number" && (
            <span className="font-mono-num text-[11px] font-bold text-[#e6c667] drop-shadow">
              {cost}₵
            </span>
          )}
        </div>

        {/* Center Medallion & Name (Medallion hides when custom art is loaded so art shines!) */}
        <div className="flex flex-col items-center text-center my-1">
          {!artLoaded && (
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center border mb-1.5 transition-transform duration-300 group-hover:scale-105"
              style={{
                backgroundColor: meta.bg,
                borderColor: meta.border,
                color: meta.color,
              }}
            >
              <Icon className="w-4 h-4" />
            </div>
          )}
          <div className="font-display font-bold text-[12.5px] text-[#f7f3e9] leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
            {name}
          </div>
        </div>

        {/* Effect Text (Full, never truncated) */}
        <div className="rounded-lg bg-black/60 backdrop-blur-sm border border-white/10 px-2 py-1.5 text-[10.5px] leading-[1.38] text-[#efe9db] text-center break-words">
          {effectText}
        </div>
      </div>
    </button>
  );
}
