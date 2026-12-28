import * as THREE from 'three';
import { mix, seeded } from './math';
import { canvasTexture } from './meshes';

/** Silhouettes : feuillu rond, feuillu élancé, pin. */
export type Species = 'round' | 'tall' | 'pine';
export const SPECIES: Species[] = ['round', 'tall', 'pine'];

/**
 * Feuillage : une texture de petites feuilles découpées, sur des cartes. Moitié gauche : touffe de feuilles ;
 * moitié droite : branche de pin. Le coin en bas à gauche est plein, pour le tronc.
 */
function leafTexture(anisotropy: number): THREE.CanvasTexture {
  const random = seeded(31);
  return canvasTexture(
    512,
    256,
    anisotropy,
    (ctx) => {
      ctx.clearRect(0, 0, 512, 256);
      const leaf = (x: number, y: number, size: number, angle: number, slim: number) => {
        const tone = Math.floor(150 + random() * 105);
        ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
        ctx.beginPath();
        ctx.ellipse(x, y, size, size * slim, angle, 0, Math.PI * 2);
        ctx.fill();
      };
      for (let i = 0; i < 420; i++) {
        const angle = random() * Math.PI * 2;
        // Bord irrégulier : la touffe s'étire par endroits.
        const reach = 84 + 26 * Math.sin(angle * 3 + 1) * Math.sin(angle * 5);
        const r = Math.sqrt(random()) * reach;
        leaf(128 + Math.cos(angle) * r, 128 + Math.sin(angle) * r, 6 + random() * 6, random() * 3, 0.55);
      }
      for (let i = 0; i < 520; i++) {
        const k = random();
        const spread = (1 - k * 0.85) * 92;
        const side = (random() * 2 - 1) * spread;
        leaf(384 + side, 34 + (1 - k) * 176 + Math.abs(side) * 0.26, 8 + random() * 7, Math.sign(side) * (0.35 + random() * 0.4), 0.26);
      }
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 240, 16, 16);
    },
    false,
  );
}

type Look = { light: string; dark: string; trunk: string };

/** Matière commune à toutes les espèces. Au loin, les feuilles gardent leur densité au lieu de s'effacer. */
export function foliageMaterial<T extends THREE.Material>(
  anisotropy: number,
  create: (options: { map: THREE.Texture; vertexColors: boolean; alphaTest: number; side: THREE.Side }) => T,
): T {
  const material = create({
    map: leafTexture(anisotropy),
    vertexColors: true,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  // dFdx : à demander explicitement sur les vieux navigateurs, en WebGL 1.
  Object.assign(material, { extensions: { derivatives: true } });
  const lit = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}-foliage`;
  material.onBeforeCompile = (shader, renderer) => {
    lit.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <alphatest_fragment>',
        `
        vec2 texel = vMapUv * vec2(512., 256.);
        vec2 dx = dFdx(texel), dy = dFdy(texel);
        // Le fond transparent est noir : sans cette division, il salirait le bord des feuilles vues de loin.
        diffuseColor.rgb /= max(diffuseColor.a, .2);
        diffuseColor.a *= 1. + max(0., .5 * log2(max(dot(dx, dx), dot(dy, dy)))) * .3;
        #include <alphatest_fragment>
        `,
      )
      // Une carte est éclairée comme le volume de l'arbre, de face comme de dos.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  return material;
}

/** Arbre de hauteur 1, posé en y = 0 : tronc et cartes de feuillage, éclairées comme un volume. */
export function treeGeometry(species: Species, { light, dark, trunk }: Look, lite: boolean): THREE.BufferGeometry {
  const random = seeded({ round: 4, tall: 12, pine: 9 }[species]);
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const [bright, deep, bark] = [light, dark, trunk].map((c) => new THREE.Color(c));
  const shade = new THREE.Color();
  const vertex = (p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: THREE.Color) => {
    position.push(p.x, p.y, p.z);
    normal.push(n.x, n.y, n.z);
    uv.push(u, v);
    color.push(c.r, c.g, c.b);
  };
  const face = () => {
    const k = position.length / 3 - 4;
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };

  /* Tronc à quatre pans et, pour les feuillus, deux branches maîtresses. */
  const limb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number) => {
    for (let i = 0; i < 4; i++) {
      const [a, b] = [i, i + 1].map((k) => new THREE.Vector3(Math.cos((k * Math.PI) / 2), 0, Math.sin((k * Math.PI) / 2)));
      vertex(from.clone().addScaledVector(b, r0), b, 0.01, 0.02, bark);
      vertex(from.clone().addScaledVector(a, r0), a, 0.01, 0.02, bark);
      vertex(to.clone().addScaledVector(a, r1), a, 0.01, 0.02, bark);
      vertex(to.clone().addScaledVector(b, r1), b, 0.01, 0.02, bark);
      face();
    }
  };
  const fork = new THREE.Vector3(0.01, species === 'pine' ? 0.9 : 0.36, 0);
  limb(new THREE.Vector3(0, -0.05, 0), fork, 0.024, species === 'pine' ? 0.006 : 0.014);
  if (species === 'round') {
    limb(fork, new THREE.Vector3(0.16, 0.68, 0.05), 0.013, 0.005);
    limb(fork, new THREE.Vector3(-0.14, 0.7, -0.08), 0.013, 0.005);
  }

  /** Carte de feuillage : `right` et `up` donnent son plan et sa taille. */
  const card = (center: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, pine: boolean, core: THREE.Vector3, depth: number) => {
    const [u0, u1] = pine ? [0.5, 1] : [0, 0.5];
    const inset = pine ? 0 : 0.04;
    // La touffe occupe toute la carte : le coin plein du tronc est évité.
    const [v0, v1] = pine ? [0.02, 0.98] : [0.07, 0.95];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = center.clone().addScaledVector(right, a).addScaledVector(up, b);
      const n = p.clone().sub(core);
      n.y = n.y * 0.9 + 0.12;
      n.normalize();
      // Plus sombre au cœur et sous le houppier.
      shade.copy(deep).lerp(bright, Math.min(1, Math.max(0, depth * 0.55 + (p.y - core.y) * 1.1 + 0.32)));
      vertex(p, n, a < 0 ? u0 + inset : u1 - inset, b < 0 ? v0 : v1, shade);
    }
    face();
  };

  if (species === 'pine') {
    const tiers = lite ? 6 : 8;
    const core = new THREE.Vector3(0, 0.45, 0);
    for (let i = 0; i < tiers; i++) {
      const k = i / (tiers - 1);
      const y = mix(0.24, 0.9, k);
      const reach = mix(0.23, 0.06, k ** 0.85);
      const count = k > 0.8 ? 3 : 5;
      for (let j = 0; j < count; j++) {
        const angle = ((j + (i % 2) / 2 + random() * 0.3) / count) * Math.PI * 2;
        const out = new THREE.Vector3(Math.cos(angle), -0.42, Math.sin(angle));
        const right = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(reach * 0.72);
        const size = reach * (0.62 + random() * 0.14);
        card(new THREE.Vector3(out.x * size, y + out.y * size, out.z * size), right, out.clone().multiplyScalar(-size), true, core, 0.7);
      }
    }
    // Cime : deux cartes croisées.
    for (const angle of [0.3, 1.9]) {
      const right = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(0.07);
      card(new THREE.Vector3(0, 0.89, 0), right, new THREE.Vector3(0, 0.12, 0), true, core, 0.9);
    }
  } else {
    const tall = species === 'tall';
    const radius = tall ? 0.17 : 0.3;
    const rise = tall ? 0.4 : 0.32;
    const core = new THREE.Vector3(0, tall ? 0.55 : 0.6, 0);
    const count = lite ? 22 : 34;
    // Quelques masses de feuilles décalées cassent la boule.
    const lumps = Array.from({ length: 5 }, () => {
      const angle = random() * 6.28;
      return new THREE.Vector3(Math.cos(angle) * radius * 0.4, (random() - 0.5) * rise * 0.7, Math.sin(angle) * radius * 0.4);
    });
    for (let i = 0; i < count; i++) {
      // Points répartis sur une sphère, repoussés vers la masse la plus proche.
      const y = 1 - (2 * (i + 0.5)) / count;
      const angle = i * 2.39996;
      const flat = Math.sqrt(1 - y * y);
      const out = new THREE.Vector3(Math.cos(angle) * flat, y, Math.sin(angle) * flat);
      const depth = i % 4 ? 0.62 + random() * 0.2 : 0.25;
      const center = new THREE.Vector3(out.x * radius * depth, out.y * rise * depth, out.z * radius * depth).add(core).add(lumps[i % 5]);
      // La carte regarde vers dehors, avec du désordre.
      const facing = out.clone().add(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5)).normalize();
      const right = new THREE.Vector3(0, 1, 0).cross(facing).normalize();
      const up = facing.clone().cross(right);
      const size = (tall ? 0.115 : 0.155) * (0.85 + random() * 0.45) * (lite ? 1.2 : 1);
      const turn = random() * 6.28;
      const [c, s] = [Math.cos(turn) * size, Math.sin(turn) * size];
      card(
        center,
        right.clone().multiplyScalar(c).addScaledVector(up, s),
        up.clone().multiplyScalar(c).addScaledVector(right, -s),
        false,
        core,
        depth,
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  return geometry;
}
