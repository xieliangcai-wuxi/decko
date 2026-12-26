import { Crown, X } from "lucide-react";

const HAND_RANKS = [
  { rank: 1, name: "五条", sample: "A♠ A♥ A♦ A♣ 百", desc: "5 张同点数（靠百搭凑出）" },
  { rank: 2, name: "同花顺", sample: "9♥ 10♥ J♥ Q♥ K♥", desc: "同花色且点数连续" },
  { rank: 3, name: "四条", sample: "8♠ 8♥ 8♦ 8♣ 5♠", desc: "4 张同点数" },
  { rank: 4, name: "葫芦", sample: "7♠ 7♥ 7♦ 4♣ 4♥", desc: "3 张同点数 + 1 对" },
  { rank: 5, name: "同花", sample: "2♠ 5♠ 7♠ J♠ A♠", desc: "5 张花色全相同" },
  { rank: 6, name: "顺子", sample: "4♠ 5♥ 6♦ 7♣ 8♠", desc: "5 张连续（A-2-3-4-5 有效）" },
  { rank: 7, name: "三条", sample: "6♠ 6♥ 6♦ 3♣ 8♥", desc: "3 张同点数" },
  { rank: 8, name: "两对", sample: "8♠ 8♥ 5♦ 5♣ 2♠", desc: "2 组不同的对子" },
  { rank: 9, name: "一对", sample: "7♠ 7♥ 2♦ 4♣ 8♠", desc: "2 张同点数" },
  { rank: 10, name: "高牌", sample: "2♠ 4♥ 6♦ 7♣ 8♠", desc: "无组合，比最大单牌" },
] as const;

export function HandRankModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#102e26] to-[#071915] border border-[#d4af37]/50 p-5 shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Crown className="w-4 h-4 text-[#e6c667]" />
            <h3 className="font-display text-lg font-bold text-[#f7f3e9]">
              牌型大小速查（从大到小）
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭牌型速查"
            className="p-1.5 rounded-full text-[#c8d2cd] hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-3 divide-y divide-white/5">
          {HAND_RANKS.map((item) => (
            <div key={item.rank} className="flex items-center justify-between gap-3 py-2 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={[
                    "w-5 h-5 rounded-full flex items-center justify-center font-mono-num text-[11px] font-bold shrink-0",
                    item.rank <= 3
                      ? "bg-[#d4af37]/25 text-[#e6c667] border border-[#d4af37]/50"
                      : "bg-white/5 text-[#9eb0a8]",
                  ].join(" ")}
                >
                  {item.rank}
                </span>
                <span className="font-bold text-[#f7f3e9] w-12 shrink-0">{item.name}</span>
                <span className="text-[#9eb0a8] truncate">{item.desc}</span>
              </div>
              <span className="font-mono-num text-[11px] text-[#e8dec7] bg-black/35 px-2 py-0.5 rounded-md border border-white/10 shrink-0">
                {item.sample}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
