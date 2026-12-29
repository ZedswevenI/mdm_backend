import constants from '../helpers/constants.js';

/**
 * Puts a policy's commands in an order that works on the tablet:
 * - Kiosk off comes first, because it switches other protections off.
 * - The app list comes last, followed by DISABLE_RECENT_APPS: only then does the tablet
 *   refresh which apps may open.
 */
const policyCommands = (commands) => {
  const list = commands.map(({ type, payload }) => ({ type, payload: payload || {} })).filter((c) => !constants.NOT_SENT.includes(c.type));
  const has = (type) => list.some((c) => c.type === type);
  const kiosk = has('ENABLE_MDM_LAUNCHER');
  const last = ['DISABLE_MDM_LAUNCHER', 'SET_APP_ALLOWLIST', ...(kiosk ? ['ENABLE_RECENT_APPS', 'DISABLE_RECENT_APPS'] : [])];
  const allowlist = list.filter((c) => c.type === 'SET_APP_ALLOWLIST').at(-1);
  // Older policies list package names only, which the tablet would read as "no apps"
  const apps = allowlist?.payload.apps ?? (allowlist?.payload.packages ?? []).map((packageName) => ({ packageName, appUrl: '' }));
  return [
    ...list.filter((c) => c.type === 'DISABLE_MDM_LAUNCHER'),
    ...list.filter((c) => !last.includes(c.type)),
    ...(allowlist || kiosk ? [{ type: 'SET_APP_ALLOWLIST', payload: { apps } }] : []),
    ...(kiosk ? [{ type: 'DISABLE_RECENT_APPS', payload: {} }] : [])
  ];
};

export default policyCommands;
