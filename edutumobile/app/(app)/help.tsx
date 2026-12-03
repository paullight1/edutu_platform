import React, { useState } from 'react';
import {
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    Linking,
    StyleSheet,
    Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
    ChevronRight,
    ChevronDown,
    ChevronUp,
} from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { Card } from '../../components/ui/Card';
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { useTheme } from "../../components/context/ThemeContext";
import { useTranslation } from 'react-i18next';

// `question`/`answer` hold i18n keys (home namespace); translated at render time.
const FAQS = [
    {
        question: "help.faqs.ai.question",
        answer: "help.faqs.ai.answer"
    },
    {
        question: "help.faqs.enroll.question",
        answer: "help.faqs.enroll.answer"
    },
    {
        question: "help.faqs.credits.question",
        answer: "help.faqs.credits.answer"
    },
    {
        question: "help.faqs.security.question",
        answer: "help.faqs.security.answer"
    }
];

function FAQItem({ item, colors }: { item: typeof FAQS[0], colors: ReturnType<typeof useTheme>['colors'] }) {
    const { t } = useTranslation('home');
    const [expanded, setExpanded] = useState(false);

    return (
        <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setExpanded(!expanded)}
            style={styles.faqItem}
        >
            <Card variant="solid" style={[styles.faqCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                <View style={styles.faqHeader}>
                    <Text style={[styles.faqQuestion, { color: colors.foreground }]}>
                        {t(item.question)}
                    </Text>
                    {expanded ? (
                        <ChevronUp size={18} color={colors.accent} />
                    ) : (
                        <ChevronDown size={18} color={colors.textSecondary} />
                    )}
                </View>
                {expanded && (
                    <Text style={[styles.faqAnswer, { color: colors.textSecondary }]}>
                        {t(item.answer)}
                    </Text>
                )}
            </Card>
        </TouchableOpacity>
    );
}

export default function HelpScreen() {
    const { t } = useTranslation('home');
    const { colors } = useTheme();
    const router = useRouter();

    const handleContactEmail = () => {
        Linking.openURL('mailto:my.edutu@gmail.com');
    };

    return (
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScreenHeader flat title={t('help.title')} showBack={true} />

            <ScrollView
                style={styles.scrollView}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}
            >
                {/* Header Section */}
                <View style={styles.header}>
                    <Text style={[styles.headerTitle, { color: colors.foreground }]}>
                        {t('help.headerTitle')}
                    </Text>
                    <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
                        {t('help.headerSubtitle')}
                    </Text>
                </View>

                {/* FAQ Section */}
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    {t('help.faqSectionTitle')}
                </Text>

                {FAQS.map((faq, index) => (
                    <FAQItem key={index} item={faq} colors={colors} />
                ))}

                {/* Contact Section */}
                <Text style={[styles.sectionTitle, { color: colors.textSecondary, marginTop: 32 }]}>
                    {t('help.directSupport')}
                </Text>

                <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={handleContactEmail}
                    style={styles.contactItem}
                >
                    <Card variant="solid" style={[styles.contactCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                        <View style={styles.contactRow}>
                            <View style={styles.contactText}>
                                <Text style={[styles.contactTitle, { color: colors.foreground }]}>{t('help.emailSupport')}</Text>
                                <Text style={[styles.contactSubtitle, { color: colors.textSecondary }]}>my.edutu@gmail.com</Text>
                            </View>
                            <ChevronRight size={18} color={colors.textSecondary} />
                        </View>
                    </Card>
                </TouchableOpacity>

                <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => Linking.openURL('https://edutu.org')}
                    style={styles.contactItem}
                >
                    <Card variant="solid" style={[styles.contactCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                        <View style={styles.contactRow}>
                            <View style={styles.contactText}>
                                <Text style={[styles.contactTitle, { color: colors.foreground }]}>{t('help.visitWebsite')}</Text>
                                <Text style={[styles.contactSubtitle, { color: colors.textSecondary }]}>www.edutu.org</Text>
                            </View>
                            <ChevronRight size={18} color={colors.textSecondary} />
                        </View>
                    </Card>
                </TouchableOpacity>

                {/* Contact form entry points */}
                <Text style={[styles.sectionTitle, { color: colors.textSecondary, marginTop: 32 }]}>
                    {t('help.contactUs', { defaultValue: 'Get in touch' })}
                </Text>

                <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => router.push('/contact')}
                    style={styles.contactItem}
                >
                    <Card variant="solid" style={[styles.contactCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                        <View style={styles.contactRow}>
                            <View style={styles.contactText}>
                                <Text style={[styles.contactTitle, { color: colors.foreground }]}>
                                    {t('help.sendMessage', { defaultValue: 'Send us a message' })}
                                </Text>
                                <Text style={[styles.contactSubtitle, { color: colors.textSecondary }]}>
                                    {t('help.sendMessageSub', { defaultValue: 'Ask a question and get a reply by email' })}
                                </Text>
                            </View>
                            <ChevronRight size={18} color={colors.textSecondary} />
                        </View>
                    </Card>
                </TouchableOpacity>

                <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => router.push('/contact?type=bug')}
                    style={styles.contactItem}
                >
                    <Card variant="solid" style={[styles.contactCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                        <View style={styles.contactRow}>
                            <View style={styles.contactText}>
                                <Text style={[styles.contactTitle, { color: colors.foreground }]}>
                                    {t('help.reportBug', { defaultValue: 'Report a bug' })}
                                </Text>
                                <Text style={[styles.contactSubtitle, { color: colors.textSecondary }]}>
                                    {t('help.reportBugSub', { defaultValue: 'Tell us what went wrong' })}
                                </Text>
                            </View>
                            <ChevronRight size={18} color={colors.textSecondary} />
                        </View>
                    </Card>
                </TouchableOpacity>

                {/* Footer Info */}
                <View style={styles.footer}>
                    <Image
                        source={require('../../assets/logo1.png')}
                        style={styles.footerLogo}
                        resizeMode="contain"
                    />
                    <Text style={[styles.footerText, { color: colors.textSecondary }]}>{t('help.footer')}</Text>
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
    sectionTitle: {
        fontSize: 15,
        fontWeight: '500',
        marginLeft: 4,
        marginBottom: 16,
    },
    faqItem: {
        marginBottom: 12,
    },
    faqCard: {
        padding: 16,
        borderWidth: 1,
    },
    faqHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    faqQuestion: {
        fontSize: 14,
        fontWeight: '500',
        flex: 1,
        marginRight: 16,
    },
    faqAnswer: {
        fontSize: 13,
        lineHeight: 20,
        marginTop: 12,
    },
    contactItem: {
        marginBottom: 12,
    },
    contactCard: {
        padding: 20,
        borderWidth: 1,
    },
    contactRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    contactText: {
        flex: 1,
    },
    contactTitle: {
        fontSize: 16,
        fontWeight: '500',
    },
    contactSubtitle: {
        fontSize: 13,
        marginTop: 2,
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
