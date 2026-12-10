import { describe, expect, it } from 'vitest';
import { ArrError } from '../../src/server/arr/http.js';
import { listReplacements } from '../../src/server/replacer/replacer.js';
import { GB } from './scanner/helpers.js';
import { harness, KEY, MINUTE, newFile, outage } from './replacer-harness.js';

// Once a replacement is done, the title may stop being monitored, so that Radarr or Sonarr do not download a heavier version later.
// Only when the user asked for it with the click, and never before the replacement is over.
const HOUR = 60 * MINUTE;

/** Runs a replacement up to the tick that finishes it. */
async function replaced(opts: { stopMonitoring?: boolean } = {}) {
  const h = harness();
  const id = await h.started({}, opts);
  await h.r.tick();
  h.state.queue = [];
  h.state.unit = newFile();
  return { h, id };
}

describe('stop monitoring after a replacement', () => {
  it('unmonitors the title once the replacement is done, and says so in the journal and the history', async () => {
    const { h, id } = await replaced({ stopMonitoring: true });
    expect(h.fake.stopMonitoring).not.toHaveBeenCalled();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', stop_monitoring: 1, monitoring_result: 'stopped' });
    expect(h.fake.stopMonitoring).toHaveBeenCalledTimes(1);
    expect(h.fake.stopMonitoring).toHaveBeenCalledWith({ kind: 'movie', movieId: 1 });
    expect(h.auditEvents().filter((a) => a.event === 'monitoring_stopped')).toEqual([{ event: 'monitoring_stopped', details: { titleKey: KEY } }]);
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'replaced', monitoring: 'stopped' });
  });

  it('does it once only', async () => {
    const { h } = await replaced({ stopMonitoring: true });
    await h.r.tick();
    await h.r.tick();
    await h.r.tick();
    expect(h.fake.stopMonitoring).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the click did not ask for it', async () => {
    const { h, id } = await replaced();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', stop_monitoring: 0, monitoring_result: null });
    expect(h.fake.stopMonitoring).not.toHaveBeenCalled();
    expect(listReplacements(h.db, 10)[0]!.monitoring).toBeNull();
  });

  it('never touches the monitoring while the replacement runs, fails or is abandoned', async () => {
    const running = harness();
    await running.started({}, { stopMonitoring: true });
    await running.r.tick();
    expect(running.fake.stopMonitoring).not.toHaveBeenCalled();

    const failed = harness();
    const id = await failed.started({}, { stopMonitoring: true });
    await failed.r.tick();
    failed.state.queue = [];
    failed.state.unit = newFile({ sizeBytes: 12 * GB, fileIds: [9] });
    await failed.r.tick();
    expect(failed.row(id).state).toBe('failed');
    await failed.r.tick();
    expect(failed.fake.stopMonitoring).not.toHaveBeenCalled();
    expect(listReplacements(failed.db, 10)[0]!.monitoring).toBeNull();
  });

  it('records a refusal as failed, without sending it again', async () => {
    const { h, id } = await replaced({ stopMonitoring: true });
    h.fake.stopMonitoring.mockRejectedValue(new ArrError('http', 'Unexpected response (HTTP 400)', 400));
    await h.r.tick();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', monitoring_result: 'failed' });
    expect(h.fake.stopMonitoring).toHaveBeenCalledTimes(1);
    expect(h.auditEvents().map((a) => a.event)).toContain('monitoring_stop_failed');
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'replaced', monitoring: 'failed' });
  });

  it('keeps trying on later passes while the service does not answer', async () => {
    const { h, id } = await replaced({ stopMonitoring: true });
    h.fake.stopMonitoring.mockRejectedValue(outage());
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', monitoring_result: null });
    expect(listReplacements(h.db, 10)[0]!.monitoring).toBe('pending');
    expect(h.auditEvents().map((a) => a.event)).not.toContain('monitoring_stop_failed');
    h.fake.stopMonitoring.mockResolvedValue(undefined);
    await h.r.tick();
    expect(h.row(id).monitoring_result).toBe('stopped');
    expect(h.fake.stopMonitoring).toHaveBeenCalledTimes(2);
  });

  it('gives up after 24 hours without an answer', async () => {
    const { h, id } = await replaced({ stopMonitoring: true });
    h.fake.stopMonitoring.mockRejectedValue(outage());
    await h.r.tick();
    h.advance(24 * HOUR + MINUTE);
    await h.r.tick();
    expect(h.row(id).monitoring_result).toBe('failed');
    expect(h.fake.stopMonitoring).toHaveBeenCalledTimes(1);
    expect(h.auditEvents().map((a) => a.event)).toContain('monitoring_stop_failed');
  });

  it('does not fail the replacement when the call fails in an unexpected way', async () => {
    const { h, id } = await replaced({ stopMonitoring: true });
    h.fake.stopMonitoring.mockRejectedValue(new TypeError('boom'));
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
  });
});
