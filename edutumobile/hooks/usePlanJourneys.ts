import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { useFocusEffect } from 'expo-router';
import { listOpportunityJourneys } from '@edutu/core/src/services/opportunityJourney';
import type { OpportunityJourneyReadResult, OpportunityJourneyView, OpportunityPublicStage } from '@edutu/core/src/types/opportunityJourney';

type StageResult = OpportunityJourneyReadResult<OpportunityJourneyView[]>;
type PlanReads = Partial<Record<OpportunityPublicStage, StageResult>>;

export function usePlanJourneys(stages: readonly OpportunityPublicStage[], active = true) {
  const { userId, getToken } = useAuth();
  const token = useRef(getToken);
  useEffect(() => { token.current = getToken; }, [getToken]);
  const stageKey = stages.join(',');
  const key = `${userId}:${stageKey}`;
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [state, setState] = useState<{ key: string; reads: PlanReads; loading: boolean; completedRefresh: number }>({
    key: '', reads: {}, loading: true, completedRefresh: 0,
  });
  const refresh = useCallback(() => setRefreshIndex(value => value + 1), []);

  useFocusEffect(useCallback(() => {
    if (!active) return;
    let currentRequest = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    setState(previous => ({
      ...previous, key, reads: previous.key === key ? previous.reads : {}, loading: Boolean(userId),
    }));
    if (userId) {
      const requestedStages = stageKey.split(',') as OpportunityPublicStage[];
      void Promise.all(requestedStages.map(async stage => {
        try {
          const result = await Promise.race([
            listOpportunityJourneys({ userId, stage, getAuthToken: () => token.current() }),
            new Promise<never>((_, reject) => {
              timers.push(setTimeout(() => reject(new Error('Plan request timed out')), 15000));
            }),
          ]);
          return [stage, result] as const;
        } catch {
          return [stage, { data: null, isStale: false, source: 'none' } as StageResult] as const;
        }
      })).then(entries => {
        timers.forEach(clearTimeout);
        if (currentRequest) setState({ key, reads: Object.fromEntries(entries), loading: false, completedRefresh: refreshIndex });
      });
    }
    return () => {
      currentRequest = false;
      timers.forEach(clearTimeout);
    };
  }, [key, stageKey, userId, refreshIndex, active]));

  const current = state.key === key;
  return {
    reads: current ? state.reads : {},
    loading: Boolean(userId) && (!current || state.loading),
    refreshing: Boolean(userId) && active && refreshIndex !== state.completedRefresh,
    signedIn: Boolean(userId),
    refresh,
  };
}
