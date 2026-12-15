#!/usr/bin/env bash
# Regenerates busy-zoom.webm, the file-size fixture (ESCSUITE-609). Run from this directory:
#   bash make-fixture.sh
# Needs ffmpeg with libvpx-vp9 and libopus.
#
# Why this content: the dialog's size estimate for a Quality preset is the preset's bitrate over
# the length, and an encoder spends that bitrate only on footage busy enough to need it. Simple
# footage (testsrc2, the A/V fixture) comes in well under it, so an estimate "within 15%" holds
# only on footage that saturates the bitrate, which is what this is: a steady zoom and pan into
# one detailed Mandelbrot frame, so every frame is new detail at a sub-pixel offset the encoder
# cannot predict cheaply. It is not noise: pure white noise makes the browsers' encoders
# overshoot their rate by 1.4–3× even in constant-bitrate mode, which no footage people export
# does. The sound is as dense: pink noise under a loud 330 Hz tone, stereo, for its whole length,
# so Opus and AAC spend their nominal rate too (a tone with silence in it lands well under).
#
# Measured against the real export, 5 s at 1280×720 (2026-12-15): "Low" came in at 0.98–1.07×
# its estimate in Chromium and Firefox, MP4 and WebM alike, and a 1.5 MB target at 1.03–1.04×
# its plan, under 1.5 MB.
set -euo pipefail

AUDIO="anoisesrc=color=pink:amplitude=0.3:sample_rate=48000:duration=5,pan=stereo|c0=c0|c1=c0[n];"
AUDIO+="sine=f=330:sample_rate=48000:duration=5,volume=3,pan=stereo|c0=c0|c1=c0[s];"
AUDIO+="[n][s]amix=inputs=2:normalize=0[out0]"
# One 1920×1080 Mandelbrot frame held for 150 frames, then zoomed 0.6% and panned 3 px a frame
# into an 854×480 window at 30 fps.
VIDEO="mandelbrot=size=1920x1080:rate=1,trim=end_frame=1,loop=loop=149:size=1:start=0,setpts=N/30/TB,"
VIDEO+="zoompan=z='1+0.006*on':x='iw/2-(iw/zoom/2)+on*3':y='ih/2-(ih/zoom/2)+on':d=1:s=854x480:fps=30"

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "$VIDEO" -f lavfi -i "$AUDIO" -map 0:v -map 1:a -t 5 \
  -c:v libvpx-vp9 -b:v 900k -g 150 -deadline good -cpu-used 2 -row-mt 1 \
  -c:a libopus -b:a 64k \
  busy-zoom.webm
