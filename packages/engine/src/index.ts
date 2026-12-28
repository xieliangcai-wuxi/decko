import type {
  BettingStreet,
  CardInstance,
  ClientIntent,
  DomainEvent,
  JokerInstance,
  JokerTrigger,
  PlayerView,
  RoomConfig,
  RoundPhase,
  ShowdownSummary,
  WildRoundCard,
} from "@decko/shared";

export interface SeededRng {
  next(): number;
  nextInt(maxExclusive: number): number;
}

export interface ServerPlayerState {
  playerId: string;
  displayName: string;
  seatIndex: number;
  isBot: boolean;
  chips: number;
  currentBet: number;
  folded: boolean;
  burnedThisRound: boolean;
  hasLoan: boolean;
  connected: boolean;
  deck: CardInstance[];
  hand: CardInstance[];
  discard: CardInstance[];
  burnedCards?: CardInstance[];
  lastFoldRewards?: CardInstance[];
  marketSubsidy?: number;
  jokers: JokerInstance[];
}

export interface EngineState {
  roomId: string;
  hostPlayerId: string;
  config?: RoomConfig;
  seed: number;
  round: number;
  maxRounds: number;
  phase: RoundPhase;
  bettingStreet?: BettingStreet;
  pot: number;
  currentBlind: number;
  highestBet: number;
  activePlayerId: string | null;
  dealerSeatIndex: number;
  players: ServerPlayerState[];
  communityDeck?: CardInstance[];
  communityCards?: CardInstance[];
  marketDeck: CardInstance[];
  marketRow: CardInstance[];
  jokerRow: JokerInstance[];
  activeWildCard?: WildRoundCard | null;
  showdown?: ShowdownSummary | null;
}

export interface ReduceResult {
  nextState: EngineState;
  events: DomainEvent[];
}

export interface CardHookContext {
  state: EngineState;
  actorId: string;
  trigger: JokerTrigger;
  rng: SeededRng;
  emit: (event: DomainEvent) => void;
}

export interface CardHookDefinition {
  defId: string;
  priority: number;
  triggers: JokerTrigger[];
  apply(ctx: CardHookContext): void;
}

export type EngineReducer = (
  state: EngineState,
  actorId: string,
  intent: ClientIntent,
  rng: SeededRng,
) => ReduceResult;

export type ViewProjector = (state: EngineState, viewerId: string) => PlayerView;

export * from "./rng/prng.js";
export * from "./eval/evaluator.js";
export * from "./eval/hand-advisor.js";
export * from "./projector/projector.js";
export * from "./hooks/pipeline.js";
export * from "./cards/catalog.js";
export * from "./fsm/reducer.js";
export * from "./ai/bot.js";
