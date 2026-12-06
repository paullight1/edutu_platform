import { isPublicOpportunityRow } from "../opportunities/opportunity-visibility";

export function openOpportunity(
  row: Record<string, unknown> | null,
): row is Record<string, unknown> & { title: string } {
  if (!row || typeof row.title !== "string" || !isPublicOpportunityRow(row))
    return false;
  const deadline = row.close_date ?? row.closeDate ?? row.deadline;
  if (deadline instanceof Date || typeof deadline === "string") {
    const date = new Date(deadline);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) >= new Date().toISOString().slice(0, 10)
    );
  }
  return true;
}
