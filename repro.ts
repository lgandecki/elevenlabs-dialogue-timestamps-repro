// Repro: eleven_v3 Text to Dialogue with-timestamps returns a timeline that
// omits the pauses the audio renderer inserts between dialogue lines, so
// claimed line onsets are systematically earlier than the actual audio.
//
// What it does:
//   1. Generates a 4-line, 2-voice dialogue via textToDialogue.convertWithTimestamps
//   2. Saves artifacts/output.mp3 and artifacts/response.json (timing payload)
//   3. Measures actual voice onsets with ffmpeg silencedetect
//   4. Prints API-claimed line ranges next to measured onsets
//
// Requirements: bun, ffmpeg on PATH, ELEVENLABS_API_KEY in .env
// Run: bun install && bun repro.ts [voiceIdA] [voiceIdB]
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import "dotenv/config";

const VOICE_A = process.argv[2] ?? "C1Jbh3J5Tp1r1TyKaVSY";
const VOICE_B = process.argv[3] ?? "GN4wbsbejSnGSa1AzjH5";

const LINES = [
  { voiceId: VOICE_A, text: "[curious] Why do you always wear black?" },
  { voiceId: VOICE_B, text: "[sighs] I am in mourning for my life. [sad] I am unhappy." },
  { voiceId: VOICE_A, text: "[thoughtful] Why? I do not understand it… You are healthy, and your father is not rich, but he is well off." },
  { voiceId: VOICE_B, text: "[dismissive] It is not a question of money. Even a poor man may be happy." },
];

const elevenlabs = new ElevenLabsClient();
const res = await elevenlabs.textToDialogue.convertWithTimestamps({
  modelId: "eleven_v3",
  outputFormat: "mp3_44100_128",
  inputs: LINES,
});

const dir = `${import.meta.dir}/artifacts`;
await Bun.write(`${dir}/output.mp3`, Buffer.from(res.audioBase64, "base64"));
await Bun.write(
  `${dir}/response.json`,
  JSON.stringify({ request: { modelId: "eleven_v3", inputs: LINES }, voiceSegments: res.voiceSegments, alignment: res.alignment }, null, 2),
);

// claimed range per line, merged from the API's own voiceSegments
const claimed = new Map<number, { start: number; end: number }>();
for (const seg of res.voiceSegments) {
  const r = claimed.get(seg.dialogueInputIndex);
  claimed.set(seg.dialogueInputIndex, {
    start: Math.min(r?.start ?? seg.startTimeSeconds, seg.startTimeSeconds),
    end: Math.max(r?.end ?? seg.endTimeSeconds, seg.endTimeSeconds),
  });
}

// measured silences in the actual audio
const proc = Bun.spawn(["ffmpeg", "-i", `${dir}/output.mp3`, "-af", "silencedetect=noise=-35dB:d=0.3", "-f", "null", "-"], {
  stderr: "pipe",
  stdout: "ignore",
});
const err = await new Response(proc.stderr).text();
const silences: [number, number][] = [];
let sStart: number | null = null;
for (const line of err.split("\n")) {
  const s = line.match(/silence_start: ([\d.]+)/);
  const e = line.match(/silence_end: ([\d.]+)/);
  if (s) sStart = Number(s[1]);
  if (e && sStart !== null) {
    silences.push([sStart, Number(e[1])]);
    sStart = null;
  }
}

console.log(`\nmeasured silences (ffmpeg silencedetect, -35dB / 0.3s):`);
for (const [a, b] of silences) console.log(`  ${a.toFixed(2)} - ${b.toFixed(2)}  (${(b - a).toFixed(2)}s)`);

console.log(`\nline | API claimed start-end | actual voice onset | onset error`);
for (let i = 0; i < LINES.length; i++) {
  const c = claimed.get(i);
  if (!c) {
    console.log(`${i}    | MISSING FROM voiceSegments`);
    continue;
  }
  const covering = silences.find(([a, b]) => a <= c.start + 0.2 && c.start < b);
  const actual = covering ? covering[1] : c.start;
  const delta = actual - c.start;
  console.log(
    `${i}    | ${c.start.toFixed(2)} - ${c.end.toFixed(2)}${" ".repeat(Math.max(1, 14 - `${c.start.toFixed(2)} - ${c.end.toFixed(2)}`.length))}| ${actual.toFixed(2)}${" ".repeat(Math.max(1, 19 - actual.toFixed(2).length))}| ${delta > 0.05 ? "+" : ""}${delta.toFixed(2)}s ${delta > 0.5 ? " <-- DRIFT" : ""}`,
  );
}
