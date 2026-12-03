import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getApplicationFocusFactory,
  type ApplicationFocusProps,
} from '../widgets/ApplicationFocusActivity';

export const APPLICATION_FOCUS_MINUTES = 25;
const FOCUS_DURATION_MS = APPLICATION_FOCUS_MINUTES * 60_000;
const STORAGE_KEY = 'edutu-application-focus-v1';

export type ApplicationFocusControl = 'pause' | 'resume' | 'end';

type Session = {
  id: string;
  opportunityId: string;
  startedAt: number;
  endsAt: number;
  pausedAt?: number;
  controlKey: number;
};
let pending = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

function content(session: Omit<Session, 'id'>): ApplicationFocusProps {
  return {
    startedAt: session.startedAt,
    endsAt: session.endsAt,
    pausedAt: session.pausedAt,
    controlsUrl: `edutu://focus-control?id=${encodeURIComponent(session.opportunityId)}&focusKey=${session.controlKey}`,
  };
}

async function currentSession(): Promise<Session | null> {
  const factory = getApplicationFocusFactory();
  if (!factory) return null;

  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  let session: Partial<Session> | null = null;
  if (stored) {
    try {
      session = JSON.parse(stored);
    } catch {
      // A stale or incomplete record can be discarded.
    }
  }

  const instances = factory.getInstances();
  if (
    typeof session?.id === 'string' &&
    typeof session.opportunityId === 'string' &&
    typeof session.endsAt === 'number' &&
    (session.pausedAt !== undefined || session.endsAt > Date.now()) &&
    instances.some((instance) => instance.getId() === session.id)
  ) {
    const startedAt = session.startedAt ?? session.endsAt - FOCUS_DURATION_MS;
    return {
      id: session.id,
      opportunityId: session.opportunityId,
      startedAt,
      endsAt: session.endsAt,
      pausedAt: session.pausedAt,
      controlKey: session.controlKey ?? startedAt,
    };
  }

  await Promise.all(instances.map((instance) => instance.end('immediate')));
  if (stored) await AsyncStorage.removeItem(STORAGE_KEY);
  return null;
}

export function getApplicationFocus() {
  return serialize(currentSession);
}

export function startApplicationFocus(opportunityId: string) {
  return serialize(async () => {
    const factory = getApplicationFocusFactory();
    if (!factory) throw new Error('Live Activities are unavailable');
    const current = await currentSession();
    if (current) return current;

    const startedAt = Date.now();
    const endsAt = startedAt + FOCUS_DURATION_MS;
    const timer = { startedAt, endsAt, opportunityId, controlKey: startedAt };
    const activity = factory.start(
      content(timer),
      `edutu://opportunity/${encodeURIComponent(opportunityId)}`,
      new Date(endsAt),
    );
    const session = { ...timer, id: activity.getId() };
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch (error) {
      await activity.end('immediate').catch(() => undefined);
      throw error;
    }
    return session;
  });
}

export function controlApplicationFocus(
  action: ApplicationFocusControl,
  target: { opportunityId: string; controlKey: number },
) {
  return serialize(async () => {
    const session = await currentSession();
    if (!session || session.opportunityId !== target.opportunityId || session.controlKey !== target.controlKey) {
      return session;
    }
    const activity = getApplicationFocusFactory()?.getInstances().find((item) => item.getId() === session.id);
    if (!activity) return null;

    if (action === 'end') {
      await activity.end('immediate');
      await AsyncStorage.removeItem(STORAGE_KEY);
      return null;
    }

    const now = Date.now();
    let next: Session;
    if (action === 'pause' && session.pausedAt === undefined && now < session.endsAt) {
      next = { ...session, pausedAt: now };
    } else if (action === 'resume' && session.pausedAt !== undefined) {
      const shift = Math.max(0, now - session.pausedAt);
      next = { ...session, startedAt: session.startedAt + shift, endsAt: session.endsAt + shift, pausedAt: undefined };
    } else {
      return session;
    }

    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    try {
      await activity.update(content(next), next.pausedAt === undefined ? new Date(next.endsAt) : undefined);
    } catch (error) {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(session)).catch(() => undefined);
      throw error;
    }
    return next;
  });
}

export function endApplicationFocus() {
  return serialize(async () => {
    const instances = getApplicationFocusFactory()?.getInstances() ?? [];
    await Promise.all(instances.map((instance) => instance.end('immediate')));
    await AsyncStorage.removeItem(STORAGE_KEY);
  });
}
