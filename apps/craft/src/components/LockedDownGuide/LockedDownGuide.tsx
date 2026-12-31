import { OFFLINE_DOCS_FILE, docsUrl, isStandaloneMode } from '@escapesuite/shared/config';

/** Names the section, so that a reader with no network can find it in the offline docs file. */
const LABEL = 'Guide: On a CIS-hardened browser';

/**
 * Points to the guide's section on browsers whose organisation turns recording
 * off (ESCSUITE-737): beside the blocked-share notice, and after the
 * blocked-devices line.
 *
 * Plain text in the offline file, which names the docs file instead. That
 * file's only links to another site are the ones in its help sheet: the Privacy
 * Policy, `docs/VERIFY.md` and `docs/THREAT-MODEL.md` say so.
 */
export function LockedDownGuide({ className }: { className?: string }) {
  if (isStandaloneMode()) {
    return <span className={className}>{`${LABEL} (in ${OFFLINE_DOCS_FILE})`}</span>;
  }
  return (
    <a className={className} href={`${docsUrl('offline')}#on-a-cis-hardened-browser`} target="_blank" rel="noopener noreferrer">
      {LABEL}
    </a>
  );
}
