import { useEffect, useRef } from 'react';
import SidePanel from './SidePanel';

interface PinnedSidePanelProps {
  active: boolean;
  tab: string;
  onTabChange: (tab: string) => void;
  onClose: () => void;
  onExited: () => void;
  reduceMotion: boolean;
}

export default function PinnedSidePanel({
  active,
  tab,
  onTabChange,
  onClose,
  onExited,
  reduceMotion,
}: PinnedSidePanelProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.inert = !active;
    if (reduceMotion || !node.animate) {
      if (!active) onExited();
      return;
    }
    let current = true;
    const frames = [
      { transform: 'translateX(24px)', opacity: 0 },
      { transform: 'translateX(0)', opacity: 1 },
    ];
    const animation = node.animate(active ? frames : frames.slice().reverse(), {
      duration: active ? 130 : 100,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'both',
    });
    void animation.finished
      .then(() => {
        if (!current) return;
        if (!active) onExited();
        else animation.cancel();
      })
      .catch(() => {}); // Cancellation is expected on rapid toggles/unmount.
    return () => {
      current = false;
      animation.cancel();
    };
  }, [active, reduceMotion, onExited]);

  return (
    <div
      ref={ref}
      aria-hidden={!active}
      style={{
        height: '100%',
        overflow: 'hidden',
        pointerEvents: active ? undefined : 'none',
      }}
    >
      <SidePanel
        activeTab={tab}
        onTabChange={onTabChange}
        onClose={onClose}
        docked
      />
    </div>
  );
}
