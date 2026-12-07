import React, { useEffect, useState, useCallback } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    Alert,
    ActivityIndicator,
    StyleSheet,
    KeyboardAvoidingView,
    Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUser, useAuth } from '@clerk/clerk-expo';
import { useRouter } from 'expo-router';
import { ScreenHeader } from "../../../components/ui/ScreenHeader";
import { supabase } from '../../../lib/supabase';
import { cacheProfileName, fetchProfile, updateProfile, type ProfileUpdateInput } from '@edutu/core/src/services/profile';
import { useTheme } from '../../../components/context/ThemeContext';
import { CountrySelectModal } from '../../../components/ui/CountrySelectModal';
import { Card } from '../../../components/ui/Card';
import { AnimatedPressable } from '../../../components/ui/AnimatedPressable';
import { BrandedLoader } from '../../../components/ui/BrandedLoader';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import {
    User,
    GraduationCap,
    Globe,
    Save,
    BookOpen,
    Award,
    Pencil,
    School,
    ChevronRight,
} from 'lucide-react-native';
import { Avatar } from '../../../components/ui/Avatar';
import { useCreditRewards } from '@edutu/core/src/hooks/useCreditRewards';
import { useToast } from '../../../components/context/ToastContext';
import { SuccessDialog } from '../../../components/ui/SuccessDialog';
import { useTranslation } from 'react-i18next';

import { invalidateProfileRecommendations } from '@edutu/core/src/services/opportunities';

interface ProfileData {
    citizenship?: string;
    interests?: string;
    degree?: string;
    full_name?: string;
    school?: string;
    major?: string;
    cgpa?: string;
    country?: string;
}

export default function EditProfileScreen() {
    const { user } = useUser();
    const { getToken } = useAuth();
    const router = useRouter();
    const { colors, isDark } = useTheme();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation('profile');

    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [profile, setProfile] = useState<ProfileData>({});
    const [focusedField, setFocusedField] = useState<string | null>(null);
    const [countryPicker, setCountryPicker] = useState<'country' | 'citizenship' | null>(null);
    const [initial, setInitial] = useState<ProfileData | null>(null);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const profileUserId = user?.id;
    const profileName = user?.fullName;
    const loadKey = JSON.stringify([profileUserId, profileName, loadAttempt]);
    const [previousLoadKey, setPreviousLoadKey] = useState(loadKey);
    if (loadKey !== previousLoadKey) {
        setPreviousLoadKey(loadKey);
        setLoading(true);
        setInitial(null);
    }
    const [savedOpen, setSavedOpen] = useState(false);

    const { show: showToast } = useToast();
    const { award } = useCreditRewards(supabase, user?.id || null, {
        getAuthToken: getToken,
        onEarned: (amount) => {
            showToast({
                emoji: '🎯',
                variant: 'success',
                message: t('edit.creditsEarned', { count: amount }),
            });
        },
    });
    // Referrals now have a dedicated flow (/referrals + the redeem/settle
    // RPCs in migration 032). REFER_FRIEND credits are granted server-side at
    // referral settlement, not via a self-serve award() call here.

    useEffect(() => {
        if (!profileUserId) return;
        let active = true;
        void fetchProfile(getToken).then(data => {
            if (!active || !data) return;
            const fields: ProfileData = {
                full_name: data.fullName && data.fullName !== 'Edutu User' ? data.fullName : profileName || '',
                school: data.school ?? '',
                major: data.major ?? '',
                cgpa: data.cgpa == null ? '' : String(data.cgpa),
                country: data.country ?? '',
                citizenship: data.citizenship ?? '',
                degree: data.degree ?? '',
                interests: data.interests?.join(', ') ?? '',
            };
            setProfile(fields);
            setInitial(fields);
        }).catch(() => {}).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [profileUserId, profileName, getToken, loadAttempt]);

    async function handleSave() {
        if (!user) return;
        setSaving(true);
        try {
            const toNullable = (v?: string) => {
                const trimmed = v?.trim();
                return trimmed ? trimmed : null;
            };
            const parsedCgpa = profile.cgpa ? Number.parseFloat(profile.cgpa) : null;
            const cgpaValue =
                parsedCgpa != null && !Number.isNaN(parsedCgpa) ? parsedCgpa : null;

            if (!initial) return;
            const patch: ProfileUpdateInput = {};
            if (profile.full_name !== initial.full_name) patch.fullName = toNullable(profile.full_name);
            if (profile.major !== initial.major) patch.major = toNullable(profile.major);
            if (profile.cgpa !== initial.cgpa) patch.cgpa = cgpaValue;
            for (const field of ['country', 'school', 'degree', 'citizenship'] as const) {
                if (profile[field] !== initial[field]) patch[field] = toNullable(profile[field]);
            }
            if (profile.interests !== initial.interests) {
                patch.interests = Array.from(new Set((profile.interests ?? '').split(',').map(value => value.trim()).filter(Boolean)));
            }
            if (Object.keys(patch).length) {
                if (!await updateProfile(getToken, patch)) throw new Error(t('edit.saveError'));
                invalidateProfileRecommendations(user.id);
            }
            cacheProfileName(user.id, profile.full_name);

            // Mirror saved fields into Clerk unsafeMetadata so screens that read
            // it (profile header, personalization) stay in sync. Non-fatal.
            try {
                const meta = { ...(user.unsafeMetadata as Record<string, unknown>) };
                const fullName = profile.full_name?.trim() || '';
                const nameParts = fullName.split(/\s+/).filter(Boolean);
                const firstName = nameParts.shift() || '';
                const lastName = nameParts.join(' ');

                if (fullName) meta.fullName = fullName;
                else delete meta.fullName;
                if ('country' in patch) {
                    meta.country = patch.country;
                    delete meta.countryCode;
                }
                if ('school' in patch) meta.schoolName = patch.school;
                if ('major' in patch) meta.fieldOfStudy = patch.major;
                if ('degree' in patch) meta.pursuit = patch.degree;
                if ('interests' in patch) meta.interests = patch.interests;
                await user.update({
                    firstName,
                    lastName,
                    unsafeMetadata: meta,
                });
            } catch (metaError) {
                console.warn('Clerk metadata mirror failed:', metaError);
            }

            void award('PROFILE_COMPLETE');
            // Was Alert.alert — the OS dialog gave a profile save the same
            // anonymous grey box as an error, with no mark and no branding.
            setSavedOpen(true);
        } catch (error) {
            console.error('Error updating profile:', error);
            // Surface the real reason instead of a generic message — a failed
            // save should never be silent again.
            const detail =
                (error as { message?: string })?.message || t('edit.saveError');
            Alert.alert(t('common:states.error'), detail);
        } finally {
            setSaving(false);
        }
    }

    const updateField = useCallback((field: keyof ProfileData, value: string) => {
        setProfile(prev => ({ ...prev, [field]: value }));
    }, []);

    const textPrimary = colors.foreground;
    const textSecondary = isDark ? '#94A3B8' : '#64748B';
    const inputBorder = isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0';

    if (loading || !initial) {
        return (
            <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
                <ScreenHeader flat title={t('edit.title')} showBack />
                <View style={styles.loadingContainer}>
                    {loading ? <BrandedLoader label={t('edit.loadingProfile')} /> : (
                        <TouchableOpacity accessibilityRole="button" onPress={() => setLoadAttempt(value => value + 1)}>
                            <Text style={{ color: colors.foreground }}>{t('edit.retryLoad')}</Text>
                        </TouchableOpacity>
                    )}
                </View>
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScreenHeader flat
                title={t('edit.title')}
                showBack
                subtitle={t('edit.subtitle')}
            />

            <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                style={{ flex: 1 }}
                keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
            >
                <ScrollView
                    style={styles.scrollView}
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
                >
                    {/* Avatar Section */}
                    <Animated.View entering={FadeInDown.duration(200)} style={styles.avatarSection}>
                        <View style={[styles.avatarGradient, { backgroundColor: colors.accent }]}>
                            <View style={styles.avatarContent}>
                                <Avatar
                                    name={user?.fullName || t('edit.userFallback')}
                                    imageUrl={user?.imageUrl}
                                    size="xl"
                                />
                                <TouchableOpacity
                                    style={[styles.editAvatarBtn, { backgroundColor: 'rgba(255,255,255,0.2)' }]}
                                    onPress={() => showToast({
                                        emoji: '🖼️',
                                        variant: 'default',
                                        message: t('edit.avatarManagedByClerk'),
                                    })}
                                    accessibilityRole="button"
                                    accessibilityLabel={t('edit.avatarManagedByClerk')}
                                >
                                    <Pencil size={14} color="#FFFFFF" />
                                </TouchableOpacity>
                                <Text style={styles.avatarHint}>
                                    {t('edit.avatarManagedByClerk')}
                                </Text>
                            </View>
                        </View>
                    </Animated.View>

                    {/* Personal Information */}
                    <Animated.View entering={FadeInDown.duration(200)} style={styles.formSection}>
                        <View style={styles.sectionHeader}>
                            <View style={[styles.sectionIconBox, { backgroundColor: `${colors.primary}15` }]}>
                                <User size={18} color={colors.primary} />
                            </View>
                            <View>
                                <Text style={[styles.sectionTitle, { color: textPrimary }]}>{t('edit.personalInfoTitle')}</Text>
                                <Text style={[styles.sectionSubtitle, { color: textSecondary }]}>{t('edit.personalInfoSubtitle')}</Text>
                            </View>
                        </View>

                        <Card variant="solid" style={styles.formCard}>
                            {/* Full Name */}
                            <View style={[styles.inputWrapper, { borderBottomColor: inputBorder }]}>
                                <View style={styles.inputLeft}>
                                    <View style={[styles.inputIconBox, { backgroundColor: focusedField === 'full_name' ? `${colors.primary}15` : 'transparent' }]}>
                                        <User size={16} color={focusedField === 'full_name' ? colors.primary : textSecondary} />
                                    </View>
                                    <View style={styles.inputTextContainer}>
                                        <Text style={[styles.inputLabelText, { color: focusedField === 'full_name' ? colors.primary : textSecondary }]}>{t('edit.fullNameLabel')}</Text>
                                        <TextInput
                                            style={[styles.input, { color: textPrimary }]}
                                            value={profile.full_name}
                                            onChangeText={(val) => updateField('full_name', val)}
                                            onFocus={() => setFocusedField('full_name')}
                                            onBlur={() => setFocusedField(null)}
                                            placeholder={t('edit.fullNamePlaceholder')}
                                            placeholderTextColor={textSecondary}
                                        />
                                    </View>
                                </View>
                                {profile.full_name && <View style={[styles.inputDot, { backgroundColor: colors.primary }]} />}
                            </View>

                            {/* Country — tap to pick from a searchable list */}
                            <TouchableOpacity
                                activeOpacity={0.7}
                                onPress={() => setCountryPicker('country')}
                                style={styles.inputWrapper}
                                accessibilityRole="button"
                                accessibilityLabel={t('edit.countryLabel')}
                            >
                                <View style={styles.inputLeft}>
                                    <View style={[styles.inputIconBox, { backgroundColor: profile.country ? `${colors.primary}15` : 'transparent' }]}>
                                        <Globe size={16} color={profile.country ? colors.primary : textSecondary} />
                                    </View>
                                    <View style={styles.inputTextContainer}>
                                        <Text style={[styles.inputLabelText, { color: profile.country ? colors.primary : textSecondary }]}>{t('edit.countryLabel')}</Text>
                                        <Text
                                            style={[styles.input, { color: profile.country ? textPrimary : textSecondary }]}
                                            numberOfLines={1}
                                        >
                                            {profile.country || t('edit.countryPlaceholder')}
                                        </Text>
                                    </View>
                                </View>
                                <ChevronRight size={18} color={textSecondary} />
                            </TouchableOpacity>
                        </Card>
                    </Animated.View>

                    {/* Academic Background */}
                    <Animated.View entering={FadeInDown.duration(200)} style={styles.formSection}>
                        <View style={styles.sectionHeader}>
                            <View style={[styles.sectionIconBox, { backgroundColor: '#10B98115' }]}>
                                <GraduationCap size={18} color="#10B981" />
                            </View>
                            <View>
                                <Text style={[styles.sectionTitle, { color: textPrimary }]}>{t('edit.academicTitle')}</Text>
                                <Text style={[styles.sectionSubtitle, { color: textSecondary }]}>{t('edit.academicSubtitle')}</Text>
                            </View>
                        </View>

                        <Card variant="solid" style={styles.formCard}>
                            {/* School */}
                            <View style={[styles.inputWrapper, { borderBottomColor: inputBorder }]}>
                                <View style={styles.inputLeft}>
                                    <View style={[styles.inputIconBox, { backgroundColor: focusedField === 'school' ? '#10B98115' : 'transparent' }]}>
                                        <School size={16} color={focusedField === 'school' ? '#10B981' : textSecondary} />
                                    </View>
                                    <View style={styles.inputTextContainer}>
                                        <Text style={[styles.inputLabelText, { color: focusedField === 'school' ? '#10B981' : textSecondary }]}>{t('edit.schoolLabel')}</Text>
                                        <TextInput
                                            style={[styles.input, { color: textPrimary }]}
                                            value={profile.school}
                                            onChangeText={(val) => updateField('school', val)}
                                            onFocus={() => setFocusedField('school')}
                                            onBlur={() => setFocusedField(null)}
                                            placeholder={t('edit.schoolPlaceholder')}
                                            placeholderTextColor={textSecondary}
                                        />
                                    </View>
                                </View>
                                {profile.school && <View style={[styles.inputDot, { backgroundColor: '#10B981' }]} />}
                            </View>

                            {/* Major */}
                            <View style={[styles.inputWrapper, { borderBottomColor: inputBorder }]}>
                                <View style={styles.inputLeft}>
                                    <View style={[styles.inputIconBox, { backgroundColor: focusedField === 'major' ? '#10B98115' : 'transparent' }]}>
                                        <BookOpen size={16} color={focusedField === 'major' ? '#10B981' : textSecondary} />
                                    </View>
                                    <View style={styles.inputTextContainer}>
                                        <Text style={[styles.inputLabelText, { color: focusedField === 'major' ? '#10B981' : textSecondary }]}>{t('edit.majorLabel')}</Text>
                                        <TextInput
                                            style={[styles.input, { color: textPrimary }]}
                                            value={profile.major}
                                            onChangeText={(val) => updateField('major', val)}
                                            onFocus={() => setFocusedField('major')}
                                            onBlur={() => setFocusedField(null)}
                                            placeholder={t('edit.majorPlaceholder')}
                                            placeholderTextColor={textSecondary}
                                        />
                                    </View>
                                </View>
                                {profile.major && <View style={[styles.inputDot, { backgroundColor: '#10B981' }]} />}
                            </View>

                            {/* CGPA */}
                            <View style={styles.inputWrapper}>
                                <View style={styles.inputLeft}>
                                    <View style={[styles.inputIconBox, { backgroundColor: focusedField === 'cgpa' ? '#10B98115' : 'transparent' }]}>
                                        <Award size={16} color={focusedField === 'cgpa' ? '#10B981' : textSecondary} />
                                    </View>
                                    <View style={styles.inputTextContainer}>
                                        <Text style={[styles.inputLabelText, { color: focusedField === 'cgpa' ? '#10B981' : textSecondary }]}>{t('edit.cgpaLabel')}</Text>
                                        <TextInput
                                            style={[styles.input, { color: textPrimary }]}
                                            value={profile.cgpa}
                                            onChangeText={(val) => updateField('cgpa', val)}
                                            onFocus={() => setFocusedField('cgpa')}
                                            onBlur={() => setFocusedField(null)}
                                            placeholder={t('edit.cgpaPlaceholder')}
                                            keyboardType="decimal-pad"
                                            placeholderTextColor={textSecondary}
                                        />
                                    </View>
                                </View>
                                {profile.cgpa && <View style={[styles.inputDot, { backgroundColor: '#10B981' }]} />}
                            </View>
                        </Card>
                    </Animated.View>

                    <View style={styles.formSection}>
                        <Text style={{ fontSize: 18, fontWeight: '500', color: colors.foreground }}>{t('edit.matchingTitle')}</Text>
                        <Text style={{ color: colors.mutedForeground, marginVertical: 8 }}>{t('edit.matchingHelp')}</Text>
                        <TouchableOpacity accessibilityRole="button" onPress={() => setCountryPicker('citizenship')} style={{ paddingVertical: 10 }}>
                            <Text style={{ color: colors.foreground }}>{t('edit.citizenship')}</Text>
                            <Text style={{ color: colors.primary }}>{profile.citizenship || t('edit.unspecified')}</Text>
                        </TouchableOpacity>
                        {profile.citizenship ? <TouchableOpacity accessibilityRole="button" onPress={() => updateField('citizenship', '')}>
                            <Text style={{ color: colors.primary, paddingVertical: 8 }}>{t('edit.clearCitizenship')}</Text>
                        </TouchableOpacity> : null}
                        {(['degree', 'interests'] as const).map(field => (
                            <View key={field} style={{ marginTop: 12 }}>
                                <Text style={{ color: colors.foreground }}>{t(`edit.${field}`)}</Text>
                                <TextInput accessibilityLabel={t(`edit.${field}`)} value={profile[field]}
                                    onChangeText={value => updateField(field, value)}
                                    placeholder={t(`edit.${field}Hint`)} placeholderTextColor={colors.mutedForeground}
                                    style={{ color: colors.foreground, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border }} />
                            </View>
                        ))}
                    </View>

                    {/* Save Button */}
                    <Animated.View entering={FadeInUp.duration(200)} style={styles.saveSection}>
                        <AnimatedPressable
                            onPress={handleSave}
                            disabled={saving}
                            style={styles.saveButtonWrapper}
                            hapticFeedback="medium"
                        >
                            <View style={[styles.saveButtonGradient, { backgroundColor: colors.accent }]}>
                                {saving ? (
                                    <ActivityIndicator color="#FFFFFF" size="small" />
                                ) : (
                                    <>
                                        <Save size={18} color="#FFFFFF" />
                                        <Text style={styles.saveButtonText}>{t('edit.saveChanges')}</Text>
                                    </>
                                )}
                            </View>
                        </AnimatedPressable>
                    </Animated.View>
                </ScrollView>
            </KeyboardAvoidingView>

            <CountrySelectModal
                visible={countryPicker !== null}
                value={countryPicker ? profile[countryPicker] : undefined}
                onSelect={(name) => countryPicker && updateField(countryPicker, name)}
                onClose={() => setCountryPicker(null)}
            />

            <SuccessDialog
                visible={savedOpen}
                kind="profile"
                title={t('common:states.success')}
                message={t('edit.saveSuccess')}
                actionLabel={t('common:actions.ok')}
                onAction={() => {
                    setSavedOpen(false);
                    router.back();
                }}
            />
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    scrollView: { flex: 1 },
    loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },

    // Avatar Section
    avatarSection: {
        marginHorizontal: 20,
        marginTop: 16,
        borderRadius: 24,
        overflow: 'hidden',
    },
    avatarGradient: {
        paddingVertical: 32,
        paddingHorizontal: 24,
    },
    avatarContent: {
        alignItems: 'center',
    },
    editAvatarBtn: {
        position: 'absolute',
        bottom: 4,
        right: 4,
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarHint: {
        marginTop: 12,
        fontSize: 12,
        color: 'rgba(255,255,255,0.7)',
    },

    // Form Sections
    formSection: {
        marginTop: 24,
        paddingHorizontal: 20,
    },
    sectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        marginBottom: 16,
    },
    sectionIconBox: {
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '500',
    },
    sectionSubtitle: {
        fontSize: 12,
        marginTop: 2,
    },
    formCard: {
        borderRadius: 16,
        overflow: 'hidden',
    },

    // Input Styles
    inputWrapper: {
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderBottomWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    inputLeft: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        flex: 1,
    },
    inputIconBox: {
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    inputTextContainer: {
        flex: 1,
    },
    inputLabelText: {
        fontSize: 10,
        fontWeight: '500',
        letterSpacing: 0.5,
        marginBottom: 4,
    },
    input: {
        fontSize: 15,
        fontWeight: '500',
        padding: 0,
        minHeight: 24,
    },
    textArea: {
        fontSize: 15,
        fontWeight: '500',
        padding: 0,
        minHeight: 72,
        textAlignVertical: 'top',
    },
    inputDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },

    // Info Card
    infoCard: {
        borderRadius: 16,
        overflow: 'hidden',
    },
    infoContent: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 16,
        gap: 14,
    },
    infoIconBox: {
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    infoTextContainer: {
        flex: 1,
    },
    infoTitle: {
        fontSize: 14,
        fontWeight: '500',
        marginBottom: 4,
    },
    infoDesc: {
        fontSize: 13,
        lineHeight: 20,
    },

    // Save Button
    saveSection: {
        marginTop: 32,
        paddingHorizontal: 20,
    },
    saveButtonWrapper: {
        borderRadius: 18,
        overflow: 'hidden',
    },
    saveButtonGradient: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 18,
        gap: 10,
        borderRadius: 18,
    },
    saveButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '500',
    },
});
