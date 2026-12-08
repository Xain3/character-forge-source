/// <reference types="vite/client" />
import ts from 'typescript';
import {describe, expect, it} from 'vitest';
import en from './locales/en/interface.json';
import workspace from './locales/en/workspace.json';
import components from './locales/en/components.json';

const sources = import.meta.glob<string>('./**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('interface catalog coverage', () => {
  it('keeps app-authored JSX copy and accessible attributes in the catalog', () => {
    const untranslated: string[] = [];
    const productNames = new Set([
      'OpenAI',
      'OpenAI Images',
      'OpenAI + ComfyUI',
      'ComfyUI',
      'PNG',
      'WebP',
    ]);
    for (const [file, text] of Object.entries(sources).filter(
      ([file]) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'),
    )) {
      const source = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      function visit(node: ts.Node) {
        if (ts.isJsxText(node)) {
          const text = node.text.trim();
          if (/[A-Za-z]/.test(text) && !productNames.has(text))
            untranslated.push(`${file}: ${text}`);
        }
        if (
          ts.isJsxAttribute(node) &&
          ['aria-label', 'alt', 'title', 'placeholder'].includes(node.name.getText(source)) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          /[A-Za-z]/.test(node.initializer.text)
        ) {
          untranslated.push(`${file}: ${node.name.getText(source)}="${node.initializer.text}"`);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(untranslated).toEqual([]);
  });

  it('provides English fallback messages for literal interface keys', () => {
    const catalog: Record<string, unknown> = {...en, ...workspace, ...components};
    const missing: string[] = [];
    function lookup(key: string) {
      return key
        .split('.')
        .reduce<unknown>(
          (value, part) =>
            value && typeof value === 'object'
              ? (value as Record<string, unknown>)[part]
              : undefined,
          catalog,
        );
    }
    for (const [file, text] of Object.entries(sources).filter(
      ([file]) => !file.includes('.test.'),
    )) {
      const source = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );
      function visit(node: ts.Node) {
        if (
          (ts.isCallExpression(node) &&
            ['t', 'i18n.t'].includes(node.expression.getText(source))) ||
          (ts.isNewExpression(node) && node.expression.getText(source) === 'InterfaceError')
        ) {
          const key = node.arguments?.[0];
          if (
            key &&
            ts.isStringLiteral(key) &&
            typeof lookup(key.text) !== 'string' &&
            typeof lookup(key.text + '_other') !== 'string'
          )
            missing.push(`${file}: ${key.text}`);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(missing).toEqual([]);
  });
});
