/** Types for serve-dist.mjs, as far as a spec uses it (ESCSUITE-641); see that file for the full explanation. */

import type { Server } from 'node:http'

/** A fresh server for the built folder `base`, sending the hosted headers; not yet listening. HTTPS with `tls` (ESCSUITE-654). */
export function createServer(base?: string, tls?: { key: string | Buffer; cert: string | Buffer } | null): Server
