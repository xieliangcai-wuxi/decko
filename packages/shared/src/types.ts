export type Suit = "spades" | "hearts" | "diamonds" | "clubs" | "wild";

export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;

export type CardKind = "starting" | "market" | "wildcard";

export type JokerTrigger = "DEAL" | "RAISE" | "CALL" | "BURN" | "FOLD" | "BUY";

export type RoundPhase =
  | "LOBBY"
  | "DEAL"
  | "BURN"
  | "BETTING"
  | "SHOWDOWN"
  | "MARKET"
  | "GAME_OVER";

export interface RoomConfig {
  holdemDlc: boolean;
  earlyWin60?: boolean;
  wildRounds?: boolean;
}

export interface WildRoundCard {
  id: string;
  tier: "red" | "blue";
  name: string;
  effectText: string;
}

export type BettingStreet = "SINGLE" | "FLOP" | "RIVER";

export interface CardInstance {
  instanceId: string;
  defId: string;
  rank: Rank | 0;
  suit: Suit;
  kind: CardKind;
  title?: string;
  effectText?: string;
  cost?: number;
}

export interface HiddenCard {
  hidden: true;
}

export interface JokerInstance {
  instanceId: string;
  defId: string;
  name: string;
  trigger: JokerTrigger;
  effectText: string;
  cost: number;
}

export interface PlayerPublicView {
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
  handCount: number;
  deckCount: number;
  discardCount: number;
  visibleHand: Array<CardInstance | HiddenCard>;
  jokers: JokerInstance[];
}

export interface ShowdownPlayerEntry {
  playerId: string;
  displayName: string;
  handCategoryName: string;
  isWinner: boolean;
  revealedHand: CardInstance[];
}

export interface ShowdownSummary {
  round: number;
  potAwarded: number;
  winnerIds: string[];
  entries: ShowdownPlayerEntry[];
  /** True when everyone else folded and the sole survivor won without card comparison. */
  wonByFold: boolean;
}

export interface HandDrawHint {
  /** Target upgraded hand category name in Chinese, e.g. "同花", "顺子", "葫芦", "四条". */
  targetCategoryName: string;
  /** Number of unseen cards (outs) in the relevant pool that achieve at least this category. */
  outs: number;
  /** Approximate probability percentage (0-100, rounded to 1 decimal or integer). */
  probabilityPct: number;
  /** Short human-readable summary of needed cards, e.g. "红心牌 (7张)" or "5 / 10". */
  neededSummary: string;
}

export interface HandDiscardSuggestion {
  /** Instance ID of the suggested card to burn/discard. */
  cardInstanceId: string;
  /** Short label of the card, e.g. "♣2". */
  cardLabel: string;
  /** Best category name remaining if this card is dropped. */
  resultingCategoryName: string;
  /** Short reason in Chinese, e.g. "保留对子与同花听牌". */
  reason: string;
}

export interface HandAdvice {
  /** Current best evaluated Chinese category name, e.g. "两对". */
  currentCategoryName: string;
  /** Strength tier for UI styling. */
  strengthTier: "weak" | "medium" | "strong" | "monster";
  /** Short context label, e.g. "4底牌+2公共牌 · 河牌可赌". */
  contextLabel: string;
  /** Up to 3 highest-value draw/upgrade opportunities. */
  draws: HandDrawHint[];
  /** Optional suggestion during BURN phase for which card to burn/discard. */
  discardSuggestion?: HandDiscardSuggestion | null;
  /** Concise 1-sentence tactical hint in Chinese. */
  tacticalTip: string;
}

export interface PlayerSelfView extends PlayerPublicView {
  hand: CardInstance[];
  /** Remaining draw pile sorted by rank/suit (NEVER reveals actual draw order). */
  drawPileSorted: CardInstance[];
  discardPile: CardInstance[];
  burnedCards: CardInstance[];
  /** Live evaluated Chinese poker hand category for current hand (e.g. "两对"). */
  currentHandCategoryName: string;
  /** Market card(s) granted to this player when they last folded (private to self). */
  lastFoldRewards: CardInstance[];
  /** Free spending subsidy earned from showdown hand strength for the current MARKET phase. */
  marketSubsidy: number;
  /** Real-time AI hand & draw advisor computed strictly from player's visible cards + public community cards. */
  handAdvice?: HandAdvice | null;
}

export interface PlayerView {
  roomId: string;
  hostPlayerId: string;
  config: RoomConfig;
  round: number;
  maxRounds: number;
  phase: RoundPhase;
  bettingStreet: BettingStreet;
  pot: number;
  currentBlind: number;
  highestBet: number;
  activePlayerId: string | null;
  dealerSeatIndex: number;
  communityCards: CardInstance[];
  self: PlayerSelfView;
  opponents: PlayerPublicView[];
  marketCards: CardInstance[];
  marketJokers: JokerInstance[];
  activeWildCard: WildRoundCard | null;
  showdown: ShowdownSummary | null;
}

export type DomainEvent =
  | { type: "ROUND_STARTED"; round: number; blind: number; houseBonus?: number }
  | { type: "WILD_ROUND_REVEALED"; round: number; card: WildRoundCard }
  | { type: "CARD_DEALT"; playerId: string; count: number }
  | { type: "COMMUNITY_DEALT"; street: "FLOP" | "RIVER"; count: number }
  | { type: "CARD_BURNED"; playerId: string; cardInstanceId: string }
  | { type: "CARD_DISCARDED"; playerId: string; cardInstanceId: string }
  | { type: "BET_PLACED"; playerId: string; amount: number; isRaise: boolean }
  | { type: "PLAYER_FOLDED"; playerId: string }
  | { type: "JOKER_TRIGGERED"; playerId: string; jokerId: string; summary: string }
  | {
      type: "MARKET_CARD_TRIGGERED";
      playerId: string;
      cardInstanceId: string;
      cardTitle: string;
      badgeText: string;
    }
  | { type: "POT_AWARDED"; winnerIds: string[]; amount: number }
  | { type: "CARD_BOUGHT"; playerId: string; defId: string; cost: number }
  | { type: "GAME_ENDED"; standings: Array<{ playerId: string; chips: number }> };
