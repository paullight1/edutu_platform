import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import PagerView from 'react-native-pager-view';
import { PLAN_SECTIONS, type PlanPagerProps } from './planSections';

function nearbyPages(page: number) {
  return PLAN_SECTIONS.map((_, index) => index).filter((index) => Math.abs(index - page) <= 1);
}

export function PlanPager({ page, reducedMotion, onPageChange, renderPage }: PlanPagerProps) {
  const pager = useRef<PagerView>(null);
  const [initialPage] = useState(page);
  const nativePage = useRef(page);
  const requestedPage = useRef<number | null>(null);
  const [mounted, setMounted] = useState(() => ({ page, indices: nearbyPages(page) }));
  if (mounted.page !== page) {
    setMounted({ page, indices: [...new Set([...mounted.indices, ...nearbyPages(page)])] });
  }

  useEffect(() => {
    if (nativePage.current === page && requestedPage.current === null) return;
    requestedPage.current = page;
    // A distant tab tap can skip pages whose content has never mounted.
    // Adjacent taps and swipes get the native sliding transition.
    if (reducedMotion || Math.abs(nativePage.current - page) > 1) {
      pager.current?.setPageWithoutAnimation(page);
    } else {
      pager.current?.setPage(page);
    }
  }, [page, reducedMotion]);

  return (
    <PagerView
      ref={pager}
      testID="plan-pager"
      style={styles.pager}
      initialPage={initialPage}
      keyboardDismissMode="on-drag"
      overScrollMode="never"
      onPageScrollStateChanged={({ nativeEvent }) => {
        if (nativeEvent.pageScrollState === 'dragging') requestedPage.current = null;
      }}
      onPageSelected={({ nativeEvent: { position } }) => {
        if (!PLAN_SECTIONS[position]) return;
        nativePage.current = position;
        if (requestedPage.current !== null && position !== requestedPage.current) return;
        requestedPage.current = null;
        onPageChange(position);
      }}
    >
      {PLAN_SECTIONS.map((section, index) => (
        <View key={section} collapsable={false} style={styles.page}
          importantForAccessibility={page === index ? 'auto' : 'no-hide-descendants'}
          accessibilityElementsHidden={page !== index}>
          {mounted.indices.includes(index) ? renderPage(section) : null}
        </View>
      ))}
    </PagerView>
  );
}

const styles = StyleSheet.create({
  pager: { flex: 1 },
  page: { width: '100%', height: '100%' },
});
