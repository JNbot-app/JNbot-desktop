import { useState, useRef, useEffect, useCallback } from 'react';
import Editor, { type EditorInstance } from '../components/codeEditor/CodeEditor';
import Nav from '../components/codeEditor/Nav';
import { useNavigate, useParams } from 'react-router-dom';
import { Flex, Spin } from 'antd';
import { usePanelContext } from '../components/other/botSideBar/SidePanelContextProvider';
import { codeEditorValue } from './codeEditorValue';
import { useSettingsStore, setChain } from '../redux/settings';
import { chainIdFromPluginId, chainSetupToSave, defaultChainSetup } from '../../common/chains';
import type { MacroInfo } from '../../main/src/types';

const snackbar = (title: string) =>
  window.ipcRenderer.action('PING', ['snackbar', { title, variant: 'error' }]);

/** The chain whose setup code `pluginId` (`chain:<id>`) edits, read fresh from settings. */
const setupChain = (pluginId: string) => {
  const chainId = chainIdFromPluginId(pluginId);
  return chainId ? useSettingsStore.getState().settings.scripts?.chains?.[chainId] : undefined;
};

/** A chain's setup code, opened in the editor like a plugin under the chain's plugin id. */
function loadChainSetup(pluginId: string): { code: string; info: MacroInfo } | null {
  const chain = setupChain(pluginId);
  if (!chain) return null;
  const name = useSettingsStore.getState().settings.scripts?.[chain.id]?.name ?? chain.name ?? 'Chain';
  return {
    code: chain.setup ?? defaultChainSetup(chain),
    info: { pluginId, name: `${name} · setup code`, language: 'js', scriptType: 'script' } as MacroInfo,
  };
}

const CodeEditor = () => {
  const codeRef = useRef('');
  const editorRef = useRef<EditorInstance | null>(null);
  const [macroInfo, setMacroInfo] = useState<any>(null);
  const [code, setCode] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const navigate = useNavigate();
  const { id: pluginId } = useParams();
  const isChainSetup = !!chainIdFromPluginId(pluginId);
  const markDirty = useCallback(() => setDirty(true), []);

  const save = useCallback(
    (source: string) => {
      if (!pluginId) return;
      setDirty(false);
      if (isChainSetup) {
        const chain = setupChain(pluginId);
        if (chain) setChain({ ...chain, setup: chainSetupToSave(chain, source) });
      } else if (source.length > 0) {
        window.ipcRenderer.action('SAVE_MACRO', { pluginId, code: { code: source } });
      }
    },
    [pluginId, isChainSetup],
  );

  const { setPanel } = usePanelContext();
  const setActiveTab = useCallback(
    (tab: string) => setPanel((prev) => ({ ...prev, active: true, tab })),
    [setPanel],
  );

  // Each Run click opens the preview tab and bumps the nonce so the preview
  // re-runs against the latest editor source (even if already open).
  const [previewNonce, setPreviewNonce] = useState(0);
  const runPreview = useCallback(() => {
    setActiveTab('preview');
    setPreviewNonce((n) => n + 1);
  }, [setActiveTab]);

  const editorDetails = useRef({
    needUpdate: false,
    loaded: false,
    lastUpdated: 0,
  });

  // Fetch once on mount; requestCode is not memoized and would refetch every render.
  /* oxlint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    requestCode();
  }, []);

  /* oxlint-enable react-hooks/exhaustive-deps */
  // When the window regains focus (e.g. after editing the plugin in an external
  // editor) reload the canonical file — but never clobber unsaved in-app edits.
  // The focus listener is registered once; requestCode only reads refs.
  /* oxlint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    const onFocus = () => {
      if (!editorDetails.current.needUpdate) requestCode();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  /* oxlint-enable react-hooks/exhaustive-deps */
  const requestCode = async () => {
    if (!pluginId) {
      navigate('/plugins');
      return;
    }

    if (isChainSetup) {
      const setup = loadChainSetup(pluginId);
      if (!setup) {
        snackbar('Chain not found');
        return navigate('/');
      }
      editorDetails.current.loaded = true;
      setCode(setup.code);
      setMacroInfo(setup.info);
      codeRef.current = setup.code;
      return;
    }

    const plugin = await window.ipcRenderer.get<{
      status: 'success' | 'error';
      error?: string;
      code?: string | { code: string };
      info?: any;
    }>('MACRO_CODE', pluginId);

    if (plugin.status === 'error') {
      snackbar(plugin.error ?? 'Plugin not found');
      return navigate('/plugins');
    }
    const source = codeEditorValue(plugin.code);
    if (source === null) {
      snackbar('Plugin code is invalid');
      return navigate('/plugins');
    }

    editorDetails.current.loaded = true;
    setCode(source);
    setMacroInfo(plugin.info);
    codeRef.current = source;
  };

  if (macroInfo === null) {
    return (
      <Flex justify="center" align="center" style={{ height: '100%' }}>
        <Spin size="large" />
      </Flex>
    );
  }

  return (
    <>
      <Nav
        setMacroInfo={setMacroInfo}
        pluginInfo={macroInfo}
        dirty={dirty}
        onSelectActiveTab={setActiveTab}
        onRunPreview={runPreview}
        code={codeRef}
        editorRef={editorRef}
      />
      <Editor
        codeRef={codeRef}
        onSave={save}
        onEdit={markDirty}
        editorRef={editorRef}
        macroInfo={macroInfo}
        setMacroInfo={setMacroInfo}
        code={code}
        editorDetails={editorDetails}
        previewNonce={previewNonce}
      />
    </>
  );
};

export default CodeEditor;
