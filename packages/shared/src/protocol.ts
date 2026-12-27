import { z } from "zod";

export const ClientIntentSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("JOIN_ROOM"),
    roomId: z.string().min(3).max(32),
    displayName: z.string().min(1).max(24),
  }),
  z.object({ type: z.literal("START_GAME") }),
  z.object({
    type: z.literal("SET_ROOM_CONFIG"),
    holdemDlc: z.boolean().optional(),
    earlyWin60: z.boolean().optional(),
    wildRounds: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("ADD_BOT"),
    displayName: z.string().min(1).max(24).optional(),
  }),
  z.object({
    type: z.literal("REMOVE_BOT"),
    botPlayerId: z.string().min(1),
  }),
  z.object({
    type: z.literal("BURN_CARD"),
    cardInstanceId: z.string().min(1),
  }),
  z.object({
    type: z.literal("DISCARD_CARD"),
    cardInstanceId: z.string().min(1),
  }),
  z.object({ type: z.literal("SKIP_BURN") }),
  z.object({ type: z.literal("CALL") }),
  z.object({
    type: z.literal("RAISE"),
    amount: z.number().int().positive(),
  }),
  z.object({ type: z.literal("FOLD") }),
  z.object({
    type: z.literal("BUY_CARD"),
    targetId: z.string().min(1),
    targetType: z.enum(["market_card", "joker"]),
  }),
  z.object({ type: z.literal("SKIP_BUY") }),
  z.object({ type: z.literal("TAKE_LOAN") }),
  z.object({ type: z.literal("CONTINUE_SHOWDOWN") }),
  z.object({ type: z.literal("DESTROY_ROOM") }),
]);

export type ClientIntent = z.infer<typeof ClientIntentSchema>;

export const ServerErrorSchema = z.object({
  type: z.literal("ERROR"),
  code: z.string(),
  message: z.string(),
});

export type ServerError = z.infer<typeof ServerErrorSchema>;
