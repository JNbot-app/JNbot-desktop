import React, { useEffect, useRef } from 'react';
import { Typography, theme } from 'antd';
import VersionScene from '../../mcLauncher/VersionScene';
import { SCENES, sceneFor, sceneOfDay, type SceneDef } from '../../mcLauncher/scenes';
import { useLauncherSettings } from '../../../hooks/useLauncherSettings';
import { useSettingsStore, updateAppSetting } from '../../../redux/settings';

const Tile: React.FC<{ label: string; scene: SceneDef; version: string; active: boolean; onPick: () => void }> = ({ label, scene, version, active, onPick }) => {
  const { token } = theme.useToken();
  const ref = useRef<HTMLButtonElement>(null);
  // Start the row at the current pick.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      className="sp-press"
      aria-pressed={active}
      onClick={onPick}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: token.marginXXS,
        padding: 0,
        cursor: 'pointer',
        background: 'none',
        border: 'none',
        fontFamily: 'inherit',
        color: token.colorText,
      }}
    >
      <span
        style={{
          position: 'relative',
          display: 'block',
          width: '100%',
          aspectRatio: '16 / 10',
          overflow: 'hidden',
          borderRadius: 12,
        }}
      >
        <VersionScene version={version} scene={scene} />
        {active && <span style={{ position: 'absolute', inset: 0, borderRadius: 12, boxShadow: `inset 0 0 0 3px ${token.colorPrimary}` }} />}
      </span>
      <Typography.Text ellipsis style={{ fontSize: 13, color: active ? token.colorText : token.colorTextSecondary }}>
        {label}
      </Typography.Text>
    </button>
  );
};

/** Which world simple mode shows: the version's own, a new one every day, or a favourite. */
const WorldPicker: React.FC = () => {
  const { token } = theme.useToken();
  const { installation } = useLauncherSettings();
  const choice = useSettingsStore((s) => s.appSettings?.simpleWorld) ?? 'version';
  const options = [
    { id: 'version', label: 'Game version', scene: sceneFor(installation.version) },
    { id: 'daily', label: 'New every day', scene: sceneOfDay(new Date().toDateString()) },
    ...SCENES.map((scene) => ({ id: scene.id, label: scene.name, scene })),
  ];

  return (
    // One row that scrolls sideways, so the picker stays short.
    <div className="sp-scroll" style={{ display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 132, gap: token.marginSM, overflowX: 'auto', paddingBottom: token.paddingXS }}>
      {options.map((o) => (
        <Tile key={o.id} label={o.label} scene={o.scene} version={installation.version} active={choice === o.id} onPick={() => updateAppSetting('simpleWorld', o.id)} />
      ))}
    </div>
  );
};

export default WorldPicker;
