import { useState } from "react";
import { ShowcaseApp } from "./showcase/ShowcaseApp";
import { LiveLobbyAndTable } from "./table/LiveLobbyAndTable";

export function App() {
  const [mode, setMode] = useState<"live" | "showcase">("live");

  if (mode === "showcase") {
    return (
      <div className="relative">
        <ShowcaseApp />
        <button
          type="button"
          onClick={() => setMode("live")}
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full bg-gradient-to-r from-[#b8922b] to-[#d4af37] text-[#14171a] text-xs font-bold shadow-2xl hover:brightness-110 cursor-pointer"
        >
          返回实时联机牌桌
        </button>
      </div>
    );
  }

  return <LiveLobbyAndTable onOpenShowcase={() => setMode("showcase")} />;
}
