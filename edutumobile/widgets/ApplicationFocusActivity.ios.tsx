import { HStack, Image, Link, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel, background, cornerRadius, font, foregroundStyle, frame,
  labelsHidden, lineLimit, minimumScaleFactor, monospacedDigit, padding, tint,
} from '@expo/ui/swift-ui/modifiers';
import type { LiveActivityEnvironment, LiveActivityFactory, LiveActivityLayout } from 'expo-widgets';

import { hasWidgetsNativeModule } from '../lib/widgetsNative';
import type { ApplicationFocusProps } from './ApplicationFocusActivity';

function ApplicationFocusLayout(props: ApplicationFocusProps, environment: LiveActivityEnvironment): LiveActivityLayout {
  'widget';

  const paused = typeof props.pausedAt === 'number';
  const completed = !paused && environment.isStale;
  const lowDetail = environment.isLuminanceReduced || environment.levelOfDetail === 'simplified';
  const accent = lowDetail ? '#FFFFFF' : paused ? '#FFC784' : '#C4B8FF';
  const status = paused ? 'Paused' : completed ? 'Complete' : 'In progress';
  const timerInterval = {
    lower: new Date(props.startedAt),
    upper: new Date(props.endsAt),
  };
  const icon = paused ? 'pause.fill' : completed ? 'checkmark' : 'timer';
  const pauseSeconds = Math.max(0, Math.ceil((props.endsAt - (props.pausedAt ?? props.endsAt)) / 1000));
  const frozenTime = `${Math.floor(pauseSeconds / 60)}:${String(pauseSeconds % 60).padStart(2, '0')}`;

  function Countdown({ compact = false, island = false }: { compact?: boolean; island?: boolean }) {
    const modifiers = [
      font({ size: compact ? 13 : 22, weight: 'semibold' }),
      ...(island ? [foregroundStyle(accent)] : []),
      monospacedDigit(),
      lineLimit(1),
      minimumScaleFactor(0.8),
      frame({ width: compact ? 48 : 75, alignment: 'trailing' }),
    ];
    if (paused || completed) return <Text modifiers={modifiers}>{paused ? frozenTime : '0:00'}</Text>;
    return <Text timerInterval={timerInterval} countsDown modifiers={modifiers} />;
  }

  function Progress({ island }: { island: boolean }) {
    const modifiers = [tint(island ? accent : '#AA94FF'), labelsHidden(), accessibilityLabel('Focus session progress')];
    if (paused || completed) {
      const fraction = (props.pausedAt ?? props.endsAt) - props.startedAt;
      const span = Math.max(1, props.endsAt - props.startedAt);
      return <ProgressView value={Math.min(1, Math.max(0, fraction / span))} modifiers={modifiers} />;
    }
    return <ProgressView timerInterval={timerInterval} countsDown={false} modifiers={modifiers} />;
  }

  function Controls() {
    if (!props.controlsUrl || completed || lowDetail) return null;
    const action = paused ? 'resume' : 'pause';
    return (
      <HStack spacing={8}>
        <Link destination={`${props.controlsUrl}&action=${action}`} modifiers={[frame({ maxWidth: 2000 })]}>
          <HStack spacing={5}
            modifiers={[frame({ minWidth: 0, maxWidth: 2000, minHeight: 34, maxHeight: 34 }), background('#C4B8FF'), cornerRadius(9)]}>
            <Image systemName={paused ? 'play.fill' : 'pause.fill'} size={11} color="#171123" />
            <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle('#171123')]}>{paused ? 'Resume' : 'Pause'}</Text>
          </HStack>
        </Link>
        <Link destination={`${props.controlsUrl}&action=end`} modifiers={[accessibilityLabel('End focus session')]}>
          <HStack spacing={5} modifiers={[frame({ width: 70, height: 34 }), background('#372E42'), cornerRadius(9)]}>
            <Image systemName="stop.fill" size={9} color="#FFFFFF" />
            <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle('#FFFFFF')]}>End</Text>
          </HStack>
        </Link>
      </HStack>
    );
  }

  const compactIcon = <Image systemName={icon} size={15} color={accent} />;
  return {
    banner: (
      <VStack alignment="leading" spacing={9} modifiers={[padding({ horizontal: 15, vertical: 12 })]}>
        <HStack spacing={10}>
          <Image systemName={icon} size={19} color="#EFE8FF"
            modifiers={[frame({ width: 38, height: 38 }), background('#4A3C65'), cornerRadius(11)]} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 15, weight: 'bold' }), lineLimit(1)]}>Application focus</Text>
            <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>{status}</Text>
          </VStack>
          <Spacer minLength={0} />
          <Countdown />
        </HStack>
        <Progress island={false} />
        <Controls />
      </VStack>
    ),
    compactLeading: compactIcon,
    compactTrailing: <Countdown compact island />,
    minimal: compactIcon,
    expandedLeading: (
      <HStack spacing={7} modifiers={[padding({ leading: 6 })]}>
        <Image systemName={icon} size={19} color={accent} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), lineLimit(1)]}>Focus</Text>
          <Text modifiers={[font({ size: 11 }), foregroundStyle(accent), lineLimit(1)]}>{status}</Text>
        </VStack>
      </HStack>
    ),
    expandedTrailing: <Countdown island />,
    expandedBottom: (
      <VStack spacing={8} modifiers={[padding({ horizontal: 8, top: 4, bottom: 5 })]}>
        <Progress island />
        <Controls />
      </VStack>
    ),
  };
}

let factory: LiveActivityFactory<ApplicationFocusProps> | undefined;

export function getApplicationFocusFactory() {
  if (!hasWidgetsNativeModule()) return null;
  const { createLiveActivity } = require('expo-widgets') as typeof import('expo-widgets');
  return factory ??= createLiveActivity('ApplicationFocus', ApplicationFocusLayout);
}
