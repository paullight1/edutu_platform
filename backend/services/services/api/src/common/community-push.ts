// This switch only controls mobile delivery. Web and inbox records remain available.
export function isMobileCommunityPushEnabled(): boolean {
  return process.env.MOBILE_COMMUNITY_PUSH_ENABLED === "true";
}
