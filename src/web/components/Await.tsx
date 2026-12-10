import type { ReactNode } from 'react';
import type { Load } from '../useLoad.js';
import { AlertText } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { Loading } from './Loading.js';

interface AwaitProps<T> {
  load: { state: Load<T>; retry: () => void };
  children: (data: T) => ReactNode;
  /** The shape of the screen while it loads; a few quiet lines when absent. */
  fallback?: ReactNode;
}

/** The loading and error states every data screen needs, with a retry. */
export function Await<T>({ load, children, fallback }: AwaitProps<T>) {
  const { state, retry } = load;
  if (state.status === 'loading') {
    return <Loading>{fallback}</Loading>;
  }
  if (state.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-2">
        <AlertText variant="error" role="alert">
          {state.message}
        </AlertText>
        <Button variant="secondary" type="button" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  }
  return <>{children(state.data)}</>;
}
