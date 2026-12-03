import type { Opportunity } from '@edutu/core/src/types/opportunity';

// The most recently tapped card can seed the detail route without putting
// content or a personalized match score into the navigation URL.
let preview: { item: Opportunity; userId?: string; expiresAt: number } | undefined;

export function rememberOpportunityPreview(item: Opportunity, userId?: string) {
  preview = { item, userId, expiresAt: Date.now() + 30_000 };
}

export function getOpportunityPreview(id: string, userId?: string): Opportunity | null {
  if (preview?.item.id === id && preview.userId === userId && preview.expiresAt > Date.now()) {
    return preview.item;
  }
  return null;
}
