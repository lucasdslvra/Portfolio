import * as THREE from 'three';
import type { Pt } from './math';
import type { Visibility } from './visibility';

/** Morceau de décor affiché ou écarté d'un bloc. `levels` : détail de près, puis versions allégées, en [début, nombre] d'indices. */
export type Block = { index: number[]; levels: [start: number, count: number][]; center?: Pt };

/** Blocs dessinés à cette image, du plus proche au plus lointain. */
type Selection = { count: number; starts: Int32Array; counts: Int32Array; offsets: Int32Array };
type Layout = {
  /** Boîte de chaque bloc, et point qui donne sa distance. */
  boxes: Float32Array;
  centers: Float32Array;
  /** Début et nombre d'indices de chaque bloc, niveau par niveau. */
  spans: Int32Array;
  /** Distances (m) où les versions allégées prennent le relais. */
  far?: number[];
};
type MultiDraw = {
  multiDrawElementsWEBGL: (mode: number, counts: Int32Array, countsAt: number, type: number, offsets: Int32Array, offsetsAt: number, draws: number) => void;
};

/** Rang d'un bloc et niveau de détail tiennent sous ce nombre, la distance au-dessus : un seul tri range tout. */
const SORT_BASE = 262144;

/** Sans multi-draw, un appel de plus coûte davantage que quelques blocs hors champ : on les dessine si le trou fait moins de tant d'indices. */
const BRIDGED = 9000;

/**
 * Ne dessine d'un maillage que les blocs choisis à chaque image, en un seul appel (multi-draw). Sans cette extension
 * (Firefox, vieux navigateurs), les blocs partent par groupes de voisins, sans versions allégées.
 */
export function createRanges(renderer: THREE.WebGLRenderer, mesh: THREE.Mesh, { boxes, centers, spans, far = [] }: Layout) {
  const { geometry } = mesh;
  const gl = renderer.getContext();
  const multiDraw = gl.getExtension('WEBGL_multi_draw') as MultiDraw | null;
  const blocks = boxes.length / 6;
  const levels = far.length + 1;
  const order = new Float64Array(blocks);
  const empty = (): Selection => {
    const [starts, counts, offsets] = [0, 1, 2].map(() => new Int32Array(blocks));
    return { count: 0, starts, counts, offsets };
  };
  /** Rien n'est écarté avant le premier choix : la mise en chauffe envoie tout. */
  let view: Selection | null = null;
  let shadow: Selection | null = null;

  /** three.js dessine le premier bloc, avec tous ses réglages ; les suivants partent dans la foulée. */
  const begin = (selection: Selection | null) => {
    if (selection) geometry.setDrawRange(selection.starts[0], selection.count ? selection.counts[0] : 0);
  };
  const finish = (selection: Selection | null) => {
    if (!selection || selection.count < 2 || !geometry.index) return;
    const { starts, counts, offsets, count } = selection;
    const [type, size] = geometry.index.array instanceof Uint32Array ? [gl.UNSIGNED_INT, 4] : [gl.UNSIGNED_SHORT, 2];
    let total = 0;
    for (let i = 1; i < count; i++) {
      offsets[i] = starts[i] * size;
      total += counts[i];
      if (multiDraw) continue;
      gl.drawElements(gl.TRIANGLES, counts[i], type, offsets[i]);
      renderer.info.update(counts[i], gl.TRIANGLES, 1);
    }
    if (!multiDraw) return;
    multiDraw.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 1, type, offsets, 1, count - 1);
    renderer.info.update(total, gl.TRIANGLES, 1);
  };
  const push = (into: Selection, at: number) => {
    const [start, count] = [spans[at], spans[at + 1]];
    const last = into.count - 1;
    if (!multiDraw && last >= 0 && start - into.starts[last] - into.counts[last] <= BRIDGED) into.counts[last] = start + count - into.starts[last];
    else {
      into.starts[into.count] = start;
      into.counts[into.count] = count;
      into.count += 1;
    }
  };

  // Le tri par bloc remplace celui de three.js, qui ne connaît que le maillage entier.
  mesh.frustumCulled = false;
  mesh.onBeforeRender = () => begin(view);
  mesh.onAfterRender = () => finish(view);
  mesh.onBeforeShadow = () => begin(shadow);
  mesh.onAfterShadow = () => finish(shadow);

  return {
    select(visibility: Visibility) {
      view ??= empty();
      view.count = 0;
      let seen = 0;
      for (let i = 0; i < blocks; i++) {
        if (!visibility.sees(boxes, i * 6)) continue;
        const distance = Math.hypot(centers[i * 2] - visibility.eye.x, centers[i * 2 + 1] - visibility.eye.z);
        const reach = visibility.reach(distance);
        let level = 0;
        while (multiDraw && level < far.length && reach > far[level]) level++;
        order[seen++] = (multiDraw ? Math.round(distance) * SORT_BASE : 0) + i * levels + level;
      }
      const sorted = order.subarray(0, seen).sort();
      for (let k = 0; k < seen; k++) push(view, (sorted[k] % SORT_BASE) * 2);
      if (!mesh.castShadow) return;
      shadow ??= empty();
      shadow.count = 0;
      for (let i = 0; i < blocks; i++) if (visibility.shades(boxes, i * 6)) push(shadow, i * levels * 2);
    },
  };
}

export type Ranges = ReturnType<typeof createRanges>;

/** Disposition de blocs rangés à la suite, sans version allégée. */
export function layoutOf(position: ArrayLike<number>, blocks: Block[]): Layout {
  const [boxes, centers, spans] = [6, 2, 2].map((width) => new Float32Array(blocks.length * width));
  let start = 0;
  blocks.forEach(({ index }, i) => {
    const box = boxOf(position, index);
    boxes.set(box, i * 6);
    centers.set([(box[0] + box[3]) / 2, (box[2] + box[5]) / 2], i * 2);
    spans.set([start, index.length], i * 2);
    start += index.length;
  });
  return { boxes, centers, spans: Int32Array.from(spans) };
}

export function boxOf(position: ArrayLike<number>, index: number[]): number[] {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const v of index) {
    for (let a = 0; a < 3; a++) {
      const value = position[v * 3 + a];
      if (value < box[a]) box[a] = value;
      if (value > box[a + 3]) box[a + 3] = value;
    }
  }
  return box;
}

/** Tout d'un bloc, sans version allégée. */
export const whole = (index: number[]): Block[] => [{ index, levels: [[0, index.length]] }];

/**
 * Découpe un maillage en dalles de `size` mètres. `sizes` : épaisseur de chaque triangle (m) ; de loin, ceux plus fins
 * que `thin` ne sont plus envoyés, car ils feraient moins d'un demi-pixel.
 */
export function tiles(position: ArrayLike<number>, index: ArrayLike<number>, size: number, sizes?: number[], thin: number[] = []): Block[] {
  const found = new Map<number, number[][]>();
  for (let i = 0; i < index.length; i += 3) {
    const middle = (axis: number) => (position[index[i] * 3 + axis] + position[index[i + 1] * 3 + axis] + position[index[i + 2] * 3 + axis]) / 3;
    const key = Math.floor(middle(0) / size) * 1000 + Math.floor(middle(2) / size);
    let tile = found.get(key);
    if (!tile) found.set(key, (tile = [...thin, 0].map(() => [])));
    // Du plus gros au plus fin : alléger, c'est s'arrêter avant la fin.
    const rank = sizes ? thin.filter((limit) => sizes[i / 3] >= limit).length : thin.length;
    tile[thin.length - rank].push(index[i], index[i + 1], index[i + 2]);
  }
  return Array.from(found.values(), (ranks) => {
    const levels: Block['levels'] = [];
    for (let kept = 0, k = 0; k < ranks.length; k++) levels.unshift([0, (kept += ranks[k].length)]);
    return { index: ranks.flat(), levels };
  });
}

/**
 * Nappe de `rows` rangs de `cols` + 1 sommets, coupée en tronçons. `cut` : tronçon d'un rang ; `grade` : dernier niveau
 * allégé où ce rang est gardé. Deux tronçons voisins partagent leur rang commun à tous les niveaux : pas de fente.
 */
export function sheetBlocks(
  rows: number,
  cols: number,
  rightwards: boolean,
  { cut, grade, center }: { cut: (row: number) => number; grade: (row: number) => number; center?: (section: number) => Pt },
  levels: number,
): Block[] {
  const w = cols + 1;
  const blocks: Block[] = [];
  for (let first = 0; first < rows - 1; ) {
    let last = first + 1;
    while (last < rows - 1 && cut(last) === cut(first)) last++;
    const block: Block = { index: [], levels: [], center: center?.(cut(first)) };
    for (let level = 0; level < levels; level++) {
      const start = block.index.length;
      let row = first;
      for (let i = first + 1; i <= last; i++) {
        if (i < last && grade(i) < level) continue;
        for (let j = 0; j < cols; j++) {
          const [a, b] = [row * w + j, i * w + j];
          block.index.push(...(rightwards ? [a, a + 1, b, a + 1, b + 1, b] : [a, b, a + 1, a + 1, b, b + 1]));
        }
        row = i;
      }
      block.levels.push([start, block.index.length - start]);
    }
    blocks.push(block);
    first = last;
  }
  return blocks;
}
