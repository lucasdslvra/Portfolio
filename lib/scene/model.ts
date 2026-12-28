import * as THREE from 'three';
import { TRACK_LENGTH_M } from '../circuit';
import type { TelemetrySample } from '../telemetry';
import { clamp, ease, mix, seeded, smoothstep, type Pt } from './math';
import { crossings, drawFootprints, facesTrack, offTrack } from './edges';
import { foliageMaterial, leafTexture, SPECIES, treeGeometry } from './foliage';
import { matte, type Surface } from './matte';
import { buildBridge, buildHouse, buildPits, buildStand, MODEL_PALETTE } from './kit';
import { createRanges, layoutOf, tiles } from './blocks';
import { createGrove } from './forest';
import { canvasTexture, compact, geometryFrom, gridIndex, mergeStatic } from './meshes';
import { trimSheet, createParts } from './parts';
import { bakeOcclusion, occlusionMap, type OcclusionMap } from './realism';
import { M, N, type Track } from './track';
import type { Decor, Quality } from './types';
import { createVisibility, type Visibility } from './visibility';

/** Demi-largeur de la piste, élargie elle aussi. */
const HALF_WIDTH = 0.24;
/** Côté des dalles du terrain, affichées ou écartées d'un bloc. */
const TILE = 5;
/** Échelle verticale des bâtiments (unités par mètre). */
const BUILDING_SCALE = 1.7 / M;

type Offset = number | ((k: number) => number);
type RibbonOptions = { shadow?: boolean; cols?: number; tile?: number; parent?: THREE.Object3D };

/** Tribune de la maquette ; `down` va de 0 (debout) à 1 (rentrée dans le sol). */
export type Stand = { mesh: THREE.Mesh; name: string; x: number; z: number; down: number };

export const standard = (color: THREE.ColorRepresentation, roughness = 0.7, envMapIntensity = 0.62) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, envMapIntensity });

/** Matière mate de la maquette. */
const flat = (color: THREE.ColorRepresentation, ambience = 0.62, surface?: Surface) => matte({ color }, ambience, 'studio', { surface });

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
 * qui s'effacent loin de la piste. `occlusion` : pénombre au pied des bâtiments, des rails et des arbres.
 */
function terrainMaterial(occlusion: OcclusionMap): THREE.ShadowMaterial {
  const material = new THREE.ShadowMaterial({ transparent: false });
  // fwidth : à demander explicitement sur les vieux navigateurs, en WebGL 1.
  Object.assign(material, { extensions: { derivatives: true } });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uOccluder: occlusion.texture, uOccluderBounds: occlusion.bounds });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 info;\nuniform vec4 uOccluderBounds;\nvarying vec2 vInfo;\nvarying vec2 vPlan;\nvarying vec3 vUp;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vInfo = info;
        vPlan = vec2(position.x - uOccluderBounds.x, uOccluderBounds.w - position.z + uOccluderBounds.y) / uOccluderBounds.zw;
        vUp = normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uOccluder;\nvarying vec2 vInfo;\nvarying vec2 vPlan;\nvarying vec3 vUp;')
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
        c -= dot(texture2D(uOccluder, vPlan).rg, vec2(.13, .12));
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
  const ground = (x: number, z: number) => lift(track.mapHeight(x, z));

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
  const white = flat('#ffffff');
  /** Tout ce qui est construit : une seule matière, teintée par sommet. */
  const built = flat('#ffffff', 0.7);
  built.vertexColors = true;
  built.map = trimSheet(anisotropy);
  /** Décor immobile, fusionné par matière. */
  const fixed = new THREE.Group();
  scene.add(fixed);
  const group = (parent: THREE.Object3D) => {
    const g = new THREE.Group();
    parent.add(g);
    return g;
  };

  /** Ce qui ne dessine que sa partie visible, à chaque image. */
  const sorted: { select: (visibility: Visibility) => void }[] = [];
  const visibility = createVisibility();

  /* ——— Terrain ——— */
  const occlusion = occlusionMap(grid.x, grid.z, (grid.cols - 1) * grid.step, (grid.rows - 1) * grid.step);
  {
    const n = grid.cols * grid.rows;
    const position = new Float32Array(n * 3);
    const info = new Float32Array(n * 2);
    for (let j = 0, k = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.cols; i++, k++) {
        const height = grid.heights[k];
        const distance = grid.distances[k] / 20;
        const sink = 0.035 * (1 - smoothstep(1.7, 2.6, distance));
        position.set([grid.x + i * grid.step, lift(height) - sink, grid.z + j * grid.step], k * 3);
        info.set([height, distance], k * 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('info', new THREE.BufferAttribute(info, 2));
    // Loin de la piste et des écrans, le terrain se confond avec le fond blanc : ces mailles-là ne sont pas dessinées.
    const faded = (k: number) => info[k * 2 + 1] > 11;
    const visible: number[] = [];
    const cells = gridIndex(grid.cols, grid.rows);
    for (let i = 0; i < cells.length; i += 3) {
      const [a, b, c] = [cells[i], cells[i + 1], cells[i + 2]];
      if (!(faded(a) && faded(b) && faded(c))) visible.push(a, b, c);
    }
    const blocks = tiles(position, visible, TILE);
    geometry.setIndex(blocks.flatMap(({ index }) => index));
    geometry.computeVertexNormals();
    const mesh = addMesh(scene, compact(geometry), terrainMaterial(occlusion));
    mesh.castShadow = false;
    sorted.push(createRanges(renderer, mesh, layoutOf(position, blocks)));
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
  const asphalt = flat('#121212', 0.28, { kind: 'ground', tile: 0.22, grain: 0.7, patches: 0.5, relief: 0.5, wear: 0.3 });
  ribbon(0, N, -HALF_WIDTH, HALF_WIDTH, 0.03, asphalt, { shadow: true });
  const edge = new THREE.MeshBasicMaterial({ color: '#d8d8d6' });
  for (const s of [-1, 1]) ribbon(0, N, s * (HALF_WIDTH - 0.022), s * (HALF_WIDTH - 0.038), 0.034, edge);
  {
    const gravel = flat('#e3d6b8', 0.5, { kind: 'ground', tile: 0.4, grain: 0.22, patches: 0.12, relief: 0.8 });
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
    const kerb = flat('#ffffff');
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
        position.push(x, y - 0.05, z, x, y + 0.036, z);
        if (i < line.length - 2) index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const rail = flat('#cfcdc6');
    rail.side = THREE.DoubleSide;
    addMesh(fixed, geometryFrom({ position, index }), rail).receiveShadow = false;
  }

  /* ——— Ligne d'arrivée : damier ——— */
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
  }

  /** Bâtiment assez proche de la piste pour figurer sur la maquette. */
  const isShown = ({ p }: Decor['build'][number]) => track.groundDistance(p[0] / M, p[1] / M) <= 5;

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
    for (const s of decor.stands) {
      const c = Math.cos(s.a);
      const d = Math.sin(s.a);
      const fx = s.x + (c * s.d) / 2;
      const fz = s.z + (d * s.d) / 2;
      const parts = createParts();
      // Sièges clairs partout : à cette taille, le damier des vraies tribunes ne serait que du bruit.
      buildStand(parts, { length: s.l, depth: s.d, foundation: 7, behind: 0, row: lite ? 1.5 : 1.15, dark: false }, MODEL_PALETTE);
      const { max } = groundRange([fx - (d * s.l) / 2, fz + (c * s.l) / 2, fx, fz, fx + (d * s.l) / 2, fz - (c * s.l) / 2]);
      const mesh = addMesh(scene, parts.geometry(), built, [fx / M, max, fz / M]);
      mesh.scale.set(1 / M, BUILDING_SCALE, 1 / M);
      // Rangs trop fins pour la carte d'ombres : leurs ombres sont déjà dans les teintes.
      mesh.receiveShadow = false;
      mesh.rotation.y = Math.atan2(-c, -d);
      stands.push({ mesh, name: s.n, x: s.x / M, z: s.z / M, down: 0 });
    }
  }
  {
    const shell = { solid: createParts(), glass: createParts() };
    const onTrack = facesTrack(track);
    decor.build.forEach((b, i) => {
      if (!isShown(b)) return;
      const { min, max } = groundRange(b.p);
      const at = { bottom: min / BUILDING_SCALE - 2, ground: max / BUILDING_SCALE, height: b.h };
      if (b.pit) buildPits(shell, b.p, at, onTrack, MODEL_PALETTE);
      else buildHouse({ solid: shell.solid, glass: shell.solid }, b.p, at, i, MODEL_PALETTE);
    });
    for (const bridge of decor.bridges) {
      const [ax, az, bx, bz] = bridge;
      // La piste de la maquette est élargie : le tablier est plus haut que le vrai pour laisser passer la voiture.
      const over = crossings(track, bridge);
      const road = Math.max(...over.map(({ u }) => heightAt(u)));
      const angle = -Math.atan2(bz - az, bx - ax);
      const length = Math.hypot(bx - ax, bz - az);
      const under = (end: number, out: number, along: number) => {
        const x = end * (length / 2 + out);
        const [gx, gz] = [(ax + bx) / 2 + x * Math.cos(angle) + along * Math.sin(angle), (az + bz) / 2 - x * Math.sin(angle) + along * Math.cos(angle)];
        return (ground(gx / M, gz / M) - road) / BUILDING_SCALE;
      };
      const wide = Math.min(under(-1, 0, 0), under(1, 0, 0)) > 1.5;
      shell.solid.place([(ax + bx) / 2, road / BUILDING_SCALE, (az + bz) / 2], angle);
      buildBridge(shell.solid, { length, deck: 8.2, half: wide ? 4 : 1.7, ground: under, piers: [] }, MODEL_PALETTE);
      const start = over.find(({ u }) => Math.min(u, N - u) * step < 60);
      if (!start) continue;
      const [cx, cz] = at(path, start.u);
      // Les feux du départ : cinq boîtiers étroits pendus sous la passerelle de la ligne droite des stands.
      const t = dir(path, 0, 12);
      const rack = group(fixed);
      rack.position.set(cx, road + (8.2 - 0.75) * BUILDING_SCALE, cz);
      rack.rotation.y = -Math.atan2(t[1], t[0]);
      for (let i = 0; i < 5; i++) {
        const z = (i - 2) * 0.05 - 0.05;
        addMesh(rack, box(0.03, 0.14, 0.036), ink, [-0.042, -0.068, z]);
        for (const y of [-0.035, -0.07, -0.105]) {
          for (const s of [-1, 1]) {
            const lamp = addMesh(rack, new THREE.CylinderGeometry(0.014, 0.014, 0.006, 12), lamps, [-0.042 + s * 0.017, y, z], false);
            lamp.rotation.z = Math.PI / 2;
          }
        }
      }
    }
    for (const [parts, material] of [[shell.solid, built], [shell.glass, ink]] as const) {
      addMesh(fixed, parts.geometry(), material).scale.set(1 / M, BUILDING_SCALE, 1 / M);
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
    /** Pénombre au sol autour des rails, des bâtiments et des arbres [x, z, hauteur…] ; pas des tribunes, qui rentrent dans le sol. */
    shadeGround(trees: number[]) {
      bakeOcclusion(renderer, occlusion, { size: 1024, near: 0.09, far: 0.42 }, (ctx) => {
        ctx.scale(1 / M, 1 / M);
        drawFootprints(ctx, { ...decor, build: decor.build.filter(isShown), stands: [], trees });
      });
    },
    sorted,
    /** Choisit ce qui sera dessiné, une fois la caméra et le soleil en place. */
    select(camera: THREE.PerspectiveCamera) {
      visibility.update(camera, sun);
      for (const part of sorted) part.select(visibility);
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
export function addModelTrees(model: Model, track: Track, decor: Decor, sightLines: Segment[], { lite, anisotropy }: Quality): void {
  const { path, groundDistance } = track;
  const isOff = offTrack(track, decor.rails);
  const random = seeded(5);
  /** Distance au segment, et position le long de lui (0 à 1). */
  const project = (x: number, z: number, [a, b]: Segment) => {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const k = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz));
    return { distance: Math.hypot(x - a.x - dx * k, z - a.z - dz * k), k };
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
  const isFree = (x: number, z: number, gap: number) => {
    const distance = groundDistance(x, z);
    return (
      distance >= 0.85 &&
      distance <= 4.2 &&
      Math.hypot(x - finish.x, z - finish.z) >= 3.2 &&
      project(x, z, straight).distance >= 3.2 &&
      !model.stands.some((s) => Math.hypot(s.x - x, s.z - z) < 1.5) &&
      !buildings.some((b) => Math.hypot(b.x - x, b.z - z) < b.radius) &&
      // Au pied de l'écran, un arbre le cacherait ; plus près de la caméra, il passe sous son regard.
      !sightLines.some((segment) => {
        const { distance, k } = project(x, z, segment);
        return distance < mix(2.5, 1.5, smoothstep(0.3, 0.7, k));
      }) &&
      !spots.some((s) => Math.hypot(s.x - x, s.z - z) < gap) &&
      isOff(x * M, z * M)
    );
  };
  // D'abord les vrais arbres relevés sur la carte, puis quelques bosquets autour.
  const total = lite ? 170 : 340;
  for (let i = 0; i < decor.trees.length && spots.length < total * 0.6; i += 3) {
    const [x, z] = [decor.trees[i] / M, decor.trees[i + 1] / M];
    if (isFree(x, z, 0.42)) spots.push({ x, z, size: decor.trees[i + 2] * BUILDING_SCALE * 1.45 });
  }
  for (let tries = 0; tries < 3000 && spots.length < total; tries++) {
    const x = (random() - 0.5) * 37;
    const z = (random() - 0.5) * 27;
    const crowd = 2 + Math.floor(random() * 4);
    for (let k = 0; k < crowd; k++) {
      const [px, pz] = [x + (random() - 0.5) * 1.5, z + (random() - 0.5) * 1.5];
      if (isFree(px, pz, 0.5)) spots.push({ x: px, z: pz, size: 0.45 + random() * 0.4 });
    }
  }

  const material = foliageMaterial(leafTexture(anisotropy), (options) => matte(options, 0.75, 'studio'));
  const placed = new THREE.Object3D();
  const matrices = new Float32Array(spots.length * 16);
  const boxes = new Float32Array(spots.length * 6);
  spots.forEach(({ x, z, size }, i) => {
    const y = model.ground(x, z);
    placed.position.set(x, y, z);
    placed.rotation.y = x * 7 + z * 3;
    placed.scale.setScalar(size);
    placed.updateMatrix();
    placed.matrix.toArray(matrices, i * 16);
    boxes.set([x - size / 2, y - size * 0.05, z - size / 2, x + size / 2, y + size * 1.08, z + size / 2], i * 6);
  });
  SPECIES.forEach((species, k) => {
    // Un pin et un arbre élancé pour trois arbres ronds.
    const own = spots.flatMap((_, i) => ([0, 1, 0, 2, 0][i % 5] === k ? [i] : []));
    const look = { light: '#ffffff', dark: '#b9b7b1', trunk: '#a9a7a0' };
    const grove = createGrove(treeGeometry(species, look, lite), material, { matrices, boxes, own });
    model.scene.add(grove.mesh);
    model.sorted.push(grove);
  });
  model.shadeGround(spots.flatMap(({ x, z, size }) => [x * M, z * M, size * M]));
}

/** Fusionne le décor immobile, une fois tout en place. */
export function freezeModel({ scene, fixed }: Model): void {
  mergeStatic(fixed);
  scene.updateMatrixWorld(true);
  fixed.traverse((object) => {
    object.matrixAutoUpdate = false;
  });
}
