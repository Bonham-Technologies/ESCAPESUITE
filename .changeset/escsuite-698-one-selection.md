---
"@escapesuite/artist": patch
---

When you take a clip out of a multiple selection with Ctrl+click (Cmd+click on a Mac), the properties panel, Duplicate and Delete now all act on the clip that is still selected. Before, the panel and Duplicate could use one clip while Delete removed another. Duplicating a clip or adding a text or shape now also leaves only the new item selected, and splitting a clip outside the selection leaves only its first half selected.
