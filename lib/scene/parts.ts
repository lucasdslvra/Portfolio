import * as THREE from 'three';
import { seeded } from './math';
import { canvasTexture, compact, tvFont } from './meshes';

export type Vec3 = [number, number, number];
type Quad = [Vec3, Vec3, Vec3, Vec3];
/**
 * Bande de la planche de matières (trim sheet) : bâtiments, barrières, vibreurs et panneaux partagent une seule texture.
 * Chaque bande se répète en largeur, dans le sens de l'ouvrage.
 */
export type Strip = 'plain' | 'darkSeats' | 'lightSeats' | 'shutter' | 'cladding' | 'tyres' | 'rail' | 'wall' | 'kerb' | 'teeth' | 'checks' | 'boards';
type Finish = {
  strip?: Strip;
  /** Début et fin en largeur, en nombre de motifs. */
  u?: [number, number];
  /** Assombrit le bas de la face : la lumière s'y perd. 1 : rien. */
  foot?: number;
  /** Éclairée comme une face tournée vers le ciel : des sièges de dos au soleil restent lisibles. */
  sunny?: boolean;
};

const SHEET = { width: 512, height: 1024 };
/** Début et hauteur utile de chaque bande (px) ; le vide entre deux bandes évite qu'elles se mélangent de loin. */
const STRIPS: Record<Strip, [top: number, height: number]> = {
  plain: [8, 48],
  darkSeats: [96, 64],
  lightSeats: [192, 64],
  shutter: [288, 64],
  cladding: [384, 96],
  tyres: [504, 112],
  rail: [632, 96],
  wall: [744, 56],
  kerb: [816, 8],
  teeth: [840, 24],
  checks: [880, 32],
  boards: [924, 96],
};
/** Longueur d'ouvrage (m) peinte dans la largeur de la planche. */
export const STRIP_LENGTH = { tyres: 20, rail: 32, wall: 10, kerb: 12, teeth: 12 };
/** Panneaux de freinage, côte à côte dans leur bande. */
export const BOARDS = [150, 100, 50];
/** Sièges peints dans la largeur de la planche, soit 9 m de tribune. */
export const SEATS_PER_TILE = 18;
/** Sièges blancs parmi les noirs : le damier de Magny-Cours, décalé d'un rang à l'autre. */
const WHITE_SEATS = [0, 1, 2, 6, 7, 8, 9, 13, 14];

let sheet: THREE.CanvasTexture | null = null;

/** Planche de matières, la même pour la maquette et le circuit. */
export function trimSheet(anisotropy: number): THREE.CanvasTexture {
  sheet ??= canvasTexture(SHEET.width, SHEET.height, anisotropy, (ctx, w, h) => {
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
    drawTrackStrips(ctx, w);
  });
  return sheet;
}

/** Bandes du bord de piste. */
function drawTrackStrips(ctx: CanvasRenderingContext2D, w: number): void {
  const random = seeded(17);
  /** Peint une bande dans un motif de `width` × `height` répété en largeur, puis prolonge ses bords dans le vide qui l'entoure. */
  const paint = (strip: Strip, width: number, height: number, draw: () => void) => {
    const [top, tall] = STRIPS[strip];
    for (let x = 0; x < w; x += width) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, width, tall);
      ctx.clip();
      ctx.translate(x, top);
      ctx.scale(1, tall / height);
      draw();
      ctx.restore();
    }
    ctx.drawImage(ctx.canvas, 0, top, w, 1, 0, top - 8, w, 8);
    ctx.drawImage(ctx.canvas, 0, top + tall - 1, w, 1, 0, top + tall, w, 8);
  };
  const fill = (color: string, x: number, y: number, width: number, height: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  };

  // Mur de pneus, de haut en bas : bande colorée côté piste, dessus des piles, pneus nus à l'arrière.
  paint('tyres', 512, 128, () => {
    for (let i = 0; i < 8; i++) {
      fill(i % 2 ? '#37825a' : '#3389c4', i * 64, 0, 64, 56);
      fill('rgba(0,0,0,.4)', i * 64, 0, 2, 56);
      for (const y of [10, 28, 46]) fill('rgba(0,0,0,.35)', i * 64 + 6, y, 3, 3);
    }
    const dirt = ctx.createLinearGradient(0, 0, 0, 56);
    dirt.addColorStop(0, 'rgba(255,255,255,.1)');
    dirt.addColorStop(0.55, 'rgba(70,60,45,0)');
    dirt.addColorStop(1, 'rgba(70,60,45,.5)');
    ctx.fillStyle = dirt;
    ctx.fillRect(0, 0, 512, 56);
    fill('#17181a', 0, 56, 512, 72);
    ctx.strokeStyle = '#37393c';
    ctx.lineWidth = 6;
    for (let x = 0; x < 512; x += 32) {
      ctx.beginPath();
      ctx.arc(x + 16, 74, 11, 0, Math.PI * 2);
      ctx.stroke();
      for (let y = 94; y < 128; y += 9) fill('#303235', x + 1, y, 30, 6);
    }
  });
  // Deux glissières à double onde, l'une sur l'autre.
  paint('rail', 64, 128, () => {
    for (const top of [0, 64]) {
      const wave = ctx.createLinearGradient(0, top, 0, top + 64);
      const tones = ['#8d9192', '#e2e4e3', '#8a8e90', '#5c6063', '#8a8e90', '#dcdedd', '#7d8183', '#3e4144'];
      tones.forEach((tone, i) => wave.addColorStop(i / (tones.length - 1), tone));
      ctx.fillStyle = wave;
      ctx.fillRect(0, top, 64, 64);
      fill('rgba(25,27,29,.45)', 0, top, 1, 64);
      fill('rgba(25,27,29,.45)', 4, top + 29, 4, 4);
    }
  });
  // Muret de béton : coulures, pied sali, joint tous les 5 m.
  paint('wall', 256, 64, () => {
    fill('#d5d1c6', 0, 0, 256, 64);
    for (let i = 0; i < 90; i++) {
      fill(`rgba(${110 + random() * 60},${104 + random() * 60},92,.05)`, random() * 256, random() * 19, 1 + random() * 5, 64);
    }
    fill('rgba(60,54,44,.22)', 0, 54, 256, 10);
    fill('rgba(35,32,28,.6)', 0, 0, 2, 64);
  });
  paint('kerb', 128, 8, () => {
    fill('#eeedea', 0, 0, 64, 8);
    fill('#c4161c', 64, 0, 64, 8);
  });
  // Dents peintes au bord d'un vibreur : trois blanches, puis un vide.
  paint('teeth', 256, 24, () => {
    fill('#25905f', 0, 0, 256, 24);
    ctx.fillStyle = '#eeedea';
    for (const at of [0.92, 0.74, 0.56]) {
      ctx.beginPath();
      ctx.moveTo(at * 256, 24);
      ctx.lineTo(at * 256, 0);
      ctx.lineTo((at - 0.13) * 256, 0);
      ctx.fill();
    }
  });
  paint('checks', 32, 32, () => {
    for (let i = 0; i < 8; i++) fill((i + Math.floor(i / 2)) % 2 ? '#141414' : '#f4f3f0', (i % 2) * 16, Math.floor(i / 2) * 8, 16, 8);
  });
  paint('boards', 512, 96, () => {
    BOARDS.forEach((meters, i) => {
      fill('#f7f6f2', i * 128, 0, 128, 96);
      ctx.fillStyle = '#141414';
      ctx.font = `700 72px ${tvFont()}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(meters), i * 128 + 64, 53);
    });
  });
}

/** Hauteur dans la planche, de 0 (bas de la bande) à 1 (haut). */
export const stripV = (strip: Strip, v: number) => 1 - (STRIPS[strip][0] + STRIPS[strip][1] * (1 - v)) / SHEET.height;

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
  /** Épaisseur de chaque triangle (m) : de loin, les plus fins ne sont pas dessinés. */
  const sizes: number[] = [];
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
    // Le motif se répète : on part de la première planche, pour des coordonnées courtes et précises.
    const turns = Math.floor(Math.min(...u));
    const [left, right] = [u[0] - turns, u[1] - turns];
    push(a, unit, left, low, rgb, foot);
    push(b, unit, right, low, rgb, foot);
    push(c, unit, right, high, rgb, 1);
    push(d, unit, left, high, rgb, 1);
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    const edge = (p: Vec3, q: Vec3) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const size = Math.min(Math.max(edge(a, b), edge(d, c)), Math.max(edge(a, d), edge(b, c)));
    sizes.push(size, size);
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
      sizes.push(Infinity);
    }
  };

  /** Ajoute un maillage tout fait, déjà en place dans le décor. */
  const append = (piece: { position: number[]; normal: ArrayLike<number>; uv: number[]; index: number[] }) => {
    const base = position.length / 3;
    for (const value of piece.position) position.push(value);
    for (let i = 0; i < piece.normal.length; i++) normal.push(piece.normal[i]);
    for (const value of piece.uv) uv.push(value);
    for (let i = 0; i < piece.position.length; i++) color.push(1);
    for (const v of piece.index) index.push(base + v);
    for (let i = 0; i < piece.index.length; i += 3) sizes.push(Infinity);
  };

  return {
    quad,
    append,
    box,
    beam,
    slab,
    place(at: Vec3 = [0, 0, 0], angle = 0) {
      origin = at;
      cos = Math.cos(angle);
      sin = Math.sin(angle);
    },
    /** Listes brutes, pour un lot (voir batch.ts). */
    raw: { position, normal, uv, color, index, sizes },
    geometry() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      geometry.setIndex(index);
      return compact(geometry);
    },
  };
}

export type Parts = ReturnType<typeof createParts>;
