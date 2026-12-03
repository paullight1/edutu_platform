import { pool } from "../db";
import { tokenLimit, withinFreeBudget } from "../ai/free-chat-budget";

function configuredLimit(value: string | undefined, fallback: number) {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 10_000_000
    ? parsed
    : fallback;
}

export async function withFreeChatQuota<T>(
  userId: string,
  run: () => Promise<T>,
) {
  const daily = configuredLimit(process.env.FREE_CHAT_DAILY_TOKENS, 65_536);
  const turn = Math.min(
    daily,
    configuredLimit(process.env.FREE_CHAT_TURN_TOKENS, 24_576),
  );
  if (!turn) throw tokenLimit("Free chat is unavailable today.");
  const { rows } = await pool.query<{ day: string; reservation: number }>(
    `
    insert into coach_daily_tokens (user_id, usage_day, tokens, reservation)
    values ($1, (now() at time zone 'UTC')::date, $2::int, $2::int)
    on conflict (user_id, usage_day) do update set
      reservation = least(excluded.tokens, $3 - coach_daily_tokens.tokens),
      tokens = least(coach_daily_tokens.tokens + excluded.tokens, $3)
    where coach_daily_tokens.tokens < $3
    returning usage_day::text as day, reservation`,
    [userId, turn, daily],
  );
  if (!rows.length)
    throw tokenLimit(
      "Your free chat token budget is in use or exhausted. Try later. It resets at midnight UTC.",
    );
  const { day, reservation } = rows[0];
  return withinFreeBudget(reservation, run, async (spent) => {
    await pool.query(
      "update coach_daily_tokens set tokens = tokens + $3 where user_id = $1 and usage_day = $2::date",
      [userId, day, spent - reservation],
    );
  });
}
