import type { LiveActivityFactory } from 'expo-widgets';

export type ApplicationFocusProps = {
  startedAt: number;
  endsAt: number;
  pausedAt?: number;
  controlsUrl?: string;
};

export function getApplicationFocusFactory(): LiveActivityFactory<ApplicationFocusProps> | null {
  return null;
}
