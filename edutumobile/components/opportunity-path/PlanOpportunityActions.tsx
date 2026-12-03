import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { useTranslation } from 'react-i18next';
import { Bookmark, CircleCheck, ListChecks } from 'lucide-react-native';

import { useTheme } from '../context/ThemeContext';
import { OpportunityActionList, OpportunityActionRow } from '../opportunity/OpportunityActionList';
import { createJourneyRequestKey, mutateOpportunityJourney } from '@edutu/core/src/services/opportunityJourney';

type PlanAction = 'pursue' | 'shortlist' | 'submitted';

const SUBMITTABLE_STATES = ['shortlisted', 'pursuing', 'preparing', 'ready_to_apply', 'application_opened'];

export default function PlanOpportunityActions({ opportunityId, onSignIn }: { opportunityId: string; onSignIn: () => void }) {
  const { userId, getToken } = useAuth();
  const router = useRouter();
  const { colors } = useTheme();
  const { t } = useTranslation('opps');
  const owner = useRef('');
  const ownerKey = JSON.stringify([userId, opportunityId]);
  useEffect(() => {
    owner.current = ownerKey;
    return () => { owner.current = ''; };
  }, [ownerKey]);

  const requests = useRef(new Map<string, string>());
  const inFlight = useRef(new Set<string>());
  const [pending, setPending] = useState<{ owner: string; action: PlanAction } | null>(null);
  const [error, setError] = useState<{ owner: string; message: string } | null>(null);
  const busy = pending?.owner === ownerKey ? pending.action : null;

  const add = async (action: PlanAction) => {
    if (owner.current !== ownerKey || inFlight.current.has(ownerKey)) return;
    if (!userId) { onSignIn(); return; }

    inFlight.current.add(ownerKey);
    setPending({ owner: ownerKey, action });
    setError(null);
    const signature = `${ownerKey}:${action}`;
    const idempotencyKey = requests.current.get(signature) ?? createJourneyRequestKey();
    requests.current.set(signature, idempotencyKey);

    try {
      const item = await mutateOpportunityJourney({
        userId,
        getAuthToken: getToken,
        body: { opportunityId, action: action === 'pursue' ? 'pursue' : 'shortlist', idempotencyKey },
      });
      if (owner.current !== ownerKey) return;

      if (action === 'submitted' && SUBMITTABLE_STATES.includes(item.journey.state)) {
        await mutateOpportunityJourney({
          userId,
          getAuthToken: getToken,
          journeyId: item.journey.id,
          action: 'application-confirmed',
          body: { expectedVersion: item.journey.version, idempotencyKey: `${idempotencyKey}:confirmed` },
        });
      }
      requests.current.delete(signature);
      if (owner.current === ownerKey) router.push({ pathname: '/my-plan/[id]', params: { id: item.journey.id } });
    } catch (cause) {
      if (owner.current === ownerKey) {
        setError({
          owner: ownerKey,
          message: cause instanceof Error ? cause.message : t('detail.plan.error', { defaultValue: 'Couldn’t update My Plan. Try again.' }),
        });
      }
    } finally {
      inFlight.current.delete(ownerKey);
      setPending((current) => current?.owner === ownerKey ? null : current);
    }
  };

  const confirmSubmission = () => {
    if (!userId) { onSignIn(); return; }
    Alert.alert(
      t('detail.plan.confirmTitle', { defaultValue: 'Did you submit your application?' }),
      t('detail.plan.confirmBody', { defaultValue: 'Confirm after submitting it on the provider’s website.' }),
      [
        { text: t('detail.plan.cancel', { defaultValue: 'Not yet' }), style: 'cancel' },
        { text: t('detail.plan.confirm', { defaultValue: 'Yes, I submitted' }), onPress: () => { void add('submitted'); } },
      ],
    );
  };

  return (
    <OpportunityActionList title={t('detail.plan.title', { defaultValue: 'My Plan' })}>
      <OpportunityActionRow icon={ListChecks} label={t('detail.plan.start', { defaultValue: 'Start application plan' })}
        detail={t('detail.plan.checklist', { defaultValue: 'Get a checklist and track your deadline' })}
        busy={busy === 'pursue'} disabled={busy !== null} onPress={() => { void add('pursue'); }} />
      <OpportunityActionRow icon={Bookmark} label={t('detail.plan.shortlist', { defaultValue: 'Add to shortlist' })}
        busy={busy === 'shortlist'} disabled={busy !== null} onPress={() => { void add('shortlist'); }} />
      <OpportunityActionRow icon={CircleCheck} label={t('detail.plan.submitted', { defaultValue: 'Mark as submitted' })}
        busy={busy === 'submitted'} disabled={busy !== null} onPress={confirmSubmission} />
      {error?.owner === ownerKey ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.error }]}>{error.message}</Text>
      ) : null}
    </OpportunityActionList>
  );
}

const styles = StyleSheet.create({
  error: { paddingHorizontal: 12, paddingVertical: 9, fontSize: 13 },
});
