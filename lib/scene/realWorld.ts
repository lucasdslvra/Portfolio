import * as THREE from 'three';
import { crossings, facesTrack, HALF_WIDTH, KERB_WIDTH, piersOf, trackEdges } from './edges';
import { clamp, mix, seeded, smoothstep, type Pt } from './math';
import { BRAKING_SLABS, INFIELD, SAUSAGES, TEETH, type RunoffKind } from './kerbs';
import { foliageMaterial, SPECIES, treeGeometry } from './foliage';
import {
  buildBridge,
  buildHouse,
  buildMarshalPost,
  buildMast,
  buildPits,
  buildStand,
  hasDarkSeats,
  standClearance,
  REAL_PALETTE,
  truss,
} from './kit';
import { matte } from './matte';
import { canvasTexture, geometryFrom, gridIndex, mergeStatic, splitInTiles, tvFont } from './meshes';
import { buildAtlas, createParts } from './parts';
import { M, N, type Track } from './track';
import type { Decor, Quality } from './types';

const GRASS_TILE = 14;
/** Écarts à l'axe (m) où se plient les bas-côtés : les mêmes pour l'herbe et ce qu'on pose dessus, qui suivent ainsi le même relief. */
const FOLDS = [8, 10, 12.5, 15, 17.5, 20, 24, 28, 32, 36, 40, 44, 48, 53];
const LAMP_OFF = '#3a0d0e';
const LAMP_ON = '#ff3b2e';
/** Côté des dalles du décor (m), et nombre d'indices à partir duquel un maillage est découpé. */
const TILE = 300;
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
  /** Colonnes aux plis des bas-côtés, au lieu de `cols` colonnes égales. */
  folded?: boolean;
  /** Taille d'un motif de texture, en travers et en long (m). */
  tile?: Pt;
  /** Texture plaquée sur le sol plutôt que le long de la piste. */
  world?: number;
  shade?: (offset: number, u: number) => number;
  rise?: number;
  /** Pas du ruban ; sous 1, il est découpé en tiers même hors des épingles. */
  step?: number;
};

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
 * Circuit à l'échelle 1, en mètres, pour les vues Poursuite et Hélico du hot lap. Tracé, altitudes,
 * tribunes, bâtiments, rails et passerelles viennent de relevés cartographiques (decor.json).
 */
export function* buildRealWorld(renderer: THREE.WebGLRenderer, track: Track, decor: Decor, { lite, anisotropy }: Quality) {
  const { step, path, dir, at, trackHeight, groundHeight, index, uOf, lineAt, linePoint, bends, kerbs, grid, fineGrid } = track;
  const { freeWidth, runoffs, heightAt } = trackEdges(track, decor);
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

  /** Tout ce qui est construit : une matière teintée par sommet, et les vitrages. */
  const shell = { solid: createParts(), glass: createParts() };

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
  sun.shadow.mapSize.setScalar(lite ? 1024 : 1536);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  yield;
  /* ——— Sol ——— */
  const speckle = (ctx: CanvasRenderingContext2D, size: number, count: number, color: (v: number) => string, from: number, to: number) => {
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = color(Math.floor(from + random() * (to - from)));
      ctx.fillRect(random() * size, random() * size, 1 + random() * 2.4, 1 + random() * 2.4);
    }
  };
  const grass = matte(
    {
      map: texture(512, 512, (ctx, w) => {
        ctx.fillStyle = '#72804a';
        ctx.fillRect(0, 0, w, w);
        speckle(ctx, w, 14000, (v) => `rgba(${v + 14},${v + 26},${v - 26},.38)`, 60, 150);
      }),
      vertexColors: true,
    },
    0.35,
  );
  /** Teinte de l'herbe : plaques sèches, zones grasses et creux, à grande échelle pour casser la répétition. */
  const grassTint = (x: number, z: number): [number, number, number] => {
    const broad = Math.sin(x * 0.013 + Math.sin(z * 0.017) * 1.7) * Math.cos(z * 0.011 - Math.sin(x * 0.007) * 1.3);
    const fine = Math.sin(x * 0.067 + z * 0.031) * Math.sin(z * 0.059 - x * 0.023 + 2);
    const dry = smoothstep(-0.35, 0.95, broad * 0.75 + fine * 0.4);
    const tone = 0.9 + 0.09 * fine;
    return [tone * mix(0.88, 1.2, dry), tone * mix(0.95, 1.05, dry), tone * mix(0.95, 1.12, dry)];
  };
  let ground: THREE.Mesh;
  {
    const position: number[] = [];
    const normal: number[] = [];
    const uv: number[] = [];
    const color: number[] = [];
    const indices: number[] = [];
    const { heights, cols, rows } = fineGrid;
    const known = new Map<number, number>();
    /** Sommet (i, j) de la grille fine, créé à la première demande ; `reach` : voisins qui donnent la pente. */
    const vertex = (i: number, j: number, reach: number) => {
      const k = j * cols + i;
      const found = known.get(k);
      if (found !== undefined) return found;
      const x = (fineGrid.x + i * fineGrid.step) * M;
      const z = (fineGrid.z + j * fineGrid.step) * M;
      // Le terrain passe un peu sous la piste et ses bas-côtés, qui ont leur propre surface.
      const sink = 0.4 * (1 - smoothstep(14, 21, track.groundDistance(x / M, z / M) * M));
      const [left, right, up, down] = [Math.max(i - reach, 0), Math.min(i + reach, cols - 1), Math.max(j - reach, 0), Math.min(j + reach, rows - 1)];
      const span = fineGrid.step * M;
      const slope = new THREE.Vector3(
        (heights[j * cols + left] - heights[j * cols + right]) / ((right - left) * span),
        1,
        (heights[up * cols + i] - heights[down * cols + i]) / ((down - up) * span),
      ).normalize();
      const tone = 0.95 + 0.1 * random();
      position.push(x, heights[k] - sink, z);
      normal.push(slope.x, slope.y, slope.z);
      uv.push(x / GRASS_TILE, z / GRASS_TILE);
      color.push(...grassTint(x, z).map((c) => c * tone));
      known.set(k, known.size);
      return known.size - 1;
    };
    for (let j = 0; j < grid.rows - 1; j++) {
      for (let i = 0; i < grid.cols - 1; i++) {
        const stride = track.isFine(i, j) ? 1 : 2;
        for (let v = 2 * j; v < 2 * j + 2; v += stride) {
          for (let h = 2 * i; h < 2 * i + 2; h += stride) {
            const [a, b, c, d] = [[h, v], [h, v + stride], [h + stride, v], [h + stride, v + stride]].map(([x, z]) => vertex(x, z, stride));
            indices.push(a, b, c, c, b, d);
          }
        }
      }
    }
    const geometry = geometryFrom({ position, normal, uv, color, index: indices });
    ground = add(scene, geometry, grass);
    ground.castShadow = false;

    const horizon = new THREE.Mesh(new THREE.RingGeometry(600, 2900, 40), matte({ color: '#74805a' }, 0.3));
    horizon.rotation.x = -Math.PI / 2;
    horizon.position.y = 1;
    scene.add(horizon);

    // Lisières au loin : une bande de cimes découpées, que la brume éclaircit.
    const woods = texture(1024, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      for (const [layer, count] of [[0, 90], [1, 70]]) {
        for (let i = 0; i < count; i++) {
          const x = (i + random()) * (w / count);
          const pointed = random() < 0.3;
          const top = 14 + layer * 26 + random() * 40 + 12 * Math.sin((x / w) * Math.PI * 4);
          const half = pointed ? 9 + random() * 6 : 14 + random() * 15;
          const green = 62 + random() * 26 - layer * 10;
          ctx.fillStyle = `rgb(${green * 0.86},${green},${green * 0.66})`;
          for (const shift of [-w, 0, w]) {
            ctx.beginPath();
            if (pointed) {
              ctx.moveTo(x + shift, top);
              ctx.lineTo(x + shift + half, h);
              ctx.lineTo(x + shift - half, h);
            } else ctx.ellipse(x + shift, top + half * 1.3, half, half * 1.3, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.fillRect(0, 84 + layer * 12, w, h);
      }
    });
    woods.wrapT = THREE.ClampToEdgeWrapping;
    const edge = new THREE.Mesh(
      new THREE.CylinderGeometry(1180, 1180, 26, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: woods, alphaTest: 0.5, side: THREE.BackSide }),
    );
    woods.repeat.x = 30;
    edge.position.y = 11;
    scene.add(edge);
  }

  yield;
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
      else u = whole + (hairpin || stride < 1 ? (Math.floor((u + 0.01 - whole) * 3) + 1) / 3 : 1);
      u = Math.min(to, u);
      out.push(u);
    }
    return out;
  };
  const ribbon = (from: number, to: number, a: Offset, b: Offset, lift: number, material: THREE.MeshLambertMaterial, options: RibbonOptions = {}) => {
    const { folded, tile = [6, 6], world, shade, rise = 0, step: stride = 1 } = options;
    const us = slices(from, to, stride);
    const position: number[] = [];
    const uv: number[] = [];
    const color: number[] | undefined = shade || material.vertexColors ? [] : undefined;
    const indices: number[] = [];
    const resolve = (offset: Offset, k: number) => (typeof offset === 'function' ? offset(k) : offset);
    const rightwards = resolve(b, 0.5) > resolve(a, 0.5);
    const widest = Math.max(...us.map((u) => Math.abs(resolve(b, (u - from) / (to - from)))));
    const folds = folded ? FOLDS.filter((f) => f < widest) : [];
    const cols = folded ? folds.length + 1 : (options.cols ?? 1);
    us.forEach((u, i) => {
      const k = (u - from) / (to - from);
      for (let j = 0; j <= cols; j++) {
        const e = j / cols;
        const [near, far] = [resolve(a, k), resolve(b, k)];
        const fold = Math.sign(far) * folds[j - 1];
        const offset = folded && j && j < cols ? clamp(fold, Math.min(near, far), Math.max(near, far)) : mix(near, far, e);
        const p = pointAt(u, offset);
        // Au-delà du bas-côté, on est sur le maillage du terrain, plus grossier : il faut un peu plus de marge.
        const margin = folded && material !== grass ? 0.12 * smoothstep(14, 22, Math.abs(offset)) : 0;
        position.push(p[0], p[1] + lift + margin + rise * e, p[2]);
        if (world) uv.push(p[0] / world, p[2] / world);
        else uv.push(offset / tile[0], (u * step) / tile[1]);
        if (color) {
          const tone = shade ? shade(offset, u) : 1;
          color.push(...(world === GRASS_TILE ? grassTint(p[0], p[2]) : [tone, tone, tone]));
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

  yield;
  /* ——— Piste : enrobé, gomme sur la trajectoire, lignes blanches, bas-côtés ——— */
  const asphalt = texture(512, 512, (ctx, w) => {
    ctx.fillStyle = '#5b5b5c';
    ctx.fillRect(0, 0, w, w);
    speckle(ctx, w, 18000, (v) => `rgba(${v},${v},${v + 2},.38)`, 40, 150);
  });
  ribbon(0, N, -HALF_WIDTH, HALF_WIDTH, 0, matte({ map: asphalt, vertexColors: true }, 0.4), {
    cols: 8,
    shade: (offset, u) => 1.02 - 0.3 * Math.exp(-(((offset - lineAt(u)) / 1.9) ** 2)) + 0.05 * Math.sin(u * 0.9 + offset * 3) + 0.04 * Math.sin(u * 0.11 + Math.sign(offset)),
  });
  const white = painted(matte({ color: '#f1f0ec' }), 3);
  for (const s of [-1, 1]) {
    ribbon(0, N, s * (HALF_WIDTH - 0.32), s * (HALF_WIDTH - 0.16), 0.012, white);
    // Pas d'herbe entre les deux branches du dernier virage : l'entrée des stands et son îlot y sont posés.
    const [from, to] = s < 0 ? [4244 / step, N + 4172 / step] : [0, N];
    ribbon(from, to, s * HALF_WIDTH, s * 20, -0.02, grass, { folded: true, world: GRASS_TILE });
  }

  yield;
  /* Dégagements : graviers, enrobé et bandes peintes, du fond vers le dessus, jusque sous le vibreur. */
  const gravel = painted(
    matte(
      {
        map: texture(256, 256, (ctx, w) => {
          ctx.fillStyle = '#c4b698';
          ctx.fillRect(0, 0, w, w);
          speckle(ctx, w, 9000, (v) => `rgba(${v + 40},${v + 26},${v},.4)`, 90, 200);
        }),
      },
      0.4,
    ),
    1,
  );
  const apron = painted(matte({ map: asphalt, color: '#dcdcdd' }, 0.35), 2);
  const oldTrack = painted(matte({ map: asphalt, color: '#dcdcdd' }, 0.35), 4);
  const green = painted(matte({ color: '#25905f' }), 3);
  const blue = painted(matte({ color: '#2a90c8' }), 4);
  {
    const looks: Record<RunoffKind, [THREE.MeshLambertMaterial, number]> = {
      gravel: [gravel, 0.012], asphalt: [apron, 0.024], green: [green, 0.026], oldTrack: [oldTrack, 0.03], blue: [blue, 0.034],
    };
    for (const { kind, side, from, to, inner, outer } of runoffs) {
      const [material, lift] = looks[kind];
      ribbon(from, to, (k) => side * inner(k), (k) => side * outer(k), lift, material, { folded: true, world: 6.5 });
    }
  }

  yield;
  /* Vibreurs collés au bord de piste, dents peintes, boudins orange et repères de freinage. */
  {
    const kerbMaterial = painted(
      matte({
        map: texture(16, 128, (ctx, w, h) => {
          ctx.fillStyle = '#eeedea';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#c4161c';
          ctx.fillRect(0, 0, w, h / 2);
        }),
      }),
      6,
    );
    const teeth = painted(
      matte({
        map: texture(64, 256, (ctx, w, h) => {
          ctx.fillStyle = '#25905f';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#eeedea';
          // Trois dents blanches, puis un vide.
          for (const y of [0.08, 0.26, 0.44]) {
            ctx.beginPath();
            ctx.moveTo(0, y * h);
            ctx.lineTo(w, y * h);
            ctx.lineTo(w, (y + 0.13) * h);
            ctx.fill();
          }
        }),
      }),
      5,
    );
    const orange = painted(matte({ color: '#df6a2c' }), 6);
    const tapered = (length: number, width: number, over: number) => (k: number) => width * smoothstep(0, over, Math.min(k, 1 - k) * length);
    for (const { start, end, side } of kerbs) {
      const width = tapered((end - start) * step, KERB_WIDTH, 5);
      ribbon(start, end, side * HALF_WIDTH, (k) => side * (HALF_WIDTH + width(k)), 0.03, kerbMaterial, { tile: [1, 3], rise: 0.05, step: 0.5 });
    }
    const beside = HALF_WIDTH + KERB_WIDTH - 0.05;
    ribbon(TEETH[0] / step, TEETH[1] / step, beside, beside + 1.1, 0.034, teeth, { tile: [1.1, 6], step: 0.5 });
    for (const [from, to] of SAUSAGES) {
      const width = tapered(to - from, 1, 5);
      ribbon(from / step, to / step, beside, (k) => beside + 0.02 + width(k), 0.045, orange, { rise: 0.04, step: 0.5 });
    }
    for (const { at: distance, sides } of BRAKING_SLABS) {
      for (const side of sides) {
        ribbon((distance - 0.45) / step, (distance + 0.45) / step, side * (HALF_WIDTH + 0.4), side * (HALF_WIDTH + 5.2), 0.05, white, { folded: true });
      }
    }
  }

  /* Grille de départ : emplacements en quinconce, la pole à gauche. */
  for (let i = 0; i < 24; i++) {
    const side = i % 2 ? 1 : -1;
    const front = -(4 + i * 7.4) / step;
    const [near, far] = [side * 1.4, side * 4];
    ribbon(front - 0.2 / step, front, near, far, 0.012, white);
    ribbon(front - 3 / step, front, far - side * 0.1, far, 0.012, white);
  }

  yield;
  /** Point du tour le plus proche : position, distance (m) et côté. */
  const nearest = (x: number, z: number) => {
    const away = (i: number) => (path[index(i)][0] * M - x) ** 2 + (path[index(i)][1] * M - z) ** 2;
    let u = 0;
    for (let i = 6; i < N; i += 6) if (away(i) < away(u)) u = i;
    for (let i = u - 5, end = u + 5; i <= end; i++) if (away(i) < away(u)) u = index(i);
    const best = away(u);
    const side = Math.sign(-tangents[u][1] * (x - path[u][0] * M) + tangents[u][0] * (z - path[u][1] * M));
    return { u, distance: Math.sqrt(best), side };
  };

  /* Surfaces au creux des virages : un éventail d'anneaux autour du centre, qui suit le terrain. */
  {
    /** Sol entre deux branches de la piste : la plus proche pèse le plus, sans marche à mi-chemin. */
    const levelAt = (x: number, z: number) => {
      let closest = Infinity;
      let sum = 0;
      let total = 0;
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(path[i][0] * M - x, path[i][1] * M - z);
        if (d > 60) continue;
        const weight = 1 / Math.max(d - HALF_WIDTH, 0.3) ** 3;
        closest = Math.min(closest, d);
        sum += weight * trackHeight(i);
        total += weight;
      }
      const terrain = groundHeight(x / M, z / M) + 0.1 * smoothstep(14, 22, closest);
      return total ? mix(sum / total, terrain, smoothstep(7.5, 13, closest)) : terrain;
    };
    const patch = (outline: readonly (readonly [number, number])[], lift: number, material: THREE.MeshLambertMaterial, inside = 0, outside = 1) => {
      const n = outline.length;
      const [cx, cz] = [0, 1].map((j) => outline.reduce((sum, p) => sum + p[j], 0) / n);
      const around = resample([...outline, outline[0]].flat(), 4).slice(0, -1);
      const rings = Math.ceil(Math.max(...outline.map(([x, z]) => Math.hypot(x - cx, z - cz))) / 5);
      const position: number[] = [];
      const uv: number[] = [];
      const indices: number[] = [];
      for (let r = 0; r <= rings; r++) {
        around.forEach(([px, pz], i) => {
          const [x, z] = [mix(cx, px, mix(inside, outside, r / rings)), mix(cz, pz, mix(inside, outside, r / rings))];
          position.push(x, levelAt(x, z) + lift, z);
          uv.push(x / 6.5, z / 6.5);
          if (r === rings) return;
          const [a, b] = [r * around.length + i, r * around.length + ((i + 1) % around.length)];
          indices.push(a, b, a + around.length, b, b + around.length, a + around.length);
        });
      }
      const mesh = add(fixed, geometryFrom({ position, uv, index: indices }), material);
      material.side = THREE.DoubleSide;
      mesh.castShadow = false;
    };
    patch(INFIELD.gravel, 0.012, gravel);
    patch(INFIELD.hollow, 0.012, gravel);
    patch(INFIELD.entry, -0.08, apron);
    patch(INFIELD.island, -0.03, oldTrack, 0, 0.82);
    patch(INFIELD.island, -0.03, blue, 0.82, 1);
    const [a, b, c, d] = INFIELD.flag;
    const between = (p: Pt | readonly [number, number], q: readonly [number, number], k: number): Pt => [mix(p[0], q[0], k), mix(p[1], q[1], k)];
    ['#c4261c', '#f1f0ec', '#2a90c8'].forEach((color, i) => {
      const [k, l] = [i / 3, (i + 1) / 3];
      patch([between(a, d, k), between(b, c, k), between(b, c, l), between(a, d, l)], 0.04, painted(matte({ color }), 5));
    });
  }

  /** Hauteur de la surface dessinée sous un point : terrain, ou bas-côté près de la piste. */
  const floorAt = (x: number, z: number) => {
    if (track.groundDistance(x / M, z / M) * M > 22) return groundHeight(x / M, z / M);
    const { u, distance } = nearest(x, z);
    const [tx, tz] = tangents[u];
    return heightAt(u + ((x - path[u][0] * M) * tx + (z - path[u][1] * M) * tz) / step, distance, x, z);
  };

  yield;
  /* ——— Rails relevés sur la carte : pneus à l'extérieur des virages, muret grillagé devant le public, glissières ailleurs ——— */
  {
    const tyres = matte({
      // De haut en bas : bande colorée côté piste, dessus des piles, pneus nus à l'arrière.
      map: texture(512, 128, (ctx, w) => {
        const belt = ['#3389c4', '#37825a', '#3389c4', '#37825a', '#3389c4', '#37825a', '#3389c4', '#37825a'];
        belt.forEach((color, i) => {
          ctx.fillStyle = color;
          ctx.fillRect(i * 64, 0, 64, 56);
          ctx.fillStyle = 'rgba(0,0,0,.4)';
          ctx.fillRect(i * 64, 0, 2, 56);
          ctx.fillStyle = 'rgba(0,0,0,.35)';
          for (const y of [10, 28, 46]) ctx.fillRect(i * 64 + 6, y, 3, 3);
        });
        const dirt = ctx.createLinearGradient(0, 0, 0, 56);
        dirt.addColorStop(0, 'rgba(255,255,255,.1)');
        dirt.addColorStop(0.55, 'rgba(70,60,45,0)');
        dirt.addColorStop(1, 'rgba(70,60,45,.5)');
        ctx.fillStyle = dirt;
        ctx.fillRect(0, 0, w, 56);
        ctx.fillStyle = '#17181a';
        ctx.fillRect(0, 56, w, 72);
        for (let x = 0; x < w; x += 32) {
          ctx.strokeStyle = '#37393c';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(x + 16, 74, 11, 0, Math.PI * 2);
          ctx.stroke();
          for (let y = 94; y < 128; y += 9) {
            ctx.fillStyle = '#303235';
            ctx.fillRect(x + 1, y, 30, 6);
          }
        }
      }),
      side: THREE.DoubleSide,
    });
    const rail = matte({
      map: texture(64, 128, (ctx, w, h) => {
        // Deux glissières à double onde, l'une sur l'autre.
        for (const top of [0, h / 2]) {
          const wave = ctx.createLinearGradient(0, top, 0, top + h / 2);
          const tones = ['#8d9192', '#e2e4e3', '#8a8e90', '#5c6063', '#8a8e90', '#dcdedd', '#7d8183', '#3e4144'];
          tones.forEach((tone, i) => wave.addColorStop(i / (tones.length - 1), tone));
          ctx.fillStyle = wave;
          ctx.fillRect(0, top, w, h / 2);
          ctx.fillStyle = 'rgba(25,27,29,.45)';
          ctx.fillRect(0, top, 1, h / 2);
          ctx.fillRect(4, top + h / 4 - 3, 4, 4);
        }
      }),
      side: THREE.DoubleSide,
    });
    const wall = matte({
      map: texture(256, 64, (ctx, w, h) => {
        ctx.fillStyle = '#d5d1c6';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 90; i++) {
          ctx.fillStyle = `rgba(${110 + random() * 60},${104 + random() * 60},92,.05)`;
          ctx.fillRect(random() * w, random() * h * 0.3, 1 + random() * 5, h);
        }
        ctx.fillStyle = 'rgba(60,54,44,.22)';
        ctx.fillRect(0, h - 10, w, 10);
        ctx.fillStyle = 'rgba(35,32,28,.6)';
        ctx.fillRect(0, 0, 2, h);
      }),
      side: THREE.DoubleSide,
    });
    const mesh = matte({
      map: texture(64, 64, (ctx, w) => {
        ctx.clearRect(0, 0, w, w);
        ctx.strokeStyle = '#8f9496';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(0, 0, w, w);
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, w);
        ctx.moveTo(0, w / 2);
        ctx.lineTo(w, w / 2);
        ctx.stroke();
      }),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    type Section = [side: number, height: number, v: number][];
    const WALL: Section = [[-1, -0.6, 0], [-1, 1.05, 0.96], [-1, 1.05, 0.9], [1, 1.05, 0.96], [1, 1.05, 0.96], [1, -0.6, 0]];
    const RAIL: Section = [[-1, 0.3, 0], [-1, 0.98, 1], [-1, 0.98, 0.9], [1, 0.98, 0.95], [1, 0.98, 1], [1, 0.3, 0]];
    const tyreWall = (side: number): Section => {
      const front: Section = [[-1, -0.5, 0.57], [-1, 1.05, 1], [-1, 1.05, 0.54], [1, 1.05, 0.31], [1, 1.05, 0.29], [1, -0.5, 0]];
      return side < 0 ? front : front.map(([s, h, v]) => [-s, h, v] as [number, number, number]);
    };
    /** Barrière : trois bandes (face, dessus, face opposée) tirées le long de la ligne. */
    const barrier = (points: Pt[], section: Section, thickness: number, material: THREE.Material, tile: number) => {
      const position: number[] = [];
      const uv: number[] = [];
      const indices: number[] = [];
      let run = 0;
      points.forEach(([x, z], i) => {
        const [nx, nz] = sideways(points, i);
        const y = floorAt(x, z);
        if (i) run += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
        for (const [s, h, v] of section) {
          position.push(x + (nx * thickness * s) / 2, y + h, z + (nz * thickness * s) / 2);
          uv.push(run / tile, v);
        }
        if (i === points.length - 1) return;
        for (const j of [0, 2, 4]) {
          const r = i * 6 + j;
          indices.push(r, r + 1, r + 6, r + 1, r + 7, r + 6);
        }
      });
      add(fixed, geometryFrom({ position, uv, index: indices }), material);
    };
    /** Poteaux tous les 5 m, puis le grillage qui se recourbe vers la piste. */
    const fence = (points: Pt[], toTrack: number) => {
      const position: number[] = [];
      const uv: number[] = [];
      const indices: number[] = [];
      points.forEach(([x, z], i) => {
        const [nx, nz] = sideways(points, i);
        const y = floorAt(x, z);
        shell.solid.place([x, y, z]);
        const lean: [number, number, number] = [nx * toTrack * 0.55, 4.1, nz * toTrack * 0.55];
        shell.solid.beam([0, 0, 0], [0, 3.3, 0], 0.13, REAL_PALETTE.steel);
        shell.solid.beam([0, 3.3, 0], lean, 0.1, REAL_PALETTE.steel);
        for (const [dx, h, dz, v] of [[0, 1.05, 0, 0], [0, 3.3, 0, 4.5], [lean[0], lean[1], lean[2], 6.4]]) {
          position.push(x + dx, y + h, z + dz);
          uv.push(i * 10, v);
        }
        if (i === points.length - 1) return;
        for (const j of [0, 1]) {
          const r = i * 3 + j;
          indices.push(r, r + 1, r + 3, r + 1, r + 4, r + 3);
        }
      });
      const net = add(fixed, geometryFrom({ position, uv, index: indices }), mesh);
      net.castShadow = false;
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
    /** Devant une tribune ou le long des stands. */
    const facesPublic = ([x, z]: Pt) => {
      const { u, distance } = nearest(x, z);
      if (distance > 42) return false;
      const pits = Math.min(u, N - u) * step < 230 && distance < 26;
      return pits || decor.stands.some((s) => Math.hypot(s.x - x, s.z - z) < s.l / 2 + 14);
    };
    /** Début du mur des stands, protégé par des blocs bleus et verts. */
    const paddedPits = ([x, z]: Pt) => {
      const { u, distance, side } = nearest(x, z);
      const before = (N - u) * step;
      return side < 0 && distance < 16 && before > 100 && before < 215;
    };
    /** Murs blancs de part et d'autre du dernier pont. */
    const [ax, az, bx, bz] = decor.bridges[0];
    const underBridge = ([x, z]: Pt) => Math.hypot(x - (ax + bx) / 2, z - (az + bz) / 2) < 52 && nearest(x, z).distance < 18;
    for (const l of decor.rails) {
      const points = resample(l, 5);
      const kinds = points.map((p) => (facesBend(p) || paddedPits(p) ? 'tyres' : facesPublic(p) ? 'public' : underBridge(p) ? 'wall' : 'rail'));
      for (let i = 0; i < points.length; ) {
        let j = i;
        while (j + 1 < points.length && kinds[j + 1] === kinds[i]) j++;
        const part = points.slice(i, Math.min(j + 2, points.length));
        if (part.length > 1) {
          // Côté piste, dans le repère de la barrière.
          const m = Math.floor(part.length / 2);
          const [nx, nz] = sideways(part, m);
          const { u } = nearest(...part[m]);
          const toTrack = Math.sign((path[u][0] * M - part[m][0]) * nx + (path[u][1] * M - part[m][1]) * nz) || 1;
          if (kinds[i] === 'tyres') barrier(part, tyreWall(toTrack), 1.15, tyres, 20);
          else if (kinds[i] === 'wall') barrier(part, WALL, 0.3, wall, 5);
          else if (kinds[i] === 'public') {
            barrier(part, WALL, 0.3, wall, 5);
            fence(part, toTrack);
          } else {
            barrier(part, RAIL, 0.16, rail, 4);
            for (const [x, z] of part) {
              shell.solid.place([x, floorAt(x, z), z]);
              shell.solid.beam([0, -0.5, 0], [0, 0.92, 0], 0.13, '#70757a');
            }
          }
        }
        i = j + 1;
      }
    }
  }

  yield;
  /* ——— Tribunes, stands, bâtiments, passerelles, voies ——— */
  const ink = matte({ color: '#17181a' });
  /** Points bas et haut du sol le long d'un contour. */
  const groundRange = (footprint: number[]) => {
    const levels = resample([...footprint, footprint[0], footprint[1]], 5).map(([x, z]) => floorAt(x, z));
    return { min: Math.min(...levels), max: Math.max(...levels) };
  };
  for (const s of decor.stands) {
    const c = Math.cos(s.a);
    const d = Math.sin(s.a);
    /** Sol à `t` mètres derrière le premier rang, `along` mètres sur le côté. */
    const under = (t: number, along: number) => floorAt(s.x + c * (s.d / 2 - t) - d * along, s.z + d * (s.d / 2 - t) + c * along);
    const across = Array.from({ length: 7 }, (_, i) => mix(-s.l / 2, s.l / 2, i / 6));
    const behind = Math.min(...across.map((along) => under(s.d, along)));
    // Assez haut pour que le talus reste sous les gradins.
    const base = Math.max(...across.flatMap((along) => [0, 0.25, 0.5, 0.75, 1].map((k) => under(k * s.d, along) - (k ? standClearance(k * s.d) : 0))));
    shell.solid.place([s.x + (c * s.d) / 2, base, s.z + (d * s.d) / 2], Math.atan2(-c, -d));
    buildStand(shell.solid, { length: s.l, depth: s.d, foundation: 7, behind: behind - base, row: lite ? 1.1 : 0.85, dark: hasDarkSeats(s.n) }, REAL_PALETTE);
  }
  {
    shell.solid.place();
    const onTrack = facesTrack(track);
    decor.build.forEach((b, i) => {
      const { min, max } = groundRange(b.p);
      const at = { bottom: min - 1.5, ground: max, height: b.h };
      if (b.pit) buildPits(shell, b.p, at, onTrack, REAL_PALETTE);
      else buildHouse(shell, b.p, at, i, REAL_PALETTE);
    });
  }
  yield;
  /** Point sous une tribune, à `room` mètres près. */
  const inStand = (x: number, z: number, room: number) =>
    decor.stands.some((s) => {
      const [c, d] = [Math.cos(s.a), Math.sin(s.a)];
      return Math.abs((x - s.x) * c + (z - s.z) * d) < s.d / 2 + room && Math.abs((z - s.z) * c - (x - s.x) * d) < s.l / 2 + room;
    });
  /** Hauteur du tablier des passerelles au-dessus de la piste (m), et leur demi-largeur. */
  const DECK = 5.6;
  const FOOTBRIDGE = 1.7;
  /** Passerelle de la ligne droite des stands, qui porte les feux du départ : point au-dessus de la piste, hauteur du sol et orientation. */
  let startBridge = { x: 0, y: 0, z: 0, angle: 0 };
  {
    const banner = matte({
      map: texture(1024, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#1b1c1e';
        ctx.textBaseline = 'middle';
        ctx.font = `italic 700 84px ${tvFont()}`;
        // Écusson puis nom, centrés ensemble.
        const name = ctx.measureText('Magny-Cours').width;
        ctx.translate((w - 104 - name) / 2, 0);
        ctx.fillText('Magny-Cours', 104, h * 0.4);
        ctx.font = `italic 500 24px ${tvFont()}`;
        ctx.fillText('INTERNATIONAL CIRCUIT / NEVERS FRANCE', 100, h * 0.84, name);
        ctx.beginPath();
        ctx.moveTo(0, 16);
        ctx.quadraticCurveTo(40, 4, 80, 16);
        ctx.quadraticCurveTo(84, 78, 40, 116);
        ctx.quadraticCurveTo(-4, 78, 0, 16);
        ctx.fill();
      }, false),
      transparent: true,
      depthWrite: false,
    });
    // Bardage : tôle à nervures horizontales.
    const ribs = matte({
      map: texture(8, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        for (let y = 6; y < h; y += 12) {
          ctx.fillStyle = 'rgba(40,44,50,.32)';
          ctx.fillRect(0, y, w, 3);
        }
      }, false),
      transparent: true,
      depthWrite: false,
    });
    for (const bridge of decor.bridges) {
      const [ax, az, bx, bz] = bridge;
      const length = Math.hypot(bx - ax, bz - az);
      const cx = (ax + bx) / 2;
      const cz = (az + bz) / 2;
      const over = crossings(track, bridge);
      const road = Math.max(...over.map(({ u }) => trackHeight(u)));
      const banks = [floorAt(ax, az), floorAt(bx, bz)];
      // Le dernier pont est une route, de talus à talus : son tablier est à leur niveau.
      const onBanks = Math.min(...banks) > road + 3;
      const y = onBanks ? Math.max(...banks) + 0.15 - DECK : road;
      const half = onBanks ? 4 : FOOTBRIDGE;
      const start = over.find(({ u }) => Math.min(u, N - u) * step < 60);
      const angle = -Math.atan2(bz - az, bx - ax);
      shell.solid.place([cx, y, cz], angle);
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const ground = (end: number, out: number, along: number) => {
        const x = end * (length / 2 + out);
        return floorAt(cx + x * cos + along * sin, cz - x * sin + along * cos) - y;
      };
      // Entre deux tribunes serrées, l'escalier part dans l'axe du pont plutôt que de rentrer dans les gradins.
      const straight = (end: number) =>
        [2, 4, 6, 8, 10].some((along) => {
          const x = end * (length / 2 - 1.1);
          return inStand(cx + x * cos + along * sin, cz - x * sin + along * cos, 1.2);
        });
      buildBridge(shell.solid, { length, deck: DECK, half, ground, piers: start ? [] : piersOf(length, over), straight }, REAL_PALETTE);
      if (start) {
        const t = dir(path, start.u, 14);
        const ahead = Math.sign(Math.sin(angle) * t[0] + Math.cos(angle) * t[1]) || 1;
        startBridge = { x: cx + start.along * Math.cos(angle), y, z: cz - start.along * Math.sin(angle), angle: angle - (ahead * Math.PI) / 2 };
      }
      const group = new THREE.Group();
      group.position.set(cx, y, cz);
      group.rotation.y = angle;
      fixed.add(group);
      for (const s of [-1, 1]) {
        // Le nom est centré au-dessus de la piste ; l'habillage penche vers l'extérieur, des deux côtés.
        const signs = over.map(({ along }) => [14, 1.75, banner, half + 0.16, along] as const);
        for (const [width, height, material, out, along] of [[length, 1.8, ribs, half + 0.13, 0] as const, ...signs]) {
          const face = add(group, new THREE.PlaneGeometry(width, height), material, along, DECK + 0.15, s * out);
          face.rotation.set(Math.atan(0.22 / 1.8), s < 0 ? Math.PI : 0, 0, 'YXZ');
          face.castShadow = false;
          if (material === banner) face.renderOrder = 1;
        }
      }
    }
  }
  {
    const road = painted(matte({ map: asphalt, color: '#dcdbd6' }, 0.35), 1);
    const rails = decor.rails.flatMap((l) => {
      const points = resample(l, 5);
      return points.slice(1).map((b, i) => [...points[i], ...b] as const);
    });
    /** Largeur libre d'une voie de ce côté : elle s'arrête au pied d'une barrière, sans la traverser. */
    const clearWidth = (x: number, z: number, nx: number, nz: number, halfWidth: number) => {
      if (track.groundDistance(x / M, z / M) * M > 40) return halfWidth;
      let width = halfWidth;
      for (const [ax, az, bx, bz] of rails) {
        if (Math.abs(ax - x) + Math.abs(az - z) > halfWidth + 12) continue;
        const [ex, ez] = [bx - ax, bz - az];
        const across = nx * ez - nz * ex;
        if (Math.abs(across) < 1e-6) continue;
        const reach = ((ax - x) * ez - (az - z) * ex) / across;
        const along = ((ax - x) * nz - (az - z) * nx) / across;
        if (reach > 0 && along >= 0 && along <= 1) width = Math.min(width, Math.max(0, reach - 0.3));
      }
      return width;
    };
    for (const [halfWidth, l] of decor.ways) {
      const points = resample(l, 3);
      const position: number[] = [];
      const uv: number[] = [];
      const indices: number[] = [];
      const lanes = Math.max(2, Math.ceil(halfWidth / 1.5));
      points.forEach(([px, pz], i) => {
        const [nx, nz] = sideways(points, i);
        const [left, right] = [-1, 1].map((s) => s * clearWidth(px, pz, nx * s, nz * s, halfWidth));
        for (let lane = 0; lane <= lanes; lane++) {
          const offset = clamp(mix(-halfWidth, halfWidth, lane / lanes), left, right);
          const [x, z] = [px + nx * offset, pz + nz * offset];
          position.push(x, floorAt(x, z) + 0.09, z);
          uv.push(x / 6, z / 6);
          if (lane === lanes || i === points.length - 1) continue;
          const r = i * (lanes + 1) + lane;
          const below = r + lanes + 1;
          indices.push(r, r + 1, below, r + 1, below + 1, below);
        }
      });
      add(fixed, geometryFrom({ position, uv, index: indices }), road).castShadow = false;
    }
    // Voie des stands.
    ribbon(-150 / step, 120 / step, -10.6, -19, 0.02, road, { cols: 2, step: 3 });
  }

  yield;
  /* ——— Ligne d'arrivée, feux du départ, panneaux de freinage ——— */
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
    const line = add(group, new THREE.PlaneGeometry(1.7, HALF_WIDTH * 2 - 0.7), painted(matte({ map: checks }), 4), 0, 0.02, 0);
    line.rotation.x = -Math.PI / 2;
    line.castShadow = false;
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
    // Cinq boîtiers de quatre lampes pendus sous la passerelle ; seules les deux du bas servent au départ. À droite, l'horloge.
    const rack = new THREE.Group();
    rack.position.set(startBridge.x, startBridge.y + DECK - 0.75, startBridge.z);
    rack.rotation.y = startBridge.angle;
    fixed.add(rack);
    // Longeron plaqué sous l'habillage, tenu par des équerres jusque sous le tablier.
    add(rack, new THREE.BoxGeometry(0.34, 0.14, 5.8), ink, -1.52, -0.02, 0.4);
    for (const z of [-2.2, -0.9, 0.4, 1.7, 3]) add(rack, new THREE.BoxGeometry(0.12, 0.5, 0.12), ink, -1.45, 0.18, z);
    add(rack, new THREE.BoxGeometry(0.3, 0.5, 1.6), ink, -1.52, -0.3, 2.1);
    const clock = new THREE.MeshBasicMaterial({
      map: texture(128, 40, (ctx, w, h) => {
        ctx.fillStyle = '#101113';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#ffe9c9';
        ctx.font = `700 34px ${tvFont()}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), w / 2, h / 2 + 2);
      }, false),
    });
    const dial = add(rack, new THREE.PlaneGeometry(1.44, 0.44), clock, -1.68, -0.3, 2.1);
    dial.rotation.y = -Math.PI / 2;
    dial.castShadow = false;
    const unlit = new THREE.MeshBasicMaterial({ color: LAMP_OFF, toneMapped: false });
    for (let i = 0; i < 5; i++) {
      const z = -0.9 + (i - 2) * 0.62;
      const lamp = new THREE.MeshBasicMaterial({ color: LAMP_OFF, toneMapped: false });
      const halo = new THREE.MeshBasicMaterial({
        map: glow, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false, visible: false,
      });
      lights.push({ lamp, halo });
      add(rack, new THREE.BoxGeometry(0.3, 1.5, 0.42), ink, -1.52, -0.8, z);
      for (const y of [-0.27, -0.62, -0.97, -1.32]) {
        const discs = y < -0.8 ? ([[0.16, lamp, -1.68], [0.42, halo, -1.72]] as const) : ([[0.16, unlit, -1.68]] as const);
        for (const [radius, material, x] of discs) {
          const disc = add(rack, new THREE.CircleGeometry(radius, 16), material, x, y, z);
          disc.rotation.y = -Math.PI / 2;
          disc.castShadow = disc.receiveShadow = false;
        }
      }
    }
  }
  /** Écart exact du premier rail rencontré en partant de l'axe (m) ; Infinity s'il n'y en a pas. */
  const barrierAt = (u: number, side: number) => {
    const [cx, cz] = at(path, u).map((v) => v * M);
    const t = dir(path, u, 14);
    const [nx, nz] = [-t[1] * side, t[0] * side];
    let best = Infinity;
    for (const l of decor.rails) {
      for (let i = 0; i + 3 < l.length; i += 2) {
        const [ax, az] = [l[i] - cx, l[i + 1] - cz];
        const [ex, ez] = [l[i + 2] - l[i], l[i + 3] - l[i + 1]];
        const cross = nx * ez - nz * ex;
        if (Math.abs(cross) < 1e-6) continue;
        const offset = (ax * ez - az * ex) / cross;
        const along = (ax * nz - az * nx) / cross;
        if (offset > 0 && along >= 0 && along <= 1) best = Math.min(best, offset);
      }
    }
    return best;
  };
  for (const meters of [150, 100, 50]) {
    const face = matte({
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
      // Barrière proche : le panneau tient dessus. Sinon il est posé dans l'herbe, un peu incliné, comme un chevalet.
      const barrier = barrierAt(u, side);
      const onBarrier = barrier < 16;
      const group = place(u, side * (onBarrier ? barrier - 0.4 : HALF_WIDTH + 3.2));
      if (onBarrier) group.position.y = floorAt(group.position.x, group.position.z);
      const board = new THREE.Group();
      board.position.y = onBarrier ? 1.52 : 0.44;
      board.rotation.z = onBarrier ? 0 : -0.16;
      group.add(board);
      add(board, new THREE.PlaneGeometry(1.35, 1), face, -0.05, 0, 0).rotation.y = -Math.PI / 2;
      add(board, new THREE.BoxGeometry(0.06, 1, 1.35), ink, 0, 0, 0);
    }
  }
  /* Mâts d'éclairage le long des tribunes, tour en treillis, postes de commissaires. */
  {
    const { solid } = shell;
    const turned = (u: number, side: number) => {
      const [tx, tz] = dir(path, u, 14);
      return -Math.atan2(tz, tx) + (side > 0 ? 0 : Math.PI);
    };
    const roads = decor.ways.flatMap(([half, l]) => resample(l, 4).map(([x, z]) => ({ x, z, half })));
    /** Place libre : hors de la piste, des voies et des tribunes. */
    const free = (x: number, z: number, room: number) =>
      nearest(x, z).distance > 13 &&
      !roads.some((r) => Math.hypot(r.x - x, r.z - z) < r.half + room) &&
      !decor.stands.some((s) => Math.hypot(s.x - x, s.z - z) < s.l / 2 + room);
    for (let meters = -195; meters <= 260; meters += 65) {
      const u = index(meters / step);
      const [x, y, z] = pointAt(u, freeWidth(u, 1) + 3);
      if (!free(x, z, 0.5)) continue;
      solid.place([x, y, z], turned(u, 1));
      buildMast(solid, 17, REAL_PALETTE);
    }
    for (const b of bends) {
      if (b.peak < 1 / 220) continue;
      const u = index(b.start - 12 / step);
      const [x, y, z] = pointAt(u, -b.side * (freeWidth(u, -b.side) + 5));
      if (!free(x, z, 2)) continue;
      solid.place([x, y + 0.2, z], turned(u, -b.side));
      buildMarshalPost(solid, REAL_PALETTE);
    }
    // Tour de télévision près des tribunes J et K, visible sur les vidéos embarquées.
    const tower = decor.stands.find((s) => s.n === 'J');
    if (tower) {
      const [x, z] = [tower.x - Math.cos(tower.a) * 24, tower.z - Math.sin(tower.a) * 24];
      solid.place([x, floorAt(x, z), z], tower.a);
      truss(solid, [0, -2, 0], [0, 27, 0], 2.6, '#55595c', 0.14);
      solid.box([-2, 27, -2], [2, 27.2, 2], REAL_PALETTE.steel, { closed: true });
    }
    solid.place();
    const built = matte({ map: buildAtlas(anisotropy), vertexColors: true });
    const windows = new THREE.MeshStandardMaterial({ color: '#34444c', roughness: 0.12, metalness: 0.35, envMapIntensity: 1.1 });
    add(fixed, solid.geometry(), built);
    add(fixed, shell.glass.geometry(), windows).castShadow = false;
  }
  yield;
  mergeStatic(fixed);
  yield;
  for (const mesh of [ground, ...fixed.children]) {
    if (mesh instanceof THREE.Mesh && mesh.geometry.index?.count > TILE_FROM) splitInTiles(mesh, TILE);
  }

  yield;
  addTrees(scene, decor.trees, groundHeight, random, { lite, anisotropy });

  // Tout le décor est immobile : ses matrices ne sont calculées qu'une fois.
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    // Du dessus vers le dessous : le décor, les peintures, puis la piste et l'herbe, qui ne sont calculées que là où on les voit.
    if (object instanceof THREE.Mesh && object !== sky && !object.material.transparent) {
      if (object.castShadow) object.renderOrder = -15;
      else if (object.material.polygonOffset) object.renderOrder = object.material.polygonOffsetFactor - 7;
    }
    if (object !== sun && object !== sun.target && object !== sky) object.matrixAutoUpdate = false;
  });

  return {
    scene,
    /** Position de la voiture sur sa trajectoire (m). */
    carAt(u: number): [number, number, number] {
      const [x, z] = linePoint(u);
      return [x * M, trackHeight(u), z * M];
    },
    /** Allume les `lit` premières colonnes du portique. */
    setLights(lit: number) {
      lights.forEach(({ lamp, halo }, i) => {
        lamp.color.set(i < lit ? LAMP_ON : LAMP_OFF);
        halo.visible = i < lit;
      });
    },
    /** Ciel centré sur la caméra, ombres calculées sur `half` mètres autour de `center`. */
    follow(center: THREE.Vector3, camera: THREE.Vector3, half: number) {
      sky.position.copy(camera);
      // Déplacement par paliers de quelques texels, pour que les ombres ne tremblent pas.
      const q = ((half * 2) / sun.shadow.mapSize.x) * 8;
      const x = Math.round(center.x / q) * q;
      const z = Math.round(center.z / q) * q;
      sun.position.set(x - 60, center.y + 78, z + 48);
      sun.target.position.set(x, center.y, z);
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

type Built<T> = T extends Generator<unknown, infer R> ? R : never;
export type RealWorld = Built<ReturnType<typeof buildRealWorld>>;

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

/** Côté d'une dalle d'arbres (m). */
const GROVE = 380;

/** Arbres : trois silhouettes, réparties en dalles pour n'afficher que celles du champ. */
function addTrees(scene: THREE.Scene, trees: number[], groundHeight: Track['groundHeight'], random: () => number, { lite, anisotropy }: Quality) {
  const material = foliageMaterial(anisotropy, (options) => matte(options, 0.4));
  const looks = {
    round: { light: '#ffffff', dark: '#5d6656', trunk: '#8a7460' },
    tall: { light: '#fbffe9', dark: '#626d52', trunk: '#8d7c66' },
    pine: { light: '#d5e2d6', dark: '#4a5850', trunk: '#8a6a52' },
  };
  const cells = new Map<string, number[]>();
  for (let i = 0; i < trees.length; i += 3 * (lite ? 2 : 1)) {
    const [x, z] = [trees[i], trees[i + 1]];
    // Les espèces poussent par bosquets, avec quelques intrus.
    const grove = Math.sin(x * 0.011 + 1) * Math.cos(z * 0.014) + (random() - 0.5) * 1.1;
    const species = grove > 0.45 ? 'pine' : grove < -0.5 ? 'tall' : 'round';
    const key = `${species},${Math.floor(x / GROVE)},${Math.floor(z / GROVE)}`;
    const cell = cells.get(key);
    if (cell) cell.push(i);
    else cells.set(key, [i]);
  }
  const placed = new THREE.Object3D();
  const color = new THREE.Color();
  for (const species of SPECIES) {
    const geometry = treeGeometry(species, looks[species], lite);
    cells.forEach((list, key) => {
      if (!key.startsWith(species)) return;
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((i, j) => {
        const height = trees[i + 2] * (species === 'round' ? 1.2 : 1.45);
        const k = random();
        placed.position.set(trees[i], groundHeight(trees[i] / M, trees[i + 1] / M) - 0.25, trees[i + 1]);
        placed.rotation.y = k * 6;
        placed.scale.set(height, height * (0.9 + k * 0.25), height);
        placed.updateMatrix();
        mesh.setMatrixAt(j, placed.matrix);
        const hue = { round: 0.23, tall: 0.2, pine: 0.31 }[species];
        mesh.setColorAt(j, color.setHSL(hue + k * 0.045, species === 'pine' ? 0.24 : 0.38, 0.27 + random() * 0.08));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
    });
  }
}
