# The docs video fixture (ESCSUITE-641)

`tests/production/docs-video.spec.ts` builds one /docs page with a how-to video
from these files, through the hub's own renderer, and never from
`docs/user/videos.json`:

- `videos.json`: the fixture manifest, one video on `docs/user/faq.md`, a page the site
  gives no video;
- `poster.png`: a plain 160x90 frame, made with
  `ffmpeg -f lavfi -i "color=c=0x336699:size=160x90:duration=1" -frames:v 1 poster.png`;
- `captions.vtt`: two cues matching `../av/tone-gap.webm`, which the spec serves
  as the video (its `bytes` in `videos.json` is that file's size).
