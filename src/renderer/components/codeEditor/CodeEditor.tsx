import './monaco';
import type { OnChange, OnMount } from '@monaco-editor/react';
import Editor from '@monaco-editor/react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { FC } from 'react';
import { useEffect, useCallback, useMemo, useRef } from 'react';
import useApp from '../../hooks/useApp';
import { Flex, Spin } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import type { MacroInfo } from '../../../main/src/types';
import { chainIdFromPluginId } from '../../../common/chains';
//@ts-ignore
import autoCompleteText from '../../assets/autoComplete/fullApiTypes.txt?raw';
//@ts-ignore
import { PROFILE_UI_TYPES } from '../../../common/profileUiTypesSource';
import { usePageTabs } from '../other/botSideBar/SidePanelContextProvider';
import useLlm from '../../hooks/useLlm';
import LlmCodePanel, { LLM_CODE_TAB } from './LlmCodePanel';

export type EditorInstance = monaco.editor.IStandaloneCodeEditor;

// A chain's setup code is the body of `async function main(chain, bot, options)`.
const chainSetupTypes = `${autoCompleteText}
declare const chain: ChainAPI;
declare const bot: Bot;
/** Values of the chain's own options, by option id. */
declare const options: Record<string, any>;`;

type CodeEditorProps = {
  macroInfo: MacroInfo;
  setMacroInfo: (info: MacroInfo) => void;
  codeRef: React.MutableRefObject<string>;
  /** Stores the code; called on Ctrl/Cmd+S, every so often, and when leaving. */
  onSave: (code: string) => void;
  /** Called on every edit. */
  onEdit: () => void;
  editorRef: React.MutableRefObject<EditorInstance | null>;

  /** Bumped by the Run button to re-run the profile-UI preview. */
  previewNonce: number;

  code: string | null;
  editorDetails: React.MutableRefObject<{
    needUpdate: boolean;
    loaded: boolean;
    lastUpdated: number;
  }>;
};

const CodeEditor: FC<CodeEditorProps> = ({
  macroInfo,
  setMacroInfo,
  code,
  codeRef,
  onSave,
  onEdit,
  editorRef,
  editorDetails,
  previewNonce,
}) => {
  const { theme } = useApp();
  const llm = useLlm();
  const libsRef = useRef<monaco.IDisposable[]>([]);
  const hasRuntimeMarker = useRef(false);
  // Editing a chain's setup code rather than a plugin.
  const chainSetup = !!chainIdFromPluginId(macroInfo.pluginId);

  useEffect(() => () => libsRef.current.forEach((lib) => lib.dispose()), []);

  // The AI and profile-UI preview tabs live in the app's side panel.
  const showAi = llm.configured && !chainSetup;
  usePageTabs(
    useMemo(
      () => ({
        extraTabs: showAi
          ? [
            {
              key: LLM_CODE_TAB,
              label: 'AI',
              content: <LlmCodePanel pluginInfo={macroInfo} codeRef={codeRef} editorRef={editorRef} setMacroInfo={setMacroInfo} />,
            },
          ]
          : undefined,
        preview:
          macroInfo.scriptType === 'profileUi'
            ? { codeRef, macroInfo, nonce: previewNonce }
            : undefined,
      }),
      [showAi, macroInfo, codeRef, editorRef, setMacroInfo, previewNonce],
    ),
  );

  // Mark the line a runtime error came from and scroll it into view.
  useEffect(
    () =>
      window.ipcRenderer.on(
        'CODE_MACRO_ERROR',
        (err: { pluginId?: string; line?: number; name?: string; message?: string }) => {
          const model = editorRef.current?.getModel();
          if (!model || !err.line || err.pluginId !== macroInfo.pluginId) return;
          const line = Math.min(err.line, model.getLineCount());
          monaco.editor.setModelMarkers(model, 'runtime', [
            {
              severity: monaco.MarkerSeverity.Error,
              message: `${err.name ?? 'Error'}: ${err.message ?? ''}`,
              startLineNumber: line,
              startColumn: model.getLineFirstNonWhitespaceColumn(line),
              endLineNumber: line,
              endColumn: model.getLineMaxColumn(line),
            },
          ]);
          hasRuntimeMarker.current = true;
          editorRef.current?.revealLineInCenterIfOutsideViewport(line);
        },
      ),
    [macroInfo.pluginId, editorRef],
  );

  const saveScript = useCallback((forced = false) => {
    const { needUpdate, loaded, lastUpdated } = editorDetails.current;
    if (needUpdate && loaded && (forced || Date.now() - lastUpdated > 60000)) {
      editorDetails.current.needUpdate = false;
      editorDetails.current.lastUpdated = Date.now();
      onSave(codeRef.current);
    }
  }, [onSave, codeRef, editorDetails]);

  useEffect(() => {
    if (!macroInfo.pluginId) return;
    const saveInterval = setInterval(() => saveScript(), 30000);
    return () => {
      clearInterval(saveInterval);
      saveScript(true);
    };
  }, [macroInfo, saveScript]);

  const handleEditorChange: OnChange = (value) => {
    editorDetails.current.needUpdate = true;
    codeRef.current = value ?? '';
    onEdit();
    const model = editorRef.current?.getModel();
    if (hasRuntimeMarker.current && model) {
      hasRuntimeMarker.current = false;
      monaco.editor.setModelMarkers(model, 'runtime', []);
    }
  };

  const handleEditorDidMount: OnMount = useCallback(
    (editor) => {
      editorRef.current = editor;
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, async () => {
        await editor.getAction('editor.action.formatDocument')?.run();
        saveScript(true);
      });

      // Profile UI extensions get their own API (components, hooks, `app`).
      // Everything else falls back to the full bot API surface.
      const [lib, libName] =
        macroInfo.scriptType === 'profileUi'
          ? [PROFILE_UI_TYPES, 'ProfileUiAutoComplete.d.ts']
          : chainSetup
            ? [chainSetupTypes, 'ChainSetupAutoComplete.d.ts']
            : [autoCompleteText, 'EditorAutoComplete.d.ts'];
      // Register the API surface for both JS and TS plugins so autocomplete
      // works regardless of the plugin's language.
      const { typescript } = monaco.languages;
      libsRef.current = [
        typescript.javascriptDefaults.addExtraLib(lib, libName),
        typescript.typescriptDefaults.addExtraLib(lib, libName),
      ];
    },
    [macroInfo.scriptType, chainSetup, editorRef, saveScript],
  );

  const editorLanguage =
    macroInfo.language === 'ts' ? 'typescript' : 'javascript';
  // A .jsx/.tsx model name makes Monaco parse JSX.
  const editorPath =
    macroInfo.scriptType === 'profileUi'
      ? `${macroInfo.pluginId}.${macroInfo.language === 'ts' ? 'tsx' : 'jsx'}`
      : undefined;

  if (code === null) {
    return (
      <Flex justify="center" align="center" style={{ height: '100%' }}>
        <Spin indicator={<LoadingOutlined style={{ fontSize: 36 }} spin />} />
      </Flex>
    );
  }

  return (
    <div className="editor-text" style={{ height: '100%', overflow: 'hidden' }}>
      <Editor
        height="100%"
        width="100%"
        language={editorLanguage}
        path={editorPath}
        value={code}
        theme={theme === 'light' ? 'light' : 'vs-dark'}
        defaultValue=""
        onChange={handleEditorChange}
        onMount={handleEditorDidMount}
        options={{
          accessibilitySupport: 'off',
          fontFamily: 'Menlo Regular',
          fontSize: 13,
          renderWhitespace: 'none',
          minimap: { enabled: false },
          padding: { top: 12 },
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          renderLineHighlight: 'gutter',
        }}
      />
    </div>
  );
};

export default CodeEditor;
