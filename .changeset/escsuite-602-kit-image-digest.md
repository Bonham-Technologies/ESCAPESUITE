---
"@escapesuite/headless-artist": patch
---

The headless render kit's Dockerfile now pins its Playwright base image by digest as well as by version, so rebuilding the image always starts from the same base image, even if the version's tag is later pointed somewhere else. Building the kit fails if the Dockerfile's base image is not pinned this way.
