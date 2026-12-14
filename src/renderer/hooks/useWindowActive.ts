import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  window.addEventListener('focus', onChange);
  window.addEventListener('blur', onChange);
  document.addEventListener('visibilitychange', onChange);
  return () => {
    window.removeEventListener('focus', onChange);
    window.removeEventListener('blur', onChange);
    document.removeEventListener('visibilitychange', onChange);
  };
};

const isActive = () => document.visibilityState === 'visible' && document.hasFocus();

/** Whether the window is visible and focused; decorative motion stops while it is not. */
const useWindowActive = () => useSyncExternalStore(subscribe, isActive);

export default useWindowActive;
