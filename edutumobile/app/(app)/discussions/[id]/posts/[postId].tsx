import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, Share, Text, TextInput, View } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { MessageBubble } from '../../../../../components/community/MessageBubble';
import { useTheme } from '../../../../../components/context/ThemeContext';
import { ScreenHeader } from '../../../../../components/ui/ScreenHeader';
import { fetchGroup, fetchPostThread, isCommunityApiError, sendPostComment, type CommunityMessage } from '@edutu/core/src/services/communities';

export default function CommunityPostScreen() {
  const { id, postId } = useLocalSearchParams<{ id: string; postId: string }>();
  const { userId } = useAuth();
  return <CommunityPost key={`${userId}:${id}:${postId}`} id={id} postId={postId} />;
}

function CommunityPost({ id, postId }: { id: string; postId: string }) {
  const { userId, getToken } = useAuth();
  const { t } = useTranslation('common');
  const { colors } = useTheme();
  const [post, setPost] = useState<CommunityMessage | null>(null);
  const [comments, setComments] = useState<CommunityMessage[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [canComment, setCanComment] = useState(false);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [readError, setReadError] = useState(false);
  const [retryOffset, setRetryOffset] = useState(0);
  const [sendError, setSendError] = useState('');
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);
  const getTokenRef = useRef(getToken);
  useEffect(() => { getTokenRef.current = getToken; }, [getToken]);

  const load = useCallback((offset = 0) => {
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    setLoading(true);
    setReadError(false);
    void fetchPostThread(id, postId, offset, () => getTokenRef.current(), controller.signal).then(thread => {
      if (controller.signal.aborted) return;
      if (!thread.post || !Array.isArray(thread.comments)) throw new Error('Invalid thread');
      setPost(thread.post);
      if (typeof thread.canComment === 'boolean') {
        setCanComment(thread.canComment);
      } else {
        void fetchGroup(id, () => getTokenRef.current()).then(group => {
          if (!controller.signal.aborted) setCanComment(group.membership?.status === 'active' && !group.group.archivedAt);
        }).catch(() => undefined);
      }
      setNextOffset(thread.nextOffset ?? null);
      setComments(previous => {
        if (!offset) return thread.comments;
        const merged = new Map(previous.map(comment => [comment.id, comment]));
        thread.comments.forEach(comment => merged.set(comment.id, comment));
        return Array.from(merged.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      });
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (isCommunityApiError(error) && [401, 403, 404].includes(error.status)) {
        setPost(null);
        setComments([]);
        setCanComment(false);
        setNextOffset(null);
      }
      setRetryOffset(offset);
      setReadError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
  }, [id, postId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) load(); });
    return () => {
      active = false;
      read.current?.abort();
      write.current?.abort();
      write.current = null;
    };
  }, [load, userId]);

  async function submit() {
    if (!canComment || write.current || !draft.trim()) return;
    const controller = new AbortController();
    write.current = controller;
    setSending(true);
    setSendError('');
    try {
      const comment = await sendPostComment(id, postId, draft, () => getTokenRef.current(), controller.signal);
      if (!comment?.id) throw new Error();
      if (controller.signal.aborted) return;
      setComments(previous => previous.some(item => item.id === comment.id) ? previous : [...previous, comment]);
      setDraft('');
    } catch (error) {
      if (!controller.signal.aborted) setSendError(error instanceof Error && error.message
        ? error.message : t('post.sendError', { defaultValue: 'Could not send the comment. Refresh before retrying.' }));
    } finally {
      if (write.current === controller) write.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  function share() {
    const url = `https://edutu.org/app/community/groups/${encodeURIComponent(id)}/posts/${encodeURIComponent(postId)}`;
    void Share.share({ message: url }).catch(() => undefined);
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader
        title={t('post.title', { defaultValue: 'Post and comments' })}
        showBack
        right={post ? <Pressable accessibilityRole="button" onPress={share} style={{ padding: 8 }}>
          <Text style={{ color: colors.accent }}>{t('post.share', { defaultValue: 'Share' })}</Text>
        </Pressable> : undefined}
      />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <FlatList
          data={comments}
          keyExtractor={comment => comment.id}
          initialNumToRender={8}
          keyboardShouldPersistTaps="handled"
          refreshing={loading && !!post}
          onRefresh={() => { if (!sending) load(); }}
          contentContainerStyle={{ padding: 16, gap: 8 }}
          ListHeaderComponent={post ? (
            <>
              <MessageBubble message={post} own={post.userId === userId} />
              <Text style={{ color: colors.foreground, fontSize: 17, fontWeight: '700', marginVertical: 12 }}>
                {t('post.comments', { defaultValue: 'Comments' })}
              </Text>
            </>
          ) : null}
          renderItem={({ item }) => <MessageBubble message={item} own={item.userId === userId} />}
          ListFooterComponent={loading && !post ? <ActivityIndicator color={colors.accent} /> : readError || nextOffset !== null ? (
            <Pressable accessibilityRole="button" disabled={loading || sending} onPress={() => load(readError ? retryOffset : nextOffset ?? 0)} style={{ padding: 14 }}>
              <Text style={{ color: colors.accent, fontWeight: '700' }}>
                {readError ? t('post.retry', { defaultValue: 'Could not load comments. Retry' }) : t('post.more', { defaultValue: 'Load more comments' })}
              </Text>
            </Pressable>
          ) : post && !comments.length ? <Text style={{ color: colors.textSecondary }}>{t('post.empty', { defaultValue: 'No comments yet.' })}</Text> : null}
        />
        {post && canComment && (
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border, padding: 12, gap: 8 }}>
            {!!sendError && <Text accessibilityRole="alert" style={{ color: colors.textSecondary }}>{sendError}</Text>}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <TextInput
                accessibilityLabel={t('post.write', { defaultValue: 'Write a comment' })}
                placeholder={t('post.write', { defaultValue: 'Write a comment' })} placeholderTextColor={colors.textSecondary}
                multiline maxLength={2000} editable={!sending} value={draft} onChangeText={setDraft}
                style={{ flex: 1, minHeight: 44, maxHeight: 120, padding: 10, color: colors.foreground, backgroundColor: colors.card, borderRadius: 12 }}
              />
              <Pressable accessibilityRole="button" disabled={sending || loading || !draft.trim()} onPress={() => void submit()} style={{ paddingVertical: 12 }}>
                <Text style={{ color: draft.trim() && !sending ? colors.accent : colors.textSecondary, fontWeight: '700' }}>
                  {sending ? t('post.sending', { defaultValue: 'Sending…' }) : t('post.send', { defaultValue: 'Post' })}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
