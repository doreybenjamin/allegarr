import { PasswordForm } from './PasswordForm.js';
import { SessionsPanel } from './SessionsPanel.js';
import { TwoFactorPanel } from './TwoFactorPanel.js';

export function AccountSection({ onSignedOut }: { onSignedOut: (message: string) => void }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,28rem),1fr))] items-start gap-6 [&>:not([data-slot=card])]:col-span-full [&>[data-slot=card]]:max-w-none">
      <PasswordForm onSignedOut={onSignedOut} />
      <SessionsPanel onSignedOut={onSignedOut} />
      <TwoFactorPanel />
    </div>
  );
}
