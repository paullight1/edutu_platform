import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApplicationPacket } from '../components/opportunity/ApplicationPacket';

jest.mock('@clerk/clerk-expo', () => ({ useUser: () => ({ user: { id: 'learner', fullName: 'Alex Learner' } }) }));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('../components/context/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../lib/supabase', () => ({ supabase: {} }));
jest.mock('@edutu/core/src/services/cv', () => ({
  fetchUserCVs: async () => [
    { id: 'academic', name: 'Academic CV', data_json: { header: { email: 'academic@example.org', phone: '+1 202 555 0101' },
      education: [{ degree: 'BSc', field: 'Physics', institution: 'Example University' }] } },
    { id: 'industry', name: 'Industry CV', data_json: {} },
  ],
}));
test('selects and restores the opportunity CV and previews its contact details', async () => {
  const screen = render(<ApplicationPacket opportunityId="pilot" />);
  fireEvent.press(screen.getByText('Review application details'));
  fireEvent.press(await screen.findByText(/Academic CV/));
  await waitFor(() => expect(screen.getByText(/academic@example.org/)).toBeTruthy());
  expect(screen.getByText('BSc · Physics · Example University').props.selectable).toBe(true);
  expect(screen.getByText('+1 202 555 0101').props.selectable).toBe(true);
  expect(await AsyncStorage.getItem('application-cv:["learner","pilot"]')).toBe('academic');
  fireEvent.press(screen.getByText('Review application details'));
  fireEvent.press(screen.getByText('Review application details'));
  expect(await screen.findByText(/academic@example.org/)).toBeTruthy();
});
