import { parseLlmJson, runLlmAgent, type LlmRequest } from '../../src/common/llm';

describe('LLM helpers', () => {
  test('runs tools until the model answers, emits progress and keeps the conversation', async () => {
    const replies = [
      { text: '', toolCalls: [{ id: 't1', name: 'health', input: {} }] },
      { text: 'You have 20 health.', toolCalls: [] },
    ];
    const request: LlmRequest = { messages: [{ role: 'user', content: 'How am I?' }] };
    const runTool = jest.fn(async () => ({ health: 20 }));
    const events: unknown[] = [];

    const answer = await runLlmAgent(async () => replies.shift()!, request, runTool, {
      onEvent: (event) => events.push(event),
      describeTool: () => 'Checking health',
    });

    expect(answer).toBe('You have 20 health.');
    expect(runTool).toHaveBeenCalledWith({ id: 't1', name: 'health', input: {} });
    expect(request.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(events).toEqual([{ type: 'status', text: 'Checking health' }, { type: 'turn' }]);
  });

  test('reports a failing tool to the model instead of throwing', async () => {
    const replies = [
      { text: '', toolCalls: [{ id: 't1', name: 'boom', input: {} }] },
      { text: 'That failed.', toolCalls: [] },
    ];
    const request: LlmRequest = { messages: [{ role: 'user', content: 'Go' }] };
    await runLlmAgent(async () => replies.shift()!, request, async () => {
      throw new Error('nope');
    });
    expect(request.messages[2]).toMatchObject({ role: 'tool', content: JSON.stringify({ error: 'nope' }) });
  });

  test('parses JSON with or without code fences', () => {
    expect(parseLlmJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseLlmJson('Here you go: [1,2]')).toEqual([1, 2]);
    expect(() => parseLlmJson('no json')).toThrow('did not return JSON');
  });
});

describe('grounding AI option values', () => {
  const { groundOptionValues, matchChoice } = require('../../src/main/src/functions/llm/groundOptions');
  const gamemodes = ['factionsImmortal', 'skyblock', 'prison'].map((value) => ({ label: value, value }));
  const options = [
    { id: 'gamemode', label: 'Gamemode', type: 'gamemodeSelect' },
    { id: 'speed', label: 'Speed', type: 'slider', min: 1, max: 10, step: 1 },
    { id: 'token', label: 'API token', type: 'input', inputType: 'password' },
    { id: 'enabled', label: 'Enabled', type: 'switch' },
    { id: 'items', label: 'Items', type: 'multiSelect', options: ['Diamond', 'Iron ingot'], freeSolo: true },
  ];
  const choices = (option: any) =>
    option.type === 'gamemodeSelect'
      ? gamemodes
      : option.type === 'multiSelect'
        ? option.options.map((value: string) => ({ label: value, value }))
        : undefined;

  test('matches loose names, clamps values, keeps free-form items and skips secrets', () => {
    expect(matchChoice('Sky Block', gamemodes)).toEqual(gamemodes[1]);
    expect(matchChoice('bedwars', gamemodes)).toBe('not one of the choices');

    const result = groundOptionValues(
      options,
      { gamemode: 'factions', speed: 14.4, token: 'abc', enabled: true, items: ['iron ingot', 'Emerald'], unknown: 1 },
      { enabled: true },
      choices,
    );
    expect(result.values).toEqual({ gamemode: 'factionsImmortal', speed: 10, items: ['Iron ingot', 'Emerald'] });
    expect(result.changes.map(({ id }: { id: string }) => id)).toEqual(['gamemode', 'speed', 'items']);
    expect(result.skipped).toEqual([{ label: 'API token', value: 'abc', reason: 'set this one yourself' }]);
  });
});

describe('OpenAI-compatible streaming', () => {
  const { completeOpenAi } = require('../../src/main/src/functions/llm/providers');

  test('streams text and reasoning and joins split tool calls', async () => {
    const chunks = [
      { choices: [{ delta: { reasoning: 'Let me think' } }] },
      { choices: [{ delta: { content: 'Hel' } }] },
      { choices: [{ delta: { content: 'lo' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'look', arguments: '{"a"' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }] },
    ];
    const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n';
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        // Split mid-line to check SSE buffering.
        controller.enqueue(encoder.encode(body.slice(0, 30)));
        controller.enqueue(encoder.encode(body.slice(30)));
        controller.close();
      },
    });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    );
    const events: unknown[] = [];
    try {
      const response = await completeOpenAi(
        { messages: [{ role: 'user', content: 'hi' }] },
        'model',
        'http://127.0.0.1:1',
        undefined,
        { onEvent: (event: unknown) => events.push(event) },
      );
      expect(response.text).toBe('Hello');
      expect(response.toolCalls).toEqual([{ id: 'c1', name: 'look', input: { a: 1 } }]);
      expect(events).toEqual([
        { type: 'thinking', delta: 'Let me think' },
        { type: 'text', delta: 'Hel' },
        { type: 'text', delta: 'lo' },
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('reading the editor AI reply', () => {
  const { parsePluginDraft, llmAnswerText } = require('../../src/common/llm');
  const plugin = "const { script } = require('jnbot');\nmain();";

  test('distinguishes plugin drafts, incomplete metadata and plain answers', () => {
    expect(parsePluginDraft(`Done.\n\`\`\`js\n${plugin}\n\`\`\`\n\`\`\`json\n{"name":"A"}\n\`\`\``)).toEqual({ name: 'A', source: plugin });
    expect(parsePluginDraft('Fixed it.\n```json\n{"name":"A","optionSchema":[]}\n```')).toBe('missing');
    const answer = 'It chats.\n```js\nbot.chat("hi")\n```';
    expect(parsePluginDraft(answer)).toEqual({ answer });
    expect(llmAnswerText(answer)).toBe(answer);
    expect(llmAnswerText(`Made it.\n\`\`\`js\n${plugin}\n\`\`\`\n\`\`\`json\n{}\n\`\`\``)).toBe('Made it.');
    expect(llmAnswerText(`Writing\n\`\`\`js\n${plugin}`)).toBe('Writing');
  });
});
