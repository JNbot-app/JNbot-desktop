import { useEffect, useRef, useState } from 'react';
import { Card, Flex, Slider, Spin, Typography, theme } from 'antd';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import type { Blueprint } from 'common/builder/blueprint';
import { EXAMPLE_SPECS } from 'common/builder/examples';
import type { BuildSpec } from 'common/builder/spec';
import BlueprintPreview from '../components/builder/BlueprintPreview';
import BuilderToolbar from '../components/builder/BuilderToolbar';
import BuildAssistant from '../components/builder/BuildAssistant';
import BuilderWelcome from '../components/builder/BuilderWelcome';
import { useWelcome } from '../components/other/FeatureWelcome';
import SpecEditor from '../components/builder/SpecEditor';
import useBuild from '../components/builder/useBuild';

const STORAGE_KEY = 'builder.spec';
/** Indented JSON with short value lists (points, sizes, weighted materials) kept on one line. */
const pretty = (spec: BuildSpec) =>
  JSON.stringify(spec, null, 2).replace(/\[\s*([^[\]{}]*?)\s*\]/g, (all: string, inner: string) => {
    const line = `[${inner.split(/,\s*/).join(', ')}]`;
    return line.length <= 60 ? line : all;
  });

const loadText = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? pretty(EXAMPLE_SPECS.cottage);
  } catch {
    return pretty(EXAMPLE_SPECS.cottage);
  }
};

/** First visit: nothing designed here yet. */
const isNew = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) === null;
  } catch {
    return false;
  }
};

const Builder = () => {
  const { token } = theme.useToken();
  const [welcome, dismissWelcome] = useWelcome(isNew(), 'builder');
  const [text, setText] = useState(loadText);
  const [imported, setImported] = useState<Blueprint>();
  const [layer, setLayer] = useState<number>();
  const result = useBuild(text);
  // Keep showing the last good build while the spec is mid-edit.
  const lastGood = useRef<Blueprint>();
  if (result.blueprint) lastGood.current = result.blueprint;
  const blueprint = imported ?? lastGood.current;
  const height = blueprint?.size[1] ?? 1;
  const maxY = Math.min(layer ?? height, height) - 1;

  const edit = (next: string) => {
    setText(next);
    setImported(undefined);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be unavailable; the spec just isn't remembered.
    }
  };
  // Builds sent by an MCP client (e.g. Claude), also one sent before this page opened.
  useEffect(() => {
    const load = (spec?: BuildSpec) => {
      if (!spec) return;
      dismissWelcome();
      edit(pretty(spec));
    };
    window.ipcRenderer.get('BUILDER_TAKE_SPEC').then(load).catch(() => undefined);
    return window.ipcRenderer.on('BUILDER_SPEC', load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the backend aware of the currently open spec so MCP can inspect/patch it.
  useEffect(() => {
    if (!result.spec || imported) return;
    window.ipcRenderer.send('BUILDER_SYNC_SPEC', result.spec);
  }, [result.spec, imported]);

  if (welcome) return <BuilderWelcome onStart={dismissWelcome} />;

  return (
    <Card styles={{ body: { padding: 0, height: '100%' } }} style={{ height: 'calc(100vh - 8rem)', overflow: 'hidden' }}>
      <PanelGroup direction="horizontal" autoSaveId="builder-split">
        <Panel defaultSize={32} minSize={20}>
          <Flex vertical style={{ height: '100%' }}>
            <BuildAssistant spec={result.blueprint && !imported ? result.spec : undefined} onSpec={(spec) => edit(pretty(spec))} />
            <div style={{ flex: 1, minHeight: 0 }}>
              <SpecEditor value={text} onChange={edit} />
            </div>
            {(result.error || !!result.warnings?.length) && (
              <Typography.Text
                type={result.error ? 'danger' : 'warning'}
                style={{ padding: token.paddingXS, whiteSpace: 'pre-wrap' }}
              >
                {result.error ?? result.warnings!.join('\n')}
              </Typography.Text>
            )}
          </Flex>
        </Panel>
        <PanelResizeHandle style={{ width: 1, background: token.colorBorderSecondary }} />
        <Panel minSize={30}>
          <Flex style={{ height: '100%' }}>
            <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
              <BlueprintPreview blueprint={blueprint} maxY={maxY} />
              <Flex align="center" justify="center" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
                {/* Delayed so quick rebuilds while typing don't flash. */}
                <Spin size="large" spinning={result.building && !imported} delay={300} />
              </Flex>
              <BuilderToolbar
                blueprint={blueprint}
                onImport={(bp) => {
                  setImported(bp);
                  setLayer(undefined);
                }}
              />
            </div>
            <Slider
              vertical
              min={1}
              max={height}
              value={maxY + 1}
              onChange={(v) => setLayer(v >= height ? undefined : v)}
              tooltip={{ formatter: (v) => `Layer ${v}` }}
              style={{ margin: `${token.marginLG}px ${token.marginSM}px` }}
            />
          </Flex>
        </Panel>
      </PanelGroup>
    </Card>
  );
};

export default Builder;
