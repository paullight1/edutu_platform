import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';

export function OpportunityHero({ image }: { image?: string | null }) {
  const { colors } = useTheme();
  const [failedImage, setFailedImage] = useState<string | null>(null);

  if (!image || image === failedImage) return null;

  return (
    <View style={[styles.wrap, { backgroundColor: colors.muted }]}>
      <Image
        source={{ uri: image }}
        style={styles.image}
        resizeMode="contain"
        onError={() => setFailedImage(image)}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { aspectRatio: 1.6, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
});
