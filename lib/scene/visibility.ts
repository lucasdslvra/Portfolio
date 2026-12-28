import * as THREE from 'three';

/** Boîte alignée sur les axes : x, y, z du coin bas, puis du coin haut (m). */
export type Box = ArrayLike<number>;
/**
 * Ouvrage opaque : contour au sol [x, z, x, z…] et sommet (m). `sloped` : gradins, pleins seulement pour un regard qui
 * entre par le premier côté et sort par le troisième, où ils sont au plus haut ; par les flancs, on voit sous eux.
 */
export type Occluder = { outline: number[]; top: number; sloped?: boolean };

/** Secteurs autour de la caméra, et cercles de plus en plus larges, où l'horizon est relevé. */
const SECTORS = 256;
const RINGS = 30;
const FIRST_RING = 14;
const RING_GROWTH = 1.17;
const SECTOR = (Math.PI * 2) / SECTORS;
/** Marge sous le relief (m) : il est relevé par points, et légèrement creusé près de la piste. */
const TERRAIN_MARGIN = 1.2;

const radii = Float32Array.from({ length: RINGS }, (_, k) => FIRST_RING * RING_GROWTH ** k);
/** Premier cercle au-delà d'une distance ; RINGS s'il n'y en a pas. */
const ringBeyond = (distance: number) => Math.max(0, Math.ceil(Math.log(distance / FIRST_RING) / Math.log(RING_GROWTH)));

/**
 * Ce que la caméra peut voir : son champ (frustum culling), et ce que ni le relief ni un bâtiment ne cache
 * (occlusion culling). Le décor est posé sur un terrain : il suffit de relever, dans chaque direction, la hauteur
 * de l'horizon à chaque distance. Aucun aller-retour avec la carte graphique, donc ni retard ni navigateur exclu.
 * Sans `groundHeight`, seul le champ compte.
 */
export function createVisibility(groundHeight?: (x: number, z: number) => number, occluders: Occluder[] = []) {
  const frustum = new THREE.Frustum();
  const matrix = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const planes = new Float32Array(24);
  const shadowPlanes = new Float32Array(24);
  /** Pente (tangente) de l'horizon, par secteur puis par cercle ; -Infinity : dégagé. */
  const horizon = new Float32Array(SECTORS * RINGS);
  /** Secteurs dans le champ de la caméra. */
  const open = new Uint8Array(SECTORS);
  /** Hauteurs du relief sur le bord d'un secteur, puis du suivant. */
  let edge = new Float32Array(RINGS);
  let next = new Float32Array(RINGS);
  /** Distance d'entrée et de sortie d'un ouvrage le long d'un rayon, et côtés franchis. */
  const hit = { near: 0, far: 0, enters: 0, leaves: 0 };
  let zoom = 1;

  const readPlanes = (target: Float32Array, { projectionMatrix, matrixWorldInverse }: THREE.Camera) => {
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(projectionMatrix, matrixWorldInverse));
    frustum.planes.forEach(({ normal, constant }, i) => target.set([normal.x, normal.y, normal.z, constant], i * 4));
  };
  /** La boîte dépasse-t-elle du bon côté de chaque plan ? */
  const inside = (list: Float32Array, box: Box, at: number) => {
    for (let i = 0; i < 24; i += 4) {
      const a = list[i];
      const b = list[i + 1];
      const c = list[i + 2];
      if (a * box[at + (a > 0 ? 3 : 0)] + b * box[at + (b > 0 ? 4 : 1)] + c * box[at + (c > 0 ? 5 : 2)] + list[i + 3] < 0) return false;
    }
    return true;
  };

  const readEdge = (into: Float32Array, sector: number) => {
    if (!groundHeight) return;
    const [dx, dz] = [Math.cos(sector * SECTOR), Math.sin(sector * SECTOR)];
    for (let k = 0; k < RINGS; k++) into[k] = (groundHeight(eye.x + dx * radii[k], eye.z + dz * radii[k]) - TERRAIN_MARGIN - eye.y) / radii[k];
  };
  /** Rayon horizontal contre un contour ; faux s'il passe à côté. */
  const crosses = (outline: number[], angle: number) => {
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    hit.near = hit.far = Infinity;
    for (let i = 0; i < outline.length; i += 2) {
      const j = (i + 2) % outline.length;
      const ax = outline[i] - eye.x;
      const az = outline[i + 1] - eye.z;
      const ex = outline[j] - eye.x - ax;
      const ez = outline[j + 1] - eye.z - az;
      const across = dx * ez - dz * ex;
      if (Math.abs(across) < 1e-9) continue;
      const along = (ax * dz - az * dx) / across;
      const distance = (ax * ez - az * ex) / across;
      if (along < 0 || along > 1 || distance <= 0) continue;
      const side = i / 2;
      if (distance < hit.near) {
        hit.far = hit.near;
        hit.leaves = hit.enters;
        hit.near = distance;
        hit.enters = side;
      } else if (distance < hit.far) {
        hit.far = distance;
        hit.leaves = side;
      }
    }
    return hit.far < Infinity;
  };
  const raise = (sector: number, { outline, top, sloped }: Occluder) => {
    let [near, far] = [0, 0];
    // Le secteur n'est bouché que si l'ouvrage le traverse d'un bord à l'autre.
    for (const side of [0, 0.5, 1]) {
      if (!crosses(outline, (sector + side) * SECTOR)) return;
      if (sloped && (hit.enters !== 0 || hit.leaves !== 2)) return;
      near = Math.max(near, hit.near);
      far = Math.max(far, hit.far);
    }
    const slope = (top - eye.y) / (sloped && top > eye.y ? far : near);
    for (let k = ringBeyond(far); k < RINGS; k++) {
      const cell = sector * RINGS + k;
      if (horizon[cell] < slope) horizon[cell] = slope;
    }
  };
  /** Appelle `visit` pour chaque secteur que couvrent des points [x, z] vus de la caméra ; s'arrête s'il rend faux. */
  const sweep = (points: ArrayLike<number>, visit: (sector: number) => boolean) => {
    const middle = Math.atan2(points[1] - eye.z, points[0] - eye.x);
    let [low, high] = [0, 0];
    for (let i = 2; i < points.length; i += 2) {
      let turn = Math.atan2(points[i + 1] - eye.z, points[i] - eye.x) - middle;
      if (turn > Math.PI) turn -= Math.PI * 2;
      if (turn < -Math.PI) turn += Math.PI * 2;
      low = Math.min(low, turn);
      high = Math.max(high, turn);
    }
    if (high - low > 2.8) return false;
    for (let s = Math.floor((middle + low) / SECTOR); s <= Math.floor((middle + high) / SECTOR); s++) {
      if (!visit(((s % SECTORS) + SECTORS) % SECTORS)) return false;
    }
    return true;
  };

  const corners = new Float32Array(8);
  const hidden = (box: Box, at: number) => {
    if (!groundHeight) return false;
    const x0 = box[at];
    const z0 = box[at + 2];
    const x1 = box[at + 3];
    const z1 = box[at + 5];
    const reach = Math.hypot(Math.max(x0 - eye.x, eye.x - x1, 0), Math.max(z0 - eye.z, eye.z - z1, 0));
    const ring = Math.min(RINGS, ringBeyond(reach + 1e-3)) - 1;
    if (ring < 0 || reach < FIRST_RING) return false;
    const rise = box[at + 4] - eye.y;
    const furthest = Math.hypot(Math.max(Math.abs(x0 - eye.x), Math.abs(x1 - eye.x)), Math.max(Math.abs(z0 - eye.z), Math.abs(z1 - eye.z)));
    const slope = rise / (rise > 0 ? reach : furthest);
    corners[0] = corners[6] = x0;
    corners[1] = corners[3] = z0;
    corners[2] = corners[4] = x1;
    corners[5] = corners[7] = z1;
    return sweep(corners, (sector) => horizon[sector * RINGS + ring] > slope);
  };

  return {
    eye,
    /** À appeler une fois la caméra et le soleil en place. */
    update(camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight) {
      eye.setFromMatrixPosition(camera.matrixWorld);
      zoom = camera.projectionMatrix.elements[5];
      readPlanes(planes, camera);
      sun.updateMatrixWorld();
      sun.shadow.updateMatrices(sun);
      readPlanes(shadowPlanes, sun.shadow.camera);

      if (!groundHeight) return;
      // L'horizon n'est relevé que dans le champ, élargi quand la caméra regarde vers le bas.
      horizon.fill(-Infinity);
      open.fill(0);
      camera.getWorldDirection(ahead);
      const level = Math.hypot(ahead.x, ahead.z);
      const half = Math.min(Math.PI, Math.atan(1 / camera.projectionMatrix.elements[0] / Math.max(level, 0.1)) + 0.15);
      const heading = Math.atan2(ahead.z, ahead.x);
      const [first, last] = [Math.floor((heading - half) / SECTOR), Math.ceil((heading + half) / SECTOR)];
      readEdge(edge, first);
      for (let s = first; s < last && s < first + SECTORS; s++) {
        readEdge(next, s + 1);
        const sector = ((s % SECTORS) + SECTORS) % SECTORS;
        const row = sector * RINGS;
        open[sector] = 1;
        let highest = -Infinity;
        for (let k = 0; k < RINGS; k++) {
          highest = Math.max(highest, Math.min(edge[k], next[k]));
          horizon[row + k] = highest;
        }
        [edge, next] = [next, edge];
      }
      for (const occluder of occluders) {
        sweep(occluder.outline, (sector) => {
          if (open[sector]) raise(sector, occluder);
          return true;
        });
      }
    },
    /** Taille apparente d'un objet de `size` mètres à cette distance, en demi-hauteurs d'image. */
    share: (size: number, distance: number) => (size * zoom) / distance,
    /** Distance ramenée à un champ de 48° : un téléobjectif rapproche. */
    reach: (distance: number) => (distance * 2.25) / zoom,
    /** `at` : rang du premier nombre de la boîte. */
    sees: (box: Box, at = 0) => inside(planes, box, at) && !hidden(box, at),
    /** Dans la zone où les ombres sont calculées. */
    shades: (box: Box, at = 0) => inside(shadowPlanes, box, at),
  };
}

export type Visibility = ReturnType<typeof createVisibility>;
