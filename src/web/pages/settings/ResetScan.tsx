import { useState } from 'react';
import { api } from '../../api.js';
import { messageOf } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { Card, CardSubtitle } from '@/components/ui/card.js';
import { actions, hint, stateText } from '@/lib/classes.js';

type Step = 'idle' | 'confirm' | 'busy';

/** The scan starts again from the first title. One confirmation, since the choices found so far are forgotten. */
export function ResetScan() {
  const [step, setStep] = useState<Step>('idle');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setStep('busy');
    setError(null);
    try {
      await api('/api/scan/reset', { method: 'POST' });
      setDone(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setStep('idle');
    }
  }

  return (
    <Card className="flex max-w-[52rem] flex-col" aria-labelledby="reset-scan-title">
      <CardSubtitle id="reset-scan-title">Reset scan</CardSubtitle>
      <p className={hint}>
        Clears scanned titles, proposed choices, and scan history, then re-reads the library: the scan starts from the first title again. Files, replacements, settings, and connections are not touched. Not available while a replacement is running.
      </p>
      <div className={actions}>
        {step === 'idle' ? (
          <Button variant="secondary" type="button"
            onClick={() => {
              setDone(false);
              setError(null);
              setStep('confirm');
            }}
          >
            Reset scan
          </Button>
        ) : (
          <>
            <Button type="button" disabled={step === 'busy'} onClick={() => void reset()}>
              Confirm reset
            </Button>
            <Button variant="secondary" type="button" disabled={step === 'busy'} onClick={() => setStep('idle')}>
              Cancel
            </Button>
          </>
        )}
        {done && step === 'idle' && (
          <p className={stateText.ok} role="status">
            Scan reset. It starts from the first title again.
          </p>
        )}
      </div>
      {error && (
        <AlertText variant="error" className="mb-3" role="alert">
          {error}
        </AlertText>
      )}
    </Card>
  );
}