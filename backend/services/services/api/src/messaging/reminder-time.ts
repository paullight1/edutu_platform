import { DateTime, IANAZone } from "luxon";

export function reminderZone(timezone?: string | null) {
  return timezone && IANAZone.isValidZone(timezone) ? timezone : "UTC";
}

export function displayReminderTime(instant: Date, timezone: string) {
  return (
    DateTime.fromJSDate(instant, { zone: timezone }).toFormat(
      "ccc, d LLL yyyy 'at' HH:mm",
    ) +
    " " +
    timezone
  );
}

// Resolve calendar phrases against the original message, including month and DST boundaries.
export function reminderTime(input: string, timezone: string, now: Date) {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/^(?:on|by)\s+/, "");
  const parts =
    /^(.+?)(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/.exec(text);
  if (!parts) return null;
  const [, day, h, m, period] = parts;
  let hours = h === undefined ? 9 : Number(h);
  const minutes = Number(m ?? 0);
  if (minutes > 59 || hours > 23 || (period && (hours < 1 || hours > 12)))
    return null;
  if (period) hours = (hours % 12) + (period === "pm" ? 12 : 0);
  const base = DateTime.fromJSDate(now, { zone: timezone });
  let date = base.startOf("day");
  const relative = /^in (?:an? |(\d{1,3}) )(day|week|month)s?$/.exec(day);
  if (/^\d{4}-\d{2}-\d{2}$/.test(day))
    date = DateTime.fromISO(day, { zone: timezone });
  else if (day === "tomorrow") date = date.plus({ days: 1 });
  else if (day === "next month")
    date = date.plus({ months: 1 }).startOf("month");
  else if (day === "next week") date = date.plus({ weeks: 1 }).startOf("week");
  else if (relative)
    date = date.plus({ [relative[2] + "s"]: Number(relative[1] ?? 1) });
  else if (day !== "today") return null;
  const local = date.set({
    hour: hours,
    minute: minutes,
    second: 0,
    millisecond: 0,
  });
  if (
    !local.isValid ||
    local.hour !== hours ||
    local.getPossibleOffsets().length !== 1 ||
    local <= base ||
    local > base.plus({ years: 1 })
  )
    return null;
  return local.toJSDate();
}
