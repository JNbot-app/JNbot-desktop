import { Themes } from 'common/CommonEnums';
import type { FC, PropsWithChildren } from 'react';
import {
  createContext,
  useCallback,
  useMemo,
  useState,
} from 'react';

export enum Language {
  FR = 'fr',
  NL = 'nl',
  EN = 'en',
}


export type AppContextT = {
  theme: Themes;
  language: Language;
  setTheme: (theme: Themes) => void;
  setLanguage: (language: Language) => void;
};

const AppContext = createContext<AppContextT>({} as AppContextT);
const SUPPORTED_THEMES = Object.values(Themes);
const SUPPORTED_LANGUAGES = [Language.EN, Language.FR, Language.NL];
const THEME_CLASSNAMES = SUPPORTED_THEMES.map((value) => `${value}-theme`);
const MODE_CLASSNAMES = ['light-theme', 'dark-theme'];

/** Apply a theme to the document. */
export const applyThemeClass = (theme: Themes) => {
  document.body.classList.remove(...THEME_CLASSNAMES, ...MODE_CLASSNAMES);
  const modeClass = theme === Themes.LIGHT ? 'light-theme' : 'dark-theme';
  document.body.classList.add(`${theme}-theme`, modeClass);
};

/** Apply a theme and remember it on this device. */
const applyTheme = (theme: Themes) => {
  applyThemeClass(theme);
  window.localStorage.setItem('theme', theme);
};

const readStoredTheme = (): Themes => {
  const stored = window.localStorage.getItem('theme') as Themes;
  return SUPPORTED_THEMES.includes(stored) ? stored : Themes.GRAPHITE;
};

const readStoredLanguage = (): Language => {
  const stored = window.localStorage.getItem('i18n') as Language;
  return SUPPORTED_LANGUAGES.includes(stored) ? stored : Language.EN;
};

const AppProvider: FC<PropsWithChildren> = ({ children }) => {
  const [theme, setThemeState] = useState<Themes>(() => {
    const initial = readStoredTheme();
    applyThemeClass(initial);
    return initial;
  });
  const [language, setLanguageState] = useState<Language>(readStoredLanguage);

  // Stable setters: consumers (the messager) list them as effect deps, and a
  // new identity per render would re-run their startup work.
  const setTheme = useCallback((next: Themes) => {
    setThemeState(next);
    applyTheme(next);
  }, []);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    window.localStorage.setItem('i18n', next);
  }, []);

  const value = useMemo(
    () => ({ theme, language, setTheme, setLanguage }),
    [theme, language, setTheme, setLanguage],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export { AppProvider, AppContext };
