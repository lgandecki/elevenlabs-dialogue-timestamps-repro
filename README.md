# ElevenLabs Text to Dialogue: timestamps omit inter-line pauses

Minimal reproduction of a timing bug in `POST /v1/text-to-dialogue/with-timestamps`
(`eleven_v3`, SDK `@elevenlabs/elevenlabs-js` 2.54.0, observed 2026-07-02).

## Summary

The returned `voice_segments` (and character `alignment`) describe a timeline in
which dialogue lines are packed **back-to-back** — each line's claimed start is
exactly the previous line's claimed end. The rendered audio, however, contains
natural turn-taking pauses (~0.6–1.1s) between lines. Those pauses are absent
from the timeline, so **every claimed line onset after the first is earlier than
the actual voice in the audio**.

## Result (from the committed artifacts)

Generated with the 4-line dialogue in [repro.ts](repro.ts). Audio:
[artifacts/output.mp3](artifacts/output.mp3), raw timing payload:
[artifacts/response.json](artifacts/response.json).

```
line | API claimed start-end | actual voice onset | onset error
0    | 0.00 - 1.68           | 0.00               |  0.00s
1    | 1.68 - 6.72           | 2.82               | +1.14s
2    | 6.72 - 13.68          | 7.65               | +0.93s
3    | 13.68 - 18.24         | 14.59              | +0.91s
```

"Actual voice onset" is measured from the mp3 with
`ffmpeg -af silencedetect=noise=-35dB:d=0.3`: e.g. the audio is silent from
1.70s to 2.82s, yet the API places line 1's onset at 1.68s — inside that
silence.

The smoking gun is the **contiguity** of the claimed segments (1.68 / 6.72 /
13.68): the timeline contains zero inter-line silence while the audio
measurably does. This looks like the audio concatenation step inserting gaps
after the alignment has already been computed.

## Reproduce

```bash
cp .env.example .env   # add your ELEVENLABS_API_KEY
bun install
bun repro.ts           # requires ffmpeg on PATH
```

Any voices reproduce it; the script accepts two voice IDs as arguments.

## Scale of the issue

This is not a one-off: across a real workload (a full play act voiced as 20
dialogue requests, 189 lines total), 16 of 20 requests showed onset errors
above 0.5s, worst +1.41s.

## Expected behavior

`voice_segments[].start_time_seconds` / `end_time_seconds` and the character
alignment should reflect positions in the returned audio file, including any
silence the renderer inserts between lines.

## Impact

Any audio–text sync built on these timestamps (line highlighting, per-line
playback, karaoke-style alignment) is visibly off by around a second. Line-level
timing can be recovered client-side with silence detection, but character-level
alignment inside lines cannot be fully reconstructed.
