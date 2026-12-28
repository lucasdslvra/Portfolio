import * as THREE from 'three';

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
  return compact(geometry);
}

/** Range normales et teintes sur 8 bits : trois fois moins de mémoire, sans différence visible. */
export function compact(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const [name, most] of [['normal', 127], ['color', 255]] as const) {
    const source = geometry.attributes[name];
    if (!source || !(source.array instanceof Float32Array)) continue;
    // Quatre octets par sommet : les cartes graphiques lisent mal les groupes de trois.
    const values = most === 127 ? new Int8Array(source.count * 4) : new Uint8Array(source.count * 4);
    for (let i = 0; i < source.count; i++) {
      for (let k = 0; k < 3; k++) values[i * 4 + k] = Math.round(Math.min(source.array[i * 3 + k], 1) * most);
    }
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(values, 4), 3, 0, true));
  }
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
  return compact(out);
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
