import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isAiBillingError,
  ProductApiRequestError,
  requestProductApi,
  type GetAuthToken,
} from '@edutu/core/src/services/productApi';
import { buildCVText } from '@edutu/core/src/services/cv';
import { useTheme } from '../context/ThemeContext';
import {
  applicationCvKey,
  saveApplicationCvSelection,
  subscribeToApplicationCv,
  type SelectedApplicationCv,
} from './applicationCvSelection';
import {
  buildTailoredCvName,
  cvTitleMatchCount,
  loadAutoApplyEditorCv,
  saveAutoApplyTailoredCv,
  tailorAutoApplyCv,
  type AutoApplyEditorCv,
  type AutoApplyTailorDraft,
} from './autoApplyCvTailoring';

type SavedCv = SelectedApplicationCv;

function tailorSourceLabel(source: AutoApplyTailorDraft['source']) {
  if (source === 'ai') return 'AI draft. Review every change before saving.';
  if (source === 'fallback') return 'Edutu draft. Review every change before saving.';
  return 'Draft ready for review. Confirm every change before saving.';
}

function displayError(error: unknown) {
  if (isAiBillingError(error)) return 'AI tailoring is unavailable until your AI allowance is available. Your original CV is unchanged.';
  if (error instanceof ProductApiRequestError && error.status === 404) {
    return 'This CV is no longer available. Choose another saved CV.';
  }
  return 'Could not prepare a tailored CV. Your original CV is unchanged. Try again.';
}

export function AutoApplyCvPicker({
  userId,
  opportunityId,
  opportunityTitle,
  getToken,
  onClose,
  startAfterSelection = false,
}: {
  userId: string;
  opportunityId: string;
  opportunityTitle?: string;
  getToken: GetAuthToken;
  onClose: (selection?: SavedCv | null) => void;
  startAfterSelection?: boolean;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const key = applicationCvKey(userId, opportunityId);
  const [cvs, setCvs] = useState<SavedCv[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [recommended, setRecommended] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [findingBest, setFindingBest] = useState(false);
  const [tailoringId, setTailoringId] = useState<string | null>(null);
  const [tailorDraft, setTailorDraft] = useState<AutoApplyTailorDraft | null>(null);
  const [fullPreview, setFullPreview] = useState(false);
  const [tailorName, setTailorName] = useState('');
  const activeSave = useRef(false);

  useFocusEffect(useCallback(() => {
    const abort = new AbortController();
    setCvs(null);
    setMessage('');
    setRecommended(null);
    setFullPreview(false);
    setTailorDraft(null);
    setTailoringId(null);
    let selectionChanged = false;
    const unsubscribe = subscribeToApplicationCv(key, cv => {
      selectionChanged = true;
      setSelected(cv?.id ?? null);
    });
    Promise.all([
      requestProductApi<SavedCv[]>('/me/auto-apply/cvs', { signal: abort.signal }, getToken),
      AsyncStorage.getItem(key),
    ]).then(([items, saved]) => {
      if (abort.signal.aborted) return;
      if (!Array.isArray(items)) throw new Error('Could not load CVs');
      setCvs(items);
      if (!selectionChanged) setSelected(saved);
    }).catch(() => {
      if (!abort.signal.aborted) setMessage('Could not load saved CVs.');
    });
    return () => { abort.abort(); unsubscribe(); };
  // Retry the focused read even when the CV selection key has not changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getToken, key, reload]));

  async function select(cv: SavedCv | null) {
    if (activeSave.current) return;
    activeSave.current = true;
    setSaving(true);
    setMessage('');
    try {
      await saveApplicationCvSelection(key, cv);
      onClose(cv);
    } catch {
      setMessage('Could not save this CV selection. Try again.');
    } finally {
      activeSave.current = false;
      setSaving(false);
    }
  }

  async function findBestCv() {
    if (findingBest || !cvs?.length) return;
    setFindingBest(true);
    setMessage('');
    try {
      // The editor list is owner-scoped and includes the CV data needed for a
      // local starting-point hint. This is not an acceptance prediction.
      const editorCvs = await requestProductApi<AutoApplyEditorCv[]>('/cv/editor', {}, getToken, 12_000, { throwOnError: true });
      const allowed = new Map(cvs.map(cv => [cv.id, cv]));
      const candidates = (Array.isArray(editorCvs) ? editorCvs : [])
        .filter(cv => Boolean(cv?.id && cv?.data && allowed.has(cv.id)));
      const best = candidates.reduce<{ cv: AutoApplyEditorCv; count: number } | null>((current, cv) => {
        const count = cvTitleMatchCount(cv, opportunityTitle);
        return !current || count > current.count ? { cv, count } : current;
      }, null);
      if (!best) {
        setMessage('No clear starting-point match was found. Choose the CV that best represents you.');
        return;
      }
      setRecommended(best.cv.id);
      setMessage('Suggested starting point found. You still choose the CV and review every tailored change.');
    } catch (error) {
      setMessage(error instanceof ProductApiRequestError && error.status === 404
        ? 'Your saved CVs could not be read. Choose a CV manually.'
        : 'Could not compare your CVs. Choose one manually.');
    } finally {
      setFindingBest(false);
    }
  }

  async function tailor(cv: SavedCv) {
    if (tailoringId || saving) return;
    setTailoringId(cv.id);
    setFullPreview(false);
    setTailorDraft(null);
    setMessage('');
    try {
      const sourceCv = await loadAutoApplyEditorCv(cv.id, getToken);
      const draft = await tailorAutoApplyCv({
        sourceCv,
        opportunityId,
        opportunityTitle,
        getToken,
      });
      setTailorName(buildTailoredCvName(sourceCv.name, opportunityTitle));
      setTailorDraft(draft);
    } catch (error) {
      setMessage(displayError(error));
    } finally {
      setTailoringId(null);
    }
  }

  async function saveTailored() {
    if (!tailorDraft || saving || !tailorName.trim()) return;
    setSaving(true);
    setMessage('');
    try {
      const saved = await saveAutoApplyTailoredCv({
        name: tailorName,
        sourceCv: tailorDraft.sourceCv,
        tailoredCv: tailorDraft.tailoredCv,
        getToken,
      });
      const selection: SavedCv = {
        id: saved.id,
        name: saved.name,
        tailoredForOpportunityId: opportunityId,
      };
      // Selection is stored only after the server confirms the new owner-scoped
      // copy exists. A failed save can therefore never point Auto Apply at a
      // phantom local CV.
      await saveApplicationCvSelection(key, selection);
      onClose(selection);
    } catch (error) {
      setMessage(error instanceof ProductApiRequestError && error.status === 409
        ? 'This CV changed while it was being prepared. Keep the original and try again.'
        : 'Could not save the tailored CV. Your original CV is unchanged.');
    } finally {
      setSaving(false);
    }
  }

  const link = { color: colors.accent, paddingVertical: 12 };
  const activeDraft = tailorDraft;
  return <View style={styles.root}>
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>CV for this application</Text>
    {!!cvs?.length && <Text style={[styles.help, { color: colors.textSecondary }]}>
      {startAfterSelection
        ? 'Choose a saved CV to start Auto Apply.'
        : 'Choose an original CV, or create a separate tailored copy for this opportunity.'}
    </Text>}
    {!cvs && !message && <ActivityIndicator accessibilityLabel="Loading saved CVs" />}
    {!cvs && message && <Pressable accessibilityRole="button" onPress={() => setReload(value => value + 1)}>
      <Text style={link}>Reload saved CVs</Text>
    </Pressable>}
    {cvs && cvs.length > 1 && !activeDraft && <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: findingBest, disabled: findingBest || saving }}
      disabled={findingBest || saving}
      onPress={() => void findBestCv()}
      style={styles.secondaryAction}
    >
      <Text style={[styles.secondaryActionText, { color: colors.accent }]}>
        {findingBest ? 'Comparing saved CVs…' : 'Find a starting-point CV'}
      </Text>
    </Pressable>}
    {cvs?.length === 0 && <Text style={[styles.help, { color: colors.textSecondary }]}>No saved CVs are available for Auto Apply.</Text>}
    {cvs?.map(cv => {
      const isSelected = selected === cv.id;
      const isRecommended = recommended === cv.id;
      const isTailoring = tailoringId === cv.id;
      return <View key={cv.id} style={[styles.cvRow, { borderBottomColor: colors.border }]}>
        <Pressable
          accessibilityRole={startAfterSelection ? 'button' : 'radio'}
          accessibilityLabel={startAfterSelection ? `Start with ${cv.name}` : cv.name}
          accessibilityState={{ ...(startAfterSelection ? {} : { checked: isSelected }), disabled: saving || Boolean(tailoringId) }}
          disabled={saving || Boolean(tailoringId)}
          onPress={() => void select(cv)}
          style={styles.cvSelect}
        >
          <View style={styles.cvCopy}>
            <Text style={[styles.cvName, { color: isSelected ? colors.accent : colors.foreground }]} numberOfLines={2}>
              {startAfterSelection ? `Start with ${cv.name}` : cv.name}
            </Text>
            {isRecommended && <Text style={[styles.recommended, { color: colors.textSecondary }]}>Suggested starting point</Text>}
          </View>
          {isSelected && <Text style={[styles.selected, { color: colors.accent }]}>Selected</Text>}
        </Pressable>
        {!activeDraft && <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Tailor a copy of ${cv.name}`}
          accessibilityState={{ busy: isTailoring, disabled: saving || Boolean(tailoringId) }}
          disabled={saving || Boolean(tailoringId)}
          onPress={() => void tailor(cv)}
          style={styles.tailorAction}
        >
          <Text style={[styles.tailorActionText, { color: colors.accent }]}>
            {isTailoring ? 'Preparing…' : 'Tailor a copy'}
          </Text>
        </Pressable>}
      </View>;
    })}
    {activeDraft && <View style={[styles.review, { borderTopColor: colors.border, borderBottomColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.reviewHeading, { color: colors.foreground }]}>Review tailored copy</Text>
      <Text style={[styles.help, { color: colors.textSecondary }]}>Based on {activeDraft.sourceCv.name}. The original stays unchanged.</Text>
      <Text style={[styles.source, { color: colors.textSecondary }]}>{tailorSourceLabel(activeDraft.source)}</Text>
      {!!activeDraft.tailoredCv.summary && <View style={styles.reviewSection}>
        <Text style={[styles.reviewLabel, { color: colors.foreground }]}>Summary</Text>
        <Text style={[styles.reviewBody, { color: colors.textSecondary }]} numberOfLines={5}>{activeDraft.tailoredCv.summary}</Text>
      </View>}
      {!!activeDraft.improvements.length && <View style={styles.reviewSection}>
        <Text style={[styles.reviewLabel, { color: colors.foreground }]}>What changed</Text>
        {activeDraft.improvements.slice(0, 4).map((item, index) => <Text key={`improvement-${index}`} style={[styles.reviewBody, { color: colors.textSecondary }]}>• {item}</Text>)}
      </View>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: fullPreview }}
        onPress={() => setFullPreview(value => !value)} style={styles.tailorAction}>
        <Text style={{ color: colors.accent }}>{fullPreview ? 'Hide full CV' : 'Read full CV'}</Text>
      </Pressable>
      {fullPreview && <Text selectable style={{ color: colors.foreground }}>{buildCVText({
        name: tailorName, data_json: activeDraft.tailoredCv,
      })}</Text>}
      {!!activeDraft.missingKeywords.length && <View style={styles.reviewSection}>
        <Text style={[styles.reviewLabel, { color: colors.foreground }]}>Still review</Text>
        <Text style={[styles.reviewBody, { color: colors.textSecondary }]}>{activeDraft.missingKeywords.slice(0, 8).join(' · ')}</Text>
      </View>}
      <TextInput
        accessibilityLabel="Tailored CV name"
        autoCapitalize="sentences"
        editable={!saving}
        onChangeText={setTailorName}
        placeholder="Name this CV"
        placeholderTextColor={colors.textSecondary}
        value={tailorName}
        style={[styles.nameInput, { color: colors.foreground, borderColor: colors.border }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: saving, disabled: saving || !tailorName.trim() }}
        disabled={saving || !tailorName.trim()}
        onPress={() => void saveTailored()}
        style={[styles.saveAction, { backgroundColor: saving || !tailorName.trim() ? colors.border : colors.accent }]}
      >
        <Text style={[styles.saveActionText, { color: colors.background }]}>{saving ? 'Saving tailored CV…' : 'Save tailored CV'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={saving} onPress={() => setTailorDraft(null)}>
        <Text style={link}>Keep original CV</Text>
      </Pressable>
    </View>}
    {Boolean(cvs && selected && !cvs.some(cv => cv.id === selected)) && <Text style={[styles.help, { color: colors.textSecondary }]}>The previously selected CV is unavailable.</Text>}
    {!activeDraft && <Pressable accessibilityRole="button" disabled={saving || Boolean(tailoringId)} onPress={() => void select(null)}>
      <Text style={link}>{startAfterSelection ? 'Start without a CV' : 'Use no CV'}</Text>
    </Pressable>}
    <Pressable accessibilityRole="link" disabled={saving || Boolean(tailoringId)} onPress={() => router.push('/cv')}>
      <Text style={link}>Manage CVs</Text>
    </Pressable>
    <Pressable accessibilityRole="button" disabled={saving || Boolean(tailoringId)} onPress={() => { if (!activeSave.current) onClose(); }}>
      <Text style={link}>Cancel CV selection</Text>
    </Pressable>
    {!!message && <Text accessibilityLiveRegion="polite" style={[styles.message, { color: colors.foreground }]}>{message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  heading: { fontSize: 16, fontWeight: '500' },
  help: { lineHeight: 20 },
  secondaryAction: { minHeight: 44, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  secondaryActionText: { fontWeight: '500' },
  cvRow: { borderBottomWidth: StyleSheet.hairlineWidth },
  cvSelect: { minHeight: 52, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  cvCopy: { flex: 1, gap: 2 },
  cvName: { lineHeight: 20 },
  recommended: { fontSize: 12 },
  selected: { fontSize: 12 },
  tailorAction: { minHeight: 40, justifyContent: 'center', alignItems: 'flex-start' },
  tailorActionText: { fontWeight: '500' },
  review: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 14, gap: 8 },
  reviewHeading: { fontSize: 17, fontWeight: '500' },
  source: { fontSize: 12 },
  reviewSection: { gap: 3 },
  reviewLabel: { fontWeight: '500' },
  reviewBody: { lineHeight: 20 },
  nameInput: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12 },
  saveAction: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, marginTop: 4 },
  saveActionText: { fontWeight: '500' },
  message: { lineHeight: 20, paddingTop: 4 },
});


