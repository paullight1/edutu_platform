import i18n, { type BackendModule } from 'i18next';
import { initReactI18next } from 'react-i18next';

import enTranslations from './locales/en.json';
export type SupportedLanguage = 'en' | 'es' | 'fr' | 'de' | 'zh' | 'ar';

export type SupportedLanguageOption = {
    code: SupportedLanguage;
    label: string;
    dir: 'ltr' | 'rtl';
};

const LANGUAGE_CONFIG: Record<SupportedLanguage, { label: string; dir: 'ltr' | 'rtl' }> = {
    en: { label: 'English', dir: 'ltr' },
    es: { label: 'Español', dir: 'ltr' },
    fr: { label: 'Français', dir: 'ltr' },
    de: { label: 'Deutsch', dir: 'ltr' },
    zh: { label: '中文', dir: 'ltr' },
    ar: { label: 'العربية', dir: 'rtl' },
};

export const supportedLanguages: SupportedLanguageOption[] = (
    Object.keys(LANGUAGE_CONFIG) as SupportedLanguage[]
).map((code) => ({
    code,
    label: LANGUAGE_CONFIG[code].label,
    dir: LANGUAGE_CONFIG[code].dir,
}));

const STORAGE_KEY = 'edutu-language';

const isSupportedLanguage = (
    value: string | null | undefined,
): value is SupportedLanguage => !!value && Object.prototype.hasOwnProperty.call(LANGUAGE_CONFIG, value);

const detectLanguage = (): SupportedLanguage => {
    if (typeof window !== 'undefined') {
        try {
            const saved = window.localStorage.getItem(STORAGE_KEY);
            if (isSupportedLanguage(saved)) return saved;
        } catch { /* Browser storage can be disabled. */ }

        if (typeof navigator !== 'undefined' && navigator.language) {
            const browserLang = navigator.language.split('-')[0];
            if (isSupportedLanguage(browserLang)) return browserLang;
        }
    }
    return 'en';
};

const applyDocumentLanguage = (lang: SupportedLanguage) => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = lang;
    document.documentElement.dir = LANGUAGE_CONFIG[lang].dir;
};

const loadLocale = {
    es: () => import('./locales/es.json'),
    fr: () => import('./locales/fr.json'),
    de: () => import('./locales/de.json'),
    zh: () => import('./locales/zh.json'),
    ar: () => import('./locales/ar.json'),
};

const localeBackend: BackendModule = {
    type: 'backend',
    init() {},
    read(language, _namespace, done) {
        if (!isSupportedLanguage(language) || language === 'en') {
            done(null, enTranslations);
            return;
        }
        loadLocale[language]().then(bundle => done(null, bundle.default), error => done(error, false));
    },
};

const initialLanguage = detectLanguage();
i18n.use(localeBackend).use(initReactI18next).init({
    resources: { en: { translation: enTranslations } },
    partialBundledLanguages: true,
    initAsync: false,
    lng: initialLanguage,
    fallbackLng: 'en',
    debug: import.meta.env.DEV,
    interpolation: {
        escapeValue: false,
    },
    ns: ['translation'],
    defaultNS: 'translation',
    react: {
        useSuspense: false,
    },
});

applyDocumentLanguage(initialLanguage);
i18n.on('languageChanged', () => applyDocumentLanguage(getResolvedLanguage()));

function getResolvedLanguage(): SupportedLanguage {
    const code = i18n.language?.split('-')[0];
    return isSupportedLanguage(code) ? code : 'en';
}

const syncStoredLanguage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY && isSupportedLanguage(event.newValue)) {
        void i18n.changeLanguage(event.newValue);
    }
};
if (typeof window !== 'undefined') {
    window.addEventListener('storage', syncStoredLanguage);
    import.meta.hot?.dispose(() => window.removeEventListener('storage', syncStoredLanguage));
}

export const changeLanguage = (lang: SupportedLanguage) => {
    void i18n.changeLanguage(lang);
    if (typeof window !== 'undefined') {
        try { window.localStorage.setItem(STORAGE_KEY, lang); } catch { /* Keep the choice for this session. */ }
    }
};

export const getCurrentLanguage = getResolvedLanguage;

export const getAvailableLanguages = (): SupportedLanguageOption[] => supportedLanguages;

export default i18n;
