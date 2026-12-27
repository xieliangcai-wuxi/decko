import { randomInt } from "node:crypto";
import {
  type EngineState,
  type SeededRng,
  addPlayerToLobby,
  chooseBotIntent,
  createLobbyState,
  createSeededRng,
  projectPlayerView,
  reduceEngineAction,
  removePlayerFromLobby,
  setPlayerConnected,
} from "@decko/engine";
import type { ClientIntent, DomainEvent, PlayerView } from "@decko/shared";

const DEFAULT_BOT_DELAY_MS = 450;
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const BOT_DISPLAY_NAMES = ["阿杰 · AI", "苏晚 · AI", "陆沉 · AI", "林溪 · AI"] as const;

export type RoomCloseReason = "HOST_DESTROYED" | "IDLE_TIMEOUT";

export interface RoomUpdate {
  roomId: string;
  events: DomainEvent[];
}

export type RoomUpdateListener = (update: RoomUpdate) => void;

export type RoomErrorListener = (roomId: string, error: unknown) => void;

export type RoomClosedListener = (roomId: string, reason: RoomCloseReason, message: string) => void;

export interface RoomManagerOptions {
  botDelayMs?: number | undefined;
  idleTimeoutMs?: number | undefined;
  onRoomUpdate?: RoomUpdateListener | undefined;
  onRoomError?: RoomErrorListener | undefined;
  onRoomClosed?: RoomClosedListener | undefined;
}

interface JoinRoomInput {
  roomId: string;
  playerId: string;
  displayName: string;
}

interface RoomRecord {
  state: EngineState;
  rng: SeededRng;
  botTimer: ReturnType<typeof setTimeout> | null;
  botTimerPlayerId: string | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  nextBotSequence: number;
}

class RoomRuleError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "RoomRuleError";
    this.code = code;
  }
}

function validateBotDelay(botDelayMs: number): number {
  if (!Number.isFinite(botDelayMs) || botDelayMs < 0) {
    throw new RangeError("botDelayMs must be a finite, non-negative number.");
  }
  return botDelayMs;
}

function adoptEngineState(result: unknown, fallback: EngineState): EngineState {
  if (result === null || result === undefined) {
    return fallback;
  }
  return result as EngineState;
}

function findPlayer(state: EngineState, playerId: string) {
  return state.players.find((player) => player.playerId === playerId);
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly botDelayMs: number;
  private readonly idleTimeoutMs: number;
  private readonly onRoomError: RoomErrorListener | null;
  private readonly onRoomClosed: RoomClosedListener | null;
  private onRoomUpdate: RoomUpdateListener | null;

  constructor(options: RoomManagerOptions | number = {}) {
    if (typeof options === "number") {
      this.botDelayMs = validateBotDelay(options);
      this.idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS;
      this.onRoomUpdate = null;
      this.onRoomError = null;
      this.onRoomClosed = null;
      return;
    }
    this.botDelayMs = validateBotDelay(options.botDelayMs ?? DEFAULT_BOT_DELAY_MS);
    this.idleTimeoutMs = validateBotDelay(options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS);
    this.onRoomUpdate = options.onRoomUpdate ?? null;
    this.onRoomError = options.onRoomError ?? null;
    this.onRoomClosed = options.onRoomClosed ?? null;
  }

  setRoomUpdateListener(listener: RoomUpdateListener | null): void {
    this.onRoomUpdate = listener;
  }

  joinOrCreateRoom(input: JoinRoomInput): PlayerView {
    let existingRoom = this.rooms.get(input.roomId);
    if (
      existingRoom !== undefined &&
      (existingRoom.state.phase === "GAME_OVER" || existingRoom.state.phase === "LOBBY") &&
      !this.hasConnectedHuman(existingRoom.state)
    ) {
      this.destroyRoom(input.roomId);
      existingRoom = undefined;
    }
    if (existingRoom === undefined) {
      const state = createLobbyState({
        roomId: input.roomId,
        hostPlayerId: input.playerId,
        hostDisplayName: input.displayName,
        seed: randomInt(1, 0x7fffffff),
      });
      const room: RoomRecord = {
        state,
        rng: createSeededRng(state.seed),
        botTimer: null,
        botTimerPlayerId: null,
        idleTimer: null,
        nextBotSequence: 0,
      };
      this.rooms.set(input.roomId, room);
      this.resetIdleTimer(input.roomId, room);
      return this.getPlayerView(input.roomId, input.playerId);
    }

    if (findPlayer(existingRoom.state, input.playerId) !== undefined) {
      existingRoom.state = adoptEngineState(
        setPlayerConnected(existingRoom.state, input.playerId, true),
        existingRoom.state,
      );
      this.resetIdleTimer(input.roomId, existingRoom);
      this.scheduleBotTurn(input.roomId, existingRoom);
      return this.getPlayerView(input.roomId, input.playerId);
    }

    if (existingRoom.state.phase !== "LOBBY") {
      throw new RoomRuleError(
        "NOT_IN_LOBBY",
        `Room "${input.roomId}" is no longer accepting new players.`,
      );
    }

    existingRoom.state = adoptEngineState(
      addPlayerToLobby(existingRoom.state, {
        playerId: input.playerId,
        displayName: input.displayName,
      }),
      existingRoom.state,
    );
    this.resetIdleTimer(input.roomId, existingRoom);
    this.scheduleBotTurn(input.roomId, existingRoom);
    return this.getPlayerView(input.roomId, input.playerId);
  }

  handleIntent(roomId: string, playerId: string, intent: ClientIntent): void {
    const room = this.getRoomOrThrow(roomId);
    if (findPlayer(room.state, playerId) === undefined) {
      throw new RoomRuleError(
        "PLAYER_NOT_FOUND",
        `Player "${playerId}" is not in room "${roomId}".`,
      );
    }

    if (intent.type === "DESTROY_ROOM") {
      if (room.state.hostPlayerId !== playerId) {
        throw new RoomRuleError("NOT_HOST", "只有房主可以销毁当前房间。");
      }
      this.destroyRoom(roomId);
      this.onRoomClosed?.(roomId, "HOST_DESTROYED", "房主已解散并销毁该房间。");
      return;
    }

    if (intent.type === "ADD_BOT") {
      this.addBot(room, playerId, intent.displayName);
      this.resetIdleTimer(roomId, room);
      this.afterStateChange(roomId, room, []);
      return;
    }

    if (intent.type === "REMOVE_BOT") {
      this.removeBot(room, playerId, intent.botPlayerId);
      this.resetIdleTimer(roomId, room);
      this.afterStateChange(roomId, room, []);
      return;
    }

    const result = reduceEngineAction(room.state, playerId, intent, room.rng);
    room.state = result.nextState;
    this.resetIdleTimer(roomId, room);
    this.afterStateChange(roomId, room, result.events);
  }

  markDisconnected(roomId: string, playerId: string): void {
    const room = this.rooms.get(roomId);
    if (room === undefined || findPlayer(room.state, playerId) === undefined) {
      return;
    }
    room.state = adoptEngineState(setPlayerConnected(room.state, playerId, false), room.state);
    if (
      !this.hasConnectedHuman(room.state) &&
      (room.state.phase === "GAME_OVER" || room.state.phase === "LOBBY")
    ) {
      this.destroyRoom(roomId);
      return;
    }
    this.afterStateChange(roomId, room, []);
  }

  private hasConnectedHuman(state: EngineState): boolean {
    return state.players.some((player) => !player.isBot && player.connected);
  }

  private destroyRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (room === undefined) return;
    this.clearBotTimer(room);
    this.clearIdleTimer(room);
    this.rooms.delete(roomId);
  }

  private clearIdleTimer(room: RoomRecord): void {
    if (room.idleTimer !== null) {
      clearTimeout(room.idleTimer);
      room.idleTimer = null;
    }
  }

  private resetIdleTimer(roomId: string, room: RoomRecord): void {
    this.clearIdleTimer(room);
    if (this.idleTimeoutMs <= 0) return;
    room.idleTimer = setTimeout(() => {
      if (this.rooms.get(roomId) !== room) return;
      this.destroyRoom(roomId);
      this.onRoomClosed?.(roomId, "IDLE_TIMEOUT", "房间超过 10 分钟无动作，已自动销毁。");
    }, this.idleTimeoutMs);
    if (typeof room.idleTimer.unref === "function") {
      room.idleTimer.unref();
    }
  }

  getPlayerView(roomId: string, playerId: string): PlayerView {
    const room = this.rooms.get(roomId);
    if (room === undefined) {
      throw new RoomRuleError("ROOM_NOT_FOUND", `Room "${roomId}" does not exist.`);
    }
    return projectPlayerView(room.state, playerId);
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  close(): void {
    for (const room of this.rooms.values()) {
      this.clearBotTimer(room);
      this.clearIdleTimer(room);
    }
    this.rooms.clear();
  }

  private addBot(room: RoomRecord, actorId: string, requestedName: string | undefined): void {
    this.assertHostInLobby(room.state, actorId, "add bots");
    const displayName = this.chooseBotDisplayName(room.state, requestedName);
    const botPlayerId = this.nextBotPlayerId(room);
    const nextState = adoptEngineState(
      addPlayerToLobby(room.state, {
        playerId: botPlayerId,
        displayName,
        isBot: true,
      }),
      room.state,
    );
    const botIndex = nextState.players.findIndex((player) => player.playerId === botPlayerId);
    const existingBot = botIndex >= 0 ? nextState.players[botIndex] : undefined;
    if (existingBot === undefined) {
      throw new RoomRuleError("BOT_CREATION_FAILED", "The lobby did not add the bot player.");
    }
    room.state = {
      ...nextState,
      players: nextState.players.map((player, index) =>
        index === botIndex ? { ...player, isBot: true } : player,
      ),
    };
  }

  private removeBot(room: RoomRecord, actorId: string, botPlayerId: string): void {
    this.assertHostInLobby(room.state, actorId, "remove bots");
    const target = findPlayer(room.state, botPlayerId);
    if (target === undefined || !target.isBot) {
      throw new RoomRuleError("INVALID_BOT", "The selected player is not a bot in this room.");
    }
    room.state = adoptEngineState(removePlayerFromLobby(room.state, botPlayerId), room.state);
  }

  private assertHostInLobby(state: EngineState, actorId: string, action: string): void {
    if (state.hostPlayerId !== actorId) {
      throw new RoomRuleError("NOT_HOST", `Only the host can ${action}.`);
    }
    if (state.phase !== "LOBBY") {
      throw new RoomRuleError("NOT_IN_LOBBY", `The host can only ${action} in the lobby.`);
    }
  }

  private chooseBotDisplayName(state: EngineState, requestedName: string | undefined): string {
    const trimmedName = requestedName?.trim() ?? "";
    if (trimmedName !== "") {
      return trimmedName;
    }
    const usedNames = new Set(state.players.map((player) => player.displayName));
    for (const name of BOT_DISPLAY_NAMES) {
      if (!usedNames.has(name)) {
        return name;
      }
    }
    const botCount = state.players.filter((player) => player.isBot).length;
    const baseName = BOT_DISPLAY_NAMES[botCount % BOT_DISPLAY_NAMES.length] ?? "阿杰 · AI";
    let serial = botCount + 1;
    let candidate = `${baseName} ${serial}`;
    while (usedNames.has(candidate)) {
      serial += 1;
      candidate = `${baseName} ${serial}`;
    }
    return candidate;
  }

  private nextBotPlayerId(room: RoomRecord): string {
    const existingIds = new Set(room.state.players.map((player) => player.playerId));
    let sequence = room.nextBotSequence;
    let playerId = "";
    do {
      sequence += 1;
      playerId = `bot-${sequence}`;
    } while (existingIds.has(playerId));
    room.nextBotSequence = sequence;
    return playerId;
  }

  private scheduleBotTurn(roomId: string, room: RoomRecord): void {
    if (room.state.phase === "LOBBY") {
      this.clearBotTimer(room);
      return;
    }
    const activePlayerId = room.state.activePlayerId;
    const activePlayer =
      activePlayerId === null ? undefined : findPlayer(room.state, activePlayerId);
    if (activePlayer === undefined || !activePlayer.isBot) {
      this.clearBotTimer(room);
      return;
    }
    if (room.botTimer !== null && room.botTimerPlayerId === activePlayer.playerId) {
      return;
    }
    this.clearBotTimer(room);
    const botPlayerId = activePlayer.playerId;
    room.botTimerPlayerId = botPlayerId;
    const timer = setTimeout(() => {
      if (room.botTimer !== timer || room.botTimerPlayerId !== botPlayerId) {
        return;
      }
      room.botTimer = null;
      room.botTimerPlayerId = null;
      this.runBotTurn(roomId, room, botPlayerId);
    }, this.botDelayMs);
    room.botTimer = timer;
  }

  private clearBotTimer(room: RoomRecord): void {
    if (room.botTimer !== null) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
    room.botTimerPlayerId = null;
  }

  private runBotTurn(roomId: string, room: RoomRecord, botPlayerId: string): void {
    if (this.rooms.get(roomId) !== room || room.state.activePlayerId !== botPlayerId) {
      return;
    }
    const bot = findPlayer(room.state, botPlayerId);
    if (bot === undefined || !bot.isBot) {
      return;
    }
    try {
      const chosenIntent: unknown = chooseBotIntent(room.state, botPlayerId, room.rng);
      if (chosenIntent === null || chosenIntent === undefined) {
        return;
      }
      this.handleIntent(roomId, botPlayerId, chosenIntent as ClientIntent);
    } catch (error) {
      if (this.onRoomError !== null) {
        this.onRoomError(roomId, error);
      }
    }
  }

  private afterStateChange(roomId: string, room: RoomRecord, events: DomainEvent[]): void {
    this.scheduleBotTurn(roomId, room);
    this.emitUpdate(roomId, events);
  }

  private emitUpdate(roomId: string, events: DomainEvent[]): void {
    if (this.onRoomUpdate !== null) {
      this.onRoomUpdate({ roomId, events });
    }
  }

  private getRoomOrThrow(roomId: string): RoomRecord {
    const room = this.rooms.get(roomId);
    if (room === undefined) {
      throw new RoomRuleError("ROOM_NOT_FOUND", `Room "${roomId}" does not exist.`);
    }
    return room;
  }
}
