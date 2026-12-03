import { View } from 'react-native';
import { PLAN_SECTIONS, type PlanPagerProps } from './planSections';

export function PlanPager({ page, renderPage }: PlanPagerProps) {
  const section = PLAN_SECTIONS[page];
  return <View key={section} style={{ flex: 1 }}>{renderPage(section)}</View>;
}
