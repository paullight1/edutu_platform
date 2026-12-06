import { useState } from 'react';
import { Animated } from 'react-native';

/** Keep animation state stable on native and web, where the RN hook is absent. */
export function useAnimatedValue(initialValue: number): Animated.Value {
  const [value] = useState(() => new Animated.Value(initialValue));
  return value;
}
