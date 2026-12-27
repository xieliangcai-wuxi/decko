import { Buffer } from "node:buffer";
import type { DomainEvent, PlayerView } from "@decko/shared";
import { afterEach, describe, expect, it } from "vitest";
import { type RawData, WebSocket } from "ws";
import { RoomManager } from "./room-manager.js";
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

async function waitForCondition(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for server condition.");
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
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

  it("passes holdemDlc, earlyWin60 and wildRounds through SET_ROOM_CONFIG", async () => {
    const server = createDeckoServer({ port: 0, botDelayMs: 10 });
    cleanups.push(() => server.close());
    const { port } = await server.start();
    const host = await connectClient(`ws://127.0.0.1:${port}/?playerId=config-host`);

    host.send({ type: "JOIN_ROOM", roomId: "config-room", displayName: "Config Host" });
    expectType(await host.next(), "WELCOME");
    expectType(await host.next(), "GAME_VIEW");

    host.send({
      type: "SET_ROOM_CONFIG",
      holdemDlc: true,
      earlyWin60: true,
      wildRounds: true,
    });
    const allEnabled = await host.waitFor("GAME_VIEW");
    expect(allEnabled.view.config).toEqual({
      holdemDlc: true,
      earlyWin60: true,
      wildRounds: true,
    });

    host.send({ type: "SET_ROOM_CONFIG", earlyWin60: false });
    const partial = await host.waitFor("GAME_VIEW");
    expect(partial.view.config).toEqual({
      holdemDlc: true,
      earlyWin60: false,
      wildRounds: true,
    });
  });

  it("destroys a GAME_OVER room after the last human disconnects", async () => {
    const server = createDeckoServer({ port: 0, botDelayMs: 60_000 });
    cleanups.push(() => server.close());
    const { port } = await server.start();
    const baseUrl = `ws://127.0.0.1:${port}`;
    const host = await connectClient(`${baseUrl}/?playerId=finish-host`);
    const guest = await connectClient(`${baseUrl}/?playerId=finish-guest`);
    const roomId = "finish-room";

    host.send({ type: "JOIN_ROOM", roomId, displayName: "Finish Host" });
    expectType(await host.next(), "WELCOME");
    expectType(await host.next(), "GAME_VIEW");
    guest.send({ type: "JOIN_ROOM", roomId, displayName: "Finish Guest" });
    expectType(await guest.next(), "WELCOME");
    expectType(await guest.next(), "GAME_VIEW");
    expectType(await host.waitFor("GAME_VIEW"), "GAME_VIEW");

    host.send({ type: "START_GAME" });
    const [hostStarted, guestStarted] = await Promise.all([
      host.waitFor("GAME_VIEW"),
      guest.waitFor("GAME_VIEW"),
    ]);
    expectType(hostStarted, "GAME_VIEW");
    expectType(guestStarted, "GAME_VIEW");
    let view = hostStarted.view;

    let steps = 0;
    while (view.phase !== "GAME_OVER") {
      steps += 1;
      if (steps > 5_000) throw new Error("Timed out driving the room to GAME_OVER.");
      const actorId = view.activePlayerId;
      if (actorId === null) throw new Error(`No active player during ${view.phase}.`);
      const actorClient =
        actorId === "finish-host" ? host : actorId === "finish-guest" ? guest : undefined;
      if (actorClient === undefined) throw new Error(`Unexpected actor ${actorId}.`);
      switch (view.phase) {
        case "BURN":
          actorClient.send({ type: "SKIP_BURN" });
          break;
        case "BETTING":
          actorClient.send({ type: "CALL" });
          break;
        case "SHOWDOWN":
          actorClient.send({ type: "CONTINUE_SHOWDOWN" });
          break;
        case "MARKET":
          actorClient.send({ type: "SKIP_BUY" });
          break;
        default:
          throw new Error(`Unexpected phase ${view.phase} while driving the room.`);
      }
      const [nextHost, nextGuest] = await Promise.all([
        host.waitFor("GAME_VIEW"),
        guest.waitFor("GAME_VIEW"),
      ]);
      expectType(nextHost, "GAME_VIEW");
      expectType(nextGuest, "GAME_VIEW");
      expect(nextGuest.view.phase).toBe(nextHost.view.phase);
      view = nextHost.view;
    }

    expect(view.phase).toBe("GAME_OVER");
    expect(server.roomManager.getRoomCount()).toBe(1);

    await host.close();
    await waitForCondition(() => {
      const guestView = server.roomManager.getPlayerView(roomId, "finish-guest");
      return (
        guestView.opponents.find((opponent) => opponent.playerId === "finish-host")?.connected ===
        false
      );
    });
    expect(server.roomManager.getRoomCount()).toBe(1);

    await guest.close();
    await waitForCondition(() => server.roomManager.getRoomCount() === 0);
    expect(server.roomManager.getRoomCount()).toBe(0);
  });
});

describe("RoomManager offline cleanup and reconnect", () => {
  it("clears rooms and pending bot timers when a server closes before start", async () => {
    const server = createDeckoServer({ port: 0, botDelayMs: 60_000 });
    cleanups.push(() => server.close());
    const roomId = "idle-close-room";
    server.roomManager.joinOrCreateRoom({
      roomId,
      playerId: "idle-host",
      displayName: "Idle Host",
    });
    server.roomManager.handleIntent(roomId, "idle-host", { type: "ADD_BOT" });
    server.roomManager.handleIntent(roomId, "idle-host", { type: "START_GAME" });
    expect(server.roomManager.getRoomCount()).toBe(1);
    await server.close();
    expect(server.roomManager.getRoomCount()).toBe(0);
  });

  it("destroys an empty lobby when its last human disconnects", () => {
    const manager = new RoomManager({ botDelayMs: 60_000 });
    cleanups.push(() => manager.close());
    manager.joinOrCreateRoom({
      roomId: "empty-lobby",
      playerId: "lobby-host",
      displayName: "Host",
    });
    expect(manager.getRoomCount()).toBe(1);
    manager.markDisconnected("empty-lobby", "lobby-host");
    expect(manager.getRoomCount()).toBe(0);
  });

  it("keeps a running room and restores the same player identity on reconnect", () => {
    const manager = new RoomManager({ botDelayMs: 60_000 });
    cleanups.push(() => manager.close());
    const roomId = "reconnect-room";
    manager.joinOrCreateRoom({ roomId, playerId: "reconnect-host", displayName: "Host" });
    manager.joinOrCreateRoom({ roomId, playerId: "reconnect-guest", displayName: "Guest" });
    manager.handleIntent(roomId, "reconnect-host", { type: "START_GAME" });
    const before = manager.getPlayerView(roomId, "reconnect-guest");
    manager.markDisconnected(roomId, "reconnect-guest");
    expect(manager.getRoomCount()).toBe(1);

    const after = manager.joinOrCreateRoom({
      roomId,
      playerId: "reconnect-guest",
      displayName: "Renamed Guest",
    });
    expect(after.self.playerId).toBe("reconnect-guest");
    expect(after.self.displayName).toBe("Guest");
    expect(after.self.connected).toBe(true);
    expect(after.self.chips).toBe(before.self.chips);
    expect(after.self.hand.map((card) => card.instanceId)).toEqual(
      before.self.hand.map((card) => card.instanceId),
    );
    manager.close();
    expect(manager.getRoomCount()).toBe(0);
  });
});
