import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { useTranslation } from 'react-i18next';
import { confirmTrackedApplication, openTrackedApplication } from '../packages/core/src/services/applications';
import type { GetAuthToken } from '../packages/core/src/services/productApi';

const HANDOFF_KEY = '@edutu:application-handoff:v1';
const HANDOFF_TTL_MS = 24 * 60 * 60 * 1000;

type PendingHandoff = { userId: string; opportunityId: string; startedAt: number };
type Draft = Awaited<ReturnType<typeof openTrackedApplication>>;
type ActiveHandoff = {
  pending: PendingHandoff;
  opened: Promise<void>;
  draft: Promise<Draft>;
  record?: Draft;
};
let activeHandoff: ActiveHandoff | undefined;
let opening = false;
let storageQueue = Promise.resolve();

function writeHandoff(pending: PendingHandoff) {
  storageQueue = storageQueue.then(() =>
    AsyncStorage.setItem(HANDOFF_KEY, JSON.stringify(pending))).catch(() => undefined);
  return storageQueue;
}

function clearHandoff(pending: PendingHandoff) {
  if (activeHandoff?.pending === pending) activeHandoff = undefined;
  storageQueue = storageQueue.then(async () => {
    if (await AsyncStorage.getItem(HANDOFF_KEY) === JSON.stringify(pending)) {
      await AsyncStorage.removeItem(HANDOFF_KEY);
    }
  }).catch(() => undefined);
}

async function readHandoff(userId: string): Promise<PendingHandoff | null> {
  await storageQueue;
  try {
    const pending = JSON.parse(await AsyncStorage.getItem(HANDOFF_KEY) || 'null') as PendingHandoff | null;
    if (!pending || typeof pending.userId !== 'string' || typeof pending.opportunityId !== 'string' ||
        !pending.opportunityId || !Number.isFinite(pending.startedAt)) return null;
    if (pending.startedAt > Date.now() || Date.now() - pending.startedAt >= HANDOFF_TTL_MS) {
      clearHandoff(pending);
      return null;
    }
    return pending.userId === userId ? pending : null;
  } catch {
    return null;
  }
}

export function useApplicationHandoff(userId: string | null | undefined, getToken: GetAuthToken) {
  const { t } = useTranslation('common');
  const owner = useRef(userId);
  useLayoutEffect(() => {
    owner.current = userId;
    return () => { owner.current = undefined; };
  }, [userId]);
  return useCallback(async (opportunityId: string, rawUrl: string) => {
    if (!userId || opening) return;
    opening = true;
    const pending = { userId, opportunityId, startedAt: Date.now() };
    const url = rawUrl.replace(/[\s\u200B\u200C\u200D\uFEFF]+/g, '');
    const opened = Promise.resolve().then(async () => {
      if (!/^https?:\/\//i.test(url)) throw new Error('Invalid application URL');
      await writeHandoff(pending);
      if (owner.current !== userId) throw new Error('Application handoff ended');
      return Linking.openURL(url);
    });
    const draft = opened.then(() => openTrackedApplication(opportunityId, async () => {
      if (owner.current !== userId) return null;
      const token = await getToken();
      return owner.current === userId ? token : null;
    })).catch(() => null);
    const attempt: ActiveHandoff = { pending, opened, draft };
    activeHandoff = attempt;
    void draft.then(record => { attempt.record = record; });
    try {
      await opened;
    } catch {
      clearHandoff(pending);
      Alert.alert(t('applicationConfirmation.openFailed', { defaultValue: 'Unable to open application' }),
        t('applicationConfirmation.checkLink', { defaultValue: 'Please check the application link and try again.' }));
    } finally {
      opening = false;
    }
  }, [getToken, t, userId]);
}

export function useApplicationConfirmation(userId: string | null | undefined, getToken: GetAuthToken) {
  const { t } = useTranslation('common');
  const latest = useRef({ userId, getToken, t });
  useLayoutEffect(() => {
    latest.current = { userId, getToken, t };
  }, [userId, getToken, t]);

  useEffect(() => {
    if (!userId) return;
    const ownerId = userId;
    let active = true;
    let left = AppState.currentState === 'background' || AppState.currentState === 'inactive';
    let shownAt: number | undefined;
    const stillOwned = () => active && latest.current.userId === userId;
    const tokenForOwner = async () => {
      if (!stillOwned()) return null;
      const token = await latest.current.getToken();
      return stillOwned() ? token : null;
    };

    function prompt(pending: PendingHandoff, attempt?: ActiveHandoff) {
      if (!stillOwned() || shownAt === pending.startedAt) return;
      if (Date.now() - pending.startedAt >= HANDOFF_TTL_MS) {
        clearHandoff(pending);
        return;
      }
      shownAt = pending.startedAt;
      if (attempt?.record && attempt.record.status !== 'draft') {
        clearHandoff(pending);
        return;
      }
      const translate = latest.current.t;
      let saving = false;
      let draft = attempt?.draft;
      const confirm = async () => {
        if (saving || !stillOwned()) return;
        saving = true;
        try {
          let record = await draft;
          draft = undefined;
          if (!stillOwned()) return;
          record ??= await openTrackedApplication(pending.opportunityId, tokenForOwner);
          if (!stillOwned()) return;
          if (record && await confirmTrackedApplication(record, tokenForOwner)) {
            clearHandoff(pending);
            return;
          }
        } catch {
          // Keep the handoff available for retry and let the server own the status.
        } finally {
          saving = false;
        }
        if (stillOwned()) {
          Alert.alert(
            translate('applicationConfirmation.saveFailed', { defaultValue: 'Could not confirm submission' }),
            translate('applicationConfirmation.retryBody', { defaultValue: 'Check your connection and try again.' }),
            [
              { text: translate('actions.notNow', { defaultValue: 'Not now' }), style: 'cancel' },
              { text: translate('actions.retry', { defaultValue: 'Retry' }), onPress: () => void confirm() },
            ],
          );
        }
      };
      Alert.alert(
        translate('applicationConfirmation.title', { defaultValue: 'Did you submit your application?' }),
        translate('applicationConfirmation.body', { defaultValue: 'Confirm only after submitting the form on the provider’s website.' }),
        [
          { text: translate('applicationConfirmation.notYet', { defaultValue: 'Not yet' }), style: 'cancel', onPress: () => clearHandoff(pending) },
          { text: translate('applicationConfirmation.yes', { defaultValue: 'Yes, I submitted it' }), onPress: () => void confirm() },
        ],
      );
    }

    async function recover() {
      const pending = await readHandoff(ownerId);
      if (pending && !activeHandoff) prompt(pending);
    }

    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        left = true;
        return;
      }
      if (!left) return;
      left = false;
      const attempt = activeHandoff;
      if (attempt?.pending.userId === userId) {
        void attempt.opened.then(() => {
          if (activeHandoff === attempt) prompt(attempt.pending, attempt);
        }).catch(() => undefined);
      } else {
        void recover();
      }
    });
    if (!left) void recover();

    return () => {
      active = false;
      subscription.remove();
    };
  }, [userId]);
}
