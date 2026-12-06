import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { requestProductApi } from '@edutu/core/src/services/productApi';
import { useTheme } from '../context/ThemeContext';
import { AnimatedPressable } from '../ui/AnimatedPressable';

export type ExternalForm = { kind: 'preview' | 'hosted' | 'account'; name: string };
type Preview = { state: 'questions'; questions: {
  label: string; required: boolean; hint?: string; fileUpload?: true; acceptedTypes?: string[]; maxLength?: number;
}[] }
  | { state: 'account' | 'closed' | 'provider_step' | 'unavailable' };

export function ExternalFormPreparation({ opportunityId, form, accountRequired, learnerWritingRequired, getToken }: {
  opportunityId: string;
  form?: ExternalForm;
  accountRequired?: boolean;
  learnerWritingRequired?: boolean;
  getToken: Parameters<typeof requestProductApi>[2];
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const active = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => {
    setBusy(false);
    return () => { active.current?.abort(); active.current = null; };
  }, []));

  async function loadQuestions() {
    if (active.current) return;
    const abort = new AbortController();
    active.current = abort;
    setBusy(true);
    try {
      const value = await requestProductApi<Preview>(`/me/auto-apply/opportunities/${encodeURIComponent(opportunityId)}/form-preview`,
        { signal: abort.signal }, getToken);
      if (!abort.signal.aborted) setPreview(value ?? { state: 'unavailable' });
    } catch {
      if (!abort.signal.aborted) setPreview({ state: 'unavailable' });
    } finally {
      if (active.current === abort) { active.current = null; setBusy(false); }
    }
  }

  const site = form?.name ?? 'the provider';
  const account = accountRequired || preview?.state === 'account';
  const description = account ? 'Use Apply Now and sign in with the account the provider accepts. If registration is offered, create your account there. Continue in the same browser.'
    : preview?.state === 'closed' ? 'The provider has stopped accepting responses to this form.'
    : preview?.state === 'provider_step' ? 'Open the provider site to see its next step.'
    : preview?.state === 'unavailable' ? 'The form preview could not load. Retry or use Apply Now to open the provider site.'
    : preview?.state === 'questions' ? 'These questions are visible without signing in. Check the provider form for later steps, conditions and writing rules.'
    : form?.kind === 'preview' ? 'See the public questions before you open the form.'
    : form?.kind === 'account' ? 'Use Apply Now to open the portal. If it asks for an account, sign in or register there and use the same account when you return.'
    : 'Use Apply Now to open the form. Review its instructions before you attach files or send answers.';
  const canPreview = form?.kind === 'preview' && !account && (!preview || preview.state === 'unavailable');
  const title = account ? 'Provider sign-in required' : `Application on ${site}`;
  return <View style={[styles.section, { borderColor: colors.border }]}>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>{title}</Text>
    <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>{description}</Text>
    {learnerWritingRequired && <Text style={{ color: colors.foreground }}>This provider requires you to write your own entry. Edutu can help you gather your details and documents.</Text>}
    {canPreview && <AnimatedPressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
      disabled={busy} focusColor={colors.accent} onPress={() => void loadQuestions()} style={styles.action}>
      <Text style={{ color: colors.accent }}>{busy ? 'Loading questions…' : preview ? 'Retry question preview' : 'Preview form questions'}</Text>
    </AnimatedPressable>}
    {(preview?.state === 'questions') && <>
      {(showAll ? preview.questions : preview.questions.slice(0, 3)).map((q, index) =>
        <View key={index} style={[styles.question, { borderColor: colors.border }]}>
          <Text selectable style={{ color: colors.foreground }}>{q.label}{q.required ? ' (required)' : ''}</Text>
          {q.hint && <Text selectable style={{ color: colors.textSecondary }}>{q.hint}</Text>}
          {q.fileUpload && <Text selectable style={{ color: colors.textSecondary }}>
            {q.acceptedTypes?.length ? `File upload · ${q.acceptedTypes.join(', ')}` : 'File upload available'}
          </Text>}
          {q.maxLength !== undefined && <Text style={{ color: colors.textSecondary }}>
            {q.maxLength} {q.maxLength === 1 ? 'character' : 'characters'} maximum
          </Text>}
        </View>)}
      {preview.questions.length > 3 && <AnimatedPressable accessibilityRole="button" accessibilityState={{ expanded: showAll }}
        focusColor={colors.accent} onPress={() => setShowAll(!showAll)} style={styles.action}>
        <Text style={{ color: colors.accent }}>{showAll ? 'Show fewer questions' : `Show all ${preview.questions.length} preview questions`}</Text>
      </AnimatedPressable>}
    </>}
    {preview?.state !== 'closed' && <AnimatedPressable accessibilityRole="link" focusColor={colors.accent}
      onPress={() => router.push('/profile/documents')} style={styles.action}>
      <Text style={{ color: colors.accent }}>Open my documents</Text>
    </AnimatedPressable>}
  </View>;
}

const styles = StyleSheet.create({
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 12, gap: 6 },
  title: { fontSize: 16, fontWeight: '500' },
  question: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 4 },
  action: { minHeight: 44, justifyContent: 'center' },
});
