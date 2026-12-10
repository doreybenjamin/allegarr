import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { LiveProvider } from '../../src/web/live.js';

/** Renders a piece of the app that reads the shared state (scan progress, connections, rail count), as the shell provides it. */
export const renderLive = (ui: ReactElement) => render(<LiveProvider>{ui}</LiveProvider>);
