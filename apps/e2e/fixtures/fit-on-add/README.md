# Fit-on-add fixture

Used by `tests/regressions/ESCSUITE-540.spec.ts` and `ESCSUITE-601.spec.ts`.

| File | What it is | Made with |
|------|------------|-----------|
| `corners-2560x1440.webm` | 2 s, 30 fps, 2560x1440 VP8, no audio. Mid grey, with a 256x256 flat square in each corner: red top left, green top right, blue bottom left, white bottom right. Added to a 1920x1080 project at native pixels, the canvas shows only the grey middle (the squares are outside the centre 1920x1080); fitted, the four squares sit in the canvas's four corners. | `ffmpeg -f lavfi -i "color=c=0x808080:s=2560x1440:r=30:d=2" -vf "drawbox=x=0:y=0:w=256:h=256:color=0xFF0000:t=fill,drawbox=x=2304:y=0:w=256:h=256:color=0x00FF00:t=fill,drawbox=x=0:y=1184:w=256:h=256:color=0x0000FF:t=fill,drawbox=x=2304:y=1184:w=256:h=256:color=0xFFFFFF:t=fill,format=yuv420p" -c:v libvpx -b:v 200k -g 60 -an corners-2560x1440.webm` (ffmpeg 6.1.1) |

The small-clip case reuses `../zoom-region/quadrants.webm` (640x360, four flat quadrants).

`grey-640x360.webm` (used by `tests/regressions/ESCSUITE-601.spec.ts`): 2 s, 30 fps, 640x360 VP8, no audio, flat mid grey. A narrow screen take, so a webcam's rounded corner shows grey where the mask cuts it away. Made with `ffmpeg -f lavfi -i "color=c=0x808080:s=640x360:r=30:d=2" -vf "format=yuv420p" -c:v libvpx -b:v 100k -g 60 -an grey-640x360.webm`.
