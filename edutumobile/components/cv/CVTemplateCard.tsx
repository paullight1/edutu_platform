import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { visualTokens } from '../../lib/visualTokens';
import { useTranslation } from 'react-i18next';
import { CVTemplate } from '@edutu/core/src/types/cv';
import { resolveTemplateDesign } from '@edutu/core/src/services/templateDesigns';
import { useTheme } from '../../components/context/ThemeContext';
import { CvPreviewModel, TemplateCardThumb } from './CVTemplateLivePreview';

interface Props {
    item: CVTemplate;
    onSelect: (template: CVTemplate) => void;
    /** The user's own CV content — when present the card renders a miniature
     * live preview of it instead of anonymous skeleton bars. */
    preview?: CvPreviewModel | null;
}

export function CVTemplateCard({ item, onSelect, preview }: Props) {
    const { t } = useTranslation('cv');
    const { colors } = useTheme();
    const { width } = useWindowDimensions();
    const design = resolveTemplateDesign(item);
    const metadata = [
        item.is_premium ? t('templates.proBadge') : null,
        design.atsPlain ? t('templates.atsSafe') : null,
    ].filter(Boolean).join(' · ');

    return (
        <AnimatedPressable
            style={[
                styles.templateCard,
                { width: (width - 48) / 2, backgroundColor: colors.card, borderColor: colors.border }
            ]}
            onPress={() => onSelect(item)}
            accessibilityRole="button"
            accessibilityLabel={metadata ? `${item.name}, ${metadata}` : item.name}
            focusColor={colors.accent}
        >
            <View style={[styles.templatePreview, { backgroundColor: colors.muted }]}>
                {preview ? (
                    <TemplateCardThumb model={preview} accent={design.accent} />
                ) : (
                    <View style={styles.samplePaper}>
                        <View style={[styles.sampleHeader, { backgroundColor: design.accent }]} />
                        <View style={styles.sampleLineWide} />
                        <View style={styles.sampleLine} />
                        <View style={styles.sampleBlockRow}>
                            <View style={styles.sampleDot} />
                            <View style={styles.sampleLineShort} />
                        </View>
                        <View style={styles.sampleBlockRow}>
                            <View style={styles.sampleDot} />
                            <View style={styles.sampleLineShortAlt} />
                        </View>
                    </View>
                )}
            </View>
            <View style={styles.templateInfo}>
                <Text style={[styles.templateName, { color: colors.foreground }]} numberOfLines={2}>
                    {item.name}
                </Text>
                {metadata ? <Text style={[styles.templateMetadata, { color: colors.textSecondary }]}>{metadata}</Text> : null}
            </View>
        </AnimatedPressable>
    );
}

const styles = StyleSheet.create({
    templateCard: {
        borderRadius: 16,
        marginBottom: 16,
        overflow: 'hidden',
        borderWidth: 1,
    },
    templatePreview: {
        height: 138,
        padding: 10,
        justifyContent: 'center',
    },
    samplePaper: {
        width: 86,
        height: 94,
        alignSelf: 'center',
        borderRadius: 10,
        backgroundColor: visualTokens.document.paper,
        padding: 10,
        gap: 6,
    },
    sampleHeader: {
        width: 34,
        height: 8,
        borderRadius: 4,
    },
    sampleLineWide: {
        height: 5,
        width: '100%',
        borderRadius: 4,
        backgroundColor: visualTokens.document.strongLine,
    },
    sampleLine: {
        height: 5,
        width: '76%',
        borderRadius: 4,
        backgroundColor: visualTokens.document.line,
    },
    sampleBlockRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    sampleDot: {
        width: 5,
        height: 5,
        borderRadius: 3,
        backgroundColor: visualTokens.document.dot,
    },
    sampleLineShort: {
        height: 5,
        flex: 1,
        borderRadius: 4,
        backgroundColor: visualTokens.document.line,
    },
    sampleLineShortAlt: {
        height: 5,
        width: '54%',
        borderRadius: 4,
        backgroundColor: visualTokens.document.line,
    },
    templateInfo: {
        padding: 12,
        alignItems: 'center',
    },
    templateMetadata: { fontSize: 12, marginTop: 4, textAlign: 'center' },
    templateName: {
        fontSize: 14,
        fontWeight: '500',
        flex: 1,
        textAlign: 'center',
    },
});
