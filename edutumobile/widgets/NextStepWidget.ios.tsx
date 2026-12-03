import { HStack, Image, Link, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { background, cornerRadius, font, foregroundStyle, frame, layoutPriority, lineLimit, padding, truncationMode, widgetURL } from '@expo/ui/swift-ui/modifiers';
import type { WidgetEnvironment } from 'expo-widgets';
import { createEdutuWidget } from './createEdutuWidget';
import type { NextStepWidgetProps } from './NextStepWidget';
import { parseDeadline } from '../packages/core/src/utils/deadline';
import { seedWidgetTimeline, timelineProps } from './timelineProps';

const DEFAULT_PROPS: NextStepWidgetProps = { items: [], state: 'unavailable' };
function NextStepWidgetLayout(props: NextStepWidgetProps, environment: WidgetEnvironment) {
  'widget';
  const small = environment.widgetFamily === 'systemSmall';
  const large = environment.widgetFamily === 'systemLarge';
  const dark = environment.colorScheme === 'dark';
  const p = dark
    ? { bg: '#142622', inset: '#203C35', ink: '#F6FFFA', sub: '#B8D8CD', accent: '#9AE8CD' }
    : { bg: '#F1FAF6', inset: '#DBF1E7', ink: '#162D26', sub: '#3D6256', accent: '#236449' };
  const hero = props.state === 'ready' ? props.items[0] : undefined;
  const second = hero && props.items[1];
  const emptyTitle = props.state === 'signed_out' ? 'Sign in to see your plan'
    : props.state === 'empty' ? 'No tasks yet' : 'Open My Plan to refresh';
  const action = hero ? 'Continue task' : 'Open My Plan';
  const progress = hero && hero.total > 0 ? `${hero.completed} of ${hero.total} complete` : null;

  return (
    <VStack alignment="leading" spacing={7}
      modifiers={[padding({ all: 13 }), background(p.bg), widgetURL(hero?.deepLink || 'edutu://my-plan')]}>
      <HStack spacing={6}>
        <Image systemName="checklist" size={13} color={p.accent}
          modifiers={[frame({ width: 23, height: 23 }), background(p.inset), cornerRadius(7)]} />
        <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(p.accent), lineLimit(1)]}>Next step</Text>
        <Spacer minLength={0} />
        {hero && props.stale ? (
          <Text modifiers={[font({ size: 10 }), foregroundStyle(p.sub), lineLimit(1)]}>Cached</Text>
        ) : null}
      </HStack>
      <Spacer minLength={0} />
      <Text modifiers={[font({ size: small ? 14 : 17, weight: 'bold' }), foregroundStyle(p.ink), lineLimit(small ? 3 : 2),
        truncationMode('tail'), layoutPriority(1)]}>{hero?.title || emptyTitle}</Text>
      {hero && !small ? (
        <Text modifiers={[font({ size: 11 }), foregroundStyle(p.sub), lineLimit(1), truncationMode('tail')]}>{hero.opportunity}</Text>
      ) : null}
      {progress ? (
        <Text modifiers={[font({ size: 11 }), foregroundStyle(p.sub), lineLimit(1)]}>{progress}</Text>
      ) : null}
      <Spacer minLength={0} />
      {large && second ? (
        <Link destination={second.deepLink}>
          <VStack alignment="leading" spacing={4}
            modifiers={[padding({ all: 9 }), frame({ maxWidth: 2000, alignment: 'leading' }), background(p.inset), cornerRadius(8)]}>
            <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(p.accent)]}>Up next</Text>
            <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(p.ink), lineLimit(2)]}>{second.title}</Text>
          </VStack>
        </Link>
      ) : null}
      <HStack spacing={5}>
        <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(p.accent), lineLimit(1)]}>{action}</Text>
        <Image systemName="arrow.right" size={10} color={p.accent} />
      </HStack>
    </VStack>
  );
}

const NextStepWidget = createEdutuWidget<NextStepWidgetProps>('NextStepWidget', NextStepWidgetLayout);
const cancelSeed = seedWidgetTimeline(NextStepWidget, DEFAULT_PROPS);
export function updateNextStepWidget(props: NextStepWidgetProps) {
  cancelSeed();
  if (props.state !== 'ready' || !props.items.length) {
    NextStepWidget.updateSnapshot(timelineProps({ ...DEFAULT_PROPS, ...props }));
    return;
  }
  const now = new Date();
  const entries = Array.from({ length: 15 }, (_, day) => {
    const date = new Date(now);
    if (day > 0) { date.setDate(date.getDate() + day); date.setHours(0, 0, 0, 0); }
    const items = props.items.filter(item => {
      const deadline = parseDeadline(item.deadline);
      if (!deadline) return true;
      deadline.setHours(23, 59, 59, 999);
      return deadline >= date;
    });
    return { date, props: timelineProps({ ...props, items, state: items.length ? 'ready' as const : 'empty' as const, stale: props.stale || day > 0 }) };
  });
  NextStepWidget.updateTimeline(entries);
}
export default NextStepWidget;
