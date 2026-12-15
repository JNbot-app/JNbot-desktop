import type { ThemeConfig } from "antd";
import { ConfigProvider } from "antd"
import type { FC, PropsWithChildren} from "react";
import { useEffect, useMemo, useSyncExternalStore } from "react"


import { lightTheme } from "../../themes/lightTheme"
import { darkTheme } from "../../themes/darkTheme"
import type { Locale } from 'antd/es/locale';
import useApp from "../../hooks/useApp"
import frFR from 'antd/locale/fr_FR';
import nlNL from 'antd/locale/nl_NL';
import enUS from 'antd/locale/en_US';
import { Language, applyThemeClass } from "../../providers/AppProvider";
import { obsidianTheme } from "../../themes/obsidianPurpleTheme";
import { nightTheme } from "../../themes/nightTheme";
import { goldTheme } from "../../themes/goldTheme";
import { sculkTheme } from "../../themes/sculkTheme";
import { basaltTheme } from "../../themes/basaltTheme";
import { graphiteTheme } from "../../themes/graphiteTheme";
import { Themes } from "common/CommonEnums";
import { withSharedTheme } from "../../themes/sharedTheme";
import { selectAppSettings, useSettingsStore } from "../../redux/settings";


const i18n_locale: Record<Language, Locale> = {
  [Language.FR]: frFR,
  [Language.NL]: nlNL,
  [Language.EN]: enUS,
};

const rawThemes: Record<Themes, ThemeConfig> = {
  [Themes.LIGHT]: lightTheme,
  [Themes.DARK]: darkTheme,
  [Themes.OBSIDIAN]: obsidianTheme,
  [Themes.NIGHT]: nightTheme,
  [Themes.GOLD]: goldTheme,
  [Themes.SCULK]: sculkTheme,
  [Themes.BASALT]: basaltTheme,
  [Themes.GRAPHITE]: graphiteTheme,
}

// Full-screen backdrop blur is costly to repaint while the modal animates
const appThemes = Object.fromEntries(
  Object.entries(rawThemes).map(([key, value]) => [key, withSharedTheme(value)]),
) as Record<Themes, ThemeConfig>

const modalConfig = { mask: { blur: false } }

// The OS asking for less motion (e.g. Windows "Animation effects" off).
const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)')
const subscribeReducedMotion = (onChange: () => void) => {
  reducedMotionQuery?.addEventListener('change', onChange)
  return () => reducedMotionQuery?.removeEventListener('change', onChange)
}
const osReducesMotion = () => reducedMotionQuery?.matches === true

const ThemeProvider: FC<PropsWithChildren> = ({ children }) => {
  const { theme, language } = useApp()
  const appSettings = useSettingsStore(selectAppSettings)

  // Simple mode has one look; the full app keeps the user's theme.
  const shown = appSettings?.simpleMode ? Themes.GRAPHITE : theme
  const selectedTheme = appThemes[shown] ?? appThemes[Themes.NIGHT]
  const locale = i18n_locale[language] ?? i18n_locale[Language.EN]
  const osReduceMotion = useSyncExternalStore(subscribeReducedMotion, osReducesMotion)
  // Turns antd's motion off and adds body.reduce-motion (styles.css).
  const reduceMotion = Boolean(appSettings?.reduceMotion) || osReduceMotion

  const activeTheme = useMemo(() => {
    let theme = selectedTheme  
    if(theme && theme.token) {
      theme = {...theme, token: {...theme.token, motion: !reduceMotion}}
    }
    return theme
  }, [reduceMotion, selectedTheme])

  useEffect(() => applyThemeClass(shown), [shown])
  useEffect(() => {
    document.body.classList.toggle('reduce-motion', reduceMotion)
  }, [reduceMotion])


  return (
    <ConfigProvider theme={activeTheme} locale={locale} modal={modalConfig}>
      {children}
    </ConfigProvider>
  )
}

export default ThemeProvider
