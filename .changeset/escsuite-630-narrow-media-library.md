---
"@escapesuite/artist": patch
---

In a narrow ESCAPEARTIST window (900 pixels wide or less, such as half of a laptop screen or a phone), the media library could not be opened: its button did nothing, so you could only add media by dragging files in, and "Try a sample project" never showed. The media library now starts closed at those widths, and its button opens it over the preview, like the inspector on the other side, with the upload area, your media and "Try a sample project" ready to use. The same button closes it again, and screen readers are told whether it is open. Wider windows are unchanged.
