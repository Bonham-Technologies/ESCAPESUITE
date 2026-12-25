/**
 * The frame drawn over the picture: the selected clip's box and handles, and
 * crop mode's edge. The preview's canvas only; nothing an export draws may read
 * it, and `chromeColor.test.ts` holds that.
 *
 * `--accent-on-picture` (`styles/index.css`) written out, because a canvas can't
 * read a custom property and a computed style on every redraw costs a style
 * pass. It is the same in both themes, so there is nothing to re-read; the same
 * test ties it to the token.
 */
export const CHROME_COLOR = '#0f6b70';
