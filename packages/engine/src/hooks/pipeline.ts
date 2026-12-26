import type { DomainEvent, JokerInstance, JokerTrigger } from "@decko/shared";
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
  order: number;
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
  const schedule = (definition: CardHookDefinition | undefined, joker: JokerInstance | null) => {
    if (definition === undefined || !definition.triggers.includes(trigger)) {
      return;
    }
    scheduled.push({ definition, joker, order: nextOrder });
    nextOrder += 1;
  };

  for (const joker of player.jokers) {
    schedule(registry.get(joker.defId), joker);
  }
  for (const card of player.hand) {
    if (card.kind === "market") {
      schedule(registry.get(card.defId), null);
    }
  }

  scheduled.sort(
    (left, right) =>
      left.definition.priority - right.definition.priority || left.order - right.order,
  );

  for (const { definition, joker } of scheduled) {
    if (joker !== null) {
      events.push({
        type: "JOKER_TRIGGERED",
        playerId: actorId,
        jokerId: joker.instanceId === "" ? joker.defId : joker.instanceId,
        summary: jokerSummary(joker, definition),
      });
    }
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
  }

  const chipDelta = modifiers.chipDelta ?? 0;
  if (Number.isFinite(chipDelta)) {
    player.chips = Math.max(0, player.chips + chipDelta);
  } else if (player.chips < 0) {
    player.chips = 0;
  }

  return { events, modifiers };
}
