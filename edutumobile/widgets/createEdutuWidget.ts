import type { Widget, WidgetEnvironment } from 'expo-widgets';

import { hasWidgetsNativeModule } from '../lib/widgetsNative';

export function createEdutuWidget<T extends object>(
  name: string,
  layout: (props: T, environment: WidgetEnvironment) => React.JSX.Element,
): Pick<Widget<T>, 'getTimeline' | 'updateSnapshot' | 'updateTimeline'> {
  if (!hasWidgetsNativeModule()) {
    return {
      getTimeline: async () => [],
      updateSnapshot: () => undefined,
      updateTimeline: () => undefined,
    };
  }
  const { createWidget } = require('expo-widgets') as typeof import('expo-widgets');
  return createWidget(name, layout);
}
