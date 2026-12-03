import React from 'react';
import { render } from '@testing-library/react-native';
import { BrandedLoader } from '../components/ui/BrandedLoader';

jest.mock('react-native', () => {
  const descriptors = Object.getOwnPropertyDescriptors(jest.requireActual('react-native'));
  // Preserve lazy native exports; reading all getters eagerly loads DevMenu.
  descriptors.useAnimatedValue = { value: undefined, configurable: true };
  return Object.defineProperties({}, descriptors);
});
jest.mock('../components/context/ThemeContext', () => ({
  useTheme: () => ({ colors: { primary: '#2563eb', textSecondary: '#475569' } }),
}));

test('the startup loader renders when the platform has no useAnimatedValue export', () => {
  const { getByText, unmount } = render(<BrandedLoader label="Opening Edutu" />);
  expect(getByText('Opening Edutu')).toBeTruthy();
  unmount();
});
