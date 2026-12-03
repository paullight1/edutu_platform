import { useRef } from 'react';
import { Animated } from 'react-native';

/** Keep animation state stable on native and web, where the RN hook is absent. */
export function useAnimatedValue(initialValue: number): Animated.Value {
  const value = useRef<Animated.Value | null>(null);
  if (value.current === null) value.current = new Animated.Value(initialValue);
  return value.current;
}
