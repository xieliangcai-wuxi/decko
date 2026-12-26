import { ClientIntentSchema } from "@decko/shared";
import { describe, expect, it } from "vitest";

describe("shared protocol contract", () => {
  it("validates a RAISE intent", () => {
    const parsed = ClientIntentSchema.safeParse({ type: "RAISE", amount: 8 });
    expect(parsed.success).toBe(true);
  });

  it("rejects non-positive RAISE amounts", () => {
    const parsed = ClientIntentSchema.safeParse({ type: "RAISE", amount: 0 });
    expect(parsed.success).toBe(false);
  });
});
