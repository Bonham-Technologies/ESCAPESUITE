/** Types for serve-dist.mjs, as far as a spec uses it (ESCSUITE-641); see that file for the full explanation. */

import type { Server } from 'node:http'

/** A fresh server for the built folder `base`, sending the hosted headers; not yet listening. */
export function createServer(base?: string): Server
