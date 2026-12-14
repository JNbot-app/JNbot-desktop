import { useEffect, type FC, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ConfigProvider, type ThemeConfig } from 'antd';
import { create } from 'zustand';

type HeaderSlots = {
  title: HTMLElement | null;
  actions: HTMLElement | null;
  /** A page renders its own title in place of the path breadcrumbs. */
  customTitle: boolean;
};

export const useHeaderSlots = create<HeaderSlots>(() => ({
  title: null,
  actions: null,
  customTitle: false,
}));

/** Top bar controls: small, but with a comfortable hit area. */
export const TOP_BAR_THEME: ThemeConfig = { components: { Button: { controlHeightSM: 28 } } };
/** Space between top bar controls. */
export const TOP_BAR_GAP = 6;

export const setTitleSlot = (title: HTMLElement | null) => useHeaderSlots.setState({ title });
export const setActionsSlot = (actions: HTMLElement | null) => useHeaderSlots.setState({ actions });

/** Puts a page's title and actions into the app's top bar while the page is mounted. */
const PageHeader: FC<{ title?: ReactNode; actions?: ReactNode }> = ({ title, actions }) => {
  const slots = useHeaderSlots();
  const hasTitle = title !== undefined;

  useEffect(() => {
    if (!hasTitle) return;
    useHeaderSlots.setState({ customTitle: true });
    return () => useHeaderSlots.setState({ customTitle: false });
  }, [hasTitle]);

  return (
    <>
      {hasTitle && slots.title && createPortal(title, slots.title)}
      {/* Small controls, like the rest of the top bar. */}
      {actions && slots.actions && createPortal(
        <ConfigProvider componentSize="small" theme={TOP_BAR_THEME}>{actions}</ConfigProvider>,
        slots.actions,
      )}
    </>
  );
};

export default PageHeader;
