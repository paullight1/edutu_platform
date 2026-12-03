import i18n, { initStoredLanguage, setAppLanguage } from '../lib/i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SUPPORTED_LANGUAGES } from '../lib/i18n/languages';

it('starts with English only and restores the saved catalog before translating', async () => {
  expect(i18n.hasResourceBundle('en', 'common')).toBe(true);
  for (const { code } of SUPPORTED_LANGUAGES.filter(lang => lang.code !== 'en')) {
    expect(i18n.hasResourceBundle(code, 'common')).toBe(false);
  }
  await AsyncStorage.setItem('@edutu/language', 'fr');
  await initStoredLanguage();
  expect(i18n.language).toBe('fr');
  expect(i18n.getResourceBundle('fr', 'common')).toEqual(
    require('../lib/i18n/locales/fr/common.json'),
  );
  expect(i18n.hasResourceBundle('ar', 'common')).toBe(false);
});

it('supports switching through every bundled language and back to English', async () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    await setAppLanguage(code);
    expect(i18n.language).toBe(code);
    expect(i18n.hasResourceBundle(code, 'common')).toBe(true);
    expect(i18n.hasResourceBundle(code, 'home')).toBe(true);
  }
  await setAppLanguage('en');
  expect(i18n.language).toBe('en');
});
