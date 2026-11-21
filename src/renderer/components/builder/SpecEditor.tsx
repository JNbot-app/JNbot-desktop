import '../codeEditor/monaco';
import Editor from '@monaco-editor/react';
import useApp from '../../hooks/useApp';
import { Themes } from '../../../common/CommonEnums';

type Props = { value: string; onChange: (value: string) => void };

const OPTIONS = {
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontSize: 13,
  lineNumbersMinChars: 3,
  tabSize: 2,
  padding: { top: 8, bottom: 8 },
};

/** JSON editor for the BuildSpec. */
const SpecEditor = ({ value, onChange }: Props) => {
  const { theme } = useApp();
  return (
    <Editor
      language="json"
      value={value}
      onChange={(next) => onChange(next ?? '')}
      theme={theme === Themes.LIGHT ? 'light' : 'vs-dark'}
      options={OPTIONS}
    />
  );
};

export default SpecEditor;
