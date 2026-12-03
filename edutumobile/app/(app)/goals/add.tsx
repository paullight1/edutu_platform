import React, { useState } from 'react';
import {
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    TextInput,
    ActivityIndicator,
    Alert,
    StyleSheet,
    KeyboardAvoidingView,
    Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useUser } from '@clerk/clerk-expo';
import { useTranslation } from 'react-i18next';
import {
    Target,
    Calendar,
    Flag,
    Clock,
    Layout,
    Check,
    AlertCircle,
    Info,
} from 'lucide-react-native';
import { ScreenHeader } from "../../../components/ui/ScreenHeader";
import { useTheme } from '../../../components/context/ThemeContext';
import { supabase } from '../../../lib/supabase';
import { useGoals } from '@edutu/core/src/hooks/useGoals';
import { PRIORITY_OPTIONS_WITH_DESC } from '../../../components/goals';
import { deadlineDayKey } from '../../../lib/deadlinePresentation';

export default function AddGoalScreen() {
    const { t } = useTranslation('goals');
    const { colors, isDark } = useTheme();
    const router = useRouter();
    const { user } = useUser();
    const { createGoal } = useGoals(supabase, user?.id || null, { loadOnMount: false });

    // Clock snapshot from mount — render must stay pure; a form session is
    // minutes long, so day-granularity math off the mount time is fine.
    const [mountedAt] = useState(() => Date.now());
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [priority, setPriority] = useState<'high' | 'medium' | 'low'>('medium');
    const [deadline, setDeadline] = useState('');
    const [deadlineBlurred, setDeadlineBlurred] = useState(false);
    const [loading, setLoading] = useState(false);

    const textPrimary = colors.foreground;
    const textSecondary = isDark ? '#94a3b8' : '#64748b';
    const cardBg = isDark ? 'rgba(255,255,255,0.04)' : '#ffffff';
    const inputBg = isDark ? 'rgba(255,255,255,0.06)' : '#f8fafc';
    const borderColor = isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0';

    const isTitleValid = title.trim().length >= 3;
    const isTitleTooLong = title.length > 100;
    const dateText = deadline.trim();
    const parsedDeadline = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? new Date(dateText) : null;
    const deadlineDate = parsedDeadline && Number.isFinite(parsedDeadline.getTime()) &&
        parsedDeadline.toISOString().slice(0, 10) === dateText ? parsedDeadline : null;
    const daysUntilDeadline = deadlineDate
        ? Math.round((deadlineDate.getTime() - Date.parse(deadlineDayKey(new Date(mountedAt)))) / 86400000)
        : null;
    const isDeadlinePast = daysUntilDeadline !== null && daysUntilDeadline < 0;
    const isDeadlineInvalid = !!dateText && !deadlineDate;
    const showDeadlineError = isDeadlinePast || (isDeadlineInvalid && (deadlineBlurred || dateText.length === 10));
    const deadlineError = isDeadlinePast
        ? t('add.validation.deadlinePast')
        : t('add.validation.deadlineFormat', { defaultValue: 'Enter a valid date in YYYY-MM-DD format.' });
    const canSubmit = isTitleValid && !isTitleTooLong && !isDeadlinePast && !isDeadlineInvalid;

    const handleCreate = async () => {
        if (!isTitleValid) {
            Alert.alert(t('add.alerts.invalidTitle'), t('add.alerts.titleTooShort'));
            return;
        }
        if (isTitleTooLong) {
            Alert.alert(t('add.alerts.titleTooLongTitle'), t('add.alerts.titleTooLongMessage'));
            return;
        }
        if (isDeadlinePast || isDeadlineInvalid) {
            Alert.alert(t('add.alerts.invalidDeadline'), deadlineError);
            return;
        }

        setLoading(true);
        try {
            await createGoal({
                title: title.trim(),
                description: description.trim() || undefined,
                priority,
                deadline: deadlineDate?.toISOString(),
                progress: 0,
                source: 'custom',
            });
            Alert.alert(t('common:states.success'), t('add.alerts.created'), [
                {
                    text: t('add.alerts.createAnother'), onPress: () => {
                        setTitle('');
                        setDescription('');
                        setDeadline('');
                        setDeadlineBlurred(false);
                        setPriority('medium');
                    }
                },
                { text: t('common:actions.done'), onPress: () => router.push('/goals') }
            ]);
        } catch (error) {
            // Log the underlying cause (RLS code, network, schema) — a silent
            // catch here previously made create-failures undiagnosable.
            console.error('[goals/add] create failed:', error);
            Alert.alert(t('common:states.error'), t('add.alerts.createFailed'));
        } finally {
            setLoading(false);
        }
    };

    const priorityConfig = PRIORITY_OPTIONS_WITH_DESC.find(p => p.id === priority)!;

    return (
        <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScreenHeader flat title={t('add.title')} showBack />

            <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                style={{ flex: 1 }}
            >
                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.scrollContent}
                    showsVerticalScrollIndicator={false}
                >
                    {/* Header Intro */}
                    <View style={styles.introBox}>
                        <View style={[styles.iconContainer, { backgroundColor: `${colors.accent}12` }]}>
                            <Target size={26} color={colors.accent} />
                        </View>
                        <View style={styles.introText}>
                            <Text style={[styles.title, { color: textPrimary }]}>{t('add.heading')}</Text>
                            <Text style={[styles.subtitle, { color: textSecondary }]}>{t('add.subheading')}</Text>
                        </View>
                    </View>

                    {/* Main Form Card */}
                    <View style={[styles.formCard, { backgroundColor: cardBg, borderColor }]}>
                        {/* Title Field */}
                        <View style={styles.inputGroup}>
                            <View style={styles.labelRow}>
                                <Text style={[styles.label, { color: textPrimary }]}>{t('add.titleLabel')}</Text>
                                <Text style={[styles.charCount, { color: isTitleTooLong ? '#ef4444' : textSecondary }]}>
                                    {title.length}/100
                                </Text>
                            </View>
                            <TextInput
                                style={[
                                    styles.input,
                                    { backgroundColor: inputBg, color: textPrimary, borderColor },
                                    title.length > 0 && !isTitleValid && { borderColor: '#ef4444' },
                                    isTitleValid && { borderColor: '#10b981' },
                                ]}
                                value={title}
                                onChangeText={setTitle}
                                placeholder={t('add.titlePlaceholder')}
                                placeholderTextColor={textSecondary}
                                autoFocus
                                maxLength={100}
                            />
                            {title.length > 0 && !isTitleValid && (
                                <View style={styles.validationRow}>
                                    <AlertCircle size={12} color="#ef4444" />
                                    <Text style={styles.validationText}>{t('add.validation.titleTooShort')}</Text>
                                </View>
                            )}
                            {isTitleValid && (
                                <View style={styles.validationRow}>
                                    <Check size={12} color="#10b981" />
                                    <Text style={[styles.validationText, { color: '#10b981' }]}>{t('add.validation.looksGood')}</Text>
                                </View>
                            )}
                        </View>

                        {/* Description Field */}
                        <View style={styles.inputGroup}>
                            <Text style={[styles.label, { color: textPrimary }]}>{t('add.descriptionLabel')}</Text>
                            <TextInput
                                style={[styles.input, styles.textArea, { backgroundColor: inputBg, color: textPrimary, borderColor }]}
                                value={description}
                                onChangeText={setDescription}
                                placeholder={t('add.descriptionPlaceholder')}
                                placeholderTextColor={textSecondary}
                                multiline
                                numberOfLines={3}
                                textAlignVertical="top"
                            />
                        </View>

                        {/* Priority Selector */}
                        <View style={styles.inputGroup}>
                            <Text style={[styles.label, { color: textPrimary }]}>{t('labels.priority')}</Text>
                            <View style={styles.priorityOptions}>
                                {PRIORITY_OPTIONS_WITH_DESC.map(option => {
                                    const isSelected = priority === option.id;
                                    return (
                                        <TouchableOpacity
                                            key={option.id}
                                            accessibilityRole="radio"
                                            accessibilityState={{ checked: isSelected }}
                                            onPress={() => setPriority(option.id as any)}
                                            style={[
                                                styles.priorityOption,
                                                {
                                                    backgroundColor: isSelected ? `${option.color}10` : inputBg,
                                                    borderColor: isSelected ? option.color : borderColor,
                                                }
                                            ]}
                                        >
                                            <View style={styles.priorityOptionHeader}>
                                                <View style={[styles.priorityDot, { backgroundColor: option.color }]} />
                                                <Text style={[
                                                    styles.priorityOptionLabel,
                                                    { color: isSelected ? option.color : textPrimary }
                                                ]}>
                                                    {t(`priority.${option.id}Full`)}
                                                </Text>
                                            </View>
                                            {isSelected && (
                                                <Text style={[styles.priorityDesc, { color: textSecondary }]}>
                                                    {t(`priority.${option.id}Desc`)}
                                                </Text>
                                            )}
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        </View>

                        {/* Deadline Field */}
                        <View style={styles.inputGroup}>
                            <Text style={[styles.label, { color: textPrimary }]}>{t('labels.deadline')}</Text>
                            <View style={[styles.dateInputWrapper, {
                                backgroundColor: inputBg,
                                borderColor: showDeadlineError ? '#ef4444' : borderColor,
                            }]}>
                                <Calendar size={18} color={showDeadlineError ? '#ef4444' : textSecondary} />
                                <TextInput
                                    style={[styles.dateInput, { color: textPrimary }]}
                                    value={deadline}
                                    onChangeText={setDeadline}
                                    onBlur={() => setDeadlineBlurred(true)}
                                    accessibilityLabel={t('labels.deadline')}
                                    maxLength={10}
                                    placeholder={t('labels.datePlaceholder')}
                                    placeholderTextColor={textSecondary}
                                    keyboardType="numbers-and-punctuation"
                                />
                            </View>
                            {showDeadlineError && (
                                <View style={styles.validationRow}>
                                    <AlertCircle size={12} color="#ef4444" />
                                    <Text accessibilityLiveRegion="polite" style={styles.validationText}>{deadlineError}</Text>
                                </View>
                            )}
                            {daysUntilDeadline !== null && !showDeadlineError && (
                                <View style={styles.validationRow}>
                                    <Info size={12} color={colors.accent} />
                                    <Text style={[styles.validationText, { color: colors.accent }]}>
                                        {t('time.daysFromNow', { count: daysUntilDeadline })}
                                    </Text>
                                </View>
                            )}
                        </View>
                    </View>

                    {/* Live Preview */}
                    {title.length > 0 && (
                        <View style={[styles.previewCard, { backgroundColor: `${colors.accent}06`, borderColor: `${colors.accent}18` }]}>
                            <View style={styles.previewHeader}>
                                <Layout size={14} color={colors.accent} />
                                <Text style={[styles.previewTag, { color: colors.accent }]}>{t('add.preview')}</Text>
                            </View>
                            <Text style={[styles.previewTitle, { color: textPrimary }]}>{title}</Text>
                            {description.length > 0 && (
                                <Text style={[styles.previewDesc, { color: textSecondary }]} numberOfLines={2}>{description}</Text>
                            )}
                            <View style={styles.previewMeta}>
                                <View style={[styles.previewMetaItem, { backgroundColor: `${priorityConfig.color}12` }]}>
                                    <Flag size={12} color={priorityConfig.color} />
                                    <Text style={[styles.previewMetaText, { color: priorityConfig.color }]}>{t(`priority.${priorityConfig.id}Full`)}</Text>
                                </View>
                                {deadlineDate && (
                                    <View style={[styles.previewMetaItem, { backgroundColor: `${isDeadlinePast ? '#ef4444' : colors.accent}12` }]}>
                                        <Clock size={12} color={isDeadlinePast ? '#ef4444' : colors.accent} />
                                        <Text style={[styles.previewMetaText, { color: isDeadlinePast ? '#ef4444' : colors.accent }]}>
                                            {isDeadlinePast ? t('add.pastDate') : deadlineDate.toLocaleDateString(undefined, { timeZone: 'UTC' })}
                                        </Text>
                                    </View>
                                )}
                            </View>
                        </View>
                    )}

                    {/* Submit Button */}
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t('createGoal')}
                        accessibilityState={{ disabled: loading || !canSubmit, busy: loading }}
                        onPress={handleCreate}
                        disabled={loading || !canSubmit}
                        style={[
                            styles.createBtn,
                            { backgroundColor: colors.accent },
                            (!canSubmit || loading) && { opacity: 0.5 }
                        ]}
                    >
                        {loading ? (
                            <ActivityIndicator color="white" />
                        ) : (
                            <>
                                <Check size={20} color="white" strokeWidth={3} />
                                <Text style={styles.createBtnText}>{t('createGoal')}</Text>
                            </>
                        )}
                    </TouchableOpacity>

                    <View style={{ height: 40 }} />
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1 },
    scrollContent: { padding: 20 },
    introBox: { flexDirection: 'row', alignItems: 'center', marginBottom: 24 },
    iconContainer: {
        width: 52,
        height: 52,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 16,
        flexShrink: 0,
    },
    introText: { flex: 1 },
    title: { fontSize: 20, fontWeight: '500', marginBottom: 4 },
    subtitle: { fontSize: 13, lineHeight: 18 },

    formCard: {
        borderRadius: 20,
        padding: 20,
        borderWidth: 1,
        marginBottom: 20,
    },
    inputGroup: { marginBottom: 20 },
    labelRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 10,
        marginLeft: 4,
    },
    label: { fontSize: 14, fontWeight: '500' },
    charCount: { fontSize: 12, fontWeight: '500' },
    input: {
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: 14,
        fontSize: 15,
        borderWidth: 1,
    },
    textArea: { minHeight: 90 },
    validationRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 8,
        marginLeft: 4,
    },
    validationText: { fontSize: 12, color: '#ef4444' },

    // Priority Options
    priorityOptions: {
        gap: 10,
    },
    priorityOption: {
        borderRadius: 12,
        padding: 14,
        borderWidth: 1,
    },
    priorityOptionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    priorityDot: { width: 8, height: 8, borderRadius: 4 },
    priorityOptionLabel: { fontSize: 14, fontWeight: '500' },
    priorityDesc: {
        fontSize: 12,
        marginTop: 8,
        marginLeft: 18,
    },

    // Date Input
    dateInputWrapper: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        borderRadius: 12,
        borderWidth: 1,
    },
    dateInput: { flex: 1, paddingVertical: 14, marginLeft: 12, fontSize: 15 },

    // Preview
    previewCard: {
        borderRadius: 16,
        padding: 18,
        borderWidth: 1,
        marginBottom: 20,
    },
    previewHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
    previewTag: { fontSize: 10, fontWeight: '500', letterSpacing: 1 },
    previewTitle: { fontSize: 17, fontWeight: '500', marginBottom: 6 },
    previewDesc: { fontSize: 13, lineHeight: 18, marginBottom: 12 },
    previewMeta: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    previewMetaItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        gap: 6,
    },
    previewMetaText: { fontSize: 12, fontWeight: '500' },

    // Button
    createBtn: {
        height: 56,
        borderRadius: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.2,
        shadowRadius: 8,
        elevation: 4,
    },
    createBtnText: { color: 'white', fontSize: 16, fontWeight: '500' },
});
