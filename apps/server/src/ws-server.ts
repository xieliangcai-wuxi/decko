import { Buffer } from "node:buffer";
import { existsSync, readFileSync, statSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EngineError } from "@decko/engine";
import {
  type ClientIntent,
  ClientIntentSchema,
  type DomainEvent,
  type PlayerView,
} from "@decko/shared";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { type RoomCloseReason, RoomManager } from "./room-manager.js";

type ServerMessage =
  | { type: "WELCOME"; playerId: string; roomId: string }
  | { type: "GAME_VIEW"; view: PlayerView; events: DomainEvent[] }
  | { type: "ROOM_CLOSED"; reason: RoomCloseReason; message: string }
  | { type: "ERROR"; code: string; message: string };

export interface DeckoServerOptions {
  port?: number | undefined;
  botDelayMs?: number | undefined;
  idleTimeoutMs?: number | undefined;
}

export interface DeckoServer {
  readonly port: number | null;
  readonly roomManager: RoomManager;
  start(): Promise<{ port: number }>;
  close(): Promise<void>;
}

type Lifecycle = "idle" | "starting" | "running" | "closing" | "closed";

interface SocketContext {
  readonly playerId: string;
  roomId: string | null;
  replaced: boolean;
}

const DEFAULT_PORT = 8787;
const WEB_DIST_DIR = resolve(fileURLToPath(new URL("../../web/dist", import.meta.url)));

const STATIC_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

export function createDeckoServer(options: DeckoServerOptions = {}): DeckoServer {
  const requestedPort = options.port ?? DEFAULT_PORT;
  const roomClients = new Map<string, Map<string, WebSocket>>();
  const socketContexts = new WeakMap<WebSocket, SocketContext>();
  let lifecycle: Lifecycle = "idle";
  let startPromise: Promise<{ port: number }> | null = null;
  let closePromise: Promise<void> | null = null;
  let actualPort: number | null = null;

  const roomManager = new RoomManager({
    botDelayMs: options.botDelayMs,
    idleTimeoutMs: options.idleTimeoutMs,
    onRoomUpdate: (update) => {
      broadcastRoomViews(update.roomId, update.events);
    },
    onRoomError: (roomId, error) => {
      broadcastRoomError(roomId, error);
    },
    onRoomClosed: (roomId, reason, message) => {
      const clients = roomClients.get(roomId);
      if (clients === undefined) return;
      roomClients.delete(roomId);
      for (const socket of clients.values()) {
        const ctx = socketContexts.get(socket);
        if (ctx !== undefined) {
          ctx.roomId = null;
        }
        sendSocketMessage(socket, { type: "ROOM_CLOSED", reason, message });
        if (socket.readyState === WebSocket.OPEN) {
          socket.close(1000, reason);
        }
      }
    },
  });

  const httpServer = createServer((request, response) => {
    handleHttpRequest(request, response, roomManager);
  });
  const wss = new WebSocketServer({ server: httpServer });

  wss.on("connection", (socket, request) => {
    const requestUrl = new URL(request.url ?? "/", "http://localhost");
    const playerId = requestUrl.searchParams.get("playerId");
    socket.on("error", () => undefined);
    if (playerId === null || playerId.trim() === "") {
      sendSocketMessage(socket, {
        type: "ERROR",
        code: "INVALID_INTENT",
        message: "WebSocket URL must include a non-empty playerId query parameter.",
      });
      socket.close(1008, "Missing playerId");
      return;
    }
    const context: SocketContext = {
      playerId,
      roomId: null,
      replaced: false,
    };
    socketContexts.set(socket, context);
    socket.on("message", (data: RawData) => {
      handleSocketMessage(socket, context, data);
    });
    socket.on("close", () => {
      handleSocketClose(socket, context);
    });
  });

  async function start(): Promise<{ port: number }> {
    if (lifecycle === "running" && actualPort !== null) {
      return { port: actualPort };
    }
    if (lifecycle === "starting" && startPromise !== null) {
      return startPromise;
    }
    if (lifecycle === "closing" || lifecycle === "closed") {
      throw new Error("This DECKO server has already been closed.");
    }
    lifecycle = "starting";
    const pendingStart = new Promise<{ port: number }>((resolve, reject) => {
      function handleError(error: Error): void {
        httpServer.off("listening", handleListening);
        lifecycle = "idle";
        startPromise = null;
        reject(error);
      }
      function handleListening(): void {
        httpServer.off("error", handleError);
        const address = httpServer.address();
        if (address === null || typeof address === "string") {
          lifecycle = "idle";
          startPromise = null;
          reject(new Error("DECKO server did not bind to a TCP port."));
          return;
        }
        actualPort = address.port;
        lifecycle = "running";
        resolve({ port: address.port });
      }
      httpServer.once("error", handleError);
      httpServer.once("listening", handleListening);
      httpServer.listen(requestedPort);
    });
    startPromise = pendingStart;
    try {
      return await pendingStart;
    } catch (error) {
      startPromise = null;
      lifecycle = "idle";
      throw error;
    }
  }

  async function close(): Promise<void> {
    if (closePromise !== null) {
      return closePromise;
    }
    if (lifecycle === "idle" || lifecycle === "closed") {
      lifecycle = "closed";
      roomManager.close();
      return;
    }
    lifecycle = "closing";
    const pendingClose = (async (): Promise<void> => {
      const pendingStart = startPromise;
      if (pendingStart !== null) {
        await pendingStart.catch(() => undefined);
      }
      roomManager.close();
      for (const roomSockets of roomClients.values()) {
        for (const socket of roomSockets.values()) {
          socket.terminate();
        }
      }
      roomClients.clear();
      if (httpServer.listening) {
        await closeWebSocketServer();
        await closeHttpServer();
      }
      actualPort = null;
      lifecycle = "closed";
    })();
    closePromise = pendingClose;
    return pendingClose;
  }

  function handleSocketMessage(socket: WebSocket, context: SocketContext, data: RawData): void {
    if (context.replaced) {
      sendError(socket, "CONNECTION_REPLACED", "This connection has been replaced by a newer one.");
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(rawDataToString(data));
    } catch {
      sendError(socket, "INVALID_INTENT", "Message must be valid JSON.");
      return;
    }
    const parsed = ClientIntentSchema.safeParse(raw);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => {
          const path = issue.path.length > 0 ? issue.path.join(".") : "intent";
          return `${path}: ${issue.message}`;
        })
        .join("; ");
      const validationMessage = details.length > 0 ? details : "Invalid intent payload.";
      sendError(socket, "INVALID_INTENT", validationMessage);
      return;
    }
    const intent: ClientIntent = parsed.data;
    if (intent.type === "JOIN_ROOM") {
      try {
        handleJoin(socket, context, intent.roomId, intent.displayName);
      } catch (error) {
        sendError(socket, getErrorCode(error), getErrorMessage(error));
      }
      return;
    }
    if (context.roomId === null) {
      sendError(socket, "NOT_JOINED", "Send JOIN_ROOM before sending other intents.");
      return;
    }
    try {
      roomManager.handleIntent(context.roomId, context.playerId, intent);
    } catch (error) {
      sendError(socket, getErrorCode(error), getErrorMessage(error));
    }
  }

  function handleJoin(
    socket: WebSocket,
    context: SocketContext,
    roomId: string,
    displayName: string,
  ): void {
    if (context.roomId !== null) {
      sendError(socket, "INVALID_INTENT", "This connection has already joined a room.");
      return;
    }
    roomManager.joinOrCreateRoom({ roomId, playerId: context.playerId, displayName });
    context.roomId = roomId;
    sendSocketMessage(socket, {
      type: "WELCOME",
      playerId: context.playerId,
      roomId,
    });

    let roomSockets = roomClients.get(roomId);
    if (roomSockets === undefined) {
      roomSockets = new Map<string, WebSocket>();
      roomClients.set(roomId, roomSockets);
    }
    const previousSocket = roomSockets.get(context.playerId);
    if (previousSocket !== undefined && previousSocket !== socket) {
      const previousContext = socketContexts.get(previousSocket);
      if (previousContext !== undefined) {
        previousContext.replaced = true;
      }
    }
    roomSockets.set(context.playerId, socket);
    if (previousSocket !== undefined && previousSocket !== socket) {
      if (previousSocket.readyState === WebSocket.OPEN) {
        previousSocket.close(4001, "Replaced by a new connection");
      }
    }
    broadcastRoomViews(roomId, []);
  }

  function handleSocketClose(socket: WebSocket, context: SocketContext): void {
    if (lifecycle === "closing" || lifecycle === "closed" || context.roomId === null) {
      return;
    }
    const roomId = context.roomId;
    const roomSockets = roomClients.get(roomId);
    if (roomSockets === undefined || roomSockets.get(context.playerId) !== socket) {
      return;
    }
    roomSockets.delete(context.playerId);
    if (roomSockets.size === 0) {
      roomClients.delete(roomId);
    }
    try {
      roomManager.markDisconnected(roomId, context.playerId);
    } catch (error) {
      broadcastRoomError(roomId, error);
    }
  }

  function broadcastRoomViews(roomId: string, events: DomainEvent[]): void {
    const roomSockets = roomClients.get(roomId);
    if (roomSockets === undefined) {
      return;
    }
    for (const [playerId, socket] of [...roomSockets.entries()]) {
      if (socket.readyState !== WebSocket.OPEN) {
        continue;
      }
      try {
        const view = roomManager.getPlayerView(roomId, playerId);
        sendSocketMessage(socket, { type: "GAME_VIEW", view, events });
      } catch (error) {
        sendError(socket, getErrorCode(error), getErrorMessage(error));
      }
    }
  }

  function broadcastRoomError(roomId: string, error: unknown): void {
    const roomSockets = roomClients.get(roomId);
    if (roomSockets === undefined) {
      return;
    }
    const message: ServerMessage = {
      type: "ERROR",
      code: getErrorCode(error),
      message: getErrorMessage(error),
    };
    for (const socket of [...roomSockets.values()]) {
      if (socket.readyState === WebSocket.OPEN) {
        sendSocketMessage(socket, message);
      }
    }
  }

  function closeWebSocketServer(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      wss.close((error?: Error) => {
        if (error !== undefined) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  function closeHttpServer(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      httpServer.close((error?: Error) => {
        if (error !== undefined) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  return {
    get port(): number | null {
      return actualPort;
    },
    roomManager,
    start,
    close,
  };
}

function handleHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  roomManager: RoomManager,
): void {
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/health") {
    if (method !== "GET") {
      sendJsonResponse(response, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
      return;
    }
    sendJsonResponse(response, 200, { ok: true, rooms: roomManager.getRoomCount() });
    return;
  }

  if (method === "GET" && existsSync(WEB_DIST_DIR)) {
    const cleanPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const candidate = resolve(WEB_DIST_DIR, `.${cleanPath}`);
    const safePath =
      candidate.startsWith(WEB_DIST_DIR) && existsSync(candidate) && statSync(candidate).isFile()
        ? candidate
        : resolve(WEB_DIST_DIR, "index.html");
    if (safePath.startsWith(WEB_DIST_DIR) && existsSync(safePath) && statSync(safePath).isFile()) {
      const content = readFileSync(safePath);
      const mime = STATIC_MIME_TYPES[extname(safePath).toLowerCase()] ?? "application/octet-stream";
      response.writeHead(200, {
        "content-type": mime,
        "content-length": content.byteLength,
      });
      response.end(content);
      return;
    }
  }

  sendJsonResponse(response, 404, { ok: false, error: "NOT_FOUND" });
}

function sendJsonResponse(response: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function sendSocketMessage(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState !== WebSocket.OPEN) {
    return;
  }
  try {
    socket.send(JSON.stringify(message));
  } catch {
    return;
  }
}

function sendError(socket: WebSocket, code: string, message: string): void {
  sendSocketMessage(socket, { type: "ERROR", code, message });
}

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return data.toString("utf8");
}

function hasStringCode(error: unknown): error is { code: string } {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  return typeof error.code === "string" && error.code.length > 0;
}

function getErrorCode(error: unknown): string {
  if (hasStringCode(error)) {
    return error.code;
  }
  if (error instanceof EngineError) {
    return "ENGINE_ERROR";
  }
  return "INTERNAL_ERROR";
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return "Unexpected server error.";
}
