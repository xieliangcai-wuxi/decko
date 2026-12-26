export interface PokerChipProps {
  value: 1 | 10 | 50;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const CHIP_THEME = {
  1: {
    outer: "#23272f",
    spot: "#e8e1d1",
    inner: "#171a20",
    text: "#f7f3e9",
    ring: "#8d8677",
  },
  10: {
    outer: "#a82d2a",
    spot: "#f7f3e9",
    inner: "#7e1e1c",
    text: "#f7f3e9",
    ring: "#e6c667",
  },
  50: {
    outer: "#b38b22",
    spot: "#1c1f24",
    inner: "#8c6b17",
    text: "#fff8e1",
    ring: "#f7e097",
  },
} as const;

const SIZE_PX = {
  sm: 28,
  md: 40,
  lg: 54,
} as const;

export function PokerChip({ value, size = "md", className = "" }: PokerChipProps) {
  const theme = CHIP_THEME[value];
  const px = SIZE_PX[size];

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 64 64"
      role="img"
      className={`drop-shadow-[0_4px_8px_rgba(0,0,0,0.45)] shrink-0 ${className}`}
      aria-label={`${value} 筹码`}
    >
      <circle cx="32" cy="32" r="30" fill={theme.outer} stroke="#0a0c0e" strokeWidth="1.5" />
      {/* 6 clay edge spots */}
      {[0, 60, 120, 180, 240, 300].map((deg) => (
        <rect
          key={deg}
          x="29"
          y="2.5"
          width="6"
          height="7"
          rx="1.5"
          fill={theme.spot}
          transform={`rotate(${deg} 32 32)`}
        />
      ))}
      <circle
        cx="32"
        cy="32"
        r="20.5"
        fill={theme.inner}
        stroke={theme.ring}
        strokeWidth="1.6"
        strokeDasharray="3.5 2.5"
      />
      <text
        x="32"
        y="37"
        textAnchor="middle"
        fill={theme.text}
        fontSize="16"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {value}
      </text>
    </svg>
  );
}

export function ChipStack({ amount, label }: { amount: number; label?: string }) {
  const redSlots = ["r1", "r2", "r3", "r4"].slice(0, Math.min(Math.floor(amount / 10), 4));
  const blackCount = Math.min(amount % 10, 4);
  const blackSlots = ["b1", "b2", "b3", "b4"].slice(
    0,
    redSlots.length === 0 ? Math.max(blackCount, 1) : blackCount,
  );

  return (
    <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-black/35 border border-[#d4af37]/30 backdrop-blur-sm">
      <div className="flex items-center -space-x-3">
        {redSlots.map((slot) => (
          <PokerChip key={slot} value={10} size="sm" />
        ))}
        {blackSlots.map((slot) => (
          <PokerChip key={slot} value={1} size="sm" />
        ))}
      </div>
      <div className="flex flex-col leading-tight">
        {label && (
          <span className="text-[10px] uppercase tracking-widest text-[#b6ae9d]">{label}</span>
        )}
        <span className="font-mono-num text-sm font-bold text-[#e6c667]">{amount} ₵</span>
      </div>
    </div>
  );
}
