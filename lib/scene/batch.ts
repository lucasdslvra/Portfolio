import * as THREE from 'three';
import { boxOf, createRanges, type Block, type Ranges } from './blocks';
import type { Pt } from './math';
import type { Visibility } from './visibility';

type Piece = {
  position: ArrayLike<number>;
  normal?: ArrayLike<number>;
  uv?: ArrayLike<number>;
  /** Teinte par sommet, multipliée par `tint`. */
  color?: ArrayLike<number>;
  /** Poli par sommet, de 0 à GLOSS. */
  gloss?: ArrayLike<number>;
};
type Coat = {
  tint?: THREE.Color;
  /** Rang d'une peinture au sol : la plus haute passe devant, même de loin où la profondeur manque de précision. */
  layer?: number;
};
/** Teinte et rang d'une surface, dans le lot qui la dessine. */
export type Skin = Coat & { batch: Batch };

/** Teinte la plus forte et poli le plus fort que tiennent les 8 bits d'un sommet. */
const BRIGHTEST = 1.6;
export const GLOSS = 0.4;

/** Volume où tient tout le décor : les positions y sont rangées sur des entiers. */
export function packingBounds(min: THREE.Vector3, max: THREE.Vector3) {
  return { uOrigin: { value: min }, uSpan: { value: max.clone().sub(min) } };
}
export type Bounds = ReturnType<typeof packingBounds>;

/**
 * Sommets compacts : 20 octets au lieu de 44. Position sur 16 bits, plus 8 bits de précision au sol (`low`) ; normale,
 * teinte (en racine carrée, pour les tons sombres) et poli sur 8 bits ; coordonnées de texture sur 16.
 */
const UNPACK = `
  attribute float low;
  #ifdef PACKED_COLOR
    attribute float gloss;
    varying float vGloss;
  #endif
  #ifdef LAYERED
    attribute float layer;
  #endif
  uniform vec3 uOrigin, uSpan;
  uniform vec2 uSheet;
`;
const BEGIN = `
  vec3 transformed = uOrigin + uSpan * position;
  transformed.xz += uSpan.xz * vec2(floor(low / 256.), mod(low, 256.)) / 16776960.;
`;
const COLOR = `
  #ifdef PACKED_COLOR
    vColor = color * color * ${BRIGHTEST};
    vGloss = gloss * ${GLOSS};
  #endif
`;
/** Même effet qu'un polygonOffset, mais réglé sommet par sommet : toutes les peintures tiennent dans un seul lot. */
const LAYERS = `
  #include <project_vertex>
  #ifdef LAYERED
    gl_Position.z -= gl_Position.w * layer * .00085 / max(cameraPosition.y - transformed.y, 1.5);
  #endif
`;

/** Apprend à une matière à lire les sommets compacts d'un lot. */
export function readPacked<T extends THREE.Material>(material: T, bounds: Bounds, sheet: Pt = [1, 1], layered = false): T {
  const inner = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const uniforms = { ...bounds, uSheet: { value: new THREE.Vector2(...sheet) } };
  material.defines = { ...material.defines, ...(material.vertexColors && { PACKED_COLOR: '' }), ...(layered && { LAYERED: '' }) };
  material.customProgramCacheKey = () => `${key}-packed`;
  material.onBeforeCompile = (shader, renderer) => {
    inner.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${UNPACK}`)
      .replace('#include <begin_vertex>', BEGIN)
      .replace('#include <color_vertex>', COLOR)
      .replace('#include <uv_vertex>', '#ifdef USE_MAP\nvMapUv = uv * uSheet;\n#endif')
      .replace('#include <project_vertex>', LAYERS);
  };
  return material;
}

/** Tableau qui grandit à la demande. */
function growing<T extends Uint8Array | Int8Array | Uint16Array>(create: (length: number) => T, width: number) {
  let data = create(4096 * width);
  return {
    reserve(vertices: number) {
      if (vertices * width <= data.length) return data;
      const larger = create(Math.max(vertices, (data.length / width) * 2) * width);
      larger.set(data);
      data = larger;
      return data;
    },
    trimmed: (vertices: number) => data.slice(0, vertices * width) as T,
  };
}

export function normalsOf(position: ArrayLike<number>, blocks: Block[]): Float32Array {
  const out = new Float32Array(position.length);
  for (const { index, levels } of blocks) {
    for (let i = levels[0][0], end = i + levels[0][1]; i < end; i += 3) {
      const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
      const [ux, uy, uz] = [position[c] - position[b], position[c + 1] - position[b + 1], position[c + 2] - position[b + 2]];
      const [vx, vy, vz] = [position[a] - position[b], position[a + 1] - position[b + 1], position[a + 2] - position[b + 2]];
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      for (const k of [a, b, c]) {
        out[k] += nx;
        out[k + 1] += ny;
        out[k + 2] += nz;
      }
    }
  }
  return out;
}

type BatchOptions = { far?: number[]; /** Étendue des coordonnées de texture. */ sheet?: Pt };

/** Côté d'un quartier du circuit, pour ranger les blocs voisins à la suite (m). */
const DISTRICT = 120;
/**
 * Lot : tout le décor d'une même matière dans un seul maillage, donc un seul appel de dessin (draw call batching).
 * Ses blocs sont triés à chaque image : hors champ ou cachés, ils ne partent pas ; loin, ils partent allégés.
 * `far` : distances (m) à partir desquelles servent les versions allégées.
 */
export function createBatch(renderer: THREE.WebGLRenderer, material: THREE.Material, bounds: Bounds, { far = [], sheet = [1, 1] }: BatchOptions = {}) {
  const places = growing((n) => new Uint16Array(n), 4);
  const normals = growing((n) => new Int8Array(n), 4);
  const colors = growing((n) => new Uint8Array(n), 4);
  const uvs = growing((n) => new Uint16Array(n), 2);
  const { x: ox, y: oy, z: oz } = bounds.uOrigin.value;
  const { x: sx, y: sy, z: sz } = bounds.uSpan.value;
  const blocks: (Block & { box: number[] })[] = [];
  let vertices = 0;
  let ranges: Ranges | null = null;
  const levels = far.length + 1;

  return {
    material,
    add({ position, normal, uv, color, gloss }: Piece, pieces: Block[], { tint, layer = 0 }: Coat = {}) {
      const count = position.length / 3;
      const base = vertices;
      vertices += count;
      const place = places.reserve(vertices);
      const facing = normals.reserve(vertices);
      const shade = colors.reserve(vertices);
      const spot = uvs.reserve(vertices);
      const normalAt = normal ?? normalsOf(position, pieces);
      const [r, g, b] = tint ? [tint.r, tint.g, tint.b] : [1, 1, 1];
      const byte = (value: number) => Math.round(Math.sqrt(Math.min(Math.max(value, 0) / BRIGHTEST, 1)) * 255);
      const unit = (value: number) => Math.min(Math.max(value, 0), 1) * 65535;
      for (let i = 0; i < count; i++) {
        const [k, k4] = [i * 3, (base + i) * 4];
        const px = unit((position[k] - ox) / sx);
        const pz = unit((position[k + 2] - oz) / sz);
        const [ix, iz] = [Math.floor(px), Math.floor(pz)];
        place[k4] = ix;
        place[k4 + 1] = Math.round(unit((position[k + 1] - oy) / sy));
        place[k4 + 2] = iz;
        place[k4 + 3] = Math.floor((px - ix) * 256) * 256 + Math.floor((pz - iz) * 256);
        const l = 127 / (Math.hypot(normalAt[k], normalAt[k + 1], normalAt[k + 2]) || 1);
        facing[k4] = Math.round(normalAt[k] * l);
        facing[k4 + 1] = Math.round(normalAt[k + 1] * l);
        facing[k4 + 2] = Math.round(normalAt[k + 2] * l);
        facing[k4 + 3] = layer;
        shade[k4] = byte(r * (color ? color[k] : 1));
        shade[k4 + 1] = byte(g * (color ? color[k + 1] : 1));
        shade[k4 + 2] = byte(b * (color ? color[k + 2] : 1));
        shade[k4 + 3] = gloss ? Math.round((gloss[i] / GLOSS) * 255) : 0;
        if (uv) {
          const k2 = (base + i) * 2;
          spot[k2] = Math.round(unit(uv[i * 2] / sheet[0]));
          spot[k2 + 1] = Math.round(unit(uv[i * 2 + 1] / sheet[1]));
        }
      }
      for (const block of pieces) {
        const box = boxOf(position, block.index);
        blocks.push({ ...block, index: base ? block.index.map((v) => v + base) : block.index, box });
      }
    },
    /** Assemble le lot et rend son maillage. */
    finish(): THREE.Mesh {
      // Les blocs voisins se suivent, quartier par quartier.
      const district = ({ box }: { box: number[] }) => Math.floor((box[0] - ox) / DISTRICT) * 1000 + Math.floor((box[2] - oz) / DISTRICT);
      blocks.sort((a, b) => district(a) - district(b));
      const total = blocks.reduce((sum, { index }) => sum + index.length, 0);
      const index = vertices > 65535 ? new Uint32Array(total) : new Uint16Array(total);
      const boxes = new Float32Array(blocks.length * 6);
      const spans = new Int32Array(blocks.length * levels * 2);
      const centers = new Float32Array(blocks.length * 2);
      let at = 0;
      // Tous les détails d'abord, puis les versions allégées qui ne se trouvent pas déjà dedans.
      for (const detailed of [true, false]) {
        blocks.forEach((block, i) => {
          const [, size] = block.levels[0];
          const from = detailed ? 0 : size;
          const part = block.index.slice(from, detailed ? size : undefined);
          index.set(part, at);
          for (let level = 0; level < levels; level++) {
            const [start, count] = block.levels[Math.min(level, block.levels.length - 1)];
            if (detailed ? start < size : start >= size) spans.set([at + start - from, count], (i * levels + level) * 2);
          }
          at += part.length;
          boxes.set(block.box, i * 6);
          centers.set(block.center ?? [(block.box[0] + block.box[3]) / 2, (block.box[2] + block.box[5]) / 2], i * 2);
        });
      }

      const geometry = new THREE.BufferGeometry();
      const place = new THREE.InterleavedBuffer(places.trimmed(vertices), 4);
      const facing = new THREE.InterleavedBuffer(normals.trimmed(vertices), 4);
      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(place, 3, 0, true));
      geometry.setAttribute('low', new THREE.InterleavedBufferAttribute(place, 1, 3));
      geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(facing, 3, 0, true));
      geometry.setAttribute('layer', new THREE.InterleavedBufferAttribute(facing, 1, 3));
      if (material.vertexColors) {
        const shade = new THREE.InterleavedBuffer(colors.trimmed(vertices), 4);
        geometry.setAttribute('color', new THREE.InterleavedBufferAttribute(shade, 3, 0, true));
        geometry.setAttribute('gloss', new THREE.InterleavedBufferAttribute(shade, 1, 3, true));
      }
      if ('map' in material && material.map) geometry.setAttribute('uv', new THREE.BufferAttribute(uvs.trimmed(vertices), 2, true));
      geometry.setIndex(new THREE.BufferAttribute(index, 1));

      const mesh = new THREE.Mesh(geometry, material);
      ranges = createRanges(renderer, mesh, { boxes, spans, centers, far });
      return mesh;
    },
    /** Choisit les blocs de l'image à venir. */
    select: (visibility: Visibility) => ranges?.select(visibility),
  };
}

export type Batch = ReturnType<typeof createBatch>;
