import type { LlmComplete, LlmRequest } from '../../src/common/llm';
import { EXAMPLE_SPECS } from '../../src/common/builder/examples';
import { designBuild } from '../../src/common/builder/llm';
import { applyPatch } from '../../src/common/builder/patch';
import type { BuildingPart } from '../../src/common/builder/spec';

/** A fake model that answers with the given replies in order and records requests. */
function fakeModel(replies: string[]) {
  const requests: LlmRequest[] = [];
  const complete: LlmComplete = async (request) => {
    requests.push(JSON.parse(JSON.stringify(request)));
    return { text: replies[requests.length - 1], toolCalls: [], usage: { input: 1000, output: 200, cached: 800 } };
  };
  return { complete, requests };
}

const json = (value: unknown) => `Here it is.\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;

describe('builder LLM', () => {
  it('edits with a JSON Patch and keeps the seed', async () => {
    const current = { ...EXAMPLE_SPECS.cottage, seed: 42 };
    const model = fakeModel([json([{ op: 'replace', path: '/parts/0/volumes/0/floors', value: 3 }])]);
    const result = await designBuild(model.complete, { prompt: 'one more floor', spec: current });
    expect(model.requests[0].messages[0].content).toContain('Current spec:');
    expect((result.spec.parts[0] as BuildingPart).volumes[0].floors).toBe(3);
    expect(result.spec.seed).toBe(42);
  });

  it('sends problems back once and sums usage', async () => {
    const model = fakeModel([
      json({ parts: [{ type: 'box', from: [0, 1, 0], to: [3, 3, 3], block: 'dragon_scales' }] }),
      json({ parts: [{ type: 'box', from: [0, 1, 0], to: [3, 3, 3], block: 'stone' }] }),
    ]);
    const result = await designBuild(model.complete, { prompt: 'a hut' });
    expect(model.requests).toHaveLength(2);
    const repair = model.requests[1].messages.at(-1)!.content;
    expect(repair).toContain('"dragon_scales" is not a Minecraft block');
    expect(result.usage).toEqual({ input: 2000, output: 400, cached: 1600 });
  });

  it('gives up after two repairs', async () => {
    const model = fakeModel(['no json', 'still none', 'nope']);
    await expect(designBuild(model.complete, { prompt: 'a hut' })).rejects.toThrow('could not design');
    expect(model.requests).toHaveLength(3);
  });
});

describe('JSON Patch', () => {
  const doc = { a: { b: [1, 2] }, c: 'x' };
  it('applies ops without mutating input, replaces root and rejects bad paths', () => {
    const out = applyPatch(doc, [
      { op: 'add', path: '/a/b/-', value: 3 },
      { op: 'replace', path: '/c', value: 'y' },
      { op: 'remove', path: '/a/b/0' },
      { op: 'move', from: '/c', path: '/d' },
    ]);
    expect(out).toEqual({ a: { b: [2, 3] }, d: 'y' });
    expect(doc).toEqual({ a: { b: [1, 2] }, c: 'x' });
    expect(applyPatch(doc, [{ op: 'replace', path: '', value: { z: 1 } }])).toEqual({ z: 1 });
    expect(() => applyPatch(doc, [{ op: 'replace', path: '/nope/x', value: 1 }])).toThrow('Path not found');
  });
});
