import { theme } from 'antd';
import type { ThemeConfig } from 'antd/es/config-provider';

/**
 * Near-black page (#070708) inside a slightly lifted frame (#111114), with an
 * off-white primary (dark text on primary buttons); blue is reserved for links.
 */
export const graphiteTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    borderRadius: 8,
    colorPrimary: '#e8e8ea',
    colorPrimaryBg: 'rgba(255, 255, 255, 0.08)',
    colorPrimaryBorder: 'rgba(255, 255, 255, 0.24)',
    colorPrimaryHover: '#ffffff',
    colorPrimaryActive: '#c8c8cc',
    colorLink: '#8ab4f8',
    colorLinkHover: '#a8c7fa',
    colorLinkActive: '#6f9fef',
    colorTextBase: '#e8e8ea',
    colorTextSecondary: '#a0a0a8',
    colorTextTertiary: '#6c6c74',
    colorTextLightSolid: '#ffffff',
    colorBgBase: '#070708',
    colorBgLayout: '#070708',
    colorBgContainer: '#111114',
    colorBgElevated: '#18181c',
    colorBorder: '#2a2a30',
    colorBorderSecondary: '#1f1f24',
    // The app frame is the layout colour lifted by colorFillQuaternary (≈ #111114).
    colorFillQuaternary: 'rgba(255, 255, 255, 0.04)',
    colorFillTertiary: 'rgba(255, 255, 255, 0.06)',
    colorFillSecondary: 'rgba(255, 255, 255, 0.08)',
    colorFillContent: 'rgba(255, 255, 255, 0.08)',
    colorInfo: '#8ab4f8',
    colorSuccess: '#6dd58c',
    colorWarning: '#f2b84b',
    colorError: '#f28b82',
  },
  components: {
    Layout: {
      bodyBg: '#070708',
      headerBg: '#070708',
      footerBg: '#070708',
      siderBg: '#111114',
    },
    Menu: {
      itemColor: '#a0a0a8',
      itemSelectedBg: '#1f1f24',
      itemHoverBg: '#18181c',
      itemActiveBg: '#1f1f24',
      itemSelectedColor: '#e8e8ea',
      popupBg: '#18181c',
      darkItemColor: '#a0a0a8',
      darkPopupBg: '#18181c',
      darkItemHoverBg: '#18181c',
      darkItemSelectedBg: '#1f1f24',
      darkItemSelectedColor: '#e8e8ea',
    },
    Button: {
      primaryColor: '#070708',
      defaultBg: '#18181c',
      defaultHoverBg: '#1f1f24',
      defaultBorderColor: '#2a2a30',
    },
    Input: {
      colorBgContainer: '#0b0b0d',
      colorTextPlaceholder: '#6c6c74',
    },
    Select: {
      colorBgContainer: '#0b0b0d',
      optionSelectedBg: '#1f1f24',
      optionActiveBg: '#18181c',
    },
    Modal: {
      contentBg: '#111114',
      headerBg: '#111114',
      footerBg: '#111114',
    },
    Tabs: {
      itemColor: '#a0a0a8',
      itemHoverColor: '#e8e8ea',
      itemSelectedColor: '#e8e8ea',
      inkBarColor: '#e8e8ea',
    },
    Table: {
      headerBg: '#111114',
      rowHoverBg: 'rgba(255, 255, 255, 0.03)',
    },
    Dropdown: {
      controlItemBgHover: '#1f1f24',
      controlItemBgActive: '#1f1f24',
    },
    Segmented: {
      itemSelectedBg: '#1f1f24',
      itemActiveBg: '#18181c',
    },
    Tag: {
      defaultBg: '#18181c',
    },
    // Marks drawn on the off-white primary need dark ink to stay visible.
    Switch: { handleBg: '#070708' },
    Checkbox: { colorWhite: '#070708' },
    Radio: { colorWhite: '#070708', buttonSolidCheckedColor: '#070708' },
    Steps: { colorTextLightSolid: '#070708' },
    FloatButton: { colorTextLightSolid: '#070708' },
  },
};
