import { isAllowedHost, isPrivate, secureFetch } from '../../src/main/src/functions/uiExtensions/secureFetch';
import { parseMcText, sanitizeUiTree, UI_LIMITS } from '../../src/common/uiExtension';

describe('secureFetch', () => {
  it('matches allowed hosts', () => {
    expect(isAllowedHost('api.example.com', ['api.example.com'])).toBe(true);
    expect(isAllowedHost('example.com', ['*.example.com'])).toBe(true);
    expect(isAllowedHost('a.b.example.com', ['*.example.com'])).toBe(true);
    expect(isAllowedHost('evilexample.com', ['*.example.com'])).toBe(false);
    expect(isAllowedHost('example.com', [])).toBe(false);
  });

  it('knows private addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.1.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::2', '::ffff:127.0.0.1', '::ffff:7f00:1'])
      expect(isPrivate(ip)).toBe(true);
    for (const ip of ['1.1.1.1', '172.32.0.1', '104.21.3.4', '2606:4700::1111', '::ffff:8.8.8.8'])
      expect(isPrivate(ip)).toBe(false);
  });

  it('refuses disallowed schemes, hosts, and private addresses', async () => {
    const cases: Array<[string, string[], RegExp]> = [
      ['file:///etc/passwd', ['etc'], /Only http and https/],
      ['https://other.com/x', ['api.example.com'], /not one of this extension's allowed sites/],
      ['http://127.0.0.1:8080/', ['127.0.0.1'], /private address/],
      ['http://[::1]/', ['[::1]', '::1'], /private address/],
      ['http://localhost/', ['localhost'], /private address/],
    ];
    for (const [url, allowed, error] of cases) {
      await expect(secureFetch({ url }, allowed)).rejects.toThrow(error);
    }
  });
});

describe('sanitizeUiTree', () => {
  it('keeps known components and plain data only, and enforces size limits', () => {
    expect(
      sanitizeUiTree({
        t: 'Card',
        p: { title: 'x', onClick: { $h: 'r#onClick' }, extra: { $el: { t: 'Tag', c: ['a'] } }, bad: undefined },
        c: [{ t: 'script', c: ['alert(1)'] }, 'text', 3],
      }),
    ).toEqual({
      t: 'Card',
      p: { title: 'x', onClick: { $h: 'r#onClick' }, extra: { $el: { t: 'Tag', c: ['a'] } } },
      c: ['text', '3'],
    });

    const c = Array.from({ length: UI_LIMITS.maxNodes + 1 }, () => ({ t: 'Text' }));
    expect(() => sanitizeUiTree({ t: 'Stack', c })).toThrow(/more than/);
  });
});

describe('parseMcText', () => {
  it('splits colors and formats', () => {
    expect(parseMcText('&6Gold §lbold&r plain &#ff8800hex')).toEqual([
      { text: 'Gold ', color: '#FFAA00' },
      { text: 'bold', color: '#FFAA00', bold: true },
      { text: ' plain ' },
      { text: 'hex', color: '#ff8800' },
    ]);
  });
});
