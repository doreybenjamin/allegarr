// Every event of the journal: its category (for the filter) and its label. The one place that lists them: a new event is declared here.

export const AUDIT_CATEGORIES = [
  { id: 'scan', label: 'Scan' },
  { id: 'replacement', label: 'Replacements' },
  { id: 'account', label: 'Account and connections' },
  { id: 'settings', label: 'Settings' },
  { id: 'cleanup', label: 'Cleanup' },
  { id: 'sonder', label: 'Completion' },
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number]['id'];

const event = (category: AuditCategory, label: string) => ({ category, label });

export const AUDIT_EVENTS = {
  scan_manual_started: event('scan', 'Manual scan started'),
  scan_night_started: event('scan', 'Night scan started'),
  scan_batch_finished: event('scan', 'Scan batch finished'),
  scan_paused: event('scan', 'Scan paused'),
  scan_resumed: event('scan', 'Scan resumed'),
  scan_stopped: event('scan', 'Scan stopped'),
  scan_paused_errors: event('scan', 'Scan paused after errors'),
  scan_reset: event('scan', 'Scan reset'),
  title_rescanned: event('scan', 'Title rescanned'),
  quality_search_changed: event('scan', 'Quality search changed'),
  library_synced: event('scan', 'Library synced'),
  replacement_started: event('replacement', 'Replacement started'),
  replacement_done: event('replacement', 'Replacement completed'),
  replacement_failed: event('replacement', 'Replacement failed'),
  replacement_abandoned: event('replacement', 'Replacement abandoned'),
  monitoring_stopped: event('replacement', 'Title monitoring stopped'),
  monitoring_stop_failed: event('replacement', 'Title monitoring not stopped'),
  forced_import: event('replacement', 'Forced import'),
  forced_import_refused: event('replacement', 'Forced import refused'),
  login_success: event('account', 'Login successful'),
  login_failure: event('account', 'Login failed'),
  login_locked: event('account', 'Login locked'),
  logout: event('account', 'Sign out'),
  session_revoked: event('account', 'Session closed'),
  account_created: event('account', 'Account created'),
  password_changed: event('account', 'Password changed'),
  password_reset: event('account', 'Password reset'),
  totp_enabled: event('account', 'Two-factor authentication enabled'),
  totp_disabled: event('account', 'Two-factor authentication disabled'),
  recovery_code_used: event('account', 'Recovery code used'),
  settings_updated: event('settings', 'Settings updated'),
  connection_updated: event('settings', 'Connection updated'),
  connection_tested: event('settings', 'Connection tested'),
  torrent_removed: event('cleanup', 'Torrent removed from qBittorrent'),
  torrent_auto_removed: event('cleanup', 'Torrent automatically removed from qBittorrent'),
  old_torrent_removed: event('cleanup', 'Old torrent removed after a replacement'),
  old_torrent_not_removed: event('cleanup', 'Old torrent not removed after a replacement'),
  library_title_removed: event('cleanup', 'Title removed from the library'),
  tracker_added: event('settings', 'Tracker added'),
  tracker_updated: event('settings', 'Tracker updated'),
  trackers_synced: event('settings', 'Trackers synced from Prowlarr'),
  tracker_ratio_adjusted: event('settings', 'Tracker ratio adjusted after a replacement'),
  sonder_added: event('sonder', 'Title added from Completion'),
  sonder_estimated: event('sonder', 'Completion cost estimated'),
  sonder_grab: event('sonder', 'Completion download started'),
  sonder_followed: event('sonder', 'Completion series followed in Sonarr'),
  sonder_removed: event('sonder', 'Completion title removed'),
  sonder_profile_changed: event('sonder', 'Completion title profile changed'),
  sonder_tags_changed: event('sonder', 'Completion title tags changed'),
} as const;

export type AuditEvent = keyof typeof AUDIT_EVENTS;

export const eventsOf = (category: AuditCategory): string[] => Object.entries(AUDIT_EVENTS).flatMap(([name, e]) => (e.category === category ? [name] : []));