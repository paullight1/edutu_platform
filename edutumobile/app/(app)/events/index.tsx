import { SearchField } from '../../../components/ui/SearchField';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../components/context/ThemeContext';
import { ScreenHeader } from '../../../components/ui/ScreenHeader';
import { EVENT_PAGE_SIZE, fetchEventPage, readCachedEvents, type EdutuEvent } from '../../../lib/events';

export default function EventsScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation('common');
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<EdutuEvent[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failedOffset, setFailedOffset] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback((term: string, nextOffset = 0) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailedOffset(null);
    if (!term && !nextOffset) {
      void readCachedEvents().then(cached => {
        if (cached && request.current === controller && !controller.signal.aborted) {
          setItems(cached);
        }
      });
    }
    void fetchEventPage(term, nextOffset, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setItems(previous => nextOffset
        ? [...previous, ...page.filter(event => !previous.some(item => item.id === event.id))]
        : page);
      setOffset(nextOffset + page.length);
      setMore(page.length === EVENT_PAGE_SIZE);
    }).catch(() => {
      if (!controller.signal.aborted) setFailedOffset(nextOffset);
    }).finally(() => {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) load(''); });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, [load]);

  function submitSearch(term = query.trim()) {
    if (term !== search) {
      setItems([]);
      setOffset(0);
      setMore(false);
      setSearch(term);
    }
    load(term);
  }

  const searchLabel = t('events.search', { defaultValue: 'Search events' });
  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader flat title={t('events.title', { defaultValue: 'Events' })} showBack />
      <FlatList
        data={items}
        keyExtractor={item => item.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
            <View style={{ flex: 1 }}>
              <SearchField placeholder={searchLabel} value={query} onChangeText={setQuery}
                onSubmitEditing={() => submitSearch()} maxLength={80}
                onClear={query || search ? () => { setQuery(''); submitSearch(''); } : undefined} />
            </View>
            <Pressable accessibilityRole="button" onPress={() => submitSearch()} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.accent, fontWeight: '500' }}>{t('events.searchAction', { defaultValue: 'Search' })}</Text>
            </Pressable>
          </View>
        }
        initialNumToRender={6}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/events/[slug]', params: { slug: item.slug } } as never)}
            style={{ backgroundColor: colors.card, borderRadius: 14, padding: 14, marginBottom: 10, gap: 5 }}
          >
            <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: '500' }}>{item.title}</Text>
            <Text style={{ color: colors.textSecondary }}>
              {new Date(item.startsAt).toLocaleString(i18n.language)}{item.location ? ` · ${item.location}` : ''}
            </Text>
            {item.summary && <Text numberOfLines={2} style={{ color: colors.textSecondary }}>{item.summary}</Text>}
          </Pressable>
        )}
        ListFooterComponent={
          loading ? <ActivityIndicator accessibilityLabel={t('events.loading', { defaultValue: 'Loading events' })} color={colors.accent} />
          : failedOffset !== null || more ? (
            <Pressable accessibilityRole="button" onPress={() => load(search, failedOffset ?? offset)} style={{ padding: 14, alignItems: 'center', gap: 6 }}>
              {failedOffset !== null && <Text accessibilityRole="alert" style={{ color: colors.textSecondary }}>
                {t('events.listError', { defaultValue: 'Could not refresh events.' })}
              </Text>}
              <Text style={{ color: colors.accent, fontWeight: '500' }}>
                {failedOffset !== null ? t('actions.retry') : t('events.more', { defaultValue: 'Load more' })}
              </Text>
            </Pressable>
          ) : !items.length ? <Text style={{ color: colors.textSecondary }}>{t('events.empty', { defaultValue: 'No events found.' })}</Text> : null
        }
      />
    </SafeAreaView>
  );
}
