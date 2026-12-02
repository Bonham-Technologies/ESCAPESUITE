/**
 * Empty a media element so it stops reading its source (ESCSUITE-538).
 *
 * Revoking an object URL does not stop an element that still points at it: a
 * `<video>` left holding a revoked `blob:` URL keeps asking for it, and every
 * attempt is a `net::ERR_FILE_NOT_FOUND` in DevTools. One import used to make
 * 29 of them in the minute after it. An element left holding a source also
 * counts towards the handful after which Firefox stops loading new `<video>`s
 * at all (see `generateThumbnail`). So every path that revokes a media
 * element's URL calls this first.
 *
 * The error handler goes first: the platform answers an emptied source with an
 * `error` event, and a handler still attached would treat it as a failed load
 * (`frameSource.ts`'s `releaseSourceVideo`, ESCSUITE-55).
 */
export function unloadMediaElement(element: HTMLMediaElement): void {
  element.onerror = null;
  element.removeAttribute('src');
  element.load();
}
