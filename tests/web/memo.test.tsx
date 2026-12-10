import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CandidateTable } from '../../src/web/components/CandidateTable.js';
import { Replacements } from '../../src/web/pages/Replacements.js';
import { mockFetch } from './helpers.js';
import { candidates, candidateTitle, choice, overview, replacement } from './pages/fixtures.js';

const rendered = vi.hoisted(() => ({ scores: 0 }));
vi.mock('../../src/web/components/ReplaceChoice.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/web/components/ReplaceChoice.js')>();
  return {
    ...original,
    ScoreCell: (props: Parameters<typeof original.ScoreCell>[0]) => {
      rendered.scores += 1;
      return original.ScoreCell(props);
    },
  };
});

afterEach(() => {
  rendered.scores = 0;
});

const noop = () => {};
const titles = [candidateTitle({ key: 'radarr:1' }), candidateTitle({ key: 'radarr:2', title: 'Autre film', choices: [choice({ id: 12 })] })];
const status = new Map();

describe('table rows', () => {
  it('do not render again when their title did not change, and render again when it did', () => {
    const view = render(<CandidateTable titles={titles} status={status} problem={null} onReplace={noop} onRescanned={noop} />);
    const first = rendered.scores;
    expect(first).toBe(2);
    view.rerender(<CandidateTable titles={[...titles]} status={status} problem={null} onReplace={noop} onRescanned={noop} />);
    expect(rendered.scores).toBe(first);
    const changed = { ...titles[1]!, sizeBytes: 1 };
    view.rerender(<CandidateTable titles={[titles[0]!, changed]} status={status} problem={null} onReplace={noop} onRescanned={noop} />);
    expect(rendered.scores).toBe(first + 1);
  });

  it('are left alone by a poll of the replacements that brings the same content', async () => {
    vi.useFakeTimers();
    const fn = mockFetch({
      'GET /api/candidates?limit=25&offset=0': { body: candidates(...titles) },
      'GET /api/replacements?limit=200': () => ({ body: [replacement({ state: 'downloading', progress: 0.4 })] }),
      'GET /api/overview': { body: { ...overview, services: overview.services.map((s) => ({ ...s, status: 'reachable' })) } },
    });
    render(<Replacements />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getAllByRole('button', { name: /^Replace/ })).toHaveLength(2);
    const first = rendered.scores;
    const reads = () => fn.mock.calls.filter(([url]) => String(url).startsWith('/api/replacements')).length;
    const before = reads();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(reads()).toBe(before + 2);
    expect(rendered.scores).toBe(first);
  });
});
