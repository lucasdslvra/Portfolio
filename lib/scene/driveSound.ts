import type { Gearbox } from '../telemetry';
import { clamp } from './math';

/**
 * Son de la conduite. Le moteur vient de l'enregistrement de mon tour (public/3d/moteur.mp3) : des boucles
 * ramenées à un régime constant, gaz ouverts puis gaz coupés, mélangées et accélérées selon le régime.
 */
const LOOPS = [
  { throttle: true, rpm: 6500, start: 0.08, duration: 0.75692 },
  { throttle: true, rpm: 7150, start: 0.9969, duration: 1.17483 },
  { throttle: true, rpm: 7850, start: 2.3317, duration: 1.22294 },
  { throttle: true, rpm: 8500, start: 3.7147, duration: 1.12942 },
  { throttle: true, rpm: 8950, start: 5.0041, duration: 1.07262 },
  { throttle: false, rpm: 4550, start: 6.2367, duration: 1.10769 },
  { throttle: false, rpm: 6000, start: 7.5044, duration: 1.6 },
  { throttle: false, rpm: 6750, start: 9.2644, duration: 1.42223 },
  { throttle: false, rpm: 8250, start: 10.8466, duration: 1.16365 },
];

const VOLUME = 0.6;
const IDLE_RPM = 1900;
/** Régime gaz ouverts à l'arrêt. */
const REV_RPM = 7200;
/** Au départ, l'embrayage patine : le régime part d'ici et monte avec la vitesse jusqu'à ce qu'elle suffise. */
const LAUNCH_RPM = 3900;
const LAUNCH_GRIP = 0.4;
/** Sifflement de la transmission (Hz par km/h), relevé sur l'enregistrement. */
const WHINE = 4.9;

export type DriveNoise = {
  /** km/h */
  speed: number;
  gear: number;
  throttle: number;
  /** La voiture est retenue par les feux : le moteur tourne à vide. */
  held: boolean;
  /** Pneus au-delà de l'adhérence (0 à 1). */
  slip: number;
  /** Vibreurs, herbe, graviers (0 à 1). */
  rough: number;
  /** Choc contre un rail depuis l'image précédente (0 à 1). */
  hit: number;
};

export function createDriveSound(url: string, gearbox: Gearbox) {
  let context: AudioContext | null = null;
  let output: GainNode | null = null;
  let apply: ((state: DriveNoise, rpm: number, load: number) => void) | null = null;
  let running = false;
  let muted = false;
  let rpm = IDLE_RPM;
  let load = 0;
  let gear = 1;
  /** Temps restant du coup de gaz donné en rétrogradant (s). */
  let blip = 0;

  const build = async (ctx: AudioContext, out: GainNode) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} : ${response.status}`);
    const sheet = await ctx.decodeAudioData(await response.arrayBuffer());
    const gain = (value = 0, to: AudioNode = out) => {
      const node = new GainNode(ctx, { gain: value });
      node.connect(to);
      return node;
    };
    const begin = ctx.currentTime + 0.05;
    const engine = LOOPS.map((loop) => {
      const source = new AudioBufferSourceNode(ctx, {
        buffer: sheet,
        loop: true,
        loopStart: loop.start,
        loopEnd: loop.start + loop.duration,
      });
      const level = gain();
      source.connect(level);
      source.start(begin, loop.start);
      const family = LOOPS.filter((other) => other.throttle === loop.throttle);
      const i = family.indexOf(loop);
      return { ...loop, source, level, below: family[i - 1]?.rpm, above: family[i + 1]?.rpm };
    });

    const whine = [1, 2].map((order) => {
      const source = new OscillatorNode(ctx, { frequency: 0 });
      const level = gain();
      source.connect(level);
      source.start();
      return { order, source, level };
    });

    const hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const samples = hiss.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    /** Souffle filtré : continu, ou bref si `length` est donné. */
    const noise = (type: BiquadFilterType, frequency: number, Q: number, length?: number) => {
      const source = new AudioBufferSourceNode(ctx, { buffer: hiss, loop: true });
      const level = gain();
      source.connect(new BiquadFilterNode(ctx, { type, frequency, Q })).connect(level);
      source.start(0, Math.random());
      if (length) source.stop(ctx.currentTime + length);
      return level;
    };
    const burst = (type: BiquadFilterType, frequency: number, volume: number, length: number) => {
      const { gain: level } = noise(type, frequency, 0.8, length);
      level.setValueAtTime(volume, ctx.currentTime);
      level.exponentialRampToValueAtTime(0.001, ctx.currentTime + length);
    };
    const ground = noise('lowpass', 620, 0.5);
    const tyres = noise('bandpass', 980, 9);
    let last = 1;

    apply = (state, turns, open) => {
      const now = ctx.currentTime;
      const glide = (param: AudioParam, value: number, time = 0.02) => param.setTargetAtTime(value, now, time);
      for (const { source, level, below, above, throttle, rpm: own } of engine) {
        // Fondu à puissance constante entre deux régimes voisins, et entre gaz ouverts et coupés.
        const rising = below ? clamp((turns - below) / (own - below)) : 1;
        const falling = above ? clamp((above - turns) / (above - own)) : 1;
        const side = throttle ? open : 1 - open;
        glide(level.gain, Math.sin((Math.min(rising, falling) * Math.PI) / 2) * Math.sin((side * Math.PI) / 2));
        glide(source.playbackRate, turns / own, 0.012);
      }
      for (const { order, source, level } of whine) {
        glide(source.frequency, state.speed * WHINE * order);
        glide(level.gain, 0.012 * clamp(state.speed / 180) * (0.4 + 0.6 * open));
      }
      glide(ground.gain, state.rough * 0.9, 0.04);
      glide(tyres.gain, state.slip * clamp(state.speed / 60) * 0.5, 0.06);
      // Un rapport qui passe s'entend surtout dans le grave : 7 dB de plus pendant un dixième de seconde.
      if (state.gear !== last) burst('lowpass', 130, 0.9, 0.14);
      if (state.hit > 0.05) burst('lowpass', 240, 0.4 + state.hit, 0.3);
      last = state.gear;
    };
  };

  /** À appeler depuis un geste du visiteur : le navigateur refuse sinon de jouer un son. */
  const start = () => {
    running = true;
    rpm = IDLE_RPM;
    load = blip = 0;
    gear = 1;
    if (context && output) {
      output.gain.setTargetAtTime(muted ? 0 : VOLUME, context.currentTime, 0.05);
      void context.resume();
      return;
    }
    if (typeof AudioContext === 'undefined') return;
    context = new AudioContext();
    // Un compresseur évite la saturation quand un choc s'ajoute au moteur.
    const limiter = new DynamicsCompressorNode(context, { threshold: -8, ratio: 8, attack: 0.003, release: 0.15 });
    output = new GainNode(context, { gain: muted ? 0 : VOLUME });
    output.connect(limiter).connect(context.destination);
    build(context, output).catch((error) => {
      console.warn('[conduite] son non chargé', error);
    });
  };

  return {
    start,
    stop() {
      running = false;
      void context?.suspend();
    },
    /** Onglet masqué : le son reprend à la prochaine image. */
    sleep: () => void context?.suspend(),
    mute(on: boolean) {
      muted = on;
      if (context) output?.gain.setTargetAtTime(on ? 0 : VOLUME, context.currentTime, 0.03);
    },
    update(state: DriveNoise, dt: number) {
      if (!running) return;
      if (context?.state === 'suspended') void context.resume();
      if (state.gear !== gear) {
        // En montant, la boîte passe gaz ouverts : seul le régime tombe.
        if (state.gear > 0 && state.gear < gear) blip = 0.09;
        gear = state.gear;
      }
      blip -= dt;
      const wanted = blip > 0 ? 0.7 : state.throttle;
      load += (wanted - load) * (1 - Math.exp(-dt * 22));

      const geared = state.speed * (gearbox.ratio.get(Math.max(state.gear, 1)) ?? 0);
      const free = state.held ? REV_RPM : LAUNCH_RPM + geared * LAUNCH_GRIP;
      const floor = state.gear <= 1 && state.throttle ? free : IDLE_RPM;
      const target = Math.min(Math.max(geared, floor), gearbox.maxRpm);
      rpm += (target - rpm) * (1 - Math.exp(-dt * (state.held ? 6 : 24)));
      apply?.(state, rpm, load);
    },
  };
}

export type DriveSound = ReturnType<typeof createDriveSound>;
