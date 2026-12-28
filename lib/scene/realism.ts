import * as THREE from 'three';
import { mix, seeded } from './math';

/** Lumière du circuit à l'échelle 1, partagée par le décor, le ciel et les effets d'image. */
export const atmosphere = {
  /** Direction du soleil (vers lui). */
  sun: { value: new THREE.Vector3(-60, 78, 48).normalize() },
  /** Brume au loin, puis brume face au soleil (lumière linéaire). */
  haze: { value: new THREE.Color(0.5, 0.58, 0.68) },
  glow: { value: new THREE.Color(1, 0.86, 0.66) },
};

/** 1 pendant le dessin dans l'image intermédiaire du hot lap, où l'alpha désigne ce qui doit rester net ; 0 à l'écran. */
export const sharpMask = { value: 0 };

const DETAIL_SIZE = 256;
let detail: THREE.DataTexture | null = null;

/**
 * Bruit procédural raccordable : pente (rouge, vert) et hauteur (bleu) d'un grain fin, grandes taches (alpha).
 * Calculé une fois sur le processeur : même résultat sur toutes les cartes graphiques, et bien moins cher qu'un
 * bruit recalculé à chaque pixel.
 */
export function detailTexture(): THREE.DataTexture {
  if (detail) return detail;
  const n = DETAIL_SIZE;
  const random = seeded(23);
  const smooth = (k: number) => k * k * (3 - 2 * k);
  const noise = (cells: number[], fall: number) => {
    const out = new Float32Array(n * n);
    let weight = 1;
    let total = 0;
    for (const count of cells) {
      const grid = Float32Array.from({ length: count * count }, random);
      const at = (i: number, j: number) => grid[(j % count) * count + (i % count)];
      for (let y = 0; y < n; y++) {
        const v = (y * count) / n;
        const j = Math.floor(v);
        const b = smooth(v - j);
        for (let x = 0; x < n; x++) {
          const u = (x * count) / n;
          const i = Math.floor(u);
          const a = smooth(u - i);
          out[y * n + x] += weight * mix(mix(at(i, j), at(i + 1, j), a), mix(at(i, j + 1), at(i + 1, j + 1), a), b);
        }
      }
      total += weight;
      weight *= fall;
    }
    return out.map((value) => value / total);
  };
  const fine = noise([16, 32, 64, 128], 0.8);
  const broad = noise([4, 8, 16, 32], 0.6);
  const data = new Uint8Array(n * n * 4);
  const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value * 255)));
  for (let y = 0, k = 0; y < n; y++) {
    for (let x = 0; x < n; x++, k += 4) {
      const height = (i: number, j: number) => fine[((j + n) % n) * n + ((i + n) % n)];
      data[k] = byte(0.5 + (height(x + 1, y) - height(x - 1, y)) * 1.6);
      data[k + 1] = byte(0.5 + (height(x, y + 1) - height(x, y - 1)) * 1.6);
      data[k + 2] = byte(0.5 + (fine[y * n + x] - 0.5) * 2);
      data[k + 3] = byte(0.5 + (broad[y * n + x] - 0.5) * 2);
    }
  }
  detail = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  detail.magFilter = THREE.LinearFilter;
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.generateMipmaps = true;
  detail.needsUpdate = true;
  return detail;
}

const FULL_VERTEX = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

/** Dessine un nuanceur sur toute la surface de `target` (null : l'écran). */
export function createPass() {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    material: (options: THREE.ShaderMaterialParameters) =>
      new THREE.ShaderMaterial({ vertexShader: FULL_VERTEX, depthTest: false, depthWrite: false, toneMapped: false, ...options }),
    draw(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null) {
      quad.material = material;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    },
    compile(renderer: THREE.WebGLRenderer, material: THREE.Material) {
      quad.material = material;
      return renderer.compileAsync(scene, camera);
    },
    dispose: () => quad.geometry.dispose(),
  };
}

/** Carte d'occlusion vue du dessus, et rectangle du sol qu'elle couvre (x, z, largeur, profondeur). */
export type OcclusionMap = { texture: { value: THREE.Texture }; bounds: { value: THREE.Vector4 } };

/** Tant que l'occlusion n'est pas calculée : rien n'est assombri. */
const nothing = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
nothing.needsUpdate = true;

export const occlusionMap = (x: number, z: number, width: number, depth: number): OcclusionMap => ({
  texture: { value: nothing },
  bounds: { value: new THREE.Vector4(x, z, width, depth) },
});

/**
 * Occlusion ambiante au sol, calculée une seule fois : `draw` peint en blanc l'emprise de ce qui se dresse, dans les
 * unités de la scène, puis elle est étalée sur deux rayons (contact, puis pénombre large).
 */
export function bakeOcclusion(
  renderer: THREE.WebGLRenderer,
  { texture, bounds }: OcclusionMap,
  { size, near, far }: { size: number; near: number; far: number },
  draw: (ctx: CanvasRenderingContext2D) => void,
): void {
  const { x, y: z, z: width, w: depth } = bounds.value;
  const rows = Math.round((size * depth) / width);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillRect(0, 0, size, rows);
  ctx.setTransform(size / width, 0, 0, rows / depth, (-x * size) / width, (-z * rows) / depth);
  ctx.fillStyle = ctx.strokeStyle = '#fff';
  draw(ctx);
  const cover = new THREE.CanvasTexture(canvas);
  cover.generateMipmaps = false;
  cover.minFilter = THREE.LinearFilter;

  // Un flou n'a pas besoin de finesse : quatre fois moins de points à calculer.
  const result = new THREE.WebGLRenderTarget(size / 2, Math.round(rows / 2), { depthBuffer: false });
  const pass = createPass();
  const spread = pass.material({
    uniforms: { cover: { value: cover }, size: { value: new THREE.Vector2(width, depth) }, reach: { value: new THREE.Vector2(near, far) } },
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D cover;
      uniform vec2 size;
      uniform vec2 reach;
      void main() {
        vec2 sum = vec2(0.);
        for (int i = 0; i < 24; i++) {
          float k = (float(i) + .5) / 24.;
          float a = float(i) * 2.39996;
          vec2 spot = vec2(cos(a), sin(a)) * sqrt(k);
          sum += vec2(texture2D(cover, vUv + spot * reach.x / size).r, texture2D(cover, vUv + spot * reach.y / size).r) * (1.3 - .6 * k);
        }
        gl_FragColor = vec4(1. - exp(-sum / 64. * vec2(3.2, 2.2)), 0., 1.);
      }
    `,
  });
  const target = renderer.getRenderTarget();
  const { needsUpdate } = renderer.shadowMap;
  renderer.shadowMap.needsUpdate = false;
  pass.draw(renderer, spread, result);
  renderer.setRenderTarget(target);
  renderer.shadowMap.needsUpdate = needsUpdate;
  texture.value = result.texture;
  for (const item of [cover, spread, pass]) item.dispose();
}

/** Étalonnage : courbe filmique, ombres un peu froides, hautes lumières un peu chaudes. Branché sur three.js. */
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  'vec3 CustomToneMapping( vec3 color ) { return color; }',
  `vec3 CustomToneMapping( vec3 color ) {
    color = ACESFilmicToneMapping( color );
    float light = dot( color, vec3( .2126, .7152, .0722 ) );
    color = mix( vec3( light ), color, 1.1 );
    color *= mix( vec3( .94, 1., 1.09 ), vec3( 1.035, 1., .94 ), smoothstep( .02, .5, light ) );
    return saturate( mix( color, color * color * ( 3. - 2. * color ), .22 ) );
  }`,
);
