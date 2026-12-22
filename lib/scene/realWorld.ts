import * as THREE from 'three';
import { HALF_WIDTH, KERB_WIDTH, trackEdges } from './edges';
import { clamp, mix, seeded, smoothstep, type Pt } from './math';
import {
  blockGeometry,
  canvasTexture,
  geometryFrom,
  gridIndex,
  hasDarkSeats,
  mergeStatic,
  splitInTiles,
  seatTexture,
  standGeometry,
  tvFont,
} from './meshes';
import { M, N, type Track } from './track';
import type { Decor, Quality } from './types';

const GRASS_TILE = 14;
const LAMP_OFF = '#3a0d0e';
const LAMP_ON = '#ff3b2e';
/** Côté des dalles du décor (m), et nombre d'indices à partir duquel un maillage est découpé. */
const TILE = 260;
const TILE_FROM = 6000;

/** Panneaux 150 / 100 / 50 m : point de freinage (m de télémétrie) et côté de la piste. */
const BRAKING_BOARDS = [
  { distance: 1800, side: -1 },
  { distance: 2590, side: 1 },
  { distance: 3561, side: -1 },
  { distance: 4214, side: -1 },
];

const SKY_VERTEX = `
  varying vec3 direction;
  void main() {
    direction = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const SKY_FRAGMENT = `
  varying vec3 direction;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec3 v = normalize(direction);
    float y = max(v.y, 0.);
    vec3 color = mix(vec3(.894, .91, .902), vec3(.5, .64, .77), pow(y, .55));
    if (v.y > .015) {
      vec2 p = v.xz / (y + .16) * 1.7;
      float clouds = noise(p) * .55 + noise(p * 2.1) * .29 + noise(p * 4.3) * .16;
      color = mix(color, vec3(.97, .965, .95), smoothstep(.45, .75, clouds) * smoothstep(.02, .2, y) * .85);
    }
    gl_FragColor = vec4(color, 1.);
  }
`;

type Offset = number | ((k: number) => number);
type RibbonOptions = {
  cols?: number;
  /** Taille d'un motif de texture, en travers et en long (m). */
  tile?: Pt;
  /** Texture plaquée sur le sol plutôt que le long de la piste. */
  world?: number;
  shade?: (offset: number, u: number) => number;
  rise?: number;
  step?: number;
};

const standard = (options: THREE.MeshStandardMaterialParameters, envMapIntensity = 0.5) =>
  new THREE.MeshStandardMaterial({ roughness: 0.9, envMapIntensity, ...options });

/** Décale la profondeur d'une peinture au sol pour qu'elle ne scintille pas avec la piste. */
const painted = <T extends THREE.Material>(material: T, layer: number): T => {
  material.polygonOffset = true;
  material.polygonOffsetFactor = -layer;
  material.polygonOffsetUnits = -layer * 2;
  return material;
};

/** Découpe une ligne [x, z, x, z…] en points espacés d'environ `spacing` mètres. */
function resample(line: number[], spacing: number): Pt[] {
  const points: Pt[] = [];
  for (let i = 0; i < line.length - 2; i += 2) {
    const n = Math.max(1, Math.round(Math.hypot(line[i + 2] - line[i], line[i + 3] - line[i + 1]) / spacing));
    for (let j = 0; j < n; j++) points.push([mix(line[i], line[i + 2], j / n), mix(line[i + 1], line[i + 3], j / n)]);
  }
  points.push([line[line.length - 2], line[line.length - 1]]);
  return points;
}

/** Vecteur unitaire à droite de la ligne au point i. */
function sideways(points: Pt[], i: number): Pt {
  const a = points[Math.max(i - 1, 0)];
  const b = points[Math.min(i + 1, points.length - 1)];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
}

/**
 * Trajectoire : la voiture utilise toute la largeur, comme sur la piste. On cherche la ligne de
 * courbure minimale à ±4,6 m de l'axe, d'abord grossièrement puis finement.
 */
function racingLine({ path, at, dir }: Track): Float64Array {
  let line: Float64Array | null = null;
  const weights = [1, -4, 6, -4, 1];
  for (const [n, iterations] of [[160, 900], [600, 260]]) {
    const points: Pt[] = [];
    const normals: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const p = at(path, (i * N) / n);
      const t = dir(path, (i * N) / n);
      points.push([p[0] * M, p[1] * M]);
      normals.push([-t[1], t[0]]);
    }
    const offsets = new Float64Array(n);
    if (line) for (let i = 0; i < n; i++) offsets[i] = sampleLoop(line, (i * line.length) / n);
    for (let r = 0; r < iterations; r++) {
      for (let i = 0; i < n; i++) {
        let gradient = 0;
        for (let j = -2; j <= 2; j++) {
          const m = (i + j + n) % n;
          gradient +=
            weights[j + 2] *
            ((points[m][0] + normals[m][0] * offsets[m]) * normals[i][0] +
              (points[m][1] + normals[m][1] * offsets[m]) * normals[i][1]);
        }
        offsets[i] = clamp(offsets[i] - gradient * 0.12, -4.6, 4.6);
      }
    }
    line = offsets;
  }
  return line ?? new Float64Array(1);
}

function sampleLoop(values: ArrayLike<number>, x: number): number {
  const i = Math.floor(x);
  return mix(values[i % values.length], values[(i + 1) % values.length], x - i);
}

/**
 * Circuit à l'échelle 1, en mètres, pour les vues Poursuite et Hélico du hot lap. Tracé, altitudes,
 * tribunes, bâtiments, rails et passerelles viennent de relevés cartographiques (decor.json).
 */
export function buildRealWorld(renderer: THREE.WebGLRenderer, track: Track, decor: Decor, { lite, anisotropy }: Quality) {
  const { step, path, dir, at, trackHeight, groundHeight, index, uOf, bends, kerbs, grid } = track;
  const { freeWidth, beds, heightAt } = trackEdges(track, decor);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#e4e8e6', 350, 2300);
  const random = seeded(11);
  const texture = (w: number, h: number, draw: Parameters<typeof canvasTexture>[3], repeat = true) =>
    canvasTexture(w, h, anisotropy, draw, repeat);

  /** Décor immobile, fusionné par matière à la fin. */
  const fixed = new THREE.Group();
  scene.add(fixed);
  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  /* ——— Ciel et lumière de fin d'après-midi ——— */
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(3000, 24, 16),
    new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = 9; // dessiné en dernier : seulement là où rien ne le cache
  scene.add(sky);
  scene.environment = buildEnvironment(renderer, sky);

  const sun = new THREE.DirectionalLight('#fff3dc', 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(lite ? 1024 : 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  /* ——— Sol ——— */
  const speckle = (ctx: CanvasRenderingContext2D, size: number, count: number, color: (v: number) => string, from: number, to: number) => {
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = color(Math.floor(from + random() * (to - from)));
      ctx.fillRect(random() * size, random() * size, 1 + random() * 2.4, 1 + random() * 2.4);
    }
  };
  const grass = standard(
    {
      map: texture(512, 512, (ctx, w) => {
        ctx.fillStyle = '#72804a';
        ctx.fillRect(0, 0, w, w);
        speckle(ctx, w, 14000, (v) => `rgba(${v + 14},${v + 26},${v - 26},.38)`, 60, 150);
      }),
      vertexColors: true,
      roughness: 1,
    },
    0.35,
  );
  let ground: THREE.Mesh;
  {
    const n = grid.cols * grid.rows;
    const position = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const color = new Float32Array(n * 3);
    for (let j = 0, k = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.cols; i++, k++) {
        const x = grid.x + i * grid.step;
        const z = grid.z + j * grid.step;
        const tone = 0.84 + 0.2 * Math.sin(x * 1.7 + z * 0.8) * Math.sin(z * 1.3 - x * 0.6) + 0.06 * random();
        // Le terrain passe un peu sous la piste, qui a sa propre surface.
        const sink = 0.3 * (1 - smoothstep(12, 22, (grid.distances[k] / 20) * M));
        position.set([x * M, grid.heights[k] / 100 - sink, z * M], k * 3);
        uv.set([(x * M) / GRASS_TILE, (z * M) / GRASS_TILE], k * 2);
        color.set([tone * 1.02, tone, tone * 0.95], k * 3);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setIndex(new THREE.BufferAttribute(gridIndex(grid.cols, grid.rows), 1));
    geometry.computeVertexNormals();
    ground = add(scene, geometry, grass);
    ground.castShadow = false;

    const horizon = new THREE.Mesh(new THREE.RingGeometry(600, 2900, 40), standard({ color: '#74805a' }, 0.3));
    horizon.rotation.x = -Math.PI / 2;
    horizon.position.y = 1;
    scene.add(horizon);
  }

  /* ——— Rubans : d'un écart à l'autre de l'axe (positif à droite), posés sur la piste puis sur le terrain ——— */
  const curvature = path.map((_, i) => track.turn(i, 3) / M);
  const tangents = path.map((_, i) => dir(path, i));
  /** Courbure maximale autour de chaque point, à gauche puis à droite. */
  const tightest = [-1, 1].map((side) =>
    curvature.map((_, i) => {
      let max = 0;
      for (let j = -9; j <= 9; j++) max = Math.max(max, side * curvature[index(i + j)]);
      return max;
    }),
  );
  const spline = (i: number, k: number): Pt => {
    const [a, b, c, d] = [N - 1, 0, 1, 2].map((o) => path[(i + o) % N]);
    const axis = (j: 0 | 1) =>
      b[j] + 0.5 * k * (c[j] - a[j] + k * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + k * (3 * (b[j] - c[j]) + d[j] - a[j])));
    return [axis(0), axis(1)];
  };
  const pointAt = (u: number, wanted: number): [number, number, number] => {
    const i = Math.floor(index(u));
    const k = u - Math.floor(u);
    const p = k ? spline(i, k) : path[i];
    const a = tangents[i];
    const b = tangents[(i + 1) % N];
    const tx = mix(a[0], b[0], k);
    const tz = mix(a[1], b[1], k);
    const l = Math.hypot(tx, tz);
    // À l'intérieur d'un virage serré, un ruban plus large que le rayon se replierait sur lui-même.
    const tight = Math.abs(wanted) > 9.7 ? tightest[wanted > 0 ? 1 : 0][i] : 0;
    const offset = tight > 0 ? Math.sign(wanted) * Math.min(Math.abs(wanted), Math.max(0.86 / tight, 9.7)) : wanted;
    const x = p[0] * M - (tz / l) * offset;
    const z = p[1] * M + (tx / l) * offset;
    return [x, heightAt(u, offset, x, z), z];
  };
  /** Positions le long du tour, resserrées dans les épingles. */
  const slices = (from: number, to: number, stride: number) => {
    const out = [from];
    for (let u = from; u < to - 0.01; ) {
      const whole = Math.floor(u + 0.01);
      const i = index(whole);
      const hairpin = Math.max(tightest[0][i], tightest[1][i]) > 1 / 55;
      if (stride > 1) u += stride;
      else u = whole + (hairpin ? (Math.floor(((u + 0.01) % 1) * 3) + 1) / 3 : 1);
      u = Math.min(to, u);
      out.push(u);
    }
    return out;
  };
  const ribbon = (from: number, to: number, a: Offset, b: Offset, lift: number, material: THREE.MeshStandardMaterial, options: RibbonOptions = {}) => {
    const { cols = 1, tile = [6, 6], world, shade, rise = 0, step: stride = 1 } = options;
    const us = slices(from, to, stride);
    const position: number[] = [];
    const uv: number[] = [];
    const color: number[] | undefined = shade || material.vertexColors ? [] : undefined;
    const indices: number[] = [];
    const resolve = (offset: Offset, k: number) => (typeof offset === 'function' ? offset(k) : offset);
    const rightwards = resolve(b, 0.5) > resolve(a, 0.5);
    us.forEach((u, i) => {
      const k = (u - from) / (to - from);
      for (let j = 0; j <= cols; j++) {
        const e = j / cols;
        const offset = mix(resolve(a, k), resolve(b, k), e);
        const p = pointAt(u, offset);
        position.push(p[0], p[1] + lift + rise * e, p[2]);
        if (world) uv.push(p[0] / world, p[2] / world);
        else uv.push(offset / tile[0], (u * step) / tile[1]);
        if (color) {
          const tone = shade ? shade(offset, u) : 1;
          color.push(tone, tone, tone);
        }
        if (i < us.length - 1 && j < cols) {
          const w = cols + 1;
          const r = i * w + j;
          indices.push(...(rightwards ? [r, r + 1, r + w, r + 1, r + w + 1, r + w] : [r, r + w, r + 1, r + 1, r + w, r + w + 1]));
        }
      }
    });
    const mesh = add(fixed, geometryFrom({ position, uv, color, index: indices }), material);
    mesh.castShadow = false;
    return mesh;
  };

  /* ——— Piste : enrobé, gomme sur la trajectoire, lignes blanches, bas-côtés ——— */
  const line = racingLine(track);
  const lineAt = (u: number) => sampleLoop(line, (index(u) * line.length) / N);
  const asphalt = texture(512, 512, (ctx, w) => {
    ctx.fillStyle = '#5b5b5c';
    ctx.fillRect(0, 0, w, w);
    speckle(ctx, w, 18000, (v) => `rgba(${v},${v},${v + 2},.38)`, 40, 150);
  });
  ribbon(0, N, -HALF_WIDTH, HALF_WIDTH, 0, standard({ map: asphalt, vertexColors: true, roughness: 0.88 }, 0.4), {
    cols: 12,
    shade: (offset, u) => 1.02 - 0.3 * Math.exp(-(((offset - lineAt(u)) / 1.9) ** 2)) + 0.05 * Math.sin(u * 0.9 + offset * 3),
  });
  const white = painted(standard({ color: '#f1f0ec', roughness: 0.7 }), 3);
  for (const s of [-1, 1]) {
    ribbon(0, N, s * (HALF_WIDTH - 0.32), s * (HALF_WIDTH - 0.16), 0.012, white);
    ribbon(0, N, s * HALF_WIDTH, s * 20, -0.02, grass, { cols: 4, world: GRASS_TILE, step: 2 });
  }

  /* Vibreurs : une bande continue collée au bord de piste, avec sa bande peinte derrière. */
  {
    const kerbMaterial = painted(
      standard({
        map: texture(16, 128, (ctx, w, h) => {
          ctx.fillStyle = '#eeedea';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#c4161c';
          ctx.fillRect(0, 0, w, h / 2);
        }),
        roughness: 0.75,
      }),
      2,
    );
    const blue = painted(standard({ color: '#2795b8', roughness: 0.85 }), 1);
    const green = painted(standard({ color: '#2f8a63', roughness: 0.85 }), 1);
    for (const { start, end, side, kind } of kerbs) {
      const length = (end - start) * step;
      const toEnd = (k: number) => Math.min(k, 1 - k) * length;
      const edge = (width: number) => (k: number) => side * (HALF_WIDTH + width * smoothstep(0, 5, toEnd(k)));
      ribbon(start, end, side * HALF_WIDTH, edge(KERB_WIDTH), 0.015, kerbMaterial, { tile: [1, 3], rise: 0.05 });
      const paint = (k: number) => {
        const room = Math.min(1.7, Math.max(0.02, freeWidth(mix(start, end, k), side) - 8.7));
        return edge(1.1)(k) + side * room * smoothstep(0, 22, toEnd(k));
      };
      ribbon(start, end, edge(1.1), paint, 0.01, kind === 'inside' ? blue : green);
    }
  }

  /* Bacs à graviers : du bas-côté jusqu'au rail réel. */
  {
    const gravel = painted(
      standard(
        {
          map: texture(256, 256, (ctx, w) => {
            ctx.fillStyle = '#c9b48c';
            ctx.fillRect(0, 0, w, w);
            speckle(ctx, w, 9000, (v) => `rgba(${v + 40},${v + 22},${v - 14},.45)`, 90, 200);
          }),
          roughness: 1,
        },
        0.4,
      ),
      1,
    );
    for (const { from, to, side, inner, outer } of beds) {
      ribbon(from, to, side * inner, (k) => side * outer(k), 0.02, gravel, { cols: 5, world: 7, step: 2 });
    }
  }

  /** Point du tour le plus proche : position, distance (m) et côté. */
  const nearest = (x: number, z: number) => {
    let best = Infinity;
    let u = 0;
    for (let i = 0; i < N; i += 6) {
      const d = (path[i][0] * M - x) ** 2 + (path[i][1] * M - z) ** 2;
      if (d < best) {
        best = d;
        u = i;
      }
    }
    const side = Math.sign(-tangents[u][1] * (x - path[u][0] * M) + tangents[u][0] * (z - path[u][1] * M));
    return { u, distance: Math.sqrt(best), side };
  };

  /* ——— Rails relevés sur la carte ; murs de pneus à l'extérieur des virages ——— */
  {
    const tyres = standard({
      map: texture(512, 32, (ctx, w, h) => {
        const colors = ['#1f78a8', '#1f78a8', '#1f5a40', '#1f5a40', '#1f78a8', '#e9e7e0', '#1f5a40', '#1f5a40'];
        colors.forEach((color, i) => {
          ctx.fillStyle = color;
          ctx.fillRect(i * 64, 0, 64, h);
          ctx.fillStyle = 'rgba(0,0,0,.25)';
          ctx.fillRect(i * 64, 0, 2, h);
        });
        ctx.fillStyle = 'rgba(0,0,0,.18)';
        ctx.fillRect(0, 15, w, 2);
      }),
      roughness: 0.85,
      side: THREE.DoubleSide,
    });
    const rail = standard({
      map: texture(128, 32, (ctx, w, h) => {
        ctx.fillStyle = '#d6d3ca';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(30,30,28,.28)';
        ctx.fillRect(0, 11, w, 2);
        ctx.fillRect(0, 21, w, 2);
        ctx.fillStyle = '#8f8d86';
        ctx.fillRect(0, 0, 4, h);
      }),
      roughness: 0.7,
      side: THREE.DoubleSide,
    });
    /** Barrière : face avant, dessus, face arrière. */
    const barrier = (points: Pt[], height: number, thickness: number, material: THREE.Material, tile: number) => {
      const profile = [[-1, -0.6, 0], [-1, height, 1], [-1, height, 0.96], [1, height, 0.96], [1, height, 1], [1, -0.6, 0]];
      const position: number[] = [];
      const uv: number[] = [];
      const indices: number[] = [];
      let run = 0;
      points.forEach(([x, z], i) => {
        const [nx, nz] = sideways(points, i);
        const y = groundHeight(x / M, z / M);
        if (i) run += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
        for (const [s, h, v] of profile) {
          position.push(x + (nx * thickness * s) / 2, y + h, z + (nz * thickness * s) / 2);
          uv.push(run / tile, v);
        }
        if (i < points.length - 1) {
          for (const j of [0, 2, 4]) {
            const r = i * 6 + j;
            indices.push(r, r + 1, r + 6, r + 1, r + 7, r + 6);
          }
        }
      });
      add(fixed, geometryFrom({ position, uv, index: indices }), material);
    };
    const facesBend = ([x, z]: Pt) => {
      const { u, distance, side } = nearest(x, z);
      if (distance >= 48) return false;
      return bends.some((b) => {
        const from = b.start - 30 / step;
        const to = b.end + 40 / step;
        const inside = (u > from && u < to) || u + N < to || u - N > from;
        return b.peak > 1 / 150 && b.side === -side && inside;
      });
    };
    for (const l of decor.rails) {
      const points = resample(l, 5);
      const exposed = points.map(facesBend);
      for (let i = 0; i < points.length; ) {
        let j = i;
        while (j + 1 < points.length && exposed[j + 1] === exposed[i]) j++;
        const part = points.slice(i, Math.min(j + 2, points.length));
        if (part.length > 1) {
          if (exposed[i]) barrier(part, 1.05, 0.8, tyres, 16);
          else barrier(part, 0.95, 0.24, rail, 4);
        }
        i = j + 1;
      }
    }
  }

  /* ——— Tribunes, stands, bâtiments, passerelles, voies ——— */
  const paper = standard({ color: '#e3dfd4' });
  const ink = standard({ color: '#17181a', roughness: 0.7 });
  const roof = standard({ color: '#c3c0b6' });
  /** Points bas et haut du terrain sous une emprise. */
  const groundRange = (footprint: number[]) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < footprint.length; i += 2) {
      const h = groundHeight(footprint[i] / M, footprint[i + 1] / M);
      min = Math.min(min, h);
      max = Math.max(max, h);
    }
    return { min, max };
  };
  {
    const seats = [false, true].map((dark) => standard({ map: seatTexture(dark, anisotropy) }));
    for (const s of decor.stands) {
      const c = Math.cos(s.a);
      const d = Math.sin(s.a);
      const fx = s.x + (c * s.d) / 2;
      const fz = s.z + (d * s.d) / 2;
      const { max } = groundRange([fx, fz, fx - (d * s.l) / 2, fz + (c * s.l) / 2, fx + (d * s.l) / 2, fz - (c * s.l) / 2]);
      add(fixed, standGeometry(s.l, s.d, 7), seats[hasDarkSeats(s.n) ? 1 : 0], fx, max, fz).rotation.y = Math.atan2(-c, -d);
    }
  }
  {
    const windows = standard({ color: '#2b3a44', roughness: 0.2, metalness: 0.3 }, 1);
    const pitFacade = standard({
      map: texture(512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#dcd8cc';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 4; i++) {
          const x = i * 128;
          ctx.fillStyle = '#23262a';
          ctx.fillRect(x + 12, 160, 104, 96);
          ctx.fillStyle = '#3b4046';
          for (let j = 0; j < 6; j++) ctx.fillRect(x + 14, 166 + j * 15, 100, 2);
          ctx.fillStyle = '#4d6472';
          ctx.fillRect(x + 6, 88, 116, 48);
          ctx.fillRect(x + 6, 18, 116, 46);
          ctx.fillStyle = '#dcd8cc';
          ctx.fillRect(x + 62, 18, 5, 118);
        }
        ctx.fillStyle = '#c4161c';
        ctx.fillRect(0, 142, w, 6);
      }),
      side: THREE.DoubleSide,
    });
    /** Façade des garages : le plus long mur du bâtiment, tourné vers la piste, avec son auvent. */
    const addPitFront = (footprint: number[], base: number, height: number) => {
      const n = footprint.length;
      let length = 0;
      let k = 0;
      for (let i = 0; i < n; i += 2) {
        const l = Math.hypot(footprint[(i + 2) % n] - footprint[i], footprint[(i + 3) % n] - footprint[i + 1]);
        if (l > length) {
          length = l;
          k = i;
        }
      }
      let a: Pt = [footprint[k], footprint[k + 1]];
      let b: Pt = [footprint[(k + 2) % n], footprint[(k + 3) % n]];
      const { u } = nearest((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      let nx = -(b[1] - a[1]) / length;
      let nz = (b[0] - a[0]) / length;
      if (nx * (path[u][0] * M - a[0]) + nz * (path[u][1] * M - a[1]) < 0) {
        nx = -nx;
        nz = -nz;
        [a, b] = [b, a];
      }
      a = [a[0] + nx * 0.15, a[1] + nz * 0.15];
      b = [b[0] + nx * 0.15, b[1] + nz * 0.15];
      const top = base + height;
      const wall = geometryFrom({
        position: [a[0], base - 0.3, a[1], b[0], base - 0.3, b[1], b[0], top, b[1], a[0], top, a[1]],
        uv: [0, 0, length / 22, 0, length / 22, 1, 0, 1],
        index: [0, 1, 2, 0, 2, 3],
      });
      add(fixed, wall, pitFacade);
      const canopy = [a[0] - nx, a[1] - nz, b[0] - nx, b[1] - nz, b[0] + nx * 3.6, b[1] + nz * 3.6, a[0] + nx * 3.6, a[1] + nz * 3.6];
      add(fixed, blockGeometry(canopy, top, top + 0.4), roof);
    };
    for (const b of decor.build) {
      const { min, max } = groundRange(b.p);
      add(fixed, blockGeometry(b.p, min - 1.5, max + b.h), b.pit ? paper : roof);
      if (b.pit) addPitFront(b.p, max, b.h);
      else if (b.p.length < 40 && b.h >= 5) add(fixed, blockGeometry(b.p, max + b.h * 0.42, max + b.h * 0.68, 0.12), windows);
    }
  }
  {
    const railing = standard({ color: '#c9c6bd' });
    for (const bridge of decor.bridges) {
      const [ax, az, bx, bz] = bridge;
      const length = Math.hypot(bx - ax, bz - az);
      const cx = (ax + bx) / 2;
      const cz = (az + bz) / 2;
      const group = new THREE.Group();
      group.position.set(cx, Math.max(groundRange(bridge).max, trackHeight(nearest(cx, cz).u)) + 5.4, cz);
      group.rotation.y = -Math.atan2(bz - az, bx - ax);
      fixed.add(group);
      add(group, new THREE.BoxGeometry(length, 0.5, 3.2), paper);
      for (const s of [-1, 1]) {
        add(group, new THREE.BoxGeometry(length, 1.15, 0.12), railing, 0, 0.8, s * 1.55);
        add(group, new THREE.BoxGeometry(1.1, 11, 2.6), paper, s * (length / 2 - 0.6), -5.6, 0);
      }
    }
  }
  {
    const road = painted(standard({ map: asphalt, color: '#bdbdbb', roughness: 0.95 }, 0.35), 1);
    for (const [halfWidth, l] of decor.ways) {
      const points = resample(l, 7);
      const position: number[] = [];
      const uv: number[] = [];
      const indices: number[] = [];
      points.forEach(([px, pz], i) => {
        const [nx, nz] = sideways(points, i);
        for (const s of [-1, 1]) {
          const x = px + nx * halfWidth * s;
          const z = pz + nz * halfWidth * s;
          position.push(x, groundHeight(x / M, z / M) + 0.1, z);
          uv.push(x / 6, z / 6);
        }
        if (i < points.length - 1) {
          const r = i * 2;
          indices.push(r, r + 1, r + 2, r + 1, r + 3, r + 2);
        }
      });
      add(fixed, geometryFrom({ position, uv, index: indices }), road).castShadow = false;
    }
    // Voie des stands.
    ribbon(-150 / step, 120 / step, -10.6, -19, 0.02, road, { cols: 2, step: 3 });
  }

  /* ——— Ligne d'arrivée, portique des feux, panneaux de freinage ——— */
  const place = (u: number, offset: number) => {
    const t = dir(path, u, 14);
    const group = new THREE.Group();
    group.position.set(...pointAt(u, offset));
    group.rotation.y = -Math.atan2(t[1], t[0]);
    fixed.add(group);
    return group;
  };
  /** Feux du départ, une colonne après l'autre : la lampe et son halo. */
  const lights: { lamp: THREE.MeshBasicMaterial; halo: THREE.MeshBasicMaterial }[] = [];
  {
    const group = place(0, 0);
    const checks = texture(
      64,
      512,
      (ctx, w, h) => {
        const size = w / 4;
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < h / size; j++) {
            ctx.fillStyle = (i + j) % 2 ? '#141414' : '#f4f3f0';
            ctx.fillRect(i * size, j * size, size, size);
          }
        }
      },
      false,
    );
    const line = add(group, new THREE.PlaneGeometry(1.7, HALF_WIDTH * 2 - 0.7), painted(standard({ map: checks }), 4), 0, 0.02, 0);
    line.rotation.x = -Math.PI / 2;
    line.castShadow = false;
    for (const s of [-1, 1]) add(group, new THREE.BoxGeometry(0.5, 7.6, 0.5), ink, 9, 3.6, s * 8.4);
    add(group, new THREE.BoxGeometry(0.9, 1.3, 17.3), ink, 9, 7, 0);
    const glow = texture(
      64,
      64,
      (ctx, w) => {
        const gradient = ctx.createRadialGradient(w / 2, w / 2, w * 0.14, w / 2, w / 2, w / 2);
        gradient.addColorStop(0, '#d8261c');
        gradient.addColorStop(0.4, '#4a0d09');
        gradient.addColorStop(1, '#000');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, w);
      },
      false,
    );
    for (let i = 0; i < 5; i++) {
      const z = (i - 2) * 1.35;
      const lamp = new THREE.MeshBasicMaterial({ color: LAMP_OFF, toneMapped: false });
      const halo = new THREE.MeshBasicMaterial({
        map: glow, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false, visible: false,
      });
      lights.push({ lamp, halo });
      add(group, new THREE.BoxGeometry(0.7, 1.7, 0.9), ink, 9, 5.6, z);
      for (const y of [6, 5.25]) {
        for (const [radius, material, x] of [[0.29, lamp, 8.64], [0.95, halo, 8.6]] as const) {
          const disc = add(group, new THREE.CircleGeometry(radius, 20), material, x, y, z);
          disc.rotation.y = -Math.PI / 2;
          disc.castShadow = disc.receiveShadow = false;
        }
      }
    }
  }
  for (const meters of [150, 100, 50]) {
    const face = standard({
      map: texture(
        128,
        96,
        (ctx, w, h) => {
          ctx.fillStyle = '#f7f6f2';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#141414';
          ctx.font = `700 72px ${tvFont()}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(meters), w / 2, h / 2 + 5);
        },
        false,
      ),
    });
    for (const { distance, side } of BRAKING_BOARDS) {
      const u = uOf(distance - meters - 12);
      const group = place(u, side * Math.min(11.5, freeWidth(u, side) - 0.9));
      add(group, new THREE.PlaneGeometry(1.35, 1), face, -0.05, 1.45, 0).rotation.y = -Math.PI / 2;
      add(group, new THREE.BoxGeometry(0.06, 1, 1.35), ink, 0, 1.45, 0);
      add(group, new THREE.BoxGeometry(0.07, 1.4, 0.07), ink, 0.03, 0.4, 0);
    }
  }
  mergeStatic(fixed);
  for (const mesh of [ground, ...fixed.children]) {
    if (mesh instanceof THREE.Mesh && mesh.geometry.index?.count > TILE_FROM) splitInTiles(mesh, TILE);
  }

  addTrees(scene, decor.trees, groundHeight, random, lite);

  // Tout le décor est immobile : ses matrices ne sont calculées qu'une fois.
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    if (object !== sun && object !== sun.target && object !== sky) object.matrixAutoUpdate = false;
  });

  return {
    scene,
    /** Position de la voiture sur sa trajectoire (m). */
    carAt(u: number): [number, number, number] {
      const p = at(path, u);
      const t = dir(path, u);
      const offset = lineAt(u);
      return [p[0] * M - t[1] * offset, trackHeight(u), p[1] * M + t[0] * offset];
    },
    /** Allume les `lit` premières colonnes du portique. */
    setLights(lit: number) {
      lights.forEach(({ lamp, halo }, i) => {
        lamp.color.set(i < lit ? LAMP_ON : LAMP_OFF);
        halo.visible = i < lit;
      });
    },
    /** Ciel centré sur la caméra, ombres calculées sur `half` mètres autour de la voiture. */
    follow(car: THREE.Vector3, camera: THREE.Vector3, half: number) {
      sky.position.copy(camera);
      // Déplacement par paliers de quelques texels, pour que les ombres ne tremblent pas.
      const q = ((half * 2) / sun.shadow.mapSize.x) * 8;
      const x = Math.round(car.x / q) * q;
      const z = Math.round(car.z / q) * q;
      sun.position.set(x - 60, car.y + 78, z + 48);
      sun.target.position.set(x, car.y, z);
      sun.target.updateMatrixWorld();
      const shadow = sun.shadow.camera;
      if (shadow.right !== half) {
        shadow.left = shadow.bottom = -half;
        shadow.right = shadow.top = half;
        shadow.near = 5;
        shadow.far = 260;
        shadow.updateProjectionMatrix();
      }
    },
  };
}

export type RealWorld = ReturnType<typeof buildRealWorld>;

/** Reflets : le ciel, un grand panneau clair côté soleil et le sol. */
function buildEnvironment(renderer: THREE.WebGLRenderer, sky: THREE.Mesh): THREE.Texture {
  const scene = new THREE.Scene();
  scene.add(sky.clone());
  const panel = new THREE.Mesh(
    new THREE.BoxGeometry(900, 500, 10),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 2, 1.8) }),
  );
  panel.position.set(-1400, 1700, 1100);
  panel.lookAt(0, 0, 0);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2900, 32), new THREE.MeshBasicMaterial({ color: '#4c4f45' }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -40;
  scene.add(panel, floor);
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0.05, 1, 4000);
  generator.dispose();
  return texture;
}

/** Arbres : une seule géométrie, répartie en dalles de 260 m pour n'afficher que celles du champ. */
function addTrees(
  scene: THREE.Scene,
  trees: number[],
  groundHeight: Track['groundHeight'],
  random: () => number,
  lite: boolean,
) {
  const foliage = (radius: number, y: number, x: number) => {
    const geometry = new THREE.IcosahedronGeometry(1, 1);
    const p = geometry.attributes.position;
    const n = geometry.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const [a, b, c] = [p.getX(i), p.getY(i), p.getZ(i)];
      const r = radius * (1 + 0.15 * Math.sin(a * 5 + b * 3) * Math.cos(c * 6 - b * 2));
      n.setXYZ(i, a, b + 0.15, c);
      p.setXYZ(i, a * r + x, b * r * 1.08 + y, c * r);
    }
    geometry.normalizeNormals();
    return geometry;
  };
  const tint = (geometry: THREE.BufferGeometry, value: string) => {
    const color = new THREE.Color(value);
    const { count } = geometry.attributes.position;
    const array = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) color.toArray(array, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(array, 3));
    return geometry;
  };
  const material = standard({ roughness: 1, vertexColors: true }, 0.3);
  const trunk = new THREE.CylinderGeometry(0.02, 0.03, 0.5, 5, 1, true);
  trunk.translate(0, 0.15, 0);
  const model = new THREE.Group();
  for (const part of [tint(trunk, '#5c4c3c'), tint(foliage(0.36, 0.6, 0), '#ffffff'), tint(foliage(0.26, 0.9, 0.1), '#ffffff')]) {
    model.add(new THREE.Mesh(part, material));
  }
  mergeStatic(model);
  const { geometry } = model.children[0] as THREE.Mesh;

  const cells = new Map<string, number[]>();
  for (let i = 0; i < trees.length; i += 3 * (lite ? 2 : 1)) {
    const key = `${Math.floor(trees[i] / 260)},${Math.floor(trees[i + 1] / 260)}`;
    const cell = cells.get(key);
    if (cell) cell.push(i);
    else cells.set(key, [i]);
  }
  const placed = new THREE.Object3D();
  const color = new THREE.Color();
  cells.forEach((list) => {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((i, j) => {
      const height = trees[i + 2];
      const k = random();
      placed.position.set(trees[i], groundHeight(trees[i] / M, trees[i + 1] / M), trees[i + 1]);
      placed.rotation.y = k * 6;
      placed.scale.set(height, height * (0.9 + k * 0.25), height);
      placed.updateMatrix();
      mesh.setMatrixAt(j, placed.matrix);
      mesh.setColorAt(j, color.setHSL(0.22 + k * 0.06, 0.26, 0.24 + random() * 0.07));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  });
}
