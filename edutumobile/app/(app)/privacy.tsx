import React from 'react';
import {
    View,
    Text,
    ScrollView,
    StyleSheet,
    Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card } from '../../components/ui/Card';
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { useTheme } from "../../components/context/ThemeContext";
import { useTranslation } from 'react-i18next';

// `title`/`desc` hold i18n keys (home namespace); translated at render time.
const PRIVACY_SECTIONS = [
    {
        title: "privacy.sections.dataWeCollect.title",
        desc: "privacy.sections.dataWeCollect.desc",
    },
    {
        title: "privacy.sections.howWeUseIt.title",
        desc: "privacy.sections.howWeUseIt.desc",
    },
    {
        title: "privacy.sections.dataProtection.title",
        desc: "privacy.sections.dataProtection.desc",
    },
    {
        title: "privacy.sections.yourRights.title",
        desc: "privacy.sections.yourRights.desc",
    }
];

export default function PrivacyScreen() {
    const { t } = useTranslation('home');
    const { colors } = useTheme();

    return (
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScreenHeader flat title={t('privacy.title')} showBack={true} />

            <ScrollView
                style={styles.scrollView}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}
            >
                {/* Header Section */}
                <View style={styles.header}>
                    <Text style={[styles.headerTitle, { color: colors.foreground }]}>
                        {t('privacy.headerTitle')}
                    </Text>
                    <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
                        {t('privacy.lastUpdated')}
                    </Text>
                </View>

                {/* Content Sections */}
                {PRIVACY_SECTIONS.map((section, index) => (
                    <Card key={index} variant="solid" style={[styles.sectionCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                        <View style={styles.sectionHeader}>
                            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
                                {t(section.title)}
                            </Text>
                        </View>
                        <Text style={[styles.sectionDesc, { color: colors.textSecondary }]}>
                            {t(section.desc)}
                        </Text>
                    </Card>
                ))}

                <View style={[styles.noticeBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
                        {t('privacy.notice')}
                    </Text>
                </View>

                {/* Footer Info */}
                <View style={styles.footer}>
                    <Image
                        source={require('../../assets/logo1.png')}
                        style={styles.footerLogo}
                        resizeMode="contain"
                    />
                    <Text style={[styles.footerText, { color: colors.textSecondary }]}>{t('privacy.footer')}</Text>
                </View>
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 60,
    },
    header: {
        alignItems: 'center',
        marginBottom: 32,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: '500',
        textAlign: 'center',
    },
    headerSubtitle: {
        fontSize: 14,
        textAlign: 'center',
        marginTop: 6,
    },
    sectionCard: {
        padding: 24,
        marginBottom: 16,
        borderWidth: 1,
    },
    sectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 12,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '500',
    },
    sectionDesc: {
        fontSize: 13,
        lineHeight: 20,
    },
    noticeBox: {
        marginTop: 16,
        padding: 16,
        borderRadius: 12,
        borderWidth: 1,
    },
    noticeText: {
        fontSize: 11,
        fontStyle: 'italic',
        lineHeight: 18,
        textAlign: 'center',
    },
    footer: {
        alignItems: 'center',
        marginTop: 48,
        paddingBottom: 16,
    },
    footerLogo: {
        width: 50,
        height: 50,
        marginBottom: 10,
        opacity: 0.5,
    },
    footerText: {
        fontSize: 10,
        fontWeight: '500',
        letterSpacing: 2,
    },
});
