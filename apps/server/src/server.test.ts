import { Buffer } from "node:buffer";
import type { DomainEvent, PlayerView } from "@decko/shared";
import { afterEach, describe, expect, it } from "vitest";
import { type RawData, WebSocket } from "ws";
import { createDeckoServer } from "./ws-server.js";

const EXPECTED_BOT_NAMES = ["阿杰 · AI", "苏晚 · AI", "陆沉 · AI", "林溪 · AI"];

type ServerMessage =
  | { type: "WELCOME"; playerId: string; roomId: string }
  | { type: "GAME_VIEW"; view: PlayerView; events: DomainEvent[] }
  | { type: "ERROR"; code: string; message: string };

type MessageType = ServerMessage["type"];
type MessageOf<K extends MessageType> = Extract<ServerMessage, { type: K }>;

interface PendingWaiter {
  match: (message: ServerMessage) => boolean;
  resolve: (message: ServerMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return data.toString("utf8");
}

class TestClient {
  private readonly socket: WebSocket;
  private readonly inbox: ServerMessage[] = [];
  private readonly waiters: PendingWaiter[] = [];

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.on("message", (data: RawData) => {
      const message = JSON.parse(rawDataToString(data)) as ServerMessage;
      this.receive(message);
    });
    this.socket.on("error", (error: Error) => {
      this.rejectWaiters(error);
    });
    this.socket.on("close", () => {
      this.rejectWaiters(new Error("WebSocket closed before the expected message arrived."));
    });
  }

  async open(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      this.socket.once("open", () => resolve());
      this.socket.once("error", (error: Error) => reject(error));
    });
  }

  send(intent: unknown): void {
    this.socket.send(JSON.stringify(intent));
  }

  sendRaw(raw: string): void {
    this.socket.send(raw);
  }

  async next(timeoutMs = 3_000): Promise<ServerMessage> {
    const queued = this.inbox.shift();
    if (queued !== undefined) {
      return queued;
    }
    if (this.socket.readyState === WebSocket.CLOSED) {
      throw new Error("WebSocket is already closed.");
    }
    return new Promise<ServerMessage>((resolve, reject) => {
      const match = (): boolean => true;
      const timer = setTimeout(() => {
        const waiterIndex = this.waiters.findIndex((waiter) => waiter.match === match);
        if (waiterIndex >= 0) {
          this.waiters.splice(waiterIndex, 1);
        }
        reject(new Error("Timed out waiting for a WebSocket message."));
      }, timeoutMs);
      this.waiters.push({
        match,
        resolve: (message) => resolve(message),
        reject: (error) => reject(error),
        timer,
      });
    });
  }

  waitFor<K extends MessageType>(
    type: K,
    predicate: (message: MessageOf<K>) => boolean = () => true,
    timeoutMs = 3_000,
  ): Promise<MessageOf<K>> {
    const messageIndex = this.inbox.findIndex(
      (message) => message.type === type && predicate(message as MessageOf<K>),
    );
    if (messageIndex >= 0) {
      const message = this.inbox[messageIndex];
      if (message !== undefined) {
        this.inbox.splice(messageIndex, 1);
        return Promise.resolve(message as MessageOf<K>);
      }
    }
    if (this.socket.readyState === WebSocket.CLOSED) {
      return Promise.reject(new Error(`WebSocket closed before receiving ${type}.`));
    }
    return new Promise<MessageOf<K>>((resolve, reject) => {
      const match = (message: ServerMessage): boolean =>
        message.type === type && predicate(message as MessageOf<K>);
      const timer = setTimeout(() => {
        const waiterIndex = this.waiters.findIndex((waiter) => waiter.match === match);
        if (waiterIndex >= 0) {
          this.waiters.splice(waiterIndex, 1);
        }
        reject(new Error(`Timed out waiting for a ${type} message.`));
      }, timeoutMs);
      this.waiters.push({
        match,
        resolve: (message) => resolve(message as MessageOf<K>),
        reject: (error) => reject(error),
        timer,
      });
    });
  }

  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) {
      return;
    }
    if (this.socket.readyState === WebSocket.CONNECTING) {
      this.socket.terminate();
      return;
    }
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        this.socket.terminate();
        resolve();
      }, 1_000);
      this.socket.once("close", () => {
        clearTimeout(timeout);
        resolve();
      });
      this.socket.close();
    });
  }

  private receive(message: ServerMessage): void {
    const waiterIndex = this.waiters.findIndex((waiter) => waiter.match(message));
    if (waiterIndex >= 0) {
      const waiter = this.waiters[waiterIndex];
      if (waiter !== undefined) {
        this.waiters.splice(waiterIndex, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        return;
      }
    }
    this.inbox.push(message);
  }

  private rejectWaiters(error: Error): void {
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }
}

async function connectClient(url: string): Promise<TestClient> {
  const client = new TestClient(url);
  cleanups.push(() => client.close());
  await client.open();
  return client;
}

function expectType<T extends MessageType>(
  message: ServerMessage,
  type: T,
): asserts message is MessageOf<T> {
  expect(message.type).toBe(type);
}

function isPrivateDealtView(message: MessageOf<"GAME_VIEW">): boolean {
  const { view } = message;
  return (
    view.phase !== "LOBBY" &&
    view.phase !== "SHOWDOWN" &&
    view.phase !== "GAME_OVER" &&
    view.self.hand.length > 0
  );
}

function expectHiddenOpponentHands(message: MessageOf<"GAME_VIEW">): void {
  const { view } = message;
  expect(view.self.hand.length).toBeGreaterThan(0);
  expect(view.self.visibleHand).toEqual(view.self.hand);
  expect(view.opponents.length).toBeGreaterThanOrEqual(2);
  for (const opponent of view.opponents) {
    expect(opponent.handCount).toBeGreaterThan(0);
    expect(opponent.visibleHand).toHaveLength(opponent.handCount);
    for (const card of opponent.visibleHand) {
      expect(card).toEqual({ hidden: true });
    }
  }
}

describe("DECKO WebSocket server", () => {
  it("runs a two-client room with a bot and rejects invalid intents", async () => {
    const server = createDeckoServer({ port: 0, botDelayMs: 10 });
    cleanups.push(() => server.close());
    const { port } = await server.start();
    const baseUrl = `ws://127.0.0.1:${port}`;

    const host = await connectClient(`${baseUrl}/?playerId=host-1`);
    const guest = await connectClient(`${baseUrl}/?playerId=guest-1`);

    host.send({ type: "JOIN_ROOM", roomId: "velvet-room", displayName: "Alice" });
    const hostWelcome = await host.next();
    expectType(hostWelcome, "WELCOME");
    expect(hostWelcome).toEqual({ type: "WELCOME", playerId: "host-1", roomId: "velvet-room" });
    const hostLobbyMessage = await host.next();
    expectType(hostLobbyMessage, "GAME_VIEW");
    expect(hostLobbyMessage.view.phase).toBe("LOBBY");
    expect(hostLobbyMessage.view.hostPlayerId).toBe("host-1");

    guest.send({ type: "JOIN_ROOM", roomId: "velvet-room", displayName: "Bob" });
    const guestWelcome = await guest.next();
    expectType(guestWelcome, "WELCOME");
    expect(guestWelcome).toEqual({
      type: "WELCOME",
      playerId: "guest-1",
      roomId: "velvet-room",
    });
    const guestLobbyMessage = await guest.next();
    expectType(guestLobbyMessage, "GAME_VIEW");
    expect(guestLobbyMessage.view.self.playerId).toBe("guest-1");
    const hostSeesGuestMessage = await host.waitFor("GAME_VIEW", (message) =>
      message.view.opponents.some((opponent) => opponent.playerId === "guest-1"),
    );
    expect(hostSeesGuestMessage.view.self.playerId).toBe("host-1");

    host.send({ type: "ADD_BOT" });
    const hostWithBotMessage = await host.waitFor("GAME_VIEW", (message) =>
      message.view.opponents.some((opponent) => opponent.isBot),
    );
    const bot = hostWithBotMessage.view.opponents.find((opponent) => opponent.isBot);
    expect(bot).toBeDefined();
    if (bot === undefined) {
      throw new Error("The added bot should appear in the host opponent list.");
    }
    expect(EXPECTED_BOT_NAMES).toContain(bot.displayName);

    host.send({ type: "START_GAME" });
    const [hostStarted, guestStarted] = await Promise.all([
      host.waitFor("GAME_VIEW", isPrivateDealtView),
      guest.waitFor("GAME_VIEW", isPrivateDealtView),
    ]);
    expect(hostStarted.view.self.playerId).toBe("host-1");
    expect(guestStarted.view.self.playerId).toBe("guest-1");
    expectHiddenOpponentHands(hostStarted);
    expectHiddenOpponentHands(guestStarted);

    guest.sendRaw("{ this is not json");
    const malformedError = await guest.waitFor(
      "ERROR",
      (message) => message.code === "INVALID_INTENT",
    );
    expect(malformedError.code).toBe("INVALID_INTENT");
    expect(malformedError.message.length).toBeGreaterThan(0);

    guest.send({ type: "RAISE", amount: 0 });
    const schemaError = await guest.waitFor(
      "ERROR",
      (message) => message.code === "INVALID_INTENT",
    );
    expect(schemaError.code).toBe("INVALID_INTENT");
    expect(schemaError.message.length).toBeGreaterThan(0);
  });
});
