import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { searchOpportunities } from '@edutu/core/src/services/opportunities';
import { requestBookmarkMutation } from '@edutu/core/src/services/bookmarks';
import type { GetAuthToken } from '@edutu/core/src/services/productApi';
import { COUNTRIES, type Country } from '../data/onboarding-data';
import { hasOpenStudyWindow, selectStudyOpportunity, studyGoals, type StudyGoal } from '../lib/quickOnboarding';
import { useTheme } from './context/ThemeContext';
import { CountrySelectModal } from './ui/CountrySelectModal';

interface Props {
  country: Country | null;
  goal: StudyGoal | null;
  setCountry: (value: Country) => void;
  setGoal: (value: StudyGoal) => void;
  onFinish: () => void;
  leaving: boolean;
  userId: string;
  getToken: GetAuthToken;
}

type SearchState = 'idle' | 'searching' | 'empty' | 'error' | 'found';
type SaveState = 'idle' | 'saving' | 'saved' | 'pending' | 'error';

function Choice({ label, onPress, disabled = false, selected }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
}) {
    const { colors } = useTheme();
    return <Pressable accessibilityRole={selected === undefined ? 'button' : 'radio'}
      accessibilityState={{ disabled: disabled, ...(selected !== undefined && { checked: selected }) }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, { borderColor: selected ? colors.foreground : colors.border,
        backgroundColor: selected ? colors.muted : colors.card, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 }]}>
      <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
    </Pressable>;
  }

export function QuickOnboarding({ country, goal, setCountry, setGoal, onFinish, leaving, userId, getToken }: Props) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation('auth');
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState<SearchState>('idle');
  const [save, setSave] = useState<SaveState>('idle');
  const [match, setMatch] = useState<ReturnType<typeof selectStudyOpportunity>>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function reset() {
    controller.current?.abort();
    setSearch('idle');
    setMatch(null);
    setSave('idle');
  }

  async function find() {
    if (!country || !goal) return;
    const selected = goal;
    reset();
    const request = new AbortController();
    controller.current = request;
    setSearch('searching');
    try {
      const rows = await searchOpportunities(studyGoals[selected].query, { signal: request.signal });
      if (request.signal.aborted) return;
      const found = selectStudyOpportunity(rows, country, selected);
      setMatch(found);
      setSearch(found ? 'found' : 'empty');
    } catch {
      if (!request.signal.aborted) setSearch('error');
    }
  }

  async function bookmark() {
    if (!match || save === 'saving') return;
    if (!hasOpenStudyWindow(match.row)) { void find(); return; }
    setSave('saving');
    try {
      const result = await requestBookmarkMutation(null, userId, match.row.id, 'save', getToken,
        { platform: 'mobile', onboardingVariant: 'quick' });
      setSave(result.confirmed ? 'saved' : result.pending ? 'pending' : 'error');
    } catch { setSave('error'); }
  }

  const busy = leaving || save === 'saving';
  const text = { color: colors.foreground };
  const status = (message: string) => <Text accessibilityLiveRegion="polite" style={[styles.body, text]}>{message}</Text>;
  return <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={[styles.title, text]}>{t('quick.title')}</Text>
      {search !== 'found' && <>
        <Text style={[styles.body, text]}>{t('onboarding.profile.countryLabel')}</Text>
        <Choice label={country?.name ?? t('onboarding.profile.selectCountry')} onPress={() => setPicker(true)} disabled={busy} />
        <Text style={[styles.body, text]}>{t('quick.goal')}</Text>
        <View accessibilityRole="radiogroup" style={styles.choices}>
          {(Object.keys(studyGoals) as StudyGoal[]).map(key =>
            <Choice key={key} label={t('onboarding.profile.degrees.' + studyGoals[key].label)} onPress={() => { reset(); setGoal(key); }} disabled={busy} selected={goal === key} />)}
        </View>
        <Choice label={t(search === 'error' ? 'quick.retry' : 'quick.find')} onPress={find} disabled={busy || !country || !goal || search === 'searching'} />
      </>}
      {search === 'searching' && <ActivityIndicator accessibilityLabel={t('quick.find')} color={colors.foreground} />}
      {search === 'empty' && status(t('quick.empty'))}
      {search === 'error' && status(t('quick.loadError'))}
      {match && <>
        <Text style={[styles.subtitle, text]}>{match.row.title}</Text>
        {status(t(match.worldwide ? 'quick.worldwide' : 'quick.local', { country: country?.name,
          degree: t('onboarding.profile.degrees.' + studyGoals[goal as StudyGoal].label) }))}
        {status(t('quick.deadline', { date: new Date(match.row.deadline!).toLocaleDateString(i18n.language,
          { year: 'numeric', month: 'short', day: 'numeric', ...(/^\d{4}-\d{2}-\d{2}$/.test(match.row.deadline!) && { timeZone: 'UTC' }) }) }))}
        {save !== 'saved' && save !== 'pending' && <Choice label={t(save === 'error' ? 'quick.retrySave' : 'quick.save')} onPress={bookmark} disabled={busy} />}
        {save === 'error' && status(t('quick.saveError'))}
        {save === 'saved' && status(t('quick.saved'))}
        {save === 'pending' && status(t('quick.pending'))}
        {save !== 'saved' && save !== 'pending' && <Choice label={t('quick.edit')} onPress={reset} disabled={busy} />}
      </>}
      <Choice label={t('quick.continue')} onPress={onFinish} disabled={busy} />
    </ScrollView>
    <CountrySelectModal visible={picker} value={country?.name} onClose={() => setPicker(false)} onSelect={name => {
      const next = COUNTRIES.find(item => item.name === name);
      if (next) { reset(); setCountry(next); }
    }} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 14, flexGrow: 1, justifyContent: 'center', alignSelf: 'center', width: '100%', maxWidth: 560 },
  choices: { gap: 8 },
  title: { fontSize: 30, lineHeight: 37, fontWeight: '500' },
  subtitle: { fontSize: 23, lineHeight: 30, fontWeight: '500' },
  body: { fontSize: 16, lineHeight: 24 },
  button: { minHeight: 48, borderWidth: 1, borderRadius: 12, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 16 },
  label: { fontSize: 16, fontWeight: '500' },
});
