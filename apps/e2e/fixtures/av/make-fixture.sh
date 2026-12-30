#!/usr/bin/env bash
# Regenerates the A/V fixtures (ESCSUITE-348). Run from this directory:
#   bash make-fixture.sh
# Needs ffmpeg with libvpx-vp9, libopus, libx264 and the native AAC encoder.
set -euo pipefail

# 5 s of audio: a 440 Hz tone at 0.8 of full scale 0–2 s, digital silence
# 2–3 s, the tone again 3–5 s. (ffmpeg's `sine` source is fixed at 1/8 of full
# scale, too quiet to tell from silence on a 50 px waveform, hence aevalsrc.)
AUDIO="aevalsrc='if(between(t,2,3),0,0.8*sin(2*PI*440*t))':s=48000:d=5"
# 5 s of 640×360 testsrc2 at 30 fps: every frame differs, so a frozen preview
# shows, and it fills a third of a 1080p project's preview width.
VIDEO="testsrc2=size=640x360:rate=30:duration=5"

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "$VIDEO" -f lavfi -i "$AUDIO" \
  -c:v libvpx-vp9 -b:v 200k -g 15 -deadline good -row-mt 1 \
  -c:a libopus -b:a 48k -ac 1 \
  -shortest tone-gap.webm

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "$VIDEO" -f lavfi -i "$AUDIO" \
  -c:v libx264 -pix_fmt yuv420p -profile:v baseline -b:v 200k -g 15 \
  -c:a aac -b:a 64k -ac 1 -movflags +faststart \
  -shortest tone-gap.mp4

# undecodable-opus.webm (ESCSUITE-365) is made by make-undecodable.mjs.

# ESCSUITE-695. Chromium can play the sound but not the MPEG-4 Part 2 picture.
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i 'color=c=blue:size=64x64:rate=10:duration=1' \
  -f lavfi -i 'sine=frequency=440:duration=1' \
  -c:v mpeg4 -c:a libopus -b:a 16k -movflags +faststart unsupported-picture.mp4

# Microphone-only takes can be labelled video/webm by older CRAFT versions.
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i 'sine=frequency=440:duration=1' -c:a libopus -b:a 24k narration.webm

# ESCSUITE-695. Audio frame scanning alone mistakes this movie for MP2.
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i 'color=c=blue:size=64x64:rate=25:duration=1' \
  -f lavfi -i 'sine=frequency=440:sample_rate=44100:duration=1' \
  -c:v mpeg1video -c:a mp2 -b:a 64k -shortest program.mpg

# The same for the other label (ESCSUITE-720): Theora, which today's browsers no
# longer decode, with Vorbis sound. Chromium types every .ogg as audio/ogg.
ffmpeg -y -v error -f lavfi -i 'color=c=0x4080c0:size=64x36:rate=10:duration=1' \
  -f lavfi -i 'sine=frequency=440:duration=1' \
  -c:v libtheora -q:v 2 -c:a libvorbis -b:a 32k unsupported-picture.ogg
