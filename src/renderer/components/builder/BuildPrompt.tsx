import { useState } from 'react';
import { Flex, Segmented, Typography, theme } from 'antd';
import type { LlmBuildResult } from 'common/builder/llm';
import type { BuildSpec } from 'common/builder/spec';
import type { LlmUsage } from 'common/llm';
import useLlm from '../../hooks/useLlm';
import LlmPrompt from '../llm/LlmPrompt';

const EXAMPLES = ['A pixel art dragon', 'A dragon statue on a rock', 'A floating island with a cottage', 'A medieval bakery with a round tower'];

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** Token meter: what one request cost, so free-tier limits stay predictable. */
const Usage = ({ usage }: { usage?: LlmUsage }) => {
  const { token } = theme.useToken();
  if (!usage) return null;
  return (
    <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
      {k(usage.input)} tokens in{usage.cached ? ` (${k(usage.cached)} cached)` : ''} · {k(usage.output)} out
    </Typography.Text>
  );
};

type Props = {
  /** The current spec, which the AI can change instead of starting over. */
  spec?: BuildSpec;
  onSpec: (spec: BuildSpec) => void;
};

/** Describe a build (or a change to the current one) and let the AI write the spec. */
const BuildPrompt = ({ spec, onSpec }: Props) => {
  const { configured } = useLlm();
  const { token } = theme.useToken();
  // Starts fresh; after the AI designs something, follow-ups change it.
  const [mode, setMode] = useState<'new' | 'edit'>('new');
  if (!configured) return null;
  const editing = mode === 'edit' && !!spec;
  return (
    <Flex vertical gap={token.marginXS} style={{ padding: token.paddingXS }}>
      {spec && (
        <Segmented
          size="small"
          value={mode}
          onChange={setMode}
          options={[{ value: 'new', label: 'New build' }, { value: 'edit', label: 'Change this one' }]}
          style={{ alignSelf: 'flex-start' }}
        />
      )}
      <LlmPrompt
        placeholder={editing ? 'Describe a change' : 'Describe anything to build'}
        button="Design"
        writingLabel="Writing the spec"
        examples={editing ? [] : EXAMPLES}
        onSubmit={async (prompt, run) => {
          const result = await run<LlmBuildResult>('LLM_BUILD', { prompt, spec: editing ? spec : undefined });
          if (!result) return undefined;
          onSpec(result.spec);
          setMode('edit');
          return () => <Usage usage={result.usage} />;
        }}
      />
    </Flex>
  );
};

export default BuildPrompt;
