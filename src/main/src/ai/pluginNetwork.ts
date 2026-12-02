import type { MacroInfo } from '../types';

/** AI-authored plugins reach the network only when the user granted it on install. */
export const pluginNetworkAllowed = (info?: MacroInfo) =>
  info?.security?.ai?.networkAllowed !== false;
