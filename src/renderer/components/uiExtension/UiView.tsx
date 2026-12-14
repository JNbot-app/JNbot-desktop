import type { FC } from 'react';
import { createContext, useCallback, useContext } from 'react';
import { handlerId, type UiElement, type UiNode, type UiPropValue } from 'common/uiExtension';
import { RENDERERS } from './components';

export interface UiViewContextValue {
  /** Run a sandbox handler; resolves with its error message, if any. */
  emit: (handler: string, args: unknown[]) => Promise<string | undefined>;
  openPlayer: (username: string) => void;
  openUrl: (url: string) => void;
}

export const UiViewContext = createContext<UiViewContextValue>({
  emit: async () => undefined,
  openPlayer: () => undefined,
  openUrl: () => undefined,
});

/** Props every component renderer receives. */
export interface UiComponentProps {
  p: Record<string, UiPropValue>;
  c?: UiNode[];
}

/** A callback for a handler prop, or undefined when the prop has none. */
export function useHandler(value: UiPropValue | undefined) {
  const { emit } = useContext(UiViewContext);
  const id = handlerId(value);
  const call = useCallback((...args: unknown[]) => emit(id!, args), [emit, id]);
  return id ? call : undefined;
}

export const Children: FC<{ nodes?: UiNode[] }> = ({ nodes }) =>
  nodes ? (
    <>
      {nodes.map((node, index) => (
        <NodeView key={typeof node === 'string' ? index : node.k ?? `${node.t}-${index}`} node={node} />
      ))}
    </>
  ) : null;

export const NodeView: FC<{ node: UiNode | undefined }> = ({ node }) => {
  if (node === undefined) return null;
  if (typeof node === 'string') return <>{node}</>;
  const Renderer = RENDERERS[(node as UiElement).t];
  return Renderer ? <Renderer p={node.p ?? {}} c={node.c} /> : null;
};
