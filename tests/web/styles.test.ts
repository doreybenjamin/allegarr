import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB = join(import.meta.dirname, '..', '..', 'src', 'web');
const DIR = join(WEB, 'styles');
const files = readdirSync(DIR).filter((f) => f.endsWith('.css'));
const read = (f: string) => readFileSync(join(DIR, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const tsx = sources(WEB).map((f) => ({ f, text: readFileSync(f, 'utf8') }));

describe('stylesheets', () => {
  it('keep no hand-written CSS: the tokens and the Tailwind theme are the only stylesheets', () => {
    expect(files.sort()).toEqual(['shadcn.css', 'tokens.css']);
  });

  it('write every colour in tokens.css and nowhere else', () => {
    expect(read('shadcn.css').match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/g) ?? []).toEqual([]);
    for (const { f, text } of tsx) {
      expect(text.match(/\[#[0-9a-fA-F]{3,8}\]|\b(?:rgba?|hsla?|oklch)\(/g) ?? [], f).toEqual([]);
    }
  });

  it('use only tokens that tokens.css defines', () => {
    const defined = new Set([...read('tokens.css').matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const declaredHere = new Set([...read('shadcn.css').matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = [...read('shadcn.css').matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!);
    expect(used.filter((name) => !defined.has(name) && !declaredHere.has(name))).toEqual([]);
    for (const { f, text } of tsx) {
      const inline = [...text.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!);
      expect(inline.filter((name) => !defined.has(name) && !declaredHere.has(name)), f).toEqual([]);
    }
  });

  it('size text in rem, so that the default text size of the browser applies', () => {
    const declarations = read('shadcn.css').match(/(?:^|[;{\s])font(?:-size)?\s*:[^;}]*/g) ?? [];
    expect(declarations.filter((d) => /\d(?:\.\d+)?px/.test(d))).toEqual([]);
    for (const { f, text } of tsx) {
      expect(text.match(/\btext-\[\d+(?:\.\d+)?px\]/g) ?? [], f).toEqual([]);
    }
  });

  it('write the breakpoints in em, so that a larger text size folds the layouts earlier', () => {
    expect((read('shadcn.css').match(/@media[^{]*/g) ?? []).filter((q) => /\d\s*px/.test(q))).toEqual([]);
    for (const { f, text } of tsx) {
      expect(text.match(/(?:min|max)-\[\d+px\]:|@(?:min|max)-\[\d+px\]:/g) ?? [], f).toEqual([]);
    }
  });

  it('name the property when a font utility inherits', () => {
    for (const { f, text } of tsx) {
      // Tailwind reads `font-[inherit]` as a font family: an inherited weight is written `font-[weight:inherit]`.
      expect(text.match(/(?<![-\w])font-\[inherit\]/g) ?? [], f).toEqual([]);
    }
  });

  it('never give a control a fixed pixel height that its text could outgrow', () => {
    for (const { f, text } of tsx) {
      // `h-[Npx]` on a control would clip a larger text size; icons and bars use the spacing scale instead.
      expect(text.match(/(?<![-\w])h-\[\d+(?:\.\d+)?px\]/g) ?? [], f).toEqual([]);
    }
  });
});
