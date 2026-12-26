import { BookOpen, ExternalLink, X } from "lucide-react";

export interface ManualModalProps {
  open: boolean;
  onClose: () => void;
}

export function ManualModal({ open, onClose }: ManualModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-5xl h-[88vh] rounded-3xl bg-[#081d18] border border-[#d4af37]/55 shadow-[0_24px_70px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#d4af37]/25 bg-[#061814]">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-[#e6c667]" />
            <h3 className="font-display text-base font-bold text-[#f7f3e9]">
              DECKO 新手游戏说明书
            </h3>
            <span className="hidden sm:inline text-[11px] text-[#9eb0a8]">
              随时翻阅 · 不影响当前牌局连接
            </span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/manual.html"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d4af37]/40 text-xs text-[#e6c667] hover:bg-[#d4af37]/15 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              新标签页打开
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭说明书"
              className="p-1.5 rounded-full text-[#c8d2cd] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        <iframe
          src="/manual.html"
          title="DECKO 新手游戏说明书"
          className="w-full flex-1 bg-[#fbf9f5] border-0"
        />
      </div>
    </div>
  );
}
