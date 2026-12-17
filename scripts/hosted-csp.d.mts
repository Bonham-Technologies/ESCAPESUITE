/** Types for hosted-csp.mjs (ESCSUITE-543); see that file for the full explanation. */

export interface HostedCspScope {
  name: 'craft' | 'artist' | 'hub'
  src: string
  owns(file: string): boolean
}

export interface HostedCspPolicy {
  name: HostedCspScope['name']
  src: string
  files: string[]
  hashes: string[]
  policy: string
}

export interface HostedCspRoute {
  src: string
  headers: { 'Content-Security-Policy': string }
  continue: true
}

export const HOSTED_CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>>
export const HOSTED_CSP_EXTRA: Readonly<Partial<Record<HostedCspScope['name'], Readonly<Record<string, readonly string[]>>>>>
export const HOSTED_CSP_SCOPES: readonly HostedCspScope[]
export function inlineScriptHashes(html: string): string[]
export function hostedCsp(scriptHashes: readonly string[], extra?: Readonly<Record<string, readonly string[]>>): string
export function htmlFiles(distDir: string): string[]
export function scopeForPath(requestPath: string, scopes?: readonly HostedCspScope[]): HostedCspScope | undefined
export function hostedCspPolicies(
  distDir: string,
  options?: { read?: (path: string) => string; requireEveryScope?: boolean }
): HostedCspPolicy[]
export function hostedCspRoutes(policies: readonly HostedCspPolicy[]): HostedCspRoute[]
export function removeBuildOutput(outputDir: string): void
export function writeBuildOutput(distDir: string, outputDir: string): HostedCspPolicy[]
export function buildOutputProblems(outputDir: string): string[]
