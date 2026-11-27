import fs from 'fs';
import path from 'path';
import { transformSync } from 'esbuild';
import { compileExtensionJsx } from '../../src/mobile-backend/extensionJsx';
import { UiSandbox } from '../../src/main/src/functions/uiExtensions/UiSandbox';

/** Load compiled code in a real sandbox and return the first render of `surface`. */
function render(code: string, surface: string, props: Record<string, unknown>) {
  return new Promise<any>((resolve, reject) => {
    const sandbox = new UiSandbox(
      code,
      (op, payload) => {
        const data = JSON.parse(payload);
        if (op === 'fatal') reject(new Error(data));
        if (op === 'ready') sandbox.post({ type: 'mount', mountId: 'm', surface, props, platform: 'mobile' });
        if (op === 'subscribe') sandbox.post({ type: 'topic', topic: data.topic, value: data.topic === 'options' ? {} : [] });
        if (op === 'request') sandbox.post({ type: 'settle', id: data.id, error: 'offline' });
        if (op === 'render') {
          sandbox.terminate();
          if (data.error) reject(new Error(data.error));
          else resolve(data.tree);
        }
      },
      (error) => reject(new Error(error)),
    );
    sandbox.post({ type: 'init', profile: { id: 'test' }, options: {}, storage: {} });
  });
}

describe('compileExtensionJsx', () => {
  jest.setTimeout(15000);

  it('compiles JSX and exports like esbuild', async () => {
    const source = `
      // a comment
      const Row = ({ label, children }) => <Stack direction="horizontal" gap={4}>
        <Text strong>{label}:</Text>
        {children}
      </Stack>;
      export function player({ username }) {
        const items = ['a', 'b'];
        return (
          <>
            <Row label="Name">  {username}  </Row>
            {items.map((item) => <Tag key={item} {...{ tone: 'blue' }} data-x="1">{item}</Tag>)}
            {/* nothing */}
            <Text>Two
              lines &amp; more</Text>
            <Card extra={<Button>Go</Button>} />
          </>
        );
      }
    `;
    const esbuild = transformSync(source, { loader: 'jsx', format: 'cjs', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
    const expected = await render(esbuild, 'player', { username: 'Steve' });
    expect(await render(compileExtensionJsx(source), 'player', { username: 'Steve' })).toEqual(expected);
    expect(JSON.stringify(expected)).toContain('Two lines & more');
  });

  it('runs the Pika example', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../../examples/profile-ui/pikanetwork.jsx'), 'utf8');
    const tree = await render(compileExtensionJsx(source), 'player', { username: 'Steve' });
    expect(JSON.stringify(tree)).toContain('API key');
  });

  it('refuses imports', () => {
    expect(() => compileExtensionJsx("import x from 'fs';")).toThrow(/cannot import modules/);
  });
});
