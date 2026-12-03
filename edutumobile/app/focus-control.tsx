import { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { controlApplicationFocus } from '../lib/applicationFocus';

export default function FocusControlRoute() {
  const router = useRouter();
  const { id, focusKey, action } = useLocalSearchParams<{ id?: string; focusKey?: string; action?: string }>();

  useEffect(() => {
    let active = true;
    async function applyControl() {
      const controlKey = Number(focusKey);
      if (typeof id === 'string' && Number.isSafeInteger(controlKey) && controlKey > 0
        && (action === 'pause' || action === 'resume' || action === 'end')) {
        await controlApplicationFocus(action, { opportunityId: id, controlKey }).catch(() => undefined);
      }
      if (!active) return;
      if (typeof id === 'string' && id) router.replace({ pathname: '/opportunities/[id]', params: { id } });
      else router.replace('/');
    }
    void applyControl();
    return () => { active = false; };
  }, [action, focusKey, id, router]);

  return null;
}
