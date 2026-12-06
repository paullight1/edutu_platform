export function parseAdminCursor(cursor: string | undefined) {
  if (!cursor) return null;

  try {
    const [value, id] = Buffer.from(cursor, "base64url")
      .toString("utf8")
      .split("|");

    if (!value || !id) return null;
    return { value, id };
  } catch {
    return null;
  }
}

export function buildAdminCursor(row: Record<string, unknown>, column: string) {
  const value = row[column];
  if (!value || !row.id) return null;
  return Buffer.from(`${String(value)}|${String(row.id)}`).toString(
    "base64url",
  );
}
