// Greetings only need the learner's given name. Profile rows historically used
// "Edutu User" as a placeholder when Clerk supplied no name.
export function learnerName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (!name || /^edutu user$/i.test(name) || /[@\p{Cc}\p{Cf}]/u.test(name))
    return null;
  const first = name.split(/\s+/u)[0];
  return /^[\p{L}\p{M}][\p{L}\p{M}’'.-]{0,49}$/u.test(first) ? first : null;
}
