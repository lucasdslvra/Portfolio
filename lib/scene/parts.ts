import * as THREE from 'three';
import { canvasTexture } from './meshes';

export type Vec3 = [number, number, number];
type Quad = [Vec3, Vec3, Vec3, Vec3];
/** Bande de la planche de matières : tout le décor construit partage une seule texture, donc un seul appel de dessin. */
export type Strip = 'plain' | 'darkSeats' | 'lightSeats' | 'shutter' | 'cladding';
type Finish = {
  strip?: Strip;
  /** Début et fin en largeur, en nombre de motifs. */
  u?: [number, number];
  /** Assombrit le bas de la face : la lumière s'y perd. 1 : rien. */
  foot?: number;
  /** Éclairée comme une face tournée vers le ciel : des sièges de dos au soleil restent lisibles. */
  sunny?: boolean;
};

const ATLAS = 512;
/** Début et hauteur utile de chaque bande (px) ; le vide entre deux bandes évite qu'elles se mélangent de loin. */
const STRIPS: Record<Strip, [top: number, height: number]> = {
  plain: [8, 48],
  darkSeats: [96, 64],
  lightSeats: [192, 64],
  shutter: [288, 64],
  cladding: [384, 96],
};
/** Sièges peints dans la largeur de la planche, soit 9 m de tribune. */
export const SEATS_PER_TILE = 18;
/** Sièges blancs parmi les noirs : le damier de Magny-Cours, décalé d'un rang à l'autre. */
const WHITE_SEATS = [0, 1, 2, 6, 7, 8, 9, 13, 14];

export function buildAtlas(anisotropy: number): THREE.CanvasTexture {
  return canvasTexture(ATLAS, ATLAS, anisotropy, (ctx, w, h) => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    const seat = w / SEATS_PER_TILE;
    /** Rang de sièges : dossier en haut de la bande, assise plus claire en bas. */
    const seats = (strip: Strip, color: (i: number) => [back: string, base: string]) => {
      const [top, height] = STRIPS[strip];
      ctx.fillStyle = '#6f6d68';
      ctx.fillRect(0, top - 16, w, height + 32);
      for (let i = 0; i < SEATS_PER_TILE; i++) {
        const [back, base] = color(i);
        ctx.fillStyle = back;
        ctx.fillRect(i * seat + 2, top - 16, seat - 4, 16 + height / 2);
        ctx.fillStyle = base;
        ctx.fillRect(i * seat + 2, top + height / 2, seat - 4, 16 + height / 2);
        ctx.fillStyle = 'rgba(0,0,0,.28)';
        ctx.fillRect(i * seat + 2, top + height / 2 - 5, seat - 4, 5);
      }
    };
    seats('darkSeats', (i) => (WHITE_SEATS.includes(i) ? ['#f0efec', '#fbfaf8'] : ['#1d1e21', '#2b2c30']));
    seats('lightSeats', (i) => (i % 9 === 4 ? ['#dcd8cd', '#efece3'] : ['#e6e2d8', '#f7f4ec']));

    const [shutter, shutterHeight] = STRIPS.shutter;
    ctx.fillStyle = '#9fa3a6';
    ctx.fillRect(0, shutter - 16, w, shutterHeight + 32);
    for (let y = shutter - 16; y < shutter + shutterHeight + 16; y += 8) {
      ctx.fillStyle = 'rgba(0,0,0,.3)';
      ctx.fillRect(0, y, w, 2);
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.fillRect(0, y + 2, w, 2);
    }
    const [cladding, claddingHeight] = STRIPS.cladding;
    for (let x = 0; x < w; x += 16) {
      const ramp = ctx.createLinearGradient(x, 0, x + 16, 0);
      ramp.addColorStop(0, '#b9b9b7');
      ramp.addColorStop(0.3, '#fdfdfc');
      ramp.addColorStop(0.75, '#ececea');
      ramp.addColorStop(1, '#a9a9a7');
      ctx.fillStyle = ramp;
      ctx.fillRect(x, cladding - 16, 16, claddingHeight + 32);
    }
  });
}

/** Hauteur dans la planche, de 0 (bas de la bande) à 1 (haut). */
const stripV = (strip: Strip, v: number) => 1 - (STRIPS[strip][0] + STRIPS[strip][1] * (1 - v)) / ATLAS;

const colors = new Map<string, [number, number, number]>();
const linear = (value: string) => {
  let rgb = colors.get(value);
  if (!rgb) {
    const { r, g, b } = new THREE.Color(value);
    rgb = [r, g, b];
    colors.set(value, rgb);
  }
  return rgb;
};

/**
 * Assemble des formes simples dans un seul maillage : position, normale, teinte par sommet et planche commune.
 * `place` déplace le repère de ce qui suit (origine et rotation autour de y).
 */
export function createParts() {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  let origin: Vec3 = [0, 0, 0];
  let [cos, sin] = [1, 0];

  const push = ([x, y, z]: Vec3, [nx, ny, nz]: Vec3, u: number, v: number, [r, g, b]: number[], shade: number) => {
    position.push(origin[0] + x * cos + z * sin, origin[1] + y, origin[2] - x * sin + z * cos);
    normal.push(nx * cos + nz * sin, ny, -nx * sin + nz * cos);
    uv.push(u, v);
    color.push(r * shade, g * shade, b * shade);
  };

  /** Quadrilatère a, b (bas), c, d (haut), vu depuis le côté où a → b → c tourne dans le sens direct. */
  const quad = (corners: Quad, tint: string, { strip = 'plain', u = [0, 0], foot = 1, sunny = false }: Finish = {}) => {
    const [a, b, c, d] = corners;
    // Diagonales : juste même quand deux points se confondent.
    const [px, py, pz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [qx, qy, qz] = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    const n: Vec3 = [py * qz - pz * qy, pz * qx - px * qz, px * qy - py * qx];
    const l = Math.hypot(...n) || 1;
    const unit: Vec3 = sunny ? [0, 1, 0] : [n[0] / l, n[1] / l, n[2] / l];
    const k = position.length / 3;
    const rgb = linear(tint);
    const plain = strip === 'plain';
    const [low, high] = plain ? [stripV('plain', 0.5), stripV('plain', 0.5)] : [stripV(strip, 0), stripV(strip, 1)];
    push(a, unit, u[0], low, rgb, foot);
    push(b, unit, u[1], low, rgb, foot);
    push(c, unit, u[1], high, rgb, 1);
    push(d, unit, u[0], high, rgb, 1);
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };

  /** Pavé entre deux coins ; `open` : sans dessous. */
  const box = ([x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3, tint: string, finish: Finish & { closed?: boolean; top?: string } = {}) => {
    const { closed = false, top = tint, ...rest } = finish;
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], tint, rest);
    quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], tint, rest);
    quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], tint, rest);
    quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], tint, rest);
    quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], top);
    if (closed) quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], tint);
  };

  /** Profilé carré d'un point à un autre, sans bouts : poteau, poutre, main courante. */
  const beam = (from: Vec3, to: Vec3, size: number, tint: string, endSize = size) => {
    const [dx, dy, dz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const flat = Math.hypot(dx, dz);
    const l = Math.hypot(flat, dy) || 1;
    // Deux directions en travers : l'une horizontale, l'autre dans le plan vertical.
    const side: Vec3 = flat > 1e-4 ? [-dz / flat, 0, dx / flat] : [1, 0, 0];
    const up: Vec3 = flat > 1e-4 ? [(-dx * dy) / flat / l, flat / l, (-dz * dy) / flat / l] : [0, 0, dy > 0 ? -1 : 1];
    const corner = (p: Vec3, a: number, b: number, s: number): Vec3 => [
      p[0] + ((side[0] * a + up[0] * b) * s) / 2,
      p[1] + ((side[1] * a + up[1] * b) * s) / 2,
      p[2] + ((side[2] * a + up[2] * b) * s) / 2,
    ];
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    ring.forEach(([a, b], i) => {
      const [c, d] = ring[(i + 1) % 4];
      quad([corner(from, a, b, size), corner(from, c, d, size), corner(to, c, d, endSize), corner(to, a, b, endSize)], tint);
    });
  };

  /** Dalle horizontale de contour quelconque [x, z, x, z…]. */
  const slab = (outline: number[], y: number, tint: string) => {
    const points = Array.from({ length: outline.length / 2 }, (_, i) => new THREE.Vector2(outline[i * 2], outline[i * 2 + 1]));
    const k = position.length / 3;
    for (const { x, y: z } of points) push([x, y, z], [0, 1, 0], 0, stripV('plain', 0.5), linear(tint), 1);
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(points, [])) {
      const cross = (points[b].x - points[a].x) * (points[c].y - points[a].y) - (points[b].y - points[a].y) * (points[c].x - points[a].x);
      index.push(...(cross < 0 ? [k + a, k + b, k + c] : [k + a, k + c, k + b]));
    }
  };

  return {
    quad,
    box,
    beam,
    slab,
    place(at: Vec3 = [0, 0, 0], angle = 0) {
      origin = at;
      cos = Math.cos(angle);
      sin = Math.sin(angle);
    },
    geometry() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      geometry.setIndex(index);
      return geometry;
    },
  };
}

export type Parts = ReturnType<typeof createParts>;
