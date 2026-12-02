import { Parser, type Node } from 'acorn';
import jsx from 'acorn-jsx';

/**
 * Compiles a JavaScript Profile UI extension for the phone and browser
 * backends, which ship neither esbuild nor the TypeScript compiler: JSX
 * becomes `h(type, props, ...children)` calls and `export` becomes CommonJS,
 * the same output esbuild gives the desktop (`toExtensionJs`).
 */
const JsxParser = Parser.extend(jsx());

type AnyNode = Node & Record<string, any>;

const isNode = (value: unknown): value is AnyNode =>
  !!value && typeof value === 'object' && typeof (value as AnyNode).type === 'string';
const isJsx = (node: AnyNode) => node.type === 'JSXElement' || node.type === 'JSXFragment';

/** Babel's JSX text rule: trim each line's indentation, drop empty lines, join with spaces. */
function jsxText(raw: string): string | null {
  const lines = raw.split(/\r\n|\n|\r/);
  let text = '';
  lines.forEach((line, index) => {
    let part = line.replace(/\t/g, ' ');
    if (index > 0) part = part.replace(/^ +/, '');
    if (index < lines.length - 1) part = part.replace(/ +$/, '');
    if (!part) return;
    text += (text && index > 0 ? ' ' : '') + part;
  });
  return text ? JSON.stringify(text) : null;
}

export function compileExtensionJsx(code: string): string {
  const program = JsxParser.parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true }) as AnyNode;

  /** Source of `node` with every JSX inside it compiled. */
  const print = (node: AnyNode): string => {
    if (isJsx(node)) return element(node);
    const roots: AnyNode[] = [];
    const collect = (value: unknown) => {
      if (Array.isArray(value)) return value.forEach(collect);
      if (!isNode(value)) return;
      if (isJsx(value)) return void roots.push(value);
      for (const key in value) if (key !== 'loc') collect(value[key]);
    };
    for (const key in node) collect(node[key]);
    roots.sort((a, b) => a.start - b.start);
    let out = '';
    let at = node.start;
    for (const root of roots) {
      out += code.slice(at, root.start) + element(root);
      at = root.end;
    }
    return out + code.slice(at, node.end);
  };

  const name = (node: AnyNode): string => {
    if (node.type === 'JSXIdentifier') return /^[a-z]/.test(node.name) || node.name.includes('-') ? JSON.stringify(node.name) : node.name;
    if (node.type === 'JSXMemberExpression') return `${name(node.object)}.${node.property.name}`;
    return JSON.stringify(`${node.namespace.name}:${node.name.name}`);
  };

  const value = (node: AnyNode | null): string => {
    if (!node) return 'true';
    if (node.type === 'Literal') return JSON.stringify(node.value);
    if (node.type === 'JSXExpressionContainer') return print(node.expression);
    return print(node);
  };

  const element = (node: AnyNode): string => {
    const opening = node.type === 'JSXFragment' ? null : node.openingElement;
    const type = opening ? name(opening.name) : 'Fragment';
    const props = (opening?.attributes ?? []).map((attribute: AnyNode) => {
      if (attribute.type === 'JSXSpreadAttribute') return `...${print(attribute.argument)}`;
      const key = attribute.name.type === 'JSXNamespacedName'
        ? `${attribute.name.namespace.name}:${attribute.name.name.name}`
        : attribute.name.name;
      return `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${value(attribute.value)}`;
    });
    const children = (node.children as AnyNode[]).flatMap((child) => {
      if (child.type === 'JSXText') return jsxText(child.value) ?? [];
      if (child.type === 'JSXExpressionContainer')
        return child.expression.type === 'JSXEmptyExpression' ? [] : print(child.expression);
      if (child.type === 'JSXSpreadChild') return `...${print(child.expression)}`;
      return element(child);
    });
    return `h(${[type, props.length ? `{ ${props.join(', ')} }` : 'null', ...children].join(', ')})`;
  };

  // Top-level statements, with `import`/`export` turned into CommonJS.
  const exported: string[] = [];
  const statement = (statement: AnyNode): string => {
    switch (statement.type) {
      case 'ImportDeclaration':
        throw new Error(`Extensions cannot import modules ("${statement.source.value}"). Everything you need is available globally.`);
      case 'ExportDefaultDeclaration': {
        const { declaration } = statement;
        if (declaration.id && /Declaration$/.test(declaration.type)) {
          exported.push(`exports.default = ${declaration.id.name};`);
          return print(declaration);
        }
        return `exports.default = (${print(declaration)});`;
      }
      case 'ExportNamedDeclaration': {
        if (statement.source) throw new Error('Extensions cannot re-export from other modules.');
        const { declaration } = statement;
        if (declaration) {
          const names = declaration.declarations
            ? declaration.declarations.flatMap((item: AnyNode) => (item.id.type === 'Identifier' ? [item.id.name] : []))
            : [declaration.id.name];
          for (const id of names) exported.push(`exports.${id} = ${id};`);
          return print(declaration);
        }
        for (const specifier of statement.specifiers)
          exported.push(`exports[${JSON.stringify(specifier.exported.name ?? specifier.exported.value)}] = ${specifier.local.name};`);
        return '';
      }
      case 'ExportAllDeclaration':
        throw new Error('Extensions cannot re-export from other modules.');
      default:
        return print(statement);
    }
  };
  // Keep the code between statements (comments, blank lines) as it is.
  let out = '';
  let at = 0;
  for (const node of program.body as AnyNode[]) {
    out += code.slice(at, node.start) + statement(node);
    at = node.end;
  }
  return [out + code.slice(at), ...exported].join('\n');
}
