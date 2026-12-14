import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' ? [] : walk(path);
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [path] : [];
  });

const sourceFiles = ['src', 'tests', 'scripts']
  .flatMap((dir) => walk(join(root, dir)))
  .filter((path) => !path.endsWith(`${join('tests', 'server', 'invariants.test.ts')}`));
const textOf = (path: string) => readFileSync(path, 'utf8');

describe('rules that used to live only in prose', () => {
  it('keeps the selector pure: no network, filesystem, or database', () => {
    const files = walk(join(root, 'src', 'server', 'selection'));
    expect(files.length).toBeGreaterThan(0);
    for (const path of files) {
      const text = textOf(path);
      const specs = [...text.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]!);
      for (const spec of specs) {
        expect(spec, path).not.toMatch(/^(node:|better-sqlite3|hono)/);
        expect(spec, path).not.toMatch(/\/(db|http|radarr|sonarr|core)(\.js)?$/);
      }
      expect(text, path).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it('does not bypass the type checker or focus or skip a test', () => {
    const banned = /@ts-ignore|@ts-nocheck|\b(?:it|test|describe)\.(?:skip|only)\b|\b(?:xit|xtest|xdescribe)\s*\(/;
    for (const path of sourceFiles) expect(textOf(path), path).not.toMatch(banned);
  });

  it('renders untrusted names as text, and offers no switch that turns authentication off', () => {
    const webAndServer = sourceFiles.filter((path) => path.includes(`${join('src', '')}`));
    for (const path of webAndServer) {
      const text = textOf(path);
      expect(text, path).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=/);
      expect(text, path).not.toMatch(/\b(?:AUTH_DISABLED|DISABLE_AUTH|authDisabled|skipAuth|authentication\s*:\s*false)\b/);
    }
  });

  it('has no bulk title action in the interface', () => {
    const web = walk(join(root, 'src', 'web'));
    for (const path of web) {
      expect(textOf(path), path).not.toMatch(/Replace all|Force all|Clean all|replace-all|force-all|clean-all/);
    }
  });

  it('pins every dependency and ignores .env', () => {
    const pkg = JSON.parse(textOf(join(root, 'package.json'))) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    for (const [name, version] of [...Object.entries(pkg.dependencies), ...Object.entries(pkg.devDependencies)]) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
    expect(textOf(join(root, '.gitignore'))).toMatch(/^\.env$/m);
  });
});
