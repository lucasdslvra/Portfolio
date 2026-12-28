import { mix, seeded } from './math';
import { SEATS_PER_TILE, type Parts, type Strip, type Vec3 } from './parts';

/** Teintes du décor construit : blanches sur la maquette, naturelles dans le hot lap. */
export type Palette = {
  concrete: string;
  /** Marches et sols de tribune. */
  step: string;
  /** Dessous et intérieurs, à l'ombre. */
  shade: string;
  steel: string;
  cladding: string;
  frame: string;
  white: string;
  roofs: string[];
  walls: string[];
  door: string;
  /** Fenêtres des petits bâtiments. */
  window: string;
};

export const MODEL_PALETTE: Palette = {
  concrete: '#e9e8e4',
  step: '#d3d1ca',
  shade: '#8f8d87',
  steel: '#b9b7b0',
  cladding: '#f1f0ed',
  frame: '#d9d8d4',
  white: '#ffffff',
  roofs: ['#c9c8c4', '#d3d2ce', '#bfbeba'],
  walls: ['#f4f3f0', '#ecebe7', '#f8f7f5'],
  door: '#c4c2bc',
  window: '#8e8c86',
};

export const REAL_PALETTE: Palette = {
  concrete: '#c9c4b8',
  step: '#a9a59b',
  shade: '#4a4843',
  steel: '#8b8f91',
  cladding: '#cfd0cc',
  frame: '#b4b3ad',
  white: '#e9e7e1',
  roofs: ['#6d5548', '#5d6165', '#8d8a82', '#74777a'],
  walls: ['#d9d3c4', '#cfccc4', '#c2b9a6', '#dfdcd3'],
  door: '#5b6268',
  window: '#ffffff',
};

/** Vitrages : une matière à part, qui reflète le ciel. */
type Shell = { solid: Parts; glass: Parts };

/** Tribunes B, C et D : sièges noirs et blancs ; ailleurs, bancs clairs. */
export const hasDarkSeats = (standName: string) => 'BCD'.includes(standName);

type StandShape = {
  length: number;
  depth: number;
  /** Profondeur des poteaux sous le sol. */
  foundation: number;
  /** Hauteur du sol au pied du dossier, par rapport au premier rang. */
  behind: number;
  /** Profondeur d'un rang : plus grande, elle allège la tribune. */
  row: number;
  dark: boolean;
};

/** Hauteur de la sous-face des gradins à `t` mètres derrière le premier rang : le sol ne doit pas la dépasser. */
export const standClearance = (t: number) => 0.4 + t * 0.5;

/**
 * Tribune : longueur en x, premier rang en z = 0, dossier vers z positif (mètres). Des gradins à sièges coupés
 * d'escaliers, posés sur une charpente ouverte à l'arrière.
 */
export function buildStand(parts: Parts, { length, depth, foundation, behind, row, dark }: StandShape, palette: Palette): void {
  const { quad, beam, box } = parts;
  const rows = Math.max(4, Math.round(depth / row));
  const tread = depth / rows;
  const riser = tread * 0.5;
  const x = length / 2;
  const first = 1.3;
  const crest = first + rows * riser;
  const strip: Strip = dark ? 'darkSeats' : 'lightSeats';

  /* Gradins, puis un rang de sièges par bloc entre deux escaliers. */
  const blocks = Math.max(1, Math.round(length / 11));
  const aisle = 1.3;
  const width = (length - aisle * (blocks + 1)) / blocks;
  quad([[x, -foundation, 0], [-x, -foundation, 0], [-x, first + 0.75, 0], [x, first + 0.75, 0]], palette.concrete, { foot: 0.75 });
  quad([[-x, first, 0.12], [x, first, 0.12], [x, first + 0.75, 0.12], [-x, first + 0.75, 0.12]], palette.concrete);
  quad([[x, first + 0.75, 0], [-x, first + 0.75, 0], [-x, first + 0.75, 0.12], [x, first + 0.75, 0.12]], palette.white);
  for (let i = 0; i < rows; i++) {
    const y = first + i * riser;
    const z = i * tread;
    const top = y + riser;
    quad([[x, y, z], [-x, y, z], [-x, top, z], [x, top, z]], palette.step, { foot: 0.6 });
    quad([[x, top, z], [-x, top, z], [-x, top, z + tread], [x, top, z + tread]], palette.step);
    // Le damier : tous les trois rangs, le motif se décale d'un nombre entier de sièges.
    const wave = dark ? Math.round(2.4 * Math.sin(Math.floor(i / 3) * 1.9)) + Math.floor(i / 3) * 3 : 0;
    for (let b = 0; b < blocks; b++) {
      const from = -x + aisle + b * (width + aisle);
      const to = from + width;
      const seat = (at: number) => (at * 2 + wave) / SEATS_PER_TILE;
      const [near, far] = [z + tread * 0.3, z + tread * 0.78];
      quad([[to, top + 0.34, near], [from, top + 0.34, near], [from, top + 0.86, far], [to, top + 0.86, far]], '#ffffff', {
        strip,
        u: [seat(to), seat(from)],
        sunny: true,
      });
      quad([[to, top, near], [from, top, near], [from, top + 0.34, near], [to, top + 0.34, near]], palette.shade);
    }
    // Demi-marche des escaliers.
    for (let b = 0; b <= blocks; b++) {
      const from = -x + b * (width + aisle);
      quad([[from + aisle, top + riser / 2, z + tread / 2], [from, top + riser / 2, z + tread / 2], [from, top + riser / 2, z + tread], [from + aisle, top + riser / 2, z + tread]], palette.concrete);
      quad([[from + aisle, top, z + tread / 2], [from, top, z + tread / 2], [from, top + riser / 2, z + tread / 2], [from + aisle, top + riser / 2, z + tread / 2]], palette.step);
    }
    // Joue en escalier : sa sous-face suit la pente.
    for (const s of [-1, 1]) {
      const low = (at: number) => first - 0.75 + (at / depth) * rows * riser;
      const face: [Vec3, Vec3, Vec3, Vec3] = [[s * x, low(z), z], [s * x, low(z + tread), z + tread], [s * x, top, z + tread], [s * x, top, z]];
      quad(s < 0 ? face : [face[1], face[0], face[3], face[2]], palette.concrete);
    }
  }

  /* Sous-face, poteaux et contreventements. */
  const soffit = (z: number) => first - 0.75 + (z / depth) * rows * riser;
  quad([[-x, soffit(0), 0], [x, soffit(0), 0], [x, soffit(depth), depth], [-x, soffit(depth), depth]], palette.shade);
  const bays = Math.max(2, Math.round(length / 7));
  const columns = depth > 16 ? [0.32, 0.66, 0.97] : [0.45, 0.96];
  for (let i = 0; i <= bays; i++) {
    const at = mix(-x + 0.3, x - 0.3, i / bays);
    beam([at, soffit(0) - 0.2, 0.2], [at, soffit(depth) - 0.2, depth - 0.2], 0.5, palette.concrete);
    for (const c of columns) beam([at, -foundation, c * depth], [at, soffit(c * depth), c * depth], 0.42, palette.concrete);
  }
  const back = columns[columns.length - 1] * depth;
  const brace = soffit(back) * 0.52;
  beam([-x, brace, back], [x, brace, back], 0.28, palette.steel);
  for (let i = 0; i < bays; i += 2) {
    const [a, b] = [i, i + 1].map((k) => mix(-x + 0.3, x - 0.3, k / bays));
    if (behind > brace - 1) continue;
    beam([a, behind - 0.3, back], [b, brace, back], 0.16, palette.steel);
    beam([b, behind - 0.3, back], [a, brace, back], 0.16, palette.steel);
  }

  /* Bardage du haut, garde-corps des côtés. */
  const top = crest + 1.15;
  const skirt = mix(brace, crest, 0.12);
  quad([[-x, skirt, depth + 0.05], [x, skirt, depth + 0.05], [x, top, depth + 0.05], [-x, top, depth + 0.05]], palette.cladding, {
    strip: 'cladding',
    u: [0, length / 8],
  });
  quad([[x, crest, depth - 0.05], [-x, crest, depth - 0.05], [-x, top, depth - 0.05], [x, top, depth - 0.05]], palette.concrete);
  box([-x, top, depth - 0.12], [x, top + 0.1, depth + 0.12], palette.steel);
  for (const s of [-1, 1]) {
    const rail = s * (x - 0.05);
    beam([rail, first + riser + 1, 0.1], [rail, crest + 1, depth], 0.07, palette.steel);
    beam([rail, first + riser + 0.55, 0.1], [rail, crest + 0.55, depth], 0.05, palette.steel);
    for (let i = 0; i <= rows; i += 3) {
      const y = first + Math.min(i + 1, rows) * riser;
      beam([rail, y, i * tread], [rail, y + 1, i * tread], 0.06, palette.steel);
    }
  }
}

type Edge = { a: Vec3; along: Vec3; out: Vec3; length: number };

/** Murs d'une emprise [x, z, x, z…], avec leur direction et leur normale vers l'extérieur. */
function edgesOf(footprint: number[]): Edge[] {
  const n = footprint.length;
  let area = 0;
  for (let i = 0; i < n; i += 2) area += footprint[i] * footprint[(i + 3) % n] - footprint[(i + 2) % n] * footprint[i + 1];
  const edges: Edge[] = [];
  for (let i = 0; i < n; i += 2) {
    // Les murs sont parcourus de gauche à droite pour qui les regarde de dehors.
    const p: Vec3 = [footprint[i], 0, footprint[i + 1]];
    const q: Vec3 = [footprint[(i + 2) % n], 0, footprint[(i + 3) % n]];
    const [a, b] = area < 0 ? [p, q] : [q, p];
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (length < 0.05) continue;
    const along: Vec3 = [(b[0] - a[0]) / length, 0, (b[2] - a[2]) / length];
    edges.push({ a, along, out: [-along[2], 0, along[0]], length });
  }
  return edges;
}

/** Repère d'un mur : `t` le long, `y` en hauteur, `d` vers l'extérieur. */
const onWall = ({ a, along, out }: Edge) => (t: number, y: number, d = 0): Vec3 => [
  a[0] + along[0] * t + out[0] * d,
  y,
  a[2] + along[2] * t + out[2] * d,
];

/** Pavé accroché à un mur, sans face arrière. */
function wallBox(parts: Parts, edge: Edge, [t0, t1]: number[], [y0, y1]: number[], [d0, d1]: number[], tint: string): void {
  const p = onWall(edge);
  parts.quad([p(t0, y0, d1), p(t1, y0, d1), p(t1, y1, d1), p(t0, y1, d1)], tint);
  parts.quad([p(t0, y1, d1), p(t1, y1, d1), p(t1, y1, d0), p(t0, y1, d0)], tint);
  parts.quad([p(t0, y0, d0), p(t1, y0, d0), p(t1, y0, d1), p(t0, y0, d1)], tint);
  parts.quad([p(t0, y0, d0), p(t0, y0, d1), p(t0, y1, d1), p(t0, y1, d0)], tint);
  parts.quad([p(t1, y0, d1), p(t1, y0, d0), p(t1, y1, d0), p(t1, y1, d1)], tint);
}

const middle = ({ a, along, length }: Edge): [number, number] => [a[0] + (along[0] * length) / 2, a[2] + (along[2] * length) / 2];

/** Murs pleins et toit-terrasse à acrotère. */
function flatShell(parts: Parts, edges: Edge[], footprint: number[], bottom: number, top: number, wall: string, roof: string): void {
  for (const edge of edges) {
    const p = onWall(edge);
    parts.quad([p(0, bottom), p(edge.length, bottom), p(edge.length, top + 0.6), p(0, top + 0.6)], wall, { foot: 0.86 });
    parts.quad([p(edge.length, top, -0.3), p(0, top, -0.3), p(0, top + 0.6, -0.3), p(edge.length, top + 0.6, -0.3)], wall);
    parts.quad([p(0, top + 0.6), p(edge.length, top + 0.6), p(edge.length, top + 0.6, -0.3), p(0, top + 0.6, -0.3)], roof);
  }
  parts.slab(footprint, top, roof);
}

/**
 * Immeuble des stands : garages au rez-de-chaussée, étages vitrés derrière une trame de béton, auvent.
 * `faces` dit si un mur donne sur la piste.
 */
export function buildPits(
  { solid, glass }: Shell,
  footprint: number[],
  { bottom, ground, height }: { bottom: number; ground: number; height: number },
  faces: (x: number, z: number, out: Vec3) => boolean,
  palette: Palette,
): void {
  const edges = edgesOf(footprint);
  const longest = Math.max(...edges.filter((e) => faces(...middle(e), e.out)).map((e) => e.length), 0);
  const garage = 4.4;
  const floors = Math.max(1, Math.round((height - garage) / 3.8));
  const storey = (height - garage) / floors;
  const top = ground + height;
  const random = seeded(23);
  flatShell(solid, edges, footprint, bottom, top, palette.white, palette.roofs[0]);

  for (const edge of edges) {
    const p = onWall(edge);
    const front = edge.length > 12 && edge.length > longest * 0.5 && faces(...middle(edge), edge.out);
    if (edge.length < 3) continue;
    const bays = Math.max(1, Math.round(edge.length / (front ? 6 : 4.6)));
    const bay = edge.length / bays;
    const reach = front ? 2.2 : 0.3;

    for (let f = 0; f < floors; f++) {
      const y = ground + garage + f * storey;
      const [sill, head] = front ? [0.5, storey - 0.55] : [1, storey - 0.8];
      glass.quad([p(0.3, y + sill, 0.05), p(edge.length - 0.3, y + sill, 0.05), p(edge.length - 0.3, y + head, 0.05), p(0.3, y + head, 0.05)], '#ffffff');
      // Montants des vitrages.
      const panes = bays * (front ? 3 : 2);
      for (let i = 0; i <= panes; i++) {
        const t = mix(0.3, edge.length - 0.3, i / panes);
        solid.quad([p(t - 0.07, y + sill, 0.12), p(t + 0.07, y + sill, 0.12), p(t + 0.07, y + head, 0.12), p(t - 0.07, y + head, 0.12)], palette.frame);
      }
      if (front) wallBox(solid, edge, [0, edge.length], [y - 0.2, y + 0.2], [0, reach], palette.concrete);
      if (front) {
        // Garde-corps du balcon.
        solid.beam(p(0, y + 1.15, reach - 0.1), p(edge.length, y + 1.15, reach - 0.1), 0.08, palette.steel);
        solid.beam(p(0, y + 0.7, reach - 0.1), p(edge.length, y + 0.7, reach - 0.1), 0.05, palette.steel);
      } else {
        wallBox(solid, edge, [0.2, edge.length - 0.2], [y + sill - 0.16, y + sill], [0, reach], palette.concrete);
      }
    }
    if (!front) {
      // Rideaux des locaux techniques, au rez-de-chaussée de la façade arrière.
      for (let i = 0; i < bays; i++) {
        const t = (i + 0.5) * bay;
        const w = Math.min(1.5, bay / 2 - 0.4);
        if (w < 0.6) continue;
        solid.quad([p(t - w, ground - 0.3, 0.06), p(t + w, ground - 0.3, 0.06), p(t + w, ground + 3, 0.06), p(t - w, ground + 3, 0.06)], palette.door, { strip: 'shutter', u: [0, 1] });
      }
      continue;
    }

    // Trame de béton : un voile par travée, du rez-de-chaussée au toit.
    for (let i = 0; i <= bays; i++) {
      const t = mix(0.2, edge.length - 0.2, i / bays);
      wallBox(solid, edge, [t - 0.2, t + 0.2], [bottom, top], [0, reach], palette.white);
    }
    wallBox(solid, edge, [-0.4, edge.length + 0.4], [top - 0.1, top + 0.4], [-0.5, reach + 1.1], palette.concrete);
    for (let i = 0; i < bays; i++) {
      const [t0, t1] = [i * bay + 0.75, (i + 1) * bay - 0.75];
      const lintel = ground + garage - 0.95;
      const shut = [1, 1, 0.3, 0.12, 0.65][Math.floor(random() * 5)];
      const sill = mix(lintel, ground - 0.3, shut);
      solid.quad([p(t0, ground - 0.3, 0.04), p(t1, ground - 0.3, 0.04), p(t1, lintel, 0.04), p(t0, lintel, 0.04)], '#26272a', { foot: 1.6 });
      solid.quad([p(t0, sill, 0.1), p(t1, sill, 0.1), p(t1, lintel, 0.1), p(t0, lintel, 0.1)], palette.cladding, { strip: 'shutter', u: [0, 1] });
    }
  }

  /* Édicules techniques sur le toit. */
  const main = edges.reduce((a, b) => (b.length > a.length ? b : a));
  for (let t = 9; t < main.length - 9; t += 17 + random() * 12) {
    const w = 2 + random() * 2.4;
    wallBox(solid, main, [t, t + w], [top, top + 1.1 + random() * 0.8], [-6.5, -4], palette.frame);
  }
}

/** Petit bâtiment du paddock : pavillon à deux pans s'il est petit et carré, hangar à toit plat sinon. */
export function buildHouse(
  { solid, glass }: Shell,
  footprint: number[],
  { bottom, ground, height }: { bottom: number; ground: number; height: number },
  seed: number,
  palette: Palette,
): void {
  const edges = edgesOf(footprint);
  const random = seeded(seed + 3);
  const pick = (list: string[]) => list[Math.floor(random() * list.length)];
  const wall = pick(palette.walls);
  const roof = pick(palette.roofs);
  const longest = edges.reduce((a, b) => (b.length > a.length ? b : a));
  const gabled = edges.length === 4 && longest.length < 26;
  const eaves = ground + (gabled ? height * 0.68 : height);

  if (gabled) {
    const k = edges.indexOf(longest);
    const [side, end, far] = [0, 1, 2].map((i) => edges[(k + i) % 4]);
    const span = end.length;
    const ridge = eaves + Math.min(height * 0.42, span * 0.3);
    for (const edge of edges) {
      const p = onWall(edge);
      solid.quad([p(0, bottom), p(edge.length, bottom), p(edge.length, eaves), p(0, eaves)], wall, { foot: 0.84 });
      if (edge === side || edge === far) continue;
      const peak = p(edge.length / 2, ridge);
      solid.quad([p(0, eaves), p(edge.length, eaves), peak, peak], wall);
    }
    const slope = (ridge - eaves) / (span / 2);
    const over = 0.55;
    for (const edge of [side, far]) {
      const p = onWall(edge);
      const [y, l] = [eaves - over * slope, edge.length];
      solid.quad([p(-over, y, over), p(l + over, y, over), p(l + over, ridge, -span / 2), p(-over, ridge, -span / 2)], roof, { foot: 0.9 });
      solid.quad([p(-over, y - 0.18, over), p(l + over, y - 0.18, over), p(l + over, y, over), p(-over, y, over)], palette.frame);
      solid.quad([p(l + over, y - 0.18, over), p(-over, y - 0.18, over), p(-over, ridge - 0.18, -span / 2), p(l + over, ridge - 0.18, -span / 2)], palette.shade);
    }
  } else {
    flatShell(solid, edges, footprint, bottom, eaves, wall, roof);
    const p = onWall(longest);
    for (let t = 5; t < longest.length - 5; t += 11 + random() * 6) {
      solid.box([p(t, 0, -4)[0], eaves, p(t, 0, -4)[2]], [p(t, 0, -4)[0] + 1.8, eaves + 1, p(t, 0, -4)[2] + 1.6], palette.frame);
    }
  }

  for (const edge of edges) {
    if (edge.length < 3.4) continue;
    const p = onWall(edge);
    const bays = Math.max(1, Math.round(edge.length / 4.4));
    const doors = edge === longest;
    for (let i = 0; i < bays; i++) {
      const t = ((i + 0.5) * edge.length) / bays;
      if (doors && i % 3 === 1) {
        // Grande porte à rideau.
        const w = Math.min(1.7, edge.length / bays / 2 - 0.2);
        const h = Math.min(3.2, (eaves - ground) * 0.8);
        solid.quad([p(t - w, ground - 0.4, 0.06), p(t + w, ground - 0.4, 0.06), p(t + w, ground + h, 0.06), p(t - w, ground + h, 0.06)], palette.door, { strip: 'shutter', u: [0, 1] });
        continue;
      }
      const [low, high] = [ground + 1, Math.min(ground + 2.4, eaves - 0.35)];
      solid.quad([p(t - 0.95, low - 0.12, 0.04), p(t + 0.95, low - 0.12, 0.04), p(t + 0.95, high + 0.12, 0.04), p(t - 0.95, high + 0.12, 0.04)], palette.frame);
      glass.quad([p(t - 0.8, low, 0.07), p(t + 0.8, low, 0.07), p(t + 0.8, high, 0.07), p(t - 0.8, high, 0.07)], palette.window);
    }
  }
}

type BridgeShape = {
  length: number;
  /** Hauteur du tablier, et sa demi-largeur. */
  deck: number;
  half: number;
  /** Hauteur du sol à `out` mètres au-delà d'un bout (-1 ou 1), `along` mètres le long de la piste. */
  ground: (end: number, out: number, along: number) => number;
  /** Écarts au milieu où une pile soutient le tablier. */
  piers: number[];
  /** Vrai si l'escalier de ce bout (-1 ou 1) part dans l'axe du pont, faute de place le long de la piste. */
  straight?: (end: number) => boolean;
};

/**
 * Pont ou passerelle : tablier caréné le long de x, origine au milieu. Un bout qui arrive sur un talus y prend appui ;
 * l'autre repose sur une pile et descend par un escalier jusqu'au sol.
 */
export function buildBridge({ quad, box, beam }: Parts, { length, deck, half, ground, piers, straight }: BridgeShape, palette: Palette): void {
  const x = length / 2;
  box([-x, deck - 0.35, -half], [x, deck, half], palette.concrete, { closed: true, top: palette.step });
  for (const s of [-1, 1]) {
    // Habillage plein, légèrement penché vers l'extérieur.
    const [low, high] = [s * half, s * (half + 0.22)];
    const outer: [Vec3, Vec3, Vec3, Vec3] = [[-s * x, deck - 0.75, low], [s * x, deck - 0.75, low], [s * x, deck + 1.05, high], [-s * x, deck + 1.05, high]];
    quad(outer, palette.white, { foot: 0.9 });
    const inner = s * (half - 0.08);
    quad([[s * x, deck, inner], [-s * x, deck, inner], [-s * x, deck + 1.05, high], [s * x, deck + 1.05, high]], palette.frame);
    beam([-x, deck + 1.12, high], [x, deck + 1.12, high], 0.12, palette.steel);
  }
  for (const at of piers) {
    const s = Math.sign(at) || 1;
    box([at - 0.4, ground(s, Math.abs(at) - x, 0) - 2, -half * 0.75], [at + 0.4, deck - 0.3, half * 0.75], palette.concrete, { foot: 0.8 });
  }
  for (const s of [-1, 1]) {
    const foot = s * (x - 1.6);
    const level = ground(s, -1.6, 0);
    if (Math.max(level, ground(s, 2, 0)) > deck - 1.6) {
      // Culée : le tablier s'appuie sur le talus.
      const [a, b] = [s * (x + 0.4), s * (x - 1.6)].sort((m, n) => m - n);
      box([a, level - 2, -half], [b, deck - 0.3, half], palette.concrete, { foot: 0.8 });
      continue;
    }
    // Pile en V, puis l'escalier qui descend le long de la piste.
    const fork = Math.max(level + 0.6, deck - 2.4);
    box([foot - 0.55, level - 2, -0.75], [foot + 0.55, fork + 0.4, 0.75], palette.concrete, { foot: 0.8 });
    beam([foot, fork, 0], [foot, deck - 0.4, -half + 0.3], 0.7, palette.concrete);
    beam([foot, fork, 0], [foot, deck - 0.4, half - 0.3], 0.7, palette.concrete);
    const ahead = straight?.(s) ?? false;
    // Départ de l'escalier, et passage de son repère (travers, hauteur, avancée) à celui du pont.
    const start = ahead ? 0 : half;
    const at = (across: number, y: number, along: number): Vec3 => (ahead ? [s * (x + along), y, -s * across] : [across, y, along]);
    const [a, b] = ahead ? [-1.1, 1.1] : [s * x, s * (x - 2.2)].sort((m, n) => m - n);
    // Le bas de l'escalier dépend du sol là où il arrive.
    let bottom = level;
    for (let i = 0; i < 4; i++) {
      const reach = start + (deck - bottom) * 1.55;
      bottom = ahead ? ground(s, reach, 0) : ground(s, -1.1, reach);
    }
    const drop = Math.max(deck - bottom, 0.5);
    const steps = Math.max(2, Math.round(drop / 0.4));
    const run = drop * 1.55;
    for (let i = 0; i < steps; i++) {
      const y = deck - (drop * (i + 1)) / steps;
      const near = start + (run * i) / steps;
      const next = start + (run * (i + 1)) / steps;
      quad([at(a, y, next), at(b, y, next), at(b, y, near), at(a, y, near)], palette.step);
      quad([at(b, y, near), at(a, y, near), at(a, y + drop / steps, near), at(b, y + drop / steps, near)], palette.shade);
    }
    for (const edge of [a, b]) {
      beam(at(edge, deck - 0.1, start), at(edge, deck - drop - 0.1, start + run), 0.4, palette.white);
      beam(at(edge, deck + 1, start), at(edge, deck - drop + 1, start + run), 0.09, palette.steel);
      for (let i = 0; i <= 4; i++) {
        const [y, along] = [deck - (drop * i) / 4, start + (run * i) / 4];
        beam(at(edge, y, along), at(edge, y + 1, along), 0.07, palette.steel);
      }
    }
  }
}

/** Poutre en treillis d'un point à un autre, de section `size` ; le bas du treillis passe par les points. */
export function truss({ beam }: Parts, from: Vec3, to: Vec3, size: number, tint: string, bar = 0.1): void {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const vertical = Math.abs(to[1] - from[1]) > length * 0.7;
  const corners: Vec3[] = vertical
    ? [[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]]
    : Math.abs(to[0] - from[0]) > Math.abs(to[2] - from[2])
      ? [[0, 0, -1], [0, 0, 1], [0, 2, 1], [0, 2, -1]]
      : [[-1, 0, 0], [1, 0, 0], [1, 2, 0], [-1, 2, 0]];
  const count = Math.max(2, Math.round(length / size / 1.15));
  const at = (k: number, corner: number): Vec3 => [
    mix(from[0], to[0], k) + (corners[corner][0] * size) / 2,
    mix(from[1], to[1], k) + (corners[corner][1] * size) / 2,
    mix(from[2], to[2], k) + (corners[corner][2] * size) / 2,
  ];
  for (let c = 0; c < 4; c++) {
    beam(at(0, c), at(1, c), bar * 1.5, tint);
    for (let i = 0; i < count; i++) {
      const [a, b] = i % 2 ? [c, (c + 1) % 4] : [(c + 1) % 4, c];
      beam(at(i / count, a), at((i + 1) / count, b), bar, tint);
    }
  }
}

/** Mât d'éclairage : fût conique et rampe de projecteurs. */
export function buildMast({ beam, box }: Parts, height: number, palette: Palette): void {
  beam([0, -1, 0], [0, height, 0], 0.5, palette.steel, 0.22);
  box([-1.6, height - 0.2, -0.12], [1.6, height, 0.12], palette.steel, { closed: true });
  for (let i = 0; i < 4; i++) {
    const x = -1.35 + i * 0.9;
    box([x - 0.3, height, -0.25], [x + 0.3, height + 0.55, 0.2], palette.frame, { closed: true });
  }
}

/** Poste de commissaires : plancher surélevé, garde-corps et toit ; ouvert vers z négatif, côté piste. */
export function buildMarshalPost({ beam, box, quad }: Parts, palette: Palette): void {
  box([-1.7, -1, -1], [1.7, 0.7, 1.2], palette.concrete, { foot: 0.75 });
  for (const x of [-1.55, 1.55]) for (const z of [-0.85, 1.05]) beam([x, 0.7, z], [x, 3, z], 0.12, palette.steel);
  box([-2, 3, -1.4], [2, 3.16, 1.5], palette.white, { closed: true });
  quad([[1.6, 0.7, -0.9], [-1.6, 0.7, -0.9], [-1.6, 1.65, -0.9], [1.6, 1.65, -0.9]], palette.white);
  quad([[-1.6, 0.7, -0.86], [1.6, 0.7, -0.86], [1.6, 1.65, -0.86], [-1.6, 1.65, -0.86]], palette.shade);
  for (const s of [-1, 1]) quad(s < 0 ? [[-1.6, 0.7, 1.05], [-1.6, 0.7, -0.85], [-1.6, 3, -0.85], [-1.6, 3, 1.05]] : [[1.6, 0.7, -0.85], [1.6, 0.7, 1.05], [1.6, 3, 1.05], [1.6, 3, -0.85]], palette.walls[0]);
  quad([[1.6, 0.7, 1.05], [-1.6, 0.7, 1.05], [-1.6, 3, 1.05], [1.6, 3, 1.05]], palette.shade);
}
