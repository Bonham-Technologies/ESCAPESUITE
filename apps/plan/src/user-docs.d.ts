/** The user docs, rendered at build time by `src/lib/userDocs.ts` (ESCSUITE-558). */
declare module 'virtual:user-docs' {
  const docs: readonly import('./lib/userDocs').UserDoc[]
  export default docs
}
