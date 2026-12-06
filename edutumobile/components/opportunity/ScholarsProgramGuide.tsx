import React, { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '../context/ThemeContext';

const directory = 'https://mastercardfdn.org/en/what-we-do/our-programs/mastercard-foundation-scholars-program/where-to-apply/';
const edinburghInstructions = 'https://edinburgh-global.ed.ac.uk/mastercard-foundation-scholars-program/apply-for-a-scholarship/how-to-apply';

export function ScholarsProgramGuide({ guide, closed, applicantOnly }: {
  guide: 'partners' | 'edinburgh';
  closed?: boolean;
  applicantOnly?: boolean;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const [linkError, setLinkError] = useState(false);
  const edinburgh = guide === 'edinburgh';
  async function openInstructions() {
    setLinkError(false);
    try {
      await Linking.openURL(edinburgh ? edinburghInstructions : directory);
    } catch {
      setLinkError(true);
    }
  }
  const actionStyle = { minHeight: 44, justifyContent: 'center' as const };
  return <View style={{ backgroundColor: colors.card, borderRadius: 12, padding: 14, gap: 6 }}>
    <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: '600' }}>
      {edinburgh ? 'Applying through Edinburgh' : 'Find your partner university'}
    </Text>
    {closed && <Text style={{ color: colors.foreground }}>This listing is closed.</Text>}
    <Text style={{ color: colors.textSecondary }}>
      {edinburgh
        ? 'Check the instructions for your intake. The 2027/28 round required an information session and an invitation. Its main application deadline was 19 November 2026.'
        : 'Each Mastercard Foundation Scholars Program partner runs its own application. Choose a university in the official directory, then check its eligible degrees, deadline and application steps.'}
    </Text>
    {applicantOnly && <Text style={{ color: colors.textSecondary }}>This provider requires you to complete and submit the application yourself.</Text>}
    <Pressable accessibilityRole="link" onPress={() => void openInstructions()} style={actionStyle}>
      <Text style={{ color: colors.accent }}>{edinburgh ? 'Open Edinburgh’s instructions' : 'Open the official partner directory'}</Text>
    </Pressable>
    {linkError && <Text accessibilityLiveRegion="polite" style={{ color: colors.foreground }}>Couldn’t open the website. Tap the link to try again.</Text>}
    <Text style={{ color: colors.textSecondary }}>
      {edinburgh
        ? 'For that round, applicants needed a degree certificate and official final transcript. Gather those and record a specific example of your leadership or community work.'
        : 'Keep your academic records together and save examples of your work that address your chosen university’s criteria.'}
    </Text>
    <Pressable accessibilityRole="button" onPress={() => router.push('/profile/documents')} style={actionStyle}>
      <Text style={{ color: colors.accent }}>Review my documents</Text>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={() => router.push('/profile/application')} style={actionStyle}>
      <Text style={{ color: colors.accent }}>Edit my application background</Text>
    </Pressable>
  </View>;
}
