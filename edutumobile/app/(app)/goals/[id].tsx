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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
    Target,
    Calendar,
    CheckCircle2,
    Trash2,
    AlertCircle,
    Bookmark,
    Save,
    Zap,
    Clock,
    X,
    Edit3,
    ChevronRight,
} from 'lucide-react-native';
import { useUser, useAuth } from '@clerk/clerk-expo';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from "../../../components/ui/ScreenHeader";
import { useTheme } from '../../../components/context/ThemeContext';
import { supabase } from '../../../lib/supabase';
import { useGoals } from '@edutu/core/src/hooks/useGoals';
import { useCreditRewards } from '@edutu/core/src/hooks/useCreditRewards';
import { useToast } from '../../../components/context/ToastContext';
import { PRIORITY_OPTIONS, PRIORITY_CONFIG } from '../../../components/goals';
import { StateView } from '../../../components/state';
import { ProgressBar } from '../../../components/ui/ProgressBar';

export default function GoalDetailScreen() {
    const { t } = useTranslation('goals');
    const { colors, isDark } = useTheme();
    const { id } = useLocalSearchParams<{ id: string }>();
    const router = useRouter();
    const { user } = useUser();
    const { getToken } = useAuth();
    const { goals, isLoading, loadFailed, loadGoals, updateGoal, deleteGoal, toggleReminder } = useGoals(supabase, user?.id || null);
    const { show: showToast } = useToast();
    const { award } = useCreditRewards(supabase, user?.id || null, {
        getAuthToken: getToken,
        onEarned: (amount) => {
            showToast({
                emoji: '🎉',
                variant: 'success',
                message: t('creditsEarned', { count: amount }),
            });
        },
    });

    const goal = goals.find(g => g.id === id);

    const [isEditing, setIsEditing] = useState(false);
    const [title, setTitle] = useState(goal?.title || '');
    const [description, setDescription] = useState(goal?.description || '');
    const [priority, setPriority] = useState(goal?.priority || 'medium');
    const [progress, setProgress] = useState(goal?.progress || 0);
    const [deadline, setDeadline] = useState(goal?.deadline?.split('T')[0] || '');
    const [loading, setLoading] = useState(false);
    // Clock snapshot from mount — render must stay pure, and day-granularity
    // deadline math doesn't need a live clock on a screen that remounts per
    // navigation.
    const [mountedAt] = useState(() => Date.now());

    if (!goal && (isLoading || loadFailed)) {
        return (
            <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
                <ScreenHeader flat title={t('dashboard.title')} showBack />
                <StateView
                    state={isLoading ? { kind: 'loading' } : { kind: 'error', cause: 'server' }}
                    flow="goals"
                    title={loadFailed ? t('detail.loadError', { defaultValue: "Couldn't load this goal" }) : undefined}
                    onRetry={() => void loadGoals()}
                />
            </SafeAreaView>
        );
    }

    if (!goal) {
        return (
            <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
                <ScreenHeader flat title={t('detail.notFound.title')} showBack />
                <View style={styles.notFoundContainer}>
                    <AlertCircle size={48} color={isDark ? '#64748B' : '#94a3b8'} />
                    <Text style={[styles.notFoundTitle, { color: colors.foreground }]}>{t('detail.notFound.title')}</Text>
                    <Text style={[styles.notFoundDesc, { color: isDark ? '#94a3b8' : '#64748b' }]}>
                        {t('detail.notFound.description')}
                    </Text>
                    <TouchableOpacity
                        onPress={() => router.push('/goals')}
                        style={[styles.notFoundBtn, { backgroundColor: colors.accent }]}
                    >
                        <Text style={styles.notFoundBtnText}>{t('detail.notFound.back')}</Text>
                    </TouchableOpacity>
                </View>
            </SafeAreaView>
        );
    }

    const isFromRoadmap = goal.source === 'imported';
    const daysUntil = goal.deadline ? Math.ceil((new Date(goal.deadline).getTime() - mountedAt) / (1000 * 60 * 60 * 24)) : null;
    const isOverdue = daysUntil !== null && daysUntil < 0 && goal.status === 'active';
    const isCompleted = goal.status === 'completed';
    const priorityConfig = PRIORITY_CONFIG[priority as keyof typeof PRIORITY_CONFIG] || PRIORITY_CONFIG.medium;

    const handleSave = async () => {
        if (!title.trim()) {
            Alert.alert(t('common:states.error'), t('detail.alerts.enterTitle'));
            return;
        }

        setLoading(true);
        try {
            await updateGoal(goal.id, {
                title: title.trim(),
                description: description.trim(),
                priority,
                progress,
                deadline: deadline ? new Date(deadline).toISOString() : undefined,
            });
            setIsEditing(false);
            Alert.alert(t('common:states.success'), t('detail.alerts.updated'));
        } catch {
            Alert.alert(t('common:states.error'), t('detail.alerts.updateFailed'));
        } finally {
            setLoading(false);
        }
    };

    const handleComplete = async () => {
        try {
            await updateGoal(goal.id, { status: 'completed', progress: 100 });
            Alert.alert(t('detail.alerts.congratsTitle'), t('detail.alerts.congratsMessage'));
            // Reward completion (server grants at most once/day; toast via onEarned).
            void award('COMPLETE_GOAL');
        } catch {
            Alert.alert(t('common:states.error'), t('detail.alerts.completeFailed'));
        }
    };

    const handleDelete = () => {
        Alert.alert(
            t('deleteConfirm.title'),
            t('deleteConfirm.message', { title: goal.title }),
            [
                { text: t('common:actions.cancel'), style: 'cancel' },
                {
                    text: t('common:actions.delete'),
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            await deleteGoal(goal.id);
                            router.push('/goals');
                        } catch {
                            Alert.alert(t('common:states.error'), t('detail.alerts.deleteFailed'));
                        }
                    }
                }
            ]
        );
    };

    const handleToggleReminder = async () => {
        if (!goal.deadline) {
            Alert.alert(t('detail.alerts.noDeadlineTitle'), t('detail.alerts.noDeadlineMessage'));
            return;
        }

        try {
            await toggleReminder(goal.id, !goal.reminder_enabled, goal.deadline);
            Alert.alert(
                goal.reminder_enabled ? t('detail.reminder.disabledTitle') : t('detail.reminder.enabledTitle'),
                goal.reminder_enabled ? t('detail.reminder.disabledMessage') : t('detail.reminder.enabledMessage', { date: new Date(goal.deadline).toLocaleDateString() })
            );
        } catch {
            Alert.alert(t('common:states.error'), t('detail.alerts.reminderFailed'));
        }
    };

    const handleCancelEdit = () => {
        setIsEditing(false);
        setTitle(goal.title);
        setDescription(goal.description || '');
        setPriority(goal.priority || 'medium');
        setProgress(goal.progress);
        setDeadline(goal.deadline?.split('T')[0] || '');
    };

    const deadlineLabel = goal.deadline
        ? isOverdue
            ? t('time.daysOverdue', { count: Math.abs(daysUntil!) })
            : daysUntil === 0
                ? t('time.today')
                : daysUntil === 1
                    ? t('time.tomorrow')
                    : t('time.daysLeft', { count: daysUntil! })
        : null;

    const deadlineColor = goal.deadline
        ? isOverdue
            ? '#ef4444'
            : daysUntil! <= 2
                ? '#f59e0b'
                : colors.foreground
        : null;

    const textSecondary = isDark ? '#94a3b8' : '#64748b';
    const cardBg = isDark ? 'rgba(255,255,255,0.04)' : '#ffffff';
    const borderColor = isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0';
    const inputBg = isDark ? 'rgba(255,255,255,0.06)' : '#f8fafc';

    return (
        <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScreenHeader flat
                title={isEditing ? t('detail.editTitle') : t('detail.title')}
                showBack
                right={
                    <TouchableOpacity
                        onPress={() => isEditing ? handleSave() : setIsEditing(true)}
                        disabled={loading}
                        style={[styles.headerActionBtn, { backgroundColor: colors.accent }]}
                    >
                        {loading ? (
                            <ActivityIndicator color="white" size="small" />
                        ) : isEditing ? (
                            <Save size={18} color="white" />
                        ) : (
                            <Edit3 size={18} color="white" />
                        )}
                    </TouchableOpacity>
                }
            />

            <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                {/* Main Info Card */}
                <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
                    {/* Header with icon and priority */}
                    <View style={styles.cardHeader}>
                        <View style={[styles.iconBox, isFromRoadmap ? styles.iconBoxRoadmap : styles.iconBoxCustom]}>
                            {isFromRoadmap ? (
                                <Bookmark size={22} color="#f59e0b" />
                            ) : (
                                <Target size={22} color={colors.accent} />
                            )}
                        </View>
                        <View style={styles.headerInfo}>
                            <Text style={[styles.sourceLabel, { color: textSecondary }]}>
                                {isFromRoadmap ? t('detail.fromRoadmap') : t('detail.personalGoal')}
                            </Text>
                            {goal.opportunity_title && (
                                <Text style={[styles.oppTitle, { color: colors.accent }]}>{goal.opportunity_title}</Text>
                            )}
                        </View>
                        <View style={[styles.priorityBadge, { backgroundColor: `${priorityConfig.color}15` }]}>
                            <View style={[styles.priorityDot, { backgroundColor: priorityConfig.color }]} />
                            <Text style={[styles.priorityText, { color: priorityConfig.color }]}>
                                {t(`priority.${priority in PRIORITY_CONFIG ? priority : 'medium'}`)}
                            </Text>
                        </View>
                    </View>

                    {/* Title */}
                    {isEditing ? (
                        <TextInput
                            style={[styles.titleInput, { backgroundColor: inputBg, color: colors.foreground, borderColor }]}
                            value={title}
                            onChangeText={setTitle}
                            placeholder={t('detail.titlePlaceholder')}
                            placeholderTextColor={textSecondary}
                        />
                    ) : (
                        <Text style={[styles.title, { color: colors.foreground }]}>{goal.title}</Text>
                    )}

                    {/* Description */}
                    {isEditing ? (
                        <TextInput
                            style={[styles.descInput, { backgroundColor: inputBg, color: colors.foreground, borderColor }]}
                            value={description}
                            onChangeText={setDescription}
                            placeholder={t('detail.descriptionPlaceholder')}
                            placeholderTextColor={textSecondary}
                            multiline
                            numberOfLines={3}
                            textAlignVertical="top"
                        />
                    ) : goal.description ? (
                        <Text style={[styles.description, { color: textSecondary }]}>{goal.description}</Text>
                    ) : null}

                    {/* Progress Section */}
                    <View style={styles.progressSection}>
                        <View style={styles.progressHeader}>
                            <Text style={[styles.progressLabel, { color: textSecondary }]}>{t('labels.progress')}</Text>
                            <Text style={[styles.progressValue, { color: colors.foreground }]}>{Math.round(isEditing ? progress : goal.progress)}%</Text>
                        </View>
                        <ProgressBar progress={isEditing ? progress : goal.progress} />
                        {isEditing && (
                            <View style={styles.progressButtons}>
                                {[0, 25, 50, 75, 100].map(p => (
                                    <TouchableOpacity
                                        key={p}
                                        onPress={() => setProgress(p)}
                                        style={[
                                            styles.progressBtn,
                                            {
                                                backgroundColor: progress === p ? colors.accent : inputBg,
                                                borderColor: progress === p ? colors.accent : borderColor,
                                            }
                                        ]}
                                    >
                                        <Text style={[
                                            styles.progressBtnText,
                                            { color: progress === p ? 'white' : textSecondary }
                                        ]}>
                                            {p}%
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        )}
                    </View>
                </View>

                {/* Details Card */}
                <View style={[styles.detailsCard, { backgroundColor: cardBg, borderColor }]}>
                    <Text style={[styles.detailsTitle, { color: colors.foreground }]}>{t('detail.details')}</Text>

                    {/* Priority (Edit Mode) */}
                    {isEditing && (
                        <View style={styles.detailRow}>
                            <View style={styles.detailLabelRow}>
                                <Target size={18} color={textSecondary} />
                                <Text style={[styles.detailLabel, { color: textSecondary }]}>{t('labels.priority')}</Text>
                            </View>
                            <View style={styles.priorityEditRow}>
                                {PRIORITY_OPTIONS.map(p => (
                                    <TouchableOpacity
                                        key={p.id}
                                        onPress={() => setPriority(p.id as 'low' | 'medium' | 'high')}
                                        style={[
                                            styles.priorityEditBtn,
                                            {
                                                backgroundColor: priority === p.id ? `${p.color}15` : inputBg,
                                                borderColor: priority === p.id ? p.color : borderColor,
                                            }
                                        ]}
                                    >
                                        <View style={[styles.priorityEditDot, { backgroundColor: p.color }]} />
                                        <Text style={[
                                            styles.priorityEditLabel,
                                            { color: priority === p.id ? p.color : textSecondary }
                                        ]}>
                                            {t(`priority.${p.id}`)}
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </View>
                    )}

                    {/* Deadline */}
                    <View style={[styles.detailRow, styles.detailRowBorder, { borderTopColor: borderColor }]}>
                        <View style={styles.detailLabelRow}>
                            <Calendar size={18} color={textSecondary} />
                            <Text style={[styles.detailLabel, { color: textSecondary }]}>{t('labels.deadline')}</Text>
                        </View>
                        {isEditing ? (
                            <TextInput
                                style={[styles.deadlineInput, { backgroundColor: inputBg, color: colors.foreground, borderColor }]}
                                value={deadline}
                                onChangeText={setDeadline}
                                placeholder={t('labels.datePlaceholder')}
                                placeholderTextColor={textSecondary}
                            />
                        ) : goal.deadline ? (
                            <View style={styles.deadlineInfo}>
                                <Text style={[styles.deadlineMain, { color: deadlineColor || colors.foreground }]}>
                                    {deadlineLabel}
                                </Text>
                                <Text style={[styles.deadlineSub, { color: textSecondary }]}>
                                    {new Date(goal.deadline).toLocaleDateString()}
                                </Text>
                            </View>
                        ) : (
                            <Text style={[styles.noDeadline, { color: textSecondary }]}>{t('detail.noDeadline')}</Text>
                        )}
                    </View>

                    {/* Reminder */}
                    {goal.deadline && !isEditing && (
                        <View style={[styles.detailRow, styles.detailRowBorder, { borderTopColor: borderColor }]}>
                            <View style={styles.detailLabelRow}>
                                <Zap size={18} color={goal.reminder_enabled ? colors.accent : textSecondary} />
                                <Text style={[styles.detailLabel, { color: textSecondary }]}>{t('labels.reminder')}</Text>
                            </View>
                            <TouchableOpacity
                                onPress={handleToggleReminder}
                                style={[styles.reminderToggle, { backgroundColor: goal.reminder_enabled ? `${colors.accent}15` : inputBg }]}
                            >
                                <Text style={[
                                    styles.reminderToggleText,
                                    { color: goal.reminder_enabled ? colors.accent : textSecondary }
                                ]}>
                                    {goal.reminder_enabled ? t('detail.reminder.enabled') : t('detail.reminder.disabled')}
                                </Text>
                                <ChevronRight size={16} color={goal.reminder_enabled ? colors.accent : textSecondary} />
                            </TouchableOpacity>
                        </View>
                    )}

                    {/* Status */}
                    {!isEditing && (
                        <View style={[styles.detailRow, styles.detailRowBorder, { borderTopColor: borderColor }]}>
                            <View style={styles.detailLabelRow}>
                                {isCompleted ? (
                                    <CheckCircle2 size={18} color="#10b981" />
                                ) : (
                                    <Clock size={18} color={isOverdue ? '#ef4444' : textSecondary} />
                                )}
                                <Text style={[styles.detailLabel, { color: textSecondary }]}>{t('labels.status')}</Text>
                            </View>
                            <View style={[styles.statusBadge, {
                                backgroundColor: isCompleted ? 'rgba(16, 185, 129, 0.15)' : isOverdue ? 'rgba(239, 68, 68, 0.15)' : 'rgba(59, 130, 246, 0.15)'
                            }]}>
                                <Text style={[
                                    styles.statusText,
                                    { color: isCompleted ? '#10b981' : isOverdue ? '#ef4444' : '#3b82f6' }
                                ]}>
                                    {isCompleted ? t('status.completed') : isOverdue ? t('status.overdue') : t('status.inProgress')}
                                </Text>
                            </View>
                        </View>
                    )}
                </View>

                {/* Action Buttons */}
                {!isEditing && (
                    <View style={styles.actionsContainer}>
                        {!isCompleted ? (
                            <TouchableOpacity
                                onPress={handleComplete}
                                style={[styles.primaryActionBtn, { backgroundColor: colors.accent }]}
                            >
                                <CheckCircle2 size={20} color="white" />
                                <Text style={styles.primaryActionText}>{t('detail.markComplete')}</Text>
                            </TouchableOpacity>
                        ) : (
                            <TouchableOpacity
                                onPress={() => updateGoal(goal.id, { status: 'active', progress: 0 })}
                                style={[styles.secondaryActionBtn, { backgroundColor: inputBg, borderColor }]}
                            >
                                <Clock size={20} color={textSecondary} />
                                <Text style={[styles.secondaryActionText, { color: textSecondary }]}>{t('detail.reopen')}</Text>
                            </TouchableOpacity>
                        )}

                        <TouchableOpacity
                            onPress={handleDelete}
                            style={[styles.dangerActionBtn, { borderColor }]}
                        >
                            <Trash2 size={18} color="#ef4444" />
                            <Text style={styles.dangerActionText}>{t('deleteConfirm.title')}</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {isEditing && (
                    <TouchableOpacity
                        onPress={handleCancelEdit}
                        style={[styles.secondaryActionBtn, { backgroundColor: inputBg, borderColor }]}
                    >
                        <X size={20} color={textSecondary} />
                        <Text style={[styles.secondaryActionText, { color: textSecondary }]}>{t('detail.cancelEditing')}</Text>
                    </TouchableOpacity>
                )}

                <View style={{ height: 40 }} />
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1 },
    notFoundContainer: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    notFoundTitle: {
        fontSize: 20,
        fontWeight: '500',
        marginTop: 16,
        marginBottom: 8,
    },
    notFoundDesc: {
        fontSize: 14,
        textAlign: 'center',
        marginBottom: 24,
        lineHeight: 20,
    },
    notFoundBtn: {
        paddingHorizontal: 24,
        paddingVertical: 12,
        borderRadius: 12,
    },
    notFoundBtnText: {
        color: 'white',
        fontWeight: '500',
        fontSize: 15,
    },
    headerActionBtn: {
        width: 36,
        height: 36,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        padding: 16,
    },
    card: {
        borderRadius: 20,
        padding: 20,
        borderWidth: 1,
        marginBottom: 16,
    },
    cardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 16,
    },
    iconBox: {
        width: 44,
        height: 44,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 14,
        flexShrink: 0,
    },
    iconBoxRoadmap: {
        backgroundColor: 'rgba(245, 158, 11, 0.15)',
    },
    iconBoxCustom: {
        backgroundColor: 'rgba(99, 102, 241, 0.15)',
    },
    headerInfo: {
        flex: 1,
    },
    sourceLabel: {
        fontSize: 12,
        marginBottom: 2,
    },
    oppTitle: {
        fontSize: 12,
        fontWeight: '500',
    },
    priorityBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 20,
        gap: 6,
    },
    priorityDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    priorityText: {
        fontSize: 11,
        fontWeight: '500',
    },
    title: {
        fontSize: 22,
        fontWeight: '500',
        marginBottom: 12,
        lineHeight: 28,
    },
    titleInput: {
        borderRadius: 14,
        paddingHorizontal: 16,
        paddingVertical: 14,
        fontSize: 18,
        fontWeight: '500',
        borderWidth: 1,
        marginBottom: 12,
    },
    description: {
        fontSize: 15,
        lineHeight: 22,
        marginBottom: 20,
    },
    descInput: {
        borderRadius: 14,
        paddingHorizontal: 16,
        paddingVertical: 14,
        fontSize: 14,
        borderWidth: 1,
        minHeight: 80,
        marginBottom: 20,
    },
    progressSection: {
        marginTop: 8,
    },
    progressHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 8,
    },
    progressLabel: {
        fontSize: 13,
    },
    progressValue: {
        fontWeight: '500',
        fontSize: 14,
    },
    progressButtons: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginTop: 12,
        gap: 8,
    },
    progressBtn: {
        flex: 1,
        paddingVertical: 8,
        borderRadius: 8,
        alignItems: 'center',
        borderWidth: 1,
    },
    progressBtnText: {
        fontSize: 12,
        fontWeight: '500',
    },
    detailsCard: {
        borderRadius: 20,
        padding: 20,
        borderWidth: 1,
        marginBottom: 16,
    },
    detailsTitle: {
        fontSize: 16,
        fontWeight: '500',
        marginBottom: 16,
    },
    detailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 12,
    },
    detailRowBorder: {
        borderTopWidth: 1,
        marginTop: 4,
        paddingTop: 12,
    },
    detailLabelRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    detailLabel: {
        fontSize: 14,
    },
    deadlineInput: {
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        fontSize: 14,
        borderWidth: 1,
    },
    deadlineInfo: {
        alignItems: 'flex-end',
    },
    deadlineMain: {
        fontSize: 14,
        fontWeight: '500',
    },
    deadlineSub: {
        fontSize: 12,
        marginTop: 2,
    },
    noDeadline: {
        fontSize: 14,
    },
    reminderToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 20,
        gap: 4,
    },
    reminderToggleText: {
        fontSize: 13,
        fontWeight: '500',
    },
    statusBadge: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 20,
    },
    statusText: {
        fontSize: 13,
        fontWeight: '500',
    },
    priorityEditRow: {
        flexDirection: 'row',
        gap: 8,
    },
    priorityEditBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        gap: 4,
    },
    priorityEditDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    priorityEditLabel: {
        fontSize: 12,
        fontWeight: '500',
    },
    actionsContainer: {
        marginBottom: 16,
    },
    primaryActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 14,
        borderRadius: 14,
        gap: 10,
        marginBottom: 10,
    },
    primaryActionText: {
        color: 'white',
        fontWeight: '500',
        fontSize: 15,
    },
    secondaryActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 14,
        borderRadius: 14,
        borderWidth: 1,
        gap: 10,
        marginBottom: 10,
    },
    secondaryActionText: {
        fontWeight: '500',
        fontSize: 15,
    },
    dangerActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 14,
        borderRadius: 14,
        borderWidth: 1,
        gap: 10,
    },
    dangerActionText: {
        color: '#ef4444',
        fontWeight: '500',
        fontSize: 15,
    },
});
