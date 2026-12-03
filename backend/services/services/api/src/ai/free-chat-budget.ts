import { AsyncLocalStorage } from "node:async_hooks";
import { HttpException } from "@nestjs/common";

export function tokenLimit(message: string) {
  return new HttpException({ code: "free_token_limit", message }, 429);
}

interface TurnBudget {
  limit: number;
  spent: number;
  closed: boolean;
}
const active = new AsyncLocalStorage<TurnBudget>();

export function currentFreeBudget() {
  return active.getStore();
}

// Applied to the serialized provider request, including system instructions,
// tool schemas and provider framing. UTF-8 bytes conservatively bound input
// tokens; output always needs a provider-enforced cap.
export function authorizeProviderAttempt(body: BodyInit | null | undefined) {
  const budget = active.getStore();
  if (!budget) return;
  const payload = typeof body === "string" ? JSON.parse(body) : {};
  const output =
    payload.max_tokens ??
    payload.max_completion_tokens ??
    payload.generationConfig?.maxOutputTokens;
  const estimate =
    Buffer.byteLength(typeof body === "string" ? body : "") +
    128 +
    Number(output);
  if (
    budget.closed ||
    !Number.isSafeInteger(output) ||
    output < 1 ||
    estimate > budget.limit - budget.spent
  ) {
    throw tokenLimit(
      "This question exceeds the free per-message budget. Try a shorter, more specific question.",
    );
  }
  budget.spent += estimate;
  // Failed/aborted attempts and missing usage keep their full estimate.
  return (reported: unknown) => {
    if (
      typeof reported === "number" &&
      Number.isSafeInteger(reported) &&
      reported > 0
    ) {
      budget.spent += reported - estimate;
    }
  };
}

export async function withinFreeBudget<T>(
  limit: number,
  run: () => Promise<T>,
  settle: (spent: number) => Promise<void>,
) {
  const budget = { limit, spent: 0, closed: false };
  try {
    return await active.run(budget, run);
  } finally {
    budget.closed = true;
    // A failed reconciliation leaves the original reservation in place.
    await settle(budget.spent).catch(() =>
      console.warn("Coach token reservation retained after settlement failure"),
    );
  }
}
