import { SupabaseClient } from '@supabase/supabase-js';
import { GetAuthToken, requestProductApi } from './productApi';

export interface DeadlineItem {
  id: string;
  title: string;
  organization: string;
  deadline: string;
  type: 'applied' | 'bookmarked';
  opportunityId: string;
  daysRemaining: number;
  status?: string;
}

function getDaysRemaining(deadline?: string | null): number {
  return deadline
    ? Math.ceil((new Date(deadline).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : 999;
}

function getApiRows(payload: any): any[] | null {
  if (!payload) return null;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.deadlines)) return payload.deadlines;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.data)) return payload.data;
  return null;
}

function normaliseApiDeadline(row: any): DeadlineItem | null {
  if (row.type === 'goal') return null;

  const opportunity = row.opportunity || row.opportunities || row;
  const deadline = row.deadline || opportunity.deadline || opportunity.close_date || '';
  const type = row.type === 'bookmark' || row.type === 'bookmarked' || row.source === 'bookmark' || row.source === 'bookmarked'
    ? 'bookmarked'
    : 'applied';
  const opportunityId = row.opportunityId || row.opportunity_id || row.sourceId || opportunity.id || '';

  if (!opportunityId) return null;

  return {
    id: row.id || `${type}-${opportunityId}`,
    title: row.title || opportunity.title || 'Opportunity',
    organization: row.organization || opportunity.organization || 'Unknown',
    deadline,
    type,
    opportunityId,
    daysRemaining: typeof row.daysUntil === 'number'
      ? row.daysUntil
      : typeof row.daysRemaining === 'number'
        ? row.daysRemaining
        : getDaysRemaining(deadline),
    status: row.status,
  };
}

export async function fetchOpportunityDeadlines(
  _supabase: SupabaseClient,
  userId: string,
  getAuthToken?: GetAuthToken,
): Promise<DeadlineItem[]> {
  const payload = await requestProductApi<any>('/me/deadlines', undefined, getAuthToken);
  const apiRows = getApiRows(payload);
  if (apiRows) {
    return apiRows
      .map(normaliseApiDeadline)
      .filter((deadline): deadline is DeadlineItem => Boolean(deadline?.deadline))
      .sort((a, b) => new Date(a.deadline).getTime() - new Date(b.deadline).getTime());
  }

  // `/me/deadlines` is the canonical API aggregation for applied and saved
  // opportunities. Never fall back to direct legacy bookmark/application
  // tables: that can make native reminders disagree with the web account.
  return [];
}
