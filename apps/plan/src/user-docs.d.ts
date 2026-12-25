/** The user docs, rendered at build time by `src/lib/userDocs.ts` (ESCSUITE-558), each in a chunk of its own. */
declare module 'virtual:user-docs' {
  const docs: readonly import('./lib/userDocs').UserDocEntry[]
  export default docs
}
