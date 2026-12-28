import * as THREE from 'three';
import { TRACK_LENGTH_M } from '../circuit';
import type { TelemetrySample } from '../telemetry';
import { clamp, ease, mix, seeded, smoothstep, type Pt } from './math';
import { blockGeometry, canvasTexture, geometryFrom, gridIndex, hasDarkSeats, mergeStatic, seatTexture, standGeometry } from './meshes';
import { M, N, type Track } from './track';
import type { Decor, Quality } from './types';

/** Demi-largeur de la piste, élargie elle aussi. */
const HALF_WIDTH = 0.24;
/** Échelle verticale des bâtiments (unités par mètre). */
const BUILDING_SCALE = 1.7 / M;

type Offset = number | ((k: number) => number);
type RibbonOptions = { shadow?: boolean; cols?: number; tile?: number; parent?: THREE.Object3D };

/** Tribune de la maquette ; `down` va de 0 (debout) à 1 (rentrée dans le sol). */
export type Stand = { mesh: THREE.Mesh; name: string; x: number; z: number; down: number };

export const standard = (color: THREE.ColorRepresentation, roughness = 0.7, envMapIntensity = 0.62) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, envMapIntensity });

export const addMesh = (
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  [x, y, z]: [number, number, number] = [0, 0, 0],
  shadow = true,
) => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = shadow;
  parent.add(mesh);
  return mesh;
};

const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);

/** Éclairage de studio : trois panneaux autour de la maquette. */
function buildEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color('#dcdcda');
  const panel = (level: number, position: [number, number, number], size: [number, number, number]) => {
    const mesh = new THREE.Mesh(box(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color(level, level, level) }));
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    studio.add(mesh);
  };
  panel(5, [0, 6, 1], [7, 3, 0.1]);
  panel(2.4, [-7, 2, 2], [2, 6, 0.1]);
  panel(0.25, [6, 0, -4], [6, 5, 0.1]);
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(studio, 0.04);
  generator.dispose();
  return texture;
}

/**
 * Terrain blanc : ombres, modelé et courbes de niveau tous les 2,5 m (plus marquées tous les 10 m),
 * qui s'effacent loin de la piste.
 */
function terrainMaterial(): THREE.ShadowMaterial {
  const material = new THREE.ShadowMaterial({ transparent: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 info;\nvarying vec2 vInfo;\nvarying vec3 vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInfo = info;\nvUp = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vInfo;\nvarying vec3 vUp;')
      .replace(
        '#include <fog_fragment>',
        `
        float near = 1. - smoothstep(1.6, 6.5, vInfo.y);
        float slope = dot(normalize(vUp), normalize(vec3(-9., 20., 7.))) - .868;
        float level = vInfo.x / 2.5;
        float width = fwidth(level);
        float line = abs(fract(level - .5) - .5) / max(width, 1e-4);
        float major = step(mod(floor(level + .5) + .1, 4.), .5);
        float c = 1. - (1. - getShadowMask()) * .2;
        c += clamp(slope * 1.3, -.24, 0.) * near;
        c -= (1. - smoothstep(.5 + major * .5, 1.4 + major * .6, line)) * (.13 + major * .17) * near * (1. - smoothstep(.25, .6, width));
        gl_FragColor = vec4(vec3(mix(c, 1., smoothstep(fogNear, fogFar, vFogDepth))), 1.);
        `,
      );
  };
  return material;
}

/** Largeur libre jusqu'au rail, lissée sans jamais dépasser la vraie largeur (bacs à graviers sans à-coups). */
function smoothFreeWidth(free: number[]): number[] {
  const run = (values: number[], reduce: (window: number[]) => number) =>
    values.map((_, i) => reduce(Array.from({ length: 11 }, (__, j) => values[(i + (j - 5) * 2 + values.length) % values.length])));
  return run(
    run(free, (w) => Math.min(...w)),
    (w) => w.reduce((a, b) => a + b, 0) / w.length,
  );
}

/** Maquette blanche de Magny-Cours : terrain, piste, tribunes, bâtiments et relief de vitesse. */
export function buildModel(
  renderer: THREE.WebGLRenderer,
  track: Track,
  decor: Decor,
  samples: TelemetrySample[],
  { lite, anisotropy }: Quality,
) {
  const { path, at, dir, uOf, unit, step, grid } = track;
  /** Altitude (m) → hauteur dans la maquette, à la même échelle que les distances : 29 m de dénivelé, 6 % de pente au plus. */
  const lift = (height: number) => (height - 7.2) / M;
  const heightAt = (u: number) => lift(track.trackHeight(u));
  const ground = (x: number, z: number) => lift(track.groundHeight(x, z));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#fff');
  const fog = new THREE.Fog('#fff', 100, 400);
  scene.fog = fog;
  scene.environment = buildEnvironment(renderer);
  const sun = new THREE.DirectionalLight('#fff', 1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(lite ? 1536 : 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 4;
  scene.add(sun, sun.target);

  const ink = standard('#141414', 0.7, 0.35);
  const white = standard('#ffffff', 0.8);
  /** Décor immobile, fusionné par matière. */
  const fixed = new THREE.Group();
  scene.add(fixed);
  const group = (parent: THREE.Object3D) => {
    const g = new THREE.Group();
    parent.add(g);
    return g;
  };

  /* ——— Terrain ——— */
  {
    const n = grid.cols * grid.rows;
    const position = new Float32Array(n * 3);
    const info = new Float32Array(n * 2);
    for (let j = 0, k = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.cols; i++, k++) {
        const height = grid.heights[k] / 100;
        const distance = grid.distances[k] / 20;
        const sink = 0.035 * (1 - smoothstep(1.7, 2.6, distance));
        position.set([grid.x + i * grid.step, lift(height) - sink, grid.z + j * grid.step], k * 3);
        info.set([height, distance], k * 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('info', new THREE.BufferAttribute(info, 2));
    geometry.setIndex(new THREE.BufferAttribute(gridIndex(grid.cols, grid.rows), 1));
    geometry.computeVertexNormals();
    addMesh(scene, geometry, terrainMaterial()).castShadow = false;
  }

  /** Ruban entre deux positions du tour, d'un écart à l'autre de l'axe ; cols > 1 : épouse le terrain. */
  const ribbon = (from: number, to: number, a: Offset, b: Offset, y: number, material: THREE.Material, options: RibbonOptions = {}) => {
    const { shadow = false, cols = 1, tile = 0, parent = fixed } = options;
    const rows = Math.ceil(Math.abs(to - from) / 2);
    const position: number[] = [];
    const normal: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    const resolve = (offset: Offset, k: number) => (typeof offset === 'function' ? offset(k) : offset);
    const rightwards = resolve(b, 0.5) > resolve(a, 0.5);
    for (let i = 0; i <= rows; i++) {
      const k = i / rows;
      const u = mix(from, to, k);
      const p = at(path, u);
      const t = dir(path, u);
      for (let j = 0; j <= cols; j++) {
        const offset = mix(resolve(a, k), resolve(b, k), j / cols);
        const x = p[0] - t[1] * offset;
        const z = p[1] + t[0] * offset;
        position.push(x, y + (cols > 1 && j ? ground(x, z) : heightAt(u)), z);
        normal.push(0, 1, 0);
        uv.push(j / cols, tile ? ((u - from) * unit) / tile : 0);
        if (i < rows && j < cols) {
          const w = cols + 1;
          const r = i * w + j;
          index.push(...(rightwards ? [r, r + 1, r + w, r + 1, r + w + 1, r + w] : [r, r + w, r + 1, r + 1, r + w, r + w + 1]));
        }
      }
    }
    material.side = THREE.DoubleSide;
    const mesh = addMesh(parent, geometryFrom({ position, normal, uv, index }), material, [0, 0, 0], false);
    mesh.receiveShadow = shadow;
    return mesh;
  };

  /* ——— Piste, bacs à graviers, vibreurs et rails ——— */
  ribbon(0, N, -HALF_WIDTH, HALF_WIDTH, 0.03, standard('#101010', 0.9, 0.22), { shadow: true });
  const edge = new THREE.MeshBasicMaterial({ color: '#d8d8d6' });
  for (const s of [-1, 1]) ribbon(0, N, s * (HALF_WIDTH - 0.022), s * (HALF_WIDTH - 0.038), 0.034, edge);
  {
    const gravel = standard('#e3d6b8', 1, 0.5);
    const free = smoothFreeWidth(decor.free);
    const freeAt = (u: number, side: number) => {
      const i = Math.round(track.index(u) / 4) % (free.length / 2);
      return free[i * 2 + (side > 0 ? 1 : 0)] / M;
    };
    for (const b of track.bends) {
      if (b.peak <= 1 / 150) continue;
      const from = b.start - 30 / step;
      const to = b.end + 34 / step;
      const side = -b.side;
      const outer = (k: number) => {
        const room = Math.max(0, Math.min(freeAt(mix(from, to, k), side) - 0.1, 1.35) - HALF_WIDTH);
        return side * (HALF_WIDTH + 0.02 + room * smoothstep(0, 1.1, Math.min(k, 1 - k) * (to - from) * unit));
      };
      ribbon(from, to, side * HALF_WIDTH, outer, 0.008, gravel, { shadow: true, cols: 6 });
    }
  }
  {
    const kerb = standard('#ffffff');
    kerb.map = canvasTexture(8, 64, anisotropy, (ctx, w, h) => {
      ctx.fillStyle = '#c4161c';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#efeeec';
      ctx.fillRect(0, 0, 6, 24);
    });
    for (const { start, end, side } of track.kerbs) {
      const length = (end - start) * unit;
      const outer = (k: number) => side * (HALF_WIDTH + 0.075 * smoothstep(0, 0.12, Math.min(k, 1 - k) * length));
      ribbon(start, end, side * HALF_WIDTH, outer, 0.036, kerb, { shadow: true, tile: 0.3 });
    }
  }
  {
    const position: number[] = [];
    const index: number[] = [];
    // La piste de la maquette est plus large que la vraie : les rails sont tenus à l'écart.
    const pushAway = (x: number, z: number): Pt => {
      let best = Infinity;
      let nearest = path[0];
      for (let i = 0; i < N; i += 4) {
        const d = (path[i][0] - x) ** 2 + (path[i][1] - z) ** 2;
        if (d < best) {
          best = d;
          nearest = path[i];
        }
      }
      const distance = Math.sqrt(best);
      if (distance >= 0.39 || distance <= 0.01) return [x, z];
      const k = 0.39 / distance;
      return [nearest[0] + (x - nearest[0]) * k, nearest[1] + (z - nearest[1]) * k];
    };
    for (const line of decor.rails) {
      for (let i = 0; i < line.length; i += 2) {
        const [x, z] = pushAway(line[i] / M, line[i + 1] / M);
        const y = ground(x, z);
        const k = position.length / 3;
        position.push(x, y - 0.05, z, x, y + 0.055, z);
        if (i < line.length - 2) index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const rail = standard('#cfcdc6', 0.8);
    rail.side = THREE.DoubleSide;
    addMesh(fixed, geometryFrom({ position, index }), rail).receiveShadow = false;
  }

  /* ——— Ligne d'arrivée : damier, portique et feux ——— */
  const slopeAt = (u: number, h = 6) => Math.atan2(heightAt(u + h) - heightAt(u - h), 2 * h * unit);
  const lamps = standard('#3a0c0d', 0.3);
  lamps.emissive = new THREE.Color('#e5322b');
  {
    const line = group(fixed);
    const p = at(path, 0);
    const t = dir(path, 0, 12);
    line.position.set(p[0], heightAt(0), p[1]);
    line.rotation.set(0, -Math.atan2(t[1], t[0]), slopeAt(0, 30));
    const checks = ['#fff', '#141414'].map((color) => new THREE.MeshBasicMaterial({ color }));
    const cell = HALF_WIDTH / 4;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 8; j++) {
        const square = addMesh(line, new THREE.PlaneGeometry(0.06, cell), checks[(i + j) % 2], [(i - 1) * 0.06, 0.037, (j - 3.5) * cell], false);
        square.rotation.x = -Math.PI / 2;
      }
    }
    const gantry = group(line);
    gantry.position.x = 0.32;
    gantry.scale.setScalar(0.56);
    for (const s of [-1, 1]) addMesh(gantry, box(0.09, 1.95, 0.09), ink, [0, 0.77, s * 0.68]);
    addMesh(gantry, box(0.12, 0.2, 1.45), ink, [0, 1.72, 0]);
    for (let i = 0; i < 5; i++) {
      const z = (i - 2) * 0.245;
      addMesh(gantry, box(0.13, 0.36, 0.19), ink, [0, 1.44, z]);
      for (const y of [1.53, 1.36]) {
        for (const s of [-1, 1]) {
          const lamp = addMesh(gantry, new THREE.CylinderGeometry(0.062, 0.062, 0.02, 20), lamps, [s * 0.07, y, z], false);
          lamp.rotation.z = Math.PI / 2;
        }
      }
    }
  }

  /* ——— Tribunes, bâtiments et passerelles : emprises exactes, hauteurs accentuées ——— */
  const stands: Stand[] = [];
  /** Points bas et haut du terrain sous une emprise en mètres. */
  const groundRange = (footprint: number[]) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < footprint.length; i += 2) {
      const h = ground(footprint[i] / M, footprint[i + 1] / M);
      min = Math.min(min, h);
      max = Math.max(max, h);
    }
    return { min, max };
  };
  {
    const seats = [false, true].map((dark) => {
      const material = standard('#ffffff', 0.85, 0.75);
      material.map = seatTexture(dark, anisotropy);
      return material;
    });
    for (const s of decor.stands) {
      const c = Math.cos(s.a);
      const d = Math.sin(s.a);
      const fx = s.x + (c * s.d) / 2;
      const fz = s.z + (d * s.d) / 2;
      const { max } = groundRange([fx - (d * s.l) / 2, fz + (c * s.l) / 2, fx, fz, fx + (d * s.l) / 2, fz - (c * s.l) / 2]);
      const mesh = addMesh(scene, standGeometry(s.l, s.d, 8), seats[hasDarkSeats(s.n) ? 1 : 0], [fx / M, max, fz / M]);
      mesh.scale.set(1 / M, BUILDING_SCALE, 1 / M);
      mesh.rotation.y = Math.atan2(-c, -d);
      stands.push({ mesh, name: s.n, x: s.x / M, z: s.z / M, down: 0 });
    }
  }
  {
    const roof = standard('#cfd0cf', 0.8);
    const buildings = group(fixed);
    buildings.scale.set(1 / M, BUILDING_SCALE, 1 / M);
    for (const b of decor.build) {
      if (track.groundDistance(b.p[0] / M, b.p[1] / M) > 5) continue;
      const { min, max } = groundRange(b.p);
      const top = max / BUILDING_SCALE;
      addMesh(buildings, blockGeometry(b.p, min / BUILDING_SCALE - 2, top + b.h), b.pit ? white : roof);
      if (!b.pit) continue;
      // Bandes noires des stands : garages puis vitrages de l'étage.
      addMesh(buildings, blockGeometry(b.p, top + 1, top + 4, 0.5), ink);
      addMesh(buildings, blockGeometry(b.p, top + 7, top + 9.5, 0.5), ink);
    }
    for (const bridge of decor.bridges) {
      const [ax, az, bx, bz] = bridge;
      const length = Math.hypot(bx - ax, bz - az) / M;
      const deck = group(fixed);
      deck.position.set((ax + bx) / 2 / M, groundRange(bridge).max + 0.46, (az + bz) / 2 / M);
      deck.rotation.y = -Math.atan2(bz - az, bx - ax);
      addMesh(deck, box(length, 0.05, 0.12), white);
      for (const s of [-1, 1]) addMesh(deck, box(0.05, 0.9, 0.1), white, [s * (length / 2 - 0.03), -0.47, 0]);
    }
  }

  const bars = buildSpeedBars(track, samples, heightAt);
  scene.add(bars.mesh);

  return {
    scene,
    fog,
    sun,
    fixed,
    ink,
    white,
    lamps,
    stands,
    bars,
    ground,
    heightAt,
    slopeAt,
    /** Secteur d'un projet, en rouge comme sur la carte. */
    sector(from: number, to: number) {
      const material = new THREE.MeshBasicMaterial({ color: '#c4161c' });
      return ribbon(uOf(from), uOf(to), -0.09, 0.09, 0.04, material, { parent: scene });
    },
    /** Fait rentrer les tribunes dans le sol selon leur `down`. */
    applyStands() {
      for (const { mesh, down } of stands) {
        mesh.visible = down < 0.98;
        mesh.scale.y = BUILDING_SCALE * Math.max(1 - down, 0.001);
      }
    },
  };
}

export type Model = ReturnType<typeof buildModel>;

/** Relief de vitesse : une barre tous les 10 m, hauteur = vitesse, rouge = freinage. */
function buildSpeedBars({ path, at, dir, uOf }: Track, samples: TelemetrySample[], heightAt: (u: number) => number) {
  const count = Math.round(TRACK_LENGTH_M / 10);
  const top = Math.max(...samples.map((s) => s.speed));
  const mesh = new THREE.InstancedMesh(
    box(0.075, 1, 0.16),
    new THREE.MeshStandardMaterial({ roughness: 0.7, envMapIntensity: 0.5 }),
    count,
  );
  const heights: number[] = [];
  const bases: number[] = [];
  const placed = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0, s = 0; i < count; i++) {
    while (s < samples.length - 1 && (samples[s].distance ?? 0) < i * 10) s++;
    const u = uOf(i * 10);
    const p = at(path, u);
    const t = dir(path, u);
    heights.push((samples[s].speed / top) * 2.5);
    bases.push(heightAt(u));
    placed.position.set(p[0], bases[i], p[1]);
    placed.rotation.y = -Math.atan2(t[1], t[0]);
    placed.updateMatrix();
    mesh.setMatrixAt(i, placed.matrix);
    mesh.setColorAt(i, color.set(samples[s].brake > 0.08 ? '#c4161c' : '#262626'));
  }
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.position.y = 0.04;
  mesh.visible = false;

  let grown = -1;
  return {
    mesh,
    /** Le relief se lève dans le sens du tour : seule l'échelle en y change. */
    grow(k: number) {
      mesh.visible = k > 0;
      if (!mesh.visible || k === grown) return;
      grown = k;
      const matrices = mesh.instanceMatrix.array;
      for (let i = 0; i < count; i++) {
        const height = ease((k * 1.35 - i / count) / 0.35) * heights[i];
        matrices[i * 16 + 5] = Math.max(height, 0.001);
        matrices[i * 16 + 13] = bases[i] + height / 2;
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

type Segment = [THREE.Vector3, THREE.Vector3];

/** Arbres de maquette, hors piste et hors champ des écrans (`sightLines`). */
export function addModelTrees(model: Model, { path }: Track, decor: Decor, sightLines: Segment[], lite: boolean): void {
  const random = seeded(5);
  const distanceTo = (x: number, z: number, [a, b]: Segment) => {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const k = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz));
    return Math.hypot(x - a.x - dx * k, z - a.z - dz * k);
  };
  const finish = new THREE.Vector3(path[0][0], 0, path[0][1]);
  const straight: Segment = [finish, new THREE.Vector3(path[330][0], 0, path[330][1])];
  const buildings = decor.build.map(({ p }) => {
    const n = p.length / 2;
    let x = 0;
    let z = 0;
    for (let i = 0; i < p.length; i += 2) {
      x += p[i] / n;
      z += p[i + 1] / n;
    }
    let radius = 0;
    for (let i = 0; i < p.length; i += 2) radius = Math.max(radius, Math.hypot(p[i] - x, p[i + 1] - z));
    return { x: x / M, z: z / M, radius: radius / M + 0.4 };
  });

  const spots: { x: number; z: number; size: number }[] = [];
  const isFree = (x: number, z: number) => {
    let distance = 9;
    for (let i = 0; i < N; i += 12) distance = Math.min(distance, Math.hypot(x - path[i][0], z - path[i][1]));
    return (
      distance >= 1.25 &&
      distance <= 4.2 &&
      Math.hypot(x - finish.x, z - finish.z) >= 3.2 &&
      distanceTo(x, z, straight) >= 3.2 &&
      !model.stands.some((s) => Math.hypot(s.x - x, s.z - z) < 1.5) &&
      !buildings.some((b) => Math.hypot(b.x - x, b.z - z) < b.radius) &&
      !sightLines.some((segment) => distanceTo(x, z, segment) < 3.6) &&
      !spots.some((s) => Math.hypot(s.x - x, s.z - z) < 0.75)
    );
  };
  for (let tries = 0; tries < 4000 && spots.length < (lite ? 120 : 210); tries++) {
    const x = (random() - 0.5) * 37;
    const z = (random() - 0.5) * 27;
    if (isFree(x, z)) spots.push({ x, z, size: 0.55 + random() * 0.6 });
  }

  const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.29, lite ? 2 : 3), standard('#e9e8e3', 0.95), spots.length);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.025, 0.03, 0.5, 6), standard('#cfcdc6'), spots.length);
  const placed = new THREE.Object3D();
  spots.forEach(({ x, z, size }, i) => {
    const y = model.ground(x, z);
    placed.scale.setScalar(size);
    placed.position.set(x, y + 0.22 * size, z);
    placed.updateMatrix();
    trunks.setMatrixAt(i, placed.matrix);
    placed.position.y = y + 0.7 * size;
    placed.scale.set(size, size * 1.12, size);
    placed.updateMatrix();
    crowns.setMatrixAt(i, placed.matrix);
  });
  crowns.castShadow = trunks.castShadow = crowns.receiveShadow = true;
  model.scene.add(crowns, trunks);
}

/** Fusionne le décor immobile, une fois tout en place. */
export function freezeModel({ scene, fixed }: Model): void {
  mergeStatic(fixed);
  scene.updateMatrixWorld(true);
  fixed.traverse((object) => {
    object.matrixAutoUpdate = false;
  });
}
