import McpOperations from '../../src/main/src/functions/mcp/McpOperations';

const target = { profileKey: 'jartexnetwork', account: 'BotOne' };

describe('MCP operations', () => {
  test('deduplicates concurrent logical writes and executes once', async () => {
    const operations = new McpOperations();
    const execute = jest.fn(async () => ({ joined: true }));
    const first = operations.create({
      clientId: 'client', tool: 'join_bot', target, args: {}, summary: 'join', requiresApproval: false, execute,
    });
    const second = operations.create({
      clientId: 'client', tool: 'join_bot', target, args: {}, summary: 'join', requiresApproval: false, execute,
    });
    expect(second.operationId).toBe(first.operationId);
    expect(second.deduplicated).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(operations.get('client', first.operationId)).toMatchObject({ status: 'succeeded', result: { joined: true } });
  });

  test('approval executes the exact operation once', async () => {
    const operations = new McpOperations();
    const execute = jest.fn(async () => ({ sent: true }));
    const operation = operations.create({
      clientId: 'client', tool: 'send_bot_chat', target, args: { message: 'hi' }, summary: 'chat', requiresApproval: true, execute,
    });
    expect(operation.status).toBe('awaiting_approval');
    operations.approve(operation.operationId, execute);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(() => operations.approve(operation.operationId, execute)).toThrow('no longer awaiting approval');
  });

  test('keeps operations private to their client and cancels on revocation', () => {
    const operations = new McpOperations();
    const operation = operations.create({
      clientId: 'client-a', tool: 'run_bot_script', target, args: {}, summary: 'script', requiresApproval: true, execute: async () => ({}),
    });
    expect(operations.get('client-b', operation.operationId)).toBeUndefined();
    operations.cancelClient('client-a');
    expect(operations.get('client-a', operation.operationId)).toMatchObject({ status: 'cancelled' });
  });

  test('a retry after a failure runs again', async () => {
    const operations = new McpOperations();
    const execute = jest.fn()
      .mockRejectedValueOnce(new Error('Profile is busy'))
      .mockResolvedValueOnce({ joined: true });
    const input = { clientId: 'client', tool: 'join_bot', target, args: {}, summary: 'join', requiresApproval: false, execute };
    const first = operations.create(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(operations.get('client', first.operationId)).toMatchObject({ status: 'failed' });

    const retry = operations.create(input);
    expect(retry.operationId).not.toBe(first.operationId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(operations.get('client', retry.operationId)).toMatchObject({ status: 'succeeded', result: { joined: true } });
  });

  test('a retry after a denial asks again', () => {
    const operations = new McpOperations();
    const input = { clientId: 'client', tool: 'save_plugin', args: { name: 'Farm' }, summary: 'save', requiresApproval: true, execute: async () => ({}) };
    const first = operations.create(input);
    operations.deny(first.operationId);
    expect(operations.create(input)).toMatchObject({ status: 'awaiting_approval', deduplicated: false });
  });

  test('wait returns as soon as an approved operation finishes', async () => {
    const operations = new McpOperations();
    const execute = jest.fn(async () => ({ sent: true }));
    const operation = operations.create({
      clientId: 'client', tool: 'control_bot', target, args: {}, summary: 'chat', requiresApproval: true, execute,
    });
    const waiting = operations.wait('client', operation.operationId, 5_000);
    operations.approve(operation.operationId, execute);
    await expect(waiting).resolves.toMatchObject({ status: 'succeeded', result: { sent: true } });
    await expect(operations.wait('client', operation.operationId, 5_000)).resolves.toMatchObject({ status: 'succeeded' });
    await expect(operations.wait('other', operation.operationId, 5_000)).resolves.toBeUndefined();
  });

  test('wait gives up after its timeout', async () => {
    const operations = new McpOperations();
    const operation = operations.create({
      clientId: 'client', tool: 'save_plugin', args: {}, summary: 'save', requiresApproval: true, execute: async () => ({}),
    });
    await expect(operations.wait('client', operation.operationId, 10)).resolves.toMatchObject({ status: 'awaiting_approval' });
  });
});
