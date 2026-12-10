import { useState } from 'react';
import { PageHeading } from '../components/PageHeading.js';
import { Tabs } from '../components/Tabs.js';
import { AccountSection } from './settings/AccountSection.js';
import { CompletionSection } from './settings/CompletionSection.js';
import { ConnectionsSection } from './settings/ConnectionsSection.js';
import { ScanSection } from './settings/ScanSection.js';
import { TrackersSection } from './settings/TrackersSection.js';

const TABS = [
  { id: 'connexions', label: 'Connections' },
  { id: 'trackers', label: 'Trackers' },
  { id: 'scan', label: 'Scan and selection' },
  { id: 'completion', label: 'Completion' },
  { id: 'compte', label: 'Account and security' },
] as const;

type TabId = (typeof TABS)[number]['id'];

interface SettingsProps {
  /** Called when the server has closed this browser's session; the app goes back to the login page with the message. */
  onSignedOut: (message: string) => void;
}

/** Connections first: nothing else works until Radarr or Sonarr is connected. */
export function Settings({ onSignedOut }: SettingsProps) {
  const [tab, setTab] = useState<TabId>('connexions');
  return (
    <>
      <PageHeading>Settings</PageHeading>
      <Tabs label="Settings sections" tabs={TABS} value={tab} onChange={setTab}>
        {tab === 'connexions' && <ConnectionsSection />}
        {tab === 'trackers' && <TrackersSection />}
        {tab === 'scan' && <ScanSection />}
        {tab === 'completion' && <CompletionSection />}
        {tab === 'compte' && <AccountSection onSignedOut={onSignedOut} />}
      </Tabs>
    </>
  );
}