import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';

const stops = ['#29344E', '#121B2D', '#080D18'] as const;

export const opportunityCardColors = {
  backgroundColor: stops[2],
  borderColor: '#40506B',
  foreground: '#F5F7FF',
  secondary: '#BDCBE1',
  accent: '#C5CAFF',
};

export function OpportunityCardBackdrop() {
  return (
    <LinearGradient
      pointerEvents="none"
      accessible={false}
      colors={stops}
      locations={[0, 0.54, 1]}
      start={{ x: 1, y: 0 }}
      end={{ x: 0.2, y: 1 }}
      style={StyleSheet.absoluteFill}
    />
  );
}
