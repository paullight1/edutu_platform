import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useUser } from '@clerk/clerk-expo';
import { useFocusEffect, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchUserCVs } from '@edutu/core/src/services/cv';
import type { UserCV } from '@edutu/core/src/types/cv';
import { applicationCvKey, saveApplicationCvSelection, subscribeToApplicationCv } from "./applicationCvSelection";
import { ApplicantBackground } from "./ApplicantBackground";
import { supabase } from '../../lib/supabase';
import { useTheme } from '../context/ThemeContext';
import { Check, FileText } from 'lucide-react-native';
import { OpportunityActionRow } from './OpportunityActionList';

export function ApplicationPacket({ opportunityId }: { opportunityId: string }) {
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return <View>
    <OpportunityActionRow icon={FileText} label="Review application details" expanded={open}
      onPress={() => setOpen((current) => !current)} />
    {open && <PacketDetails key={JSON.stringify([user.id, opportunityId])} userId={user.id}
      opportunityId={opportunityId} name={user.fullName} email={user.primaryEmailAddress?.emailAddress} />}
  </View>;
}

function PacketDetails({ userId, opportunityId, name, email }: {
  userId: string; opportunityId: string; name?: string | null; email?: string;
}) {
  const key = applicationCvKey(userId, opportunityId);
  const router = useRouter();
  const { colors } = useTheme();
  const [cvs, setCvs] = useState<UserCV[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    let selectionChanged = false;
    const unsubscribe = subscribeToApplicationCv(key, cv => {
      selectionChanged = true;
      setSelected(cv?.id ?? null);
    });
    setLoading(true);
    Promise.all([fetchUserCVs(supabase, userId), AsyncStorage.getItem(key)])
      .then(([items, saved]) => {
        if (!active) return;
        setCvs(items);
        if (!selectionChanged) setSelected(saved);
        setMessage('');
      })
      .catch(() => { if (active) setMessage('Could not load your saved application details.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; unsubscribe(); };
  }, [key, userId]));
  const cv = cvs.find(item => item.id === selected);
  const contact = cv?.data_json?.header;
  const education = Array.isArray(cv?.data_json?.education)
    ? cv.data_json.education.filter(row => row && (row.degree || row.field || row.institution)) : [];
  const select = async (id: string | null) => {
    setSaving(true);
    try {
      const choice = id ? cvs.find(item => item.id === id) : null;
      if (id && !choice) throw new Error();
      await saveApplicationCvSelection(key, choice ? { id: choice.id, name: choice.name } : null);
      setSelected(id);
      setMessage(id ? 'CV selection saved on this device.' : 'CV selection cleared.');
    } catch { setMessage('Could not save this selection. Try again.'); }
    finally { setSaving(false); }
  };
  if (loading) return <ActivityIndicator accessibilityLabel="Loading application details" style={styles.loading} />;
  return (
    <View style={[styles.details, { backgroundColor: colors.background, borderColor: colors.border }]}>
      <View style={styles.detailsHeader}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Contact details</Text>
        <Pressable accessibilityRole="link" onPress={() => router.push('/profile/edit')} style={styles.textAction}>
          <Text style={{ color: colors.accent }}>Edit profile</Text>
        </Pressable>
      </View>
      <Text selectable style={[styles.contact, { color: colors.foreground }]}>{contact?.full_name || name || 'Add your name'}</Text>
      <Text selectable style={[styles.contact, { color: colors.textSecondary }]}>{contact?.email || email || 'Add your contact email'}</Text>
      {!!contact?.phone && <Text selectable style={[styles.contact, { color: colors.textSecondary }]}>{contact.phone}</Text>}
      {!!education.length && <>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Education from this CV</Text>
        {education.map((row, index) => <View key={row.id || index}>
          <Text selectable style={[styles.contact, { color: colors.foreground }]}>{[row.degree, row.field, row.institution].filter(Boolean).join(' · ')}</Text>
        </View>)}
      </>}
      <View style={[styles.detailsHeader, styles.cvHeading, { borderTopColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>{cvs.length ? 'CV for this application' : 'No CV available'}</Text>
        <Pressable accessibilityRole="link" onPress={() => router.push('/cv')} style={styles.textAction}>
          <Text style={{ color: colors.accent }}>Manage CVs</Text>
        </Pressable>
      </View>
      {cvs.map(item => (
        <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={item.name}
          accessibilityState={{ checked: item.id === selected, disabled: saving }} disabled={saving}
          onPress={() => void select(item.id)} style={[styles.cvRow, { borderTopColor: colors.border }]}>
          <Text style={[styles.cvName, { color: colors.foreground }]}>{item.name}</Text>
          {item.id === selected ? <Check size={16} color={colors.accent} /> : null}
        </Pressable>
      ))}
      {selected && (
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => void select(null)} style={styles.textAction}>
          <Text style={{ color: colors.accent }}>Clear CV selection</Text>
        </Pressable>
      )}
      <ApplicantBackground />
      {message ? <Text accessibilityLiveRegion="polite" style={[styles.contact, { color: colors.textSecondary }]}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: 14 },
  details: { marginHorizontal: 12, marginBottom: 10, paddingHorizontal: 11, paddingBottom: 7, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  detailsHeader: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  sectionTitle: { flex: 1, minWidth: 105, fontSize: 13, fontWeight: '500' },
  textAction: { paddingHorizontal: 4, minHeight: 44, justifyContent: 'center' },
  contact: { fontSize: 13, lineHeight: 19 },
  cvHeading: { marginTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  cvRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth },
  cvName: { flex: 1, paddingVertical: 6, fontSize: 13 },
});
