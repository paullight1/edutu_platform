import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, TextInput } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useUser } from '@clerk/clerk-expo';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../components/context/ThemeContext';
import { ScreenHeader } from '../../../components/ui/ScreenHeader';
import { fetchEvent, joinEvent, readCachedEvents, type EdutuEvent } from '../../../lib/events';

export default function EventDetailScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <EventDetail key={slug} slug={slug} />;
}

function EventDetail({ slug }: { slug: string }) {
  const { user } = useUser();
  const { colors } = useTheme();
  const { t, i18n } = useTranslation('common');
  const [event, setEvent] = useState<EdutuEvent | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [email, setEmail] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState<{ url?: string } | null>(null);
  const [joinError, setJoinError] = useState('');
  const joinRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readCachedEvents().then(items => {
      const cached = items?.find(item => item.slug === slug);
      if (cached && !controller.signal.aborted) setEvent(current => current?.slug === slug ? current : cached);
    });
    void fetchEvent(slug, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setEvent(result);
      setLoaded(true);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [slug, reload]);

  useEffect(() => () => joinRequest.current?.abort(), [slug]);
  const registrationEmail = email ?? user?.primaryEmailAddress?.emailAddress ?? '';

  async function register() {
    if (joinRequest.current || !loaded || !event) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(registrationEmail.trim())) {
      setJoinError(t('events.emailError', { defaultValue: 'Enter a valid email address.' }));
      return;
    }
    const controller = new AbortController();
    joinRequest.current = controller;
    setJoining(true);
    setJoinError('');
    try {
      const result = await joinEvent(slug, registrationEmail, controller.signal);
      if (!result.success) throw new Error();
      if (!controller.signal.aborted) setJoined({ url: result.ctaUrl && /^https?:\/\//i.test(result.ctaUrl) ? result.ctaUrl : undefined });
    } catch (error) {
      if (!controller.signal.aborted) setJoinError(error instanceof Error && error.name !== 'AbortError' && error.message
        ? error.message : t('events.joinError', { defaultValue: 'Could not register. Please try again.' }));
    } finally {
      joinRequest.current = null;
      if (!controller.signal.aborted) setJoining(false);
    }
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader flat title={t('events.title', { defaultValue: 'Events' })} showBack />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 14 }}>
        {event && (
          <>
            <Text style={{ color: colors.foreground, fontWeight: '500', fontSize: 25 }}>{event.title}</Text>
            <Text style={{ color: colors.textSecondary }}>
              {new Date(event.startsAt).toLocaleString(i18n.language)}{event.location ? ` · ${event.location}` : ''}
            </Text>
            <Text style={{ color: colors.foreground, lineHeight: 22 }}>{event.description || event.summary}</Text>
          </>
        )}
        {failed ? (
          <>
            <Text accessibilityRole="alert" style={{ color: colors.textSecondary }}>{t('events.detailError', { defaultValue: 'Could not load this event.' })}</Text>
            <Pressable accessibilityRole="button" onPress={() => {
              setFailed(false);
              setReload(value => value + 1);
            }} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.accent, fontWeight: '500' }}>{t('actions.retry')}</Text>
            </Pressable>
          </>
        ) : !loaded ? <ActivityIndicator color={colors.accent} /> : joined ? (
          <>
            <Text accessibilityLiveRegion="polite" style={{ color: colors.foreground }}>
              {t('events.registered', { defaultValue: 'You’re registered for this event.' })}
            </Text>
            {joined.url && (
              <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(joined.url!).catch(() =>
                setJoinError(t('events.linkError', { defaultValue: 'Could not open the event link.' })))} style={{ paddingVertical: 12 }}>
                <Text style={{ color: colors.accent, fontWeight: '500' }}>{t('events.openLink', { defaultValue: 'Open event link' })}</Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            <TextInput
              accessibilityLabel={t('events.email', { defaultValue: 'Registration email' })}
              placeholder={t('events.email', { defaultValue: 'Registration email' })} placeholderTextColor={colors.textSecondary}
              keyboardType="email-address" autoComplete="email" autoCapitalize="none" editable={!joining}
              value={registrationEmail} onChangeText={setEmail} onSubmitEditing={() => void register()}
              style={{ minHeight: 48, color: colors.foreground, backgroundColor: colors.card, borderRadius: 12, paddingHorizontal: 12 }}
            />
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: joining, busy: joining }} disabled={joining}
              onPress={() => void register()} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.accent, fontWeight: '500' }}>
                {joining ? t('events.joining', { defaultValue: 'Registering…' }) : event?.ctaLabel || t('events.join', { defaultValue: 'Join event' })}
              </Text>
            </Pressable>
          </>
        )}
        {!!joinError && <Text accessibilityRole="alert" style={{ color: colors.textSecondary }}>{joinError}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
