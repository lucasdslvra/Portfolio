// Assemble le tour complet (hot lap de l'accueil) à partir des clips des dix virages,
// déjà encodés dans public/clips/ (npm run clips:encode puis npm run telemetry:split) :
//   tour.mp4 / tour.webm : les clips mis bout à bout, sans réencodage (ffmpeg, concat),
//                          avec le son des vidéos d'origine (clips-source/, les clips publiés sont muets) ;
//   tour.jpg             : poster (première image) ;
//   tour.json            : la télémétrie des clips, recalée sur le temps de la vidéo du tour.
//
// Usage : npm run lap:build
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CORNERS } from '../lib/circuit.ts';
import { validateTelemetry, type Telemetry, type TelemetrySample } from '../lib/telemetry.ts';

const DIR = join('public', 'clips');
const SOURCES = 'clips-source';
const OUT = 'tour';

const names = CORNERS.map((c) => `${c.turn.split('-')[0].padStart(2, '0')}-${c.id}`);
const missing = names
  .flatMap((n) => [...['mp4', 'webm', 'json'].map((ext) => join(DIR, `${n}.${ext}`)), join(SOURCES, `${n}.mp4`)])
  .filter((f) => !existsSync(f));
if (missing.length) {
  console.error(`Fichiers manquants : ${missing.join(', ')}`);
  process.exit(1);
}

/** Durée exacte d'un clip : nombre d'images / cadence (les mp4 et webm ont les mêmes images). */
function duration(file: string): number {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_packets',
    '-show_entries', 'stream=nb_read_packets,r_frame_rate', '-of', 'csv=p=0', file,
  ]).toString().trim();
  const [rate, frames] = out.split(',');
  const [num, den] = rate.split('/').map(Number);
  return Number(frames) / (num / (den || 1));
}

// 1. Vidéos : concaténation sans réencodage (même codec et mêmes réglages pour tous les clips).
//    Son : chaque piste est étirée à la durée exacte de son clip (moins de 0,7 %, inaudible) pour rester
//    calée sur l'image, sans blanc entre deux clips.
//    L'enregistreur a capté le son en retard sur l'image (mesuré aux passages de rapport affichés au
//    tableau de bord) : on l'avance d'autant.
//    L'enregistrement est très bas (crêtes à −25 dB) : on le remonte de 22 dB.
const SOUND_LAG = 0.09;
let total = 0;
const tracks = names.map((n, i) => {
  const target = duration(join(DIR, `${n}.mp4`));
  total += target;
  const [rate, length] = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate,duration', '-of', 'csv=p=0', join(SOURCES, `${n}.mp4`),
  ]).toString().trim().split(',').map(Number);
  const stretched = Math.round((rate * length) / target);
  return `[${i + 1}:a]asetpts=PTS-STARTPTS,asetrate=${stretched},aresample=48000,apad,atrim=0:${target.toFixed(5)}[a${i}]`;
});
const mix = `${tracks.join(';')};${names.map((_, i) => `[a${i}]`).join('')}concat=n=${names.length}:v=0:a=1,` +
  `atrim=start=${SOUND_LAG},asetpts=PTS-STARTPTS,volume=22dB,apad,atrim=0:${total.toFixed(5)}[son]`;
const sources = names.flatMap((n) => ['-i', join(SOURCES, `${n}.mp4`)]);
const codecs = {
  mp4: ['-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'],
  webm: ['-c:a', 'libopus', '-b:a', '96k'],
};
const tmp = mkdtempSync(join(tmpdir(), 'lap-'));
try {
  for (const ext of ['mp4', 'webm'] as const) {
    const list = join(tmp, `${ext}.txt`);
    writeFileSync(list, names.map((n) => `file '${resolve(DIR, `${n}.${ext}`)}'`).join('\n'));
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, ...sources,
      '-filter_complex', mix, '-map', '0:v', '-map', '[son]', '-c:v', 'copy', ...codecs[ext], join(DIR, `${OUT}.${ext}`),
    ]);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(DIR, `${OUT}.mp4`), '-frames:v', '1', '-q:v', '4', join(DIR, `${OUT}.jpg`)]);

// 2. Télémétrie : chaque clip décalé du temps cumulé des clips précédents.
type ClipFile = Telemetry & { source?: Record<string, unknown> };
const samples: TelemetrySample[] = [];
let offset = 0;
let first: ClipFile | null = null;
for (const name of names) {
  const clip = JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as ClipFile;
  first ??= clip;
  for (const s of clip.samples) {
    const t = Number((s.t + offset).toFixed(3));
    if (samples.length && t <= samples[samples.length - 1].t) continue;
    const { progress: _progress, ...rest } = s;
    samples.push({ ...rest, t });
  }
  offset += duration(join(DIR, `${name}.mp4`));
}

const telemetry: Telemetry = {
  rate: Math.max(1, Math.round((samples.length - 1) / (samples[samples.length - 1].t - samples[0].t))),
  samples,
};
if (first?.trackLength) telemetry.trackLength = first.trackLength;
if (first?.maxRpm) telemetry.maxRpm = first.maxRpm;
if (first?.lapTime) telemetry.lapTime = first.lapTime;

const result = validateTelemetry(telemetry);
if (!result.ok) {
  console.error(`✗ ${OUT}.json :`, result.errors.slice(0, 5).join(' ; '));
  process.exit(1);
}
const { clip: _clip, ...source } = first?.source ?? {};
writeFileSync(join(DIR, `${OUT}.json`), `${JSON.stringify({ source, ...telemetry })}\n`);

for (const ext of ['mp4', 'webm', 'jpg', 'json']) {
  const file = join(DIR, `${OUT}.${ext}`);
  const size = Number(execFileSync('stat', ['-c', '%s', file]).toString());
  console.log(`✓ ${file} : ${(size / 1048576).toFixed(2)} Mo`);
}
console.log(`Durée de la vidéo : ${offset.toFixed(3)} s · ${samples.length} échantillons de télémétrie`);
