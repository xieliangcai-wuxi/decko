import type { ClientIntent, DomainEvent, PlayerView } from "@decko/shared";
import { useCallback, useEffect, useRef, useState } from "react";

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

type ServerMessage =
  | { type: "WELCOME"; playerId: string; roomId: string }
  | { type: "GAME_VIEW"; view: PlayerView; events: DomainEvent[] }
  | { type: "ROOM_CLOSED"; reason: string; message: string }
  | { type: "ERROR"; code: string; message: string };

export interface EventFeedItem {
  id: string;
  text: string;
  event: DomainEvent;
}

const STORAGE_KEY = "decko.tabPlayerId";
let nextEventSeq = 1;

function getOrCreateTabPlayerId(): string {
  const existing = window.sessionStorage.getItem(STORAGE_KEY);
  if (existing && existing.trim().length > 0) {
    return existing;
  }
  const fresh =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  window.sessionStorage.setItem(STORAGE_KEY, fresh);
  return fresh;
}

function resolveWsBaseUrl(): string {
  const envUrl = import.meta.env.VITE_WS_URL as string | undefined;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  if (window.location.port === "5173") {
    const host = window.location.hostname || "localhost";
    return `${protocol}//${host}:8787`;
  }
  return `${protocol}//${window.location.host}`;
}

function formatDomainEvent(ev: DomainEvent, nameById: Map<string, string>): string {
  const name = (id: string) => nameById.get(id) ?? id.slice(0, 6);
  switch (ev.type) {
    case "ROUND_STARTED":
      return ev.houseBonus
        ? `第 ${ev.round} 轮开始 · 盲注 ${ev.blind}₵ · 银行注水 +${ev.houseBonus}₵`
        : `第 ${ev.round} 轮开始 · 盲注 ${ev.blind}₵`;
    case "WILD_ROUND_REVEALED":
      return `${ev.card.tier === "red" ? "红色" : "蓝色"}特殊回合「${ev.card.name}」：${ev.card.effectText}`;
    case "CARD_DEALT":
      return `${name(ev.playerId)} 抽取 ${ev.count} 张牌`;
    case "COMMUNITY_DEALT":
      return ev.street === "FLOP"
        ? `翻牌圈：桌面翻开 ${ev.count} 张公共牌`
        : `河牌圈：桌面补翻 ${ev.count} 张公共牌`;
    case "CARD_BURNED":
      return `${name(ev.playerId)} 烧毁了 1 张手牌`;
    case "CARD_DISCARDED":
      return `${name(ev.playerId)} 弃置 1 张底牌进弃牌堆`;
    case "BET_PLACED":
      return `${name(ev.playerId)} ${ev.isRaise ? "加注" : "跟注"} ${ev.amount}₵`;
    case "PLAYER_FOLDED":
      return `${name(ev.playerId)} 弃牌并免费摸牌`;
    case "JOKER_TRIGGERED":
      return `小丑触发 · ${ev.summary}`;
    case "MARKET_CARD_TRIGGERED":
      return `市场牌触发 · 「${ev.cardTitle}」${ev.badgeText}`;
    case "POT_AWARDED":
      return `${ev.winnerIds.map(name).join(" / ")} 赢得底池 ${ev.amount}₵`;
    case "CARD_BOUGHT":
      return `${name(ev.playerId)} 花费 ${ev.cost}₵ 购入新牌`;
    case "GAME_ENDED":
      return "12 轮对局结束 · 终局结算";
  }
}

export function useDeckoSocket() {
  const [playerId] = useState<string>(() => getOrCreateTabPlayerId());
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [view, setView] = useState<PlayerView | null>(null);
  const [eventFeed, setEventFeed] = useState<EventFeedItem[]>([]);
  const [lastTriggeredJokerId, setLastTriggeredJokerId] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const jokerHighlightFrameRef = useRef<number | null>(null);

  const cancelJokerHighlightFrame = useCallback(() => {
    if (jokerHighlightFrameRef.current !== null) {
      window.cancelAnimationFrame(jokerHighlightFrameRef.current);
      jokerHighlightFrameRef.current = null;
    }
  }, []);

  const detachSocket = useCallback((ws: WebSocket | null) => {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      try {
        ws.close();
      } catch {
        // The socket may already be closing; its handlers are detached either way.
      }
    }
  }, []);

  const resetConnectionState = useCallback(() => {
    cancelJokerHighlightFrame();
    setView(null);
    setEventFeed([]);
    setLastTriggeredJokerId(null);
    setLastError(null);
  }, [cancelJokerHighlightFrame]);

  const disconnect = useCallback(() => {
    const ws = socketRef.current;
    socketRef.current = null;
    detachSocket(ws);
    resetConnectionState();
    setStatus("disconnected");
  }, [detachSocket, resetConnectionState]);

  const connectAndJoin = useCallback(
    (roomId: string, displayName: string) => {
      const previousSocket = socketRef.current;
      socketRef.current = null;
      detachSocket(previousSocket);
      resetConnectionState();
      setStatus("connecting");

      const wsUrl = `${resolveWsBaseUrl()}/?playerId=${encodeURIComponent(playerId)}`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setStatus("disconnected");
        setLastError("无法连接到联机服务器（请确认服务端已运行在 8787 端口）");
        return;
      }
      socketRef.current = ws;

      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        setStatus("connected");
        const joinIntent: ClientIntent = {
          type: "JOIN_ROOM",
          roomId: roomId.trim(),
          displayName: displayName.trim(),
        };
        ws.send(JSON.stringify(joinIntent));
      };

      ws.onmessage = (event) => {
        if (socketRef.current !== ws) return;
        try {
          const parsed = JSON.parse(String(event.data)) as ServerMessage;
          if (parsed.type === "ROOM_CLOSED") {
            setView(null);
            setEventFeed([]);
            setLastError(parsed.message);
            setStatus("disconnected");
            return;
          }
          if (parsed.type === "ERROR") {
            setLastError(parsed.message);
            return;
          }
          if (parsed.type === "GAME_VIEW") {
            setLastError(null);
            setView(parsed.view);
            if (parsed.events.length > 0) {
              const nameMap = new Map<string, string>();
              nameMap.set(parsed.view.self.playerId, parsed.view.self.displayName);
              for (const opp of parsed.view.opponents) {
                nameMap.set(opp.playerId, opp.displayName);
              }
              const newItems: EventFeedItem[] = parsed.events.map((ev) => {
                nextEventSeq += 1;
                return {
                  id: `ev-${nextEventSeq}-${ev.type}`,
                  text: formatDomainEvent(ev, nameMap),
                  event: ev,
                };
              });
              setEventFeed((prev) => [...prev, ...newItems].slice(-40));

              let latestJokerId: string | null = null;
              for (const ev of parsed.events) {
                if (ev.type === "JOKER_TRIGGERED") {
                  latestJokerId = ev.jokerId;
                }
              }
              if (latestJokerId !== null) {
                cancelJokerHighlightFrame();
                setLastTriggeredJokerId(null);
                jokerHighlightFrameRef.current = window.requestAnimationFrame(() => {
                  jokerHighlightFrameRef.current = null;
                  if (socketRef.current === ws) {
                    setLastTriggeredJokerId(latestJokerId);
                  }
                });
              }
            }
          }
        } catch {
          setLastError("收到无法解析的服务端消息");
        }
      };

      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        socketRef.current = null;
        detachSocket(ws);
        cancelJokerHighlightFrame();
        setStatus("disconnected");
        setView(null);
        setEventFeed([]);
        setLastTriggeredJokerId(null);
        setLastError((prev) => prev ?? "与牌桌服务器的连接已断开，请重新加入房间");
      };

      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        setLastError("无法连接到联机服务器（请确认服务端已运行在 8787 端口）");
      };
    },
    [playerId, cancelJokerHighlightFrame, detachSocket, resetConnectionState],
  );

  const sendIntent = useCallback((intent: ClientIntent) => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setLastError("连接尚未就绪");
      return;
    }
    setLastError(null);
    ws.send(JSON.stringify(intent));
  }, []);

  useEffect(() => {
    return () => {
      const ws = socketRef.current;
      socketRef.current = null;
      detachSocket(ws);
      cancelJokerHighlightFrame();
    };
  }, [detachSocket, cancelJokerHighlightFrame]);

  return {
    playerId,
    status,
    view,
    eventFeed,
    lastTriggeredJokerId,
    lastError,
    connectAndJoin,
    sendIntent,
    disconnect,
  };
}
