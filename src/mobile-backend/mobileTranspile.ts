import type { MacroLanguage } from '../main/src/types';
import { compileExtensionJsx } from './extensionJsx';

/** Mobile intentionally does not ship the TypeScript compiler. */
export async function toRunnableJs(code: string, language: MacroLanguage | undefined): Promise<string> {
  if (language !== 'ts' || !code) return code;
  throw new Error('TypeScript compilation is not supported in the mobile build. Please use the web or desktop build for TypeScript support.');
}

/** Profile UI extensions: JSX is compiled here; TypeScript needs the desktop app's compiler. */
export async function toExtensionJs(code: string, language: 'js' | 'ts'): Promise<string> {
  if (language === 'ts')
    throw new Error('TypeScript Profile UI extensions only run in the desktop app. Write it in JavaScript to run it here.');
  return compileExtensionJsx(code);
}

export default toRunnableJs;
