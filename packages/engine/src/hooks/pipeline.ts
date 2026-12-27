import type { CardInstance, DomainEvent, JokerInstance, JokerTrigger } from "@decko/shared";
import type { CardHookContext, CardHookDefinition, EngineState, SeededRng } from "../index";

export interface HookModifierResult {
  chipDelta?: number;
  callDiscount?: number;
  buyDiscount?: number;
  extraDraw?: number;
  potBonus?: number;
  [modifier: string]: unknown;
}

export interface HookExecutionContext extends CardHookContext {
  modifiers: HookModifierResult;
}

interface ScheduledHook {
  definition: CardHookDefinition;
  joker: JokerInstance | null;
  marketCard: CardInstance | null;
  order: number;
}

function formatDeltaBadge(before: HookModifierResult, after: HookModifierResult): string | null {
  const parts: string[] = [];
  const chipDiff = (after.chipDelta ?? 0) - (before.chipDelta ?? 0);
  const potDiff = (after.potBonus ?? 0) - (before.potBonus ?? 0);
  const callDiff = (after.callDiscount ?? 0) - (before.callDiscount ?? 0);
  const buyDiff = (after.buyDiscount ?? 0) - (before.buyDiscount ?? 0);
  const drawDiff = (after.extraDraw ?? 0) - (before.extraDraw ?? 0);
  if (chipDiff > 0) parts.push(`+${chipDiff}₵`);
  if (chipDiff < 0) parts.push(`${chipDiff}₵`);
  if (potDiff > 0) parts.push(`底池 +${potDiff}₵`);
  if (callDiff > 0) parts.push(`跟注 -${callDiff}₵`);
  if (buyDiff > 0) parts.push(`购牌 -${buyDiff}₵`);
  if (drawDiff > 0) parts.push(`抽牌 +${drawDiff}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function jokerSummary(joker: JokerInstance, definition: CardHookDefinition): string {
  const name = joker.name.trim() === "" ? definition.defId : joker.name;
  const effect = joker.effectText.trim();
  return effect === "" ? name : `${name}：${effect}`;
}

export function executeTriggerHooks(
  state: EngineState,
  actorId: string,
  trigger: JokerTrigger,
  rng: SeededRng,
  registry: ReadonlyMap<string, CardHookDefinition>,
): { events: DomainEvent[]; modifiers: HookModifierResult } {
  const events: DomainEvent[] = [];
  const modifiers: HookModifierResult = {};
  const player = state.players.find((candidate) => candidate.playerId === actorId);
  if (player === undefined) {
    return { events, modifiers };
  }

  const scheduled: ScheduledHook[] = [];
  let nextOrder = 0;
  const schedule = (
    definition: CardHookDefinition | undefined,
    joker: JokerInstance | null,
    marketCard: CardInstance | null,
  ) => {
    if (definition === undefined || !definition.triggers.includes(trigger)) {
      return;
    }
    scheduled.push({ definition, joker, marketCard, order: nextOrder });
    nextOrder += 1;
  };

  for (const joker of player.jokers) {
    schedule(registry.get(joker.defId), joker, null);
  }
  for (const card of player.hand) {
    if (card.kind === "market") {
      schedule(registry.get(card.defId), null, card);
    }
  }

  scheduled.sort(
    (left, right) =>
      left.definition.priority - right.definition.priority || left.order - right.order,
  );

  for (const { definition, joker, marketCard } of scheduled) {
    if (joker !== null) {
      events.push({
        type: "JOKER_TRIGGERED",
        playerId: actorId,
        jokerId: joker.instanceId === "" ? joker.defId : joker.instanceId,
        summary: jokerSummary(joker, definition),
      });
    }
    const beforeSnapshot: HookModifierResult = { ...modifiers };
    const context: HookExecutionContext = {
      state,
      actorId,
      trigger,
      rng,
      emit: (event) => {
        events.push(event);
      },
      modifiers,
    };
    definition.apply(context);
    if (marketCard !== null) {
      const badgeText = formatDeltaBadge(beforeSnapshot, modifiers);
      if (badgeText !== null) {
        events.push({
          type: "MARKET_CARD_TRIGGERED",
          playerId: actorId,
          cardInstanceId: marketCard.instanceId,
          cardTitle: marketCard.title ?? marketCard.defId,
          badgeText,
        });
      }
    }
  }

  const chipDelta = modifiers.chipDelta ?? 0;
  if (Number.isFinite(chipDelta)) {
    player.chips = Math.max(0, player.chips + chipDelta);
  } else if (player.chips < 0) {
    player.chips = 0;
  }

  return { events, modifiers };
}
