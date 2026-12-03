// Keep the mobile routes and implementation available for a later rollout.
export const MOBILE_COMMUNITY_ENABLED = false;

export function isMobileCommunityRoute(value: unknown): boolean {
  return typeof value === 'string' && /^\/(?:\(app\)\/)?(?:discussions|community)(?:[/?#]|$)/i.test(value);
}

export function isMobileCommunityNotification(data?: Record<string, unknown> | null): boolean {
  if (!data) return false;
  return (typeof data.kind === 'string' && /^community(?:-|$)/i.test(data.kind))
    || isMobileCommunityRoute(data.url)
    || isMobileCommunityRoute(data.actionRoute);
}
