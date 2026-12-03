import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { MORE_FEATURES } from '../../lib/moreFeatures';
import { useTheme } from '../context/ThemeContext';

export function MoreFeatureHub() {
  const router = useRouter();
  const { t } = useTranslation(['opps', 'profile']);
  const { colors } = useTheme();

  return (
    <View style={styles.section} testID="more-feature-hub">
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>
        {t('list.opportunityTools', { defaultValue: 'Opportunity tools' })}
      </Text>
      <View style={[styles.group, { borderColor: colors.border, backgroundColor: colors.card }]}>
        {MORE_FEATURES.map(({ id, title: titleKey, icon: Icon, route }, index) => {
          const title = t(titleKey);
          return (
            <Pressable key={id} accessibilityRole="button" accessibilityLabel={title}
              onPress={() => router.push(route as never)}
              style={({ pressed }) => [styles.row, {
                backgroundColor: pressed ? colors.muted : colors.card,
                borderBottomWidth: index < MORE_FEATURES.length - 1 ? StyleSheet.hairlineWidth : 0,
                borderBottomColor: colors.border,
              }]}>
              <Icon size={18} color={colors.accent} />
              <Text style={[styles.label, { color: colors.foreground }]}>{title}</Text>
              <ChevronRight size={16} color={colors.textSecondary} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: 20, gap: 8 },
  heading: { fontSize: 14, fontWeight: '500' },
  group: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8 },
  label: { flex: 1, fontSize: 14, fontWeight: '500' },
});
