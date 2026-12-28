import * as THREE from 'three';
import { foliageMaterial, leafTexture, SPECIES, treeGeometry, type Species } from './foliage';
import { matte } from './matte';
import { M, type Track } from './track';
import type { Quality } from './types';
import type { Visibility } from './visibility';

const LOOKS = {
  round: { light: '#ffffff', dark: '#5d6656', trunk: '#8a7460' },
  tall: { light: '#fbffe9', dark: '#626d52', trunk: '#8d7c66' },
  pine: { light: '#d5e2d6', dark: '#4a5850', trunk: '#8a6a52' },
};
/** En dessous de cette part de la demi-hauteur d'image, un arbre devient une vignette. */
const IMPOSTOR_SHARE = 0.18;
/** Vignettes : côté de la planche, cases par rangée, puis angles de vue autour de l'arbre et en hauteur. */
const SHEET = 1024;
const CELLS = 8;
const TURNS = 4;
const TILTS = [0, 35];
/** Demi-côté d'une vignette, pour un arbre de hauteur 1. */
const REACH = 0.64;
/** Longueur d'une ombre d'arbre (m) : un arbre qui en projette une reste en volume. */
const SHADE = 25;

type Geometries = Record<Species, THREE.BufferGeometry>;

/**
 * Planche de vignettes (billboard impostors) : chaque espèce photographiée sous plusieurs angles, couleur en haut,
 * orientation des feuilles en bas. L'éclairage reste calculé sur place : de loin, rien ne distingue la vignette de l'arbre.
 */
function photograph(renderer: THREE.WebGLRenderer, geometries: Geometries, leaves: THREE.Texture): THREE.Texture {
  const target = new THREE.WebGLRenderTarget(SHEET, SHEET, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 4 });
  const studio = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, CELLS, CELLS, 0, 0, 4);
  camera.position.z = 2;
  const materials = ['sqrt(leaf.rgb / max(leaf.a, .2) * vColor)', 'normalize(vNormal) * .5 + .5'].map(
    (output) =>
      new THREE.ShaderMaterial({
        uniforms: { uLeaves: { value: leaves } },
        side: THREE.DoubleSide,
        vertexShader: `
          attribute vec3 color;
          varying vec2 vUv;
          varying vec3 vNormal, vColor;
          void main() {
            vUv = uv;
            vNormal = normal;
            vColor = color;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          }`,
        fragmentShader: `
          uniform sampler2D uLeaves;
          varying vec2 vUv;
          varying vec3 vNormal, vColor;
          void main() {
            vec4 leaf = texture2D(uLeaves, vUv);
            if (leaf.a < .42) discard;
            gl_FragColor = vec4(${output}, 1.);
          }`,
      }),
  );
  materials.forEach((material, sheet) => {
    SPECIES.forEach((species, row) => {
      for (let i = 0; i < TURNS * TILTS.length; i++) {
        const tree = new THREE.Mesh(geometries[species], material);
        const [turn, tilt] = [(i % TURNS) * ((Math.PI * 2) / TURNS), (TILTS[Math.floor(i / TURNS)] * Math.PI) / 180];
        const size = 0.5 / REACH;
        tree.matrixAutoUpdate = false;
        tree.matrix
          .makeTranslation(i + 0.5, row + 0.5 + (sheet ? 0 : CELLS / 2), 0)
          .multiply(new THREE.Matrix4().makeRotationX(tilt))
          .multiply(new THREE.Matrix4().makeRotationY(-turn))
          .multiply(new THREE.Matrix4().makeScale(size, size, size))
          .multiply(new THREE.Matrix4().makeTranslation(0, -0.5, 0));
        studio.add(tree);
      }
    });
  });
  const [color, alpha] = [renderer.getClearColor(new THREE.Color()), renderer.getClearAlpha()];
  renderer.setClearColor('#000', 0);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(studio, camera);
  renderer.setRenderTarget(null);
  renderer.setClearColor(color, alpha);
  for (const material of materials) material.dispose();
  return target.texture;
}

/** Limite entre arbres en volume et vignettes, la même des deux côtés : zone des ombres (centre x, z et rayon), puis part d'image. */
const limits = { value: new THREE.Vector4(0, 0, 0, IMPOSTOR_SHARE) };

const PLACE = `
  attribute vec4 spot; // pied de l'arbre, orientation
  attribute vec3 size; // largeur, hauteur, rangée de l'espèce
  uniform vec4 uLimits;
  varying vec2 vTurn;
`;
/** Quatre coins tournés vers la caméra ; réduits à un point tant que l'arbre est dessiné en volume. */
const FACE = `
  vec3 toEye = cameraPosition - spot.xyz - vec3(0., size.y * .5, 0.);
  float range = length(toEye);
  float level = max(length(toEye.xz), 1e-3);
  vec3 right = vec3(toEye.z, 0., -toEye.x) / level;
  float above = step(.3, toEye.y / range);
  vec3 up = mix(vec3(0., 1., 0.), vec3(-toEye.x / level * ${Math.sin((TILTS[1] * Math.PI) / 180).toFixed(4)}, ${Math.cos((TILTS[1] * Math.PI) / 180).toFixed(4)}, -toEye.z / level * ${Math.sin((TILTS[1] * Math.PI) / 180).toFixed(4)}), above);
  float volume = max(
    step(uLimits.w * 1.002, size.y * projectionMatrix[1][1] / range),
    step(distance(spot.xz, uLimits.xy), uLimits.z * .999)
  );
  vec3 transformed = spot.xyz + vec3(0., size.y * .5, 0.)
    + (right * position.x * size.x + up * position.y * size.y) * ${(REACH * 2).toFixed(2)} * (1. - volume);
  float bearing = atan(toEye.x, toEye.z);
  float turn = mod(floor((bearing - spot.w) / ${((Math.PI * 2) / TURNS).toFixed(5)} + .5), ${TURNS}.);
  float shift = bearing - turn * ${((Math.PI * 2) / TURNS).toFixed(5)};
  vTurn = vec2(cos(shift), sin(shift));
  vMapUv = (vec2(turn + above * ${TURNS}., size.z) + position.xy * .98 + .5) / ${CELLS}.;
`;

function impostorMaterial(photos: THREE.Texture): THREE.MeshLambertMaterial {
  const material = matte({ map: photos, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide }, 0.4, 'sky', { translucency: 0.6 });
  Object.assign(material, { extensions: { derivatives: true } });
  const inner = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}-impostor`;
  material.onBeforeCompile = (shader, renderer) => {
    inner.call(material, shader, renderer);
    shader.uniforms.uLimits = limits;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PLACE}`)
      .replace('#include <uv_vertex>', '')
      .replace('#include <begin_vertex>', FACE);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTurn;')
      .replace(
        '#include <map_fragment>',
        `vec4 photo = texture2D(map, vMapUv + vec2(0., .5));
        photo.rgb /= max(photo.a, .05);
        diffuseColor.rgb *= photo.rgb * photo.rgb;
        // De loin, les feuilles gardent leur densité au lieu de s'effacer.
        vec2 dx = dFdx(vMapUv) * ${SHEET}., dy = dFdy(vMapUv) * ${SHEET}.;
        diffuseColor.a = photo.a * (1. + max(0., .5 * log2(max(dot(dx, dx), dot(dy, dy)))) * .5);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `vec4 leaning = texture2D(map, vMapUv);
        vec3 leaf = leaning.rgb / max(leaning.a, .05) * 2. - 1.;
        leaf = normalize(vec3(leaf.x * vTurn.x + leaf.z * vTurn.y, leaf.y, leaf.z * vTurn.x - leaf.x * vTurn.y));
        vec3 normal = normalize((viewMatrix * vec4(leaf, 0.)).xyz);
        vec3 nonPerturbedNormal = normal;`,
      );
  };
  return material;
}

type Planted = {
  /** Place, boîte et teinte de tous les arbres, les uns après les autres. */
  matrices: Float32Array;
  boxes: Float32Array;
  colors?: Float32Array;
  /** Rangs de ceux de cette espèce. */
  own: number[];
};

/** Arbres d'une même silhouette, dessinés d'un coup : seulement ceux du champ, et ceux dont l'ombre peut y tomber. */
export function createGrove(geometry: THREE.BufferGeometry, material: THREE.Material, { matrices, boxes, colors, own }: Planted) {
  const mesh = new THREE.InstancedMesh(geometry, material, own.length);
  const lists: [THREE.InstancedBufferAttribute, Float32Array][] = [[mesh.instanceMatrix, matrices]];
  if (colors) lists.push([(mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(own.length * 3), 3)), colors]);
  for (const [attribute] of lists) attribute.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const shown = { shadow: own.length, view: own.length, key: '' };
  // Ceux qui font de l'ombre sont rangés en premier : la passe des ombres s'arrête là.
  mesh.onBeforeShadow = () => void (mesh.count = shown.shadow);
  mesh.onBeforeRender = () => void (mesh.count = shown.view);
  const show = (list: number[]) =>
    lists.forEach(([attribute, source]) => {
      const width = attribute.itemSize;
      list.forEach((j, k) => attribute.array.set(source.subarray(j * width, (j + 1) * width), k * width));
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, list.length * width);
      attribute.needsUpdate = list.length > 0;
    });
  show(own);
  return {
    mesh,
    select(visibility: Visibility, wanted?: (tree: number) => boolean) {
      const inShadow: number[] = [];
      const inView: number[] = [];
      for (const j of own) {
        if (wanted && !wanted(j)) continue;
        if (visibility.shades(boxes, j * 6)) inShadow.push(j);
        else if (visibility.sees(boxes, j * 6)) inView.push(j);
      }
      const key = `${inShadow};${inView}`;
      if (key === shown.key) return;
      Object.assign(shown, { key, shadow: inShadow.length, view: inShadow.length + inView.length });
      show([...inShadow, ...inView]);
    },
  };
}

/**
 * Arbres du circuit : en volume près de la caméra et là où ils font de l'ombre, triés à chaque image ; en vignettes au loin.
 * `trees` : x, z et hauteur (m) de chacun.
 */
export function createForest(
  renderer: THREE.WebGLRenderer,
  trees: number[],
  groundHeight: Track['groundHeight'],
  random: () => number,
  { lite, anisotropy }: Quality,
) {
  const group = new THREE.Group();
  const geometries = Object.fromEntries(SPECIES.map((species) => [species, treeGeometry(species, LOOKS[species], lite)])) as Geometries;
  const kinds: Species[] = [];
  const chosen: number[] = [];
  for (let i = 0; i < trees.length; i += 3 * (lite ? 2 : 1)) {
    // Les espèces poussent par bosquets, avec quelques intrus.
    const grove = Math.sin(trees[i] * 0.011 + 1) * Math.cos(trees[i + 1] * 0.014) + (random() - 0.5) * 1.1;
    kinds.push(grove > 0.45 ? 'pine' : grove < -0.5 ? 'tall' : 'round');
    chosen.push(i);
  }

  const count = chosen.length;
  const spots = new Float32Array(count * 4);
  const sizes = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const boxes = new Float32Array(count * 6);
  const matrices = new Float32Array(count * 16);
  const placed = new THREE.Object3D();
  const color = new THREE.Color();
  chosen.forEach((i, j) => {
    const species = kinds[j];
    const k = random();
    const [x, z] = [trees[i], trees[i + 1]];
    const width = trees[i + 2] * (species === 'round' ? 1.2 : 1.45);
    const height = width * (0.9 + k * 0.25);
    const y = groundHeight(x / M, z / M) - 0.25;
    placed.position.set(x, y, z);
    placed.rotation.y = k * 6;
    placed.scale.set(width, height, width);
    placed.updateMatrix();
    placed.matrix.toArray(matrices, j * 16);
    spots.set([x, y, z, k * 6], j * 4);
    sizes.set([width, height, SPECIES.indexOf(species)], j * 3);
    boxes.set([x - width / 2, y, z - width / 2, x + width / 2, y + height * 1.05, z + width / 2], j * 6);
    const hue = { round: 0.23, tall: 0.2, pine: 0.31 }[species];
    color.setHSL(hue + k * 0.045, species === 'pine' ? 0.24 : 0.38, 0.27 + random() * 0.08).toArray(colors, j * 3);
  });

  const leaves = leafTexture(anisotropy);
  const material = foliageMaterial(leaves, (options) => matte(options, 0.4, 'sky', { translucency: 0.6 }));
  const groves = SPECIES.map((species) => {
    const own = kinds.flatMap((kind, j) => (kind === species ? [j] : []));
    const grove = createGrove(geometries[species], material, { matrices, boxes, colors, own });
    grove.mesh.renderOrder = -15;
    group.add(grove.mesh);
    return grove;
  });

  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  quad.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.setAttribute('spot', new THREE.InstancedBufferAttribute(spots, 4));
  quad.setAttribute('size', new THREE.InstancedBufferAttribute(sizes, 3));
  quad.setAttribute('color', new THREE.InstancedBufferAttribute(colors, 3));
  quad.instanceCount = count;
  const distant = new THREE.Mesh(quad, impostorMaterial(photograph(renderer, geometries, leaves)));
  distant.frustumCulled = false;
  distant.renderOrder = -14.5;
  group.add(distant);

  return {
    group,
    /** Choisit les arbres en volume de l'image à venir ; la carte graphique affiche les autres en vignettes, selon la même règle. */
    select(visibility: Visibility, sun: THREE.DirectionalLight) {
      const { x, z } = sun.target.position;
      const radius = sun.shadow.camera.right * Math.SQRT2 + SHADE;
      limits.value.set(x, z, radius, IMPOSTOR_SHARE);
      const { eye } = visibility;
      const isVolume = (j: number) => {
        const [tx, ty, tz] = [spots[j * 4], spots[j * 4 + 1], spots[j * 4 + 2]];
        const height = sizes[j * 3 + 1];
        const range = Math.hypot(eye.x - tx, eye.y - ty - height / 2, eye.z - tz);
        return visibility.share(height, range) >= IMPOSTOR_SHARE || Math.hypot(tx - x, tz - z) <= radius;
      };
      for (const grove of groves) grove.select(visibility, isVolume);
    },
  };
}
