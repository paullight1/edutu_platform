import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pause, Play, Square, Timer } from 'lucide-react-native';

import { useTheme } from '../context/ThemeContext';
import { OpportunityActionIcon, OpportunityActionRow } from './OpportunityActionList';
import {
  APPLICATION_FOCUS_MINUTES,
  controlApplicationFocus,
  type ApplicationFocusControl,
  getApplicationFocus,
  startApplicationFocus,
} from '../../lib/applicationFocus';
import { hasWidgetsNativeModule } from '../../lib/widgetsNative';

type FocusSession = NonNullable<Awaited<ReturnType<typeof getApplicationFocus>>>;

export function ApplicationFocusAction({ opportunityId }: { opportunityId: string }) {
  const { colors } = useTheme();
  const router = useRouter();
  const { t } = useTranslation('opps');
  const supported = hasWidgetsNativeModule();
  const [session, setSession] = useState<FocusSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const runningAction = useRef(false);
  const expiresAt = session?.pausedAt === undefined ? session?.endsAt : undefined;

  useFocusEffect(useCallback(() => {
    if (!supported) return;
    let visible = true;
    const refresh = () => {
      void getApplicationFocus().then((current) => {
        if (visible) setSession(current);
      }).catch(() => undefined);
    };
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const timeout = expiresAt === undefined ? undefined : setTimeout(refresh, Math.max(0, expiresAt - Date.now()));
    return () => {
      visible = false;
      if (timeout !== undefined) clearTimeout(timeout);
      subscription.remove();
    };
  }, [expiresAt, supported]));

  if (!supported) return null;

  const handleFocus = async (action: 'start' | ApplicationFocusControl) => {
    if (runningAction.current) return;
    runningAction.current = true;
    setBusy(true);
    setError(false);
    try {
      if (action === 'start') {
        setSession(await startApplicationFocus(opportunityId));
      } else if (session?.opportunityId === opportunityId) {
        setSession(await controlApplicationFocus(action, session));
      }
    } catch {
      setError(true);
    } finally {
      runningAction.current = false;
      setBusy(false);
    }
  };

  const paused = session?.pausedAt !== undefined;
  const toggleLabel = paused
    ? t('detail.focus.resume', { defaultValue: 'Resume' })
    : t('detail.focus.pause', { defaultValue: 'Pause' });
  const ToggleIcon = paused ? Play : Pause;

  return (
    <>
      {session?.opportunityId === opportunityId ? (
        <View style={[styles.active, { borderTopColor: colors.border }]}>
          <View style={styles.summary}>
            <OpportunityActionIcon icon={Timer} />
            <View style={styles.summaryCopy}>
              <Text style={[styles.title, { color: colors.foreground }]}>
                {t('detail.focus.session', { defaultValue: 'Focus session' })}
              </Text>
              <FocusCountdown session={session} />
            </View>
          </View>
          <View style={styles.controls}>
            <Pressable accessibilityRole="button" accessibilityLabel={toggleLabel}
              accessibilityState={{ disabled: busy, busy }} disabled={busy}
              onPress={() => { void handleFocus(paused ? 'resume' : 'pause'); }}
              style={({ pressed }) => [styles.control, { backgroundColor: colors.muted }, pressed && styles.pressed]}>
              {busy ? <ActivityIndicator size="small" color={colors.foreground} /> : (
                <>
                  <ToggleIcon size={14} color={colors.foreground} />
                  <Text style={[styles.controlLabel, { color: colors.foreground }]}>{toggleLabel}</Text>
                </>
              )}
            </Pressable>
            <Pressable accessibilityRole="button"
              accessibilityLabel={t('detail.focus.end', { defaultValue: 'End focus session' })}
              accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => { void handleFocus('end'); }}
              style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
              <Square size={13} color={colors.error} />
              <Text style={[styles.controlLabel, { color: colors.error }]}>{t('detail.focus.stop', { defaultValue: 'End' })}</Text>
            </Pressable>
          </View>
        </View>
      ) : session ? (
        <OpportunityActionRow icon={Timer} label={t('detail.focus.viewActive', { defaultValue: 'View active focus session' })}
          onPress={() => router.push({ pathname: '/opportunities/[id]', params: { id: session.opportunityId } })} />
      ) : (
        <OpportunityActionRow icon={Timer} label={t('detail.focus.startLabel', { defaultValue: 'Start focus timer' })}
          detail={t('detail.focus.duration', { defaultValue: '{{minutes}} minutes', minutes: APPLICATION_FOCUS_MINUTES })}
          hint={t('detail.focus.hint', { defaultValue: 'Shows a timer on the Lock Screen and Dynamic Island.' })}
          busy={busy} disabled={busy} onPress={() => { void handleFocus('start'); }} />
      )}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.error }]}>
          {t('detail.focus.error', { defaultValue: 'Couldn’t update the timer. Check that Live Activities are enabled.' })}
        </Text>
      ) : null}
    </>
  );
}

function FocusCountdown({ session }: { session: FocusSession }) {
  const { colors } = useTheme();
  const { t } = useTranslation('opps');
  const [now, setNow] = useState(Date.now);
  const paused = session.pausedAt !== undefined;

  useFocusEffect(useCallback(() => {
    if (paused) return;
    let interval: ReturnType<typeof setInterval> | undefined;
    const update = (active: boolean) => {
      if (interval !== undefined) clearInterval(interval);
      interval = undefined;
      if (!active) return;
      setNow(Date.now());
      interval = setInterval(() => setNow(Date.now()), 1000);
    };
    update(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const subscription = AppState.addEventListener('change', (state) => update(state === 'active'));
    return () => {
      if (interval !== undefined) clearInterval(interval);
      subscription.remove();
    };
  }, [paused, session.endsAt]));

  const seconds = Math.max(0, Math.ceil((session.endsAt - (session.pausedAt ?? now)) / 1000));
  const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const remaining = t('detail.focus.remaining', {
    defaultValue: '{{minutes}} minutes {{seconds}} seconds remaining',
    minutes: Math.floor(seconds / 60),
    seconds: seconds % 60,
  });
  const pausedLabel = t('detail.focus.paused', { defaultValue: 'Paused' });
  return (
    <Text accessibilityLabel={paused ? `${pausedLabel}. ${remaining}` : remaining}
      style={[styles.countdown, { color: colors.textSecondary }]}>
      {paused ? `${pausedLabel} · ` : ''}{countdown}
    </Text>
  );
}

const styles = StyleSheet.create({
  active: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: 10, borderTopWidth: StyleSheet.hairlineWidth },
  summary: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 142 },
  summaryCopy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '600' },
  countdown: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  control: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    minHeight: 44, minWidth: 48, paddingHorizontal: 9, borderRadius: 9, gap: 5,
  },
  controlLabel: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.65 },
  error: { fontSize: 13, paddingHorizontal: 12, paddingVertical: 9 },
});
