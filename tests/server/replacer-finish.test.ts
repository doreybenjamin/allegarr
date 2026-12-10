import { describe, expect, it } from 'vitest';
import { GB } from './scanner/helpers.js';
import { harness, MINUTE, newFile, received, REFUSAL } from './replacer-harness.js';

// Radarr or Sonarr may change the file of the title on their own while a line runs, an upgrade for instance.
// Only a file that looks like the one of the click finishes the line as replaced.
const OTHER = 'The title’s file changed without this release.';

describe('a change of file that is not this replacement', () => {
  it('fails, without touching the title, when the service upgrades the title to a heavier file', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = newFile({ sizeBytes: 12 * GB, fileIds: [9] });
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toContain(OTHER);
    expect(h.row(id).gain_bytes).toBeNull();
    expect(h.title()).toMatchObject({ size_bytes: 10 * GB, file_ids: '[1]' });
    expect(h.auditEvents().map((a) => a.event)).not.toContain('replacement_done');
  });

  it('fails when the new file is lighter but far from the size announced', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = newFile({ sizeBytes: 7 * GB });
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'failed', error: expect.stringContaining(OTHER) });
  });

  it('applies to a download that never appeared in the queue', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, { confirmLowerScore: false });
    h.state.unit = newFile({ sizeBytes: 12 * GB });
    h.advance(16 * MINUTE);
    await h.r.tick();
    expect(h.row(replacementId)).toMatchObject({ state: 'failed', error: expect.stringContaining(OTHER) });
  });

  it('after a force, the new file must weigh what was sent', async () => {
    const h = harness();
    h.state.files = [received({ rejections: [REFUSAL] })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.state.command = { status: 'completed', result: 'successful' };
    h.state.unit = newFile({ sizeBytes: 9 * GB });
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'failed', error: expect.stringContaining(OTHER) });
  });

  it('still finishes as replaced with a file within 10 % of the size announced', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = newFile({ sizeBytes: 4.3 * GB });
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', gain_bytes: 5.7 * GB });
  });
});
