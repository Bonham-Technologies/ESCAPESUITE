// The page's own record of its network requests (ESCSUITE-529).
export {
  blockedSummary,
  createNetworkLog,
  networkUrl,
  requestSummary,
  siteLine,
} from './networkLog';
export type { NetworkLog, NetworkReport, SiteBlocked, SiteRequests } from './networkLog';
export {
  getNetworkReport,
  resetNetworkWatch,
  startNetworkWatch,
  subscribeNetworkReport,
} from './networkWatch';
export type { NetworkWatchHost } from './networkWatch';
