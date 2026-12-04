import lazyPage from './lazyPage';

// Editors are heavy (Monaco, API types), so they load on demand and are preloaded on hover.
export const CodeEditor = lazyPage(() => import('../pages/CodeEditor'), { preload: false });
export const MacroSidebarWrapper = lazyPage(
  () => import('../components/macroEditor/MacroSideBarWrapper'),
  { preload: false },
);

/** Starts loading the editor for a plugin of `language` before it is opened. */
export const preloadEditor = (language) => {
  if (language === 'components') MacroSidebarWrapper.preload();
  else if (language !== 'recording') CodeEditor.preload();
};
