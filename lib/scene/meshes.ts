import * as THREE from 'three';

type Vec3 = [number, number, number];

/** Géométrie à partir de listes de nombres. */
export function geometryFrom(data: {
  position: number[];
  index?: number[];
  normal?: number[];
  uv?: number[];
  color?: number[];
}): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.position, 3));
  if (data.uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
  if (data.color) geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.color, 3));
  if (data.index) geometry.setIndex(data.index);
  if (data.normal) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normal, 3));
  else geometry.computeVertexNormals();
  return geometry;
}

const SIZES = { position: 3, normal: 3, uv: 2, color: 3 } as const;
type AttributeName = keyof typeof SIZES;

/**
 * Fusionne les maillages fixes d'un groupe : un seul objet par matière, donc beaucoup moins
 * d'appels de dessin. Les objets instanciés restent tels quels.
 */
export function mergeStatic(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const batches = new Map<string, THREE.Mesh[]>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || Array.isArray(object.material)) return;
    const key = [object.material.uuid, object.castShadow, object.receiveShadow, object.renderOrder].join();
    const batch = batches.get(key);
    if (batch) batch.push(object);
    else batches.set(key, [object]);
  });

  const merged: THREE.Mesh[] = [];
  batches.forEach((batch) => {
    if (batch.length < 2) return;
    const first = batch[0];
    const mesh = new THREE.Mesh(mergeGeometries(batch, inverse), first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    root.add(mesh);
    merged.push(...batch);
  });
  for (const mesh of merged) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  }
}

/**
 * Découpe un grand maillage en dalles de `size` mètres : la carte graphique ne reçoit que celles du champ.
 * Les triangles gardent leur place, leurs normales et leur matière.
 */
export function splitInTiles(mesh: THREE.Mesh<THREE.BufferGeometry>, size: number): void {
  const { geometry, parent } = mesh;
  const { index } = geometry;
  if (!index || !parent) return;
  const { position } = geometry.attributes;
  const tiles = new Map<string, number[]>();
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const tileOf = (axis: 'getX' | 'getZ') => Math.floor(corners.reduce((sum, v) => sum + position[axis](v), 0) / 3 / size);
    const key = `${tileOf('getX')},${tileOf('getZ')}`;
    const tile = tiles.get(key);
    if (tile) tile.push(...corners);
    else tiles.set(key, corners);
  }
  if (tiles.size < 2) return;

  tiles.forEach((corners) => {
    /** Ancien numéro de sommet → nouveau, dans l'ordre de rencontre. */
    const kept = new Map<number, number>();
    const order = corners.map((vertex) => {
      const known = kept.get(vertex);
      if (known !== undefined) return known;
      kept.set(vertex, kept.size);
      return kept.size - 1;
    });
    const vertices = Array.from(kept.keys());
    const tile = new THREE.BufferGeometry();
    for (const [name, { array, itemSize }] of Object.entries(geometry.attributes as Record<string, THREE.BufferAttribute>)) {
      const values = new Float32Array(vertices.length * itemSize);
      vertices.forEach((vertex, i) => {
        for (let k = 0; k < itemSize; k++) values[i * itemSize + k] = array[vertex * itemSize + k];
      });
      tile.setAttribute(name, new THREE.BufferAttribute(values, itemSize));
    }
    tile.setIndex(order);
    const part = new THREE.Mesh(tile, mesh.material);
    part.position.copy(mesh.position);
    part.castShadow = mesh.castShadow;
    part.receiveShadow = mesh.receiveShadow;
    part.renderOrder = mesh.renderOrder;
    parent.add(part);
  });
  mesh.removeFromParent();
  geometry.dispose();
}

function mergeGeometries(meshes: THREE.Mesh[], inverse: THREE.Matrix4): THREE.BufferGeometry {
  const vertexCount = (g: THREE.BufferGeometry) => g.attributes.position.count;
  const indexCount = (g: THREE.BufferGeometry) => g.index?.count ?? vertexCount(g);
  const vertices = meshes.reduce((n, m) => n + vertexCount(m.geometry), 0);
  const indices = meshes.reduce((n, m) => n + indexCount(m.geometry), 0);
  const names = (Object.keys(SIZES) as AttributeName[]).filter((name) => meshes.some((m) => m.geometry.attributes[name]));
  const arrays = new Map(
    names.map((name) => [name, new Float32Array(vertices * SIZES[name]).fill(name === 'color' ? 1 : 0)] as const),
  );
  const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);

  const v = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  let vertexOffset = 0;
  let indexOffset = 0;
  for (const mesh of meshes) {
    const { geometry } = mesh;
    const count = vertexCount(geometry);
    matrix.multiplyMatrices(inverse, mesh.matrixWorld);
    normalMatrix.getNormalMatrix(matrix);
    // Une échelle négative retourne les faces : on inverse leur sens.
    const flipped = matrix.determinant() < 0;
    arrays.forEach((array, name) => {
      const source = geometry.attributes[name];
      if (!source) return;
      for (let i = 0; i < count; i++) {
        if (name === 'uv') {
          array[(vertexOffset + i) * 2] = source.getX(i);
          array[(vertexOffset + i) * 2 + 1] = source.getY(i);
          continue;
        }
        v.fromBufferAttribute(source, i);
        if (name === 'position') v.applyMatrix4(matrix);
        else if (name === 'normal') v.applyMatrix3(normalMatrix).normalize();
        v.toArray(array, (vertexOffset + i) * 3);
      }
    });
    const n = indexCount(geometry);
    for (let i = 0; i < n; i++) {
      const j = flipped ? i - (i % 3) + [0, 2, 1][i % 3] : i;
      index[indexOffset + i] = vertexOffset + (geometry.index ? geometry.index.getX(j) : j);
    }
    vertexOffset += count;
    indexOffset += n;
  }

  const out = new THREE.BufferGeometry();
  arrays.forEach((array, name) => out.setAttribute(name, new THREE.BufferAttribute(array, SIZES[name])));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

/** Tribune à gradins pleins : longueur en x, premier rang en z = 0, dossier vers z positif (mètres). */
export function standGeometry(length: number, depth: number, foundation = 4): THREE.BufferGeometry {
  const rows = Math.max(4, Math.round(depth / 0.85));
  const tread = depth / rows;
  const riser = tread * 0.5;
  const x = length / 2;
  const repeat = length / 9;
  const firstRow = 1.3;
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];

  /** Quadrilatère a, b, c, d tourné vers `n`, quel que soit l'ordre des points. */
  const quad = (corners: [Vec3, Vec3, Vec3, Vec3], n: Vec3, uvs: [number, number][]) => {
    const [a, b, c] = corners.map((p) => new THREE.Vector3(...p));
    const facing = b.sub(a).cross(c.sub(a)).dot(new THREE.Vector3(...n));
    for (const i of facing < 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) {
      position.push(...corners[i]);
      normal.push(...n);
      uv.push(...uvs[i]);
    }
  };
  const plain: [number, number][] = [[0, 0.02], [0, 0.02], [0, 0.02], [0, 0.02]];
  /** Bande horizontale de texture, entre deux hauteurs. */
  const band = (v0: number, v1: number): [number, number][] => [[0, v0], [repeat, v0], [repeat, v1], [0, v1]];

  quad([[-x, -foundation, 0], [x, -foundation, 0], [x, firstRow, 0], [-x, firstRow, 0]], [0, 0, -1], plain);
  for (let i = 0; i < rows; i++) {
    const y = firstRow + i * riser;
    const z = i * tread;
    quad([[-x, y, z], [x, y, z], [x, y + riser, z], [-x, y + riser, z]], [0, 0, -1], band(0.06, 0.4));
    quad([[-x, y + riser, z], [x, y + riser, z], [x, y + riser, z + tread], [-x, y + riser, z + tread]], [0, 1, 0], band(0.4, 0.98));
    for (const s of [-1, 1]) {
      quad([[s * x, -foundation, z], [s * x, -foundation, z + tread], [s * x, y + riser, z + tread], [s * x, y + riser, z]], [s, 0, 0], plain);
    }
  }
  const top = firstRow + rows * riser + 1.1;
  quad([[-x, -foundation, depth], [x, -foundation, depth], [x, top, depth], [-x, top, depth]], [0, 0, 1], plain);
  const back = depth - 0.02;
  quad([[-x, top - 1.1, back], [x, top - 1.1, back], [x, top, back], [-x, top, back]], [0, 0, -1], plain);
  return geometryFrom({ position, normal, uv });
}

/** Emprise au sol [x, z, x, z…] extrudée entre deux hauteurs, élargie de `margin` mètres. */
export function blockGeometry(footprint: number[], bottom: number, top: number, margin = 0): THREE.BufferGeometry {
  const n = footprint.length / 2;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < footprint.length; i += 2) {
    cx += footprint[i] / n;
    cz += footprint[i + 1] / n;
  }
  const shape = new THREE.Shape();
  for (let i = 0; i < footprint.length; i += 2) {
    const dx = footprint[i] - cx;
    const dz = footprint[i + 1] - cz;
    const k = 1 + margin / (Math.hypot(dx, dz) || 1);
    shape[i ? 'lineTo' : 'moveTo'](cx + dx * k, -(cz + dz * k));
  }
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bottom, 0);
  return geometry;
}

/** Texture dessinée dans un canvas. */
export function canvasTexture(
  width: number,
  height: number,
  anisotropy: number,
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  repeat = true,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Tribunes B, C et D : sièges noirs et blancs ; ailleurs, bancs clairs. */
const DARK_SEATS = [0, 1, 2, 6, 7, 8, 12, 13];
export const hasDarkSeats = (standName: string) => 'BCD'.includes(standName);

export function seatTexture(dark: boolean, anisotropy: number): THREE.CanvasTexture {
  return canvasTexture(512, 128, anisotropy, (ctx, w, h) => {
    ctx.fillStyle = dark ? '#a9a59b' : '#cbc5b6';
    ctx.fillRect(0, 0, w, h);
    if (dark) {
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = DARK_SEATS.includes(i) ? '#f1efe9' : '#1c1d1f';
        ctx.fillRect(i * 28.4 + 3, 22, 22, 74);
      }
      return;
    }
    ctx.fillStyle = '#e9e4d6';
    ctx.fillRect(0, 16, w, 46);
    ctx.fillStyle = 'rgba(40,36,28,.35)';
    ctx.fillRect(0, 76, w, 10);
    ctx.fillStyle = '#b3ad9e';
    ctx.fillRect(0, 0, 20, h);
  });
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Image introuvable : ${url}`));
    image.src = url;
  }).then(async (image) => {
    // Décodée à l'avance : l'envoi à la carte graphique ne bloque pas l'affichage.
    await image.decode().catch(() => undefined);
    return image;
  });
}

export async function loadTexture(url: string, anisotropy: number, options: { srgb?: boolean; flipY?: boolean } = {}) {
  const { srgb = true, flipY = true } = options;
  const texture = new THREE.Texture(await loadImage(url));
  texture.flipY = flipY;
  texture.anisotropy = anisotropy;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Police de l'habillage TV, telle que next/font la nomme. */
export function tvFont(): string {
  const family = getComputedStyle(document.documentElement).getPropertyValue('--font-barlow').trim();
  return `${family || '"Barlow Condensed"'}, sans-serif`;
}

/** Indices des triangles d'une grille de `cols` × `rows` points. */
export function gridIndex(cols: number, rows: number): Uint32Array {
  const out = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let n = 0;
  for (let j = 1; j < rows; j++) {
    for (let i = 1; i < cols; i++, n += 6) {
      const k = j * cols + i;
      out.set([k - cols - 1, k - 1, k - cols, k - cols, k - 1, k], n);
    }
  }
  return out;
}
