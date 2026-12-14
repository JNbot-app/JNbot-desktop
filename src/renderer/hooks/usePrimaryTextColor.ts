import { useContext } from 'react';
import { ConfigProvider, theme } from 'antd';

/** Text colour that reads on colorPrimary: themes with a light primary set a dark one on their primary buttons. */
export const usePrimaryTextColor = (): string => {
  const { token } = theme.useToken();
  return useContext(ConfigProvider.ConfigContext).theme?.components?.Button?.primaryColor ?? token.colorTextLightSolid;
};
