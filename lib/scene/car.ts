import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { loadTexture } from './meshes';
import { sharpMask } from './realism';
import type { CarAssets, Quality } from './types';

/** Position et taille d'un tableau compressé dans le fichier (octets). */
type Chunk = [offset: number, length: number];
/**
 * Un maillage : nombre de sommets et d'indices, puis positions, normales, UV et indices compressés (meshoptimizer).
 * `s`, `S` : indices d'une version allégée des mêmes sommets, pour les pièces pleines.
 */
type PackedMesh = { v: number; i: number; P: Chunk; N: Chunk; U: Chunk; I: Chunk; s?: number; S?: Chunk };
type PackedCar = { scale: number; mesh: Record<string, PackedMesh> };

export type Wheel = { hub: THREE.Group; spin: THREE.Group; radius: number; front: boolean; side: number };

const BRAKE_OFF = '#c4121c';
const BRAKE_ON = '#ff4338';

const AXLES = [
  { x: 1.2254, radius: 0.334, z: 0.8521, front: true },
  { x: -1.2911, radius: 0.3514, z: 0.8665, front: false },
];

/** Part de la demi-hauteur d'image sous laquelle la voiture n'a plus besoin de tous ses triangles. */
const LIGHT_SHARE = 0.32;
const LENGTH = 4.6;

/** Fichier d'une voiture : taille de l'en-tête (4 octets), en-tête JSON, puis tableaux compressés. */
async function loadGeometries(url: string): Promise<{ scale: number; geometries: Map<string, THREE.BufferGeometry> }> {
  const [response] = await Promise.all([fetch(url), MeshoptDecoder.ready]);
  if (!response.ok) throw new Error(`${url} : ${response.status}`);
  const buffer = await response.arrayBuffer();
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const { scale, mesh } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as PackedCar;

  /** Sommets : le compresseur les range par blocs de 4 octets, positions et normales ont une quatrième valeur inutile. */
  const vertices = (count: number, stride: number, [offset, length]: Chunk) => {
    const out = new Uint8Array(count * stride);
    MeshoptDecoder.decodeVertexBuffer(out, count, stride, new Uint8Array(buffer, start + offset, length));
    return out.buffer;
  };
  const indices = (count: number, [offset, length]: Chunk) => {
    const out = new Uint8Array(count * 2);
    MeshoptDecoder.decodeIndexBuffer(out, count, 2, new Uint8Array(buffer, start + offset, length));
    return new Uint16Array(out.buffer);
  };
  const unpack = ({ v, i, P, N, U, I, s = 0, S }: PackedMesh): THREE.BufferGeometry => {
    // Les sommets partent tels quels à la carte graphique, sur des entiers : l'échelle est celle du maillage.
    const position = new THREE.InterleavedBuffer(new Int16Array(vertices(v, 8, P)), 4);
    const index = new Uint16Array(i + s);
    index.set(indices(i, I));
    if (S) index.set(indices(s, S), i);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(position, 3, 0, true));
    const normals = new THREE.InterleavedBuffer(new Int8Array(vertices(v, 4, N)), 4);
    geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(normals, 3, 0, true));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(vertices(v, 4, U)), 2, true));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setDrawRange(0, i);
    return geometry;
  };
  return { scale, geometries: new Map(Object.entries(mesh).map(([name, packed]) => [name, unpack(packed)])) };
}

/** Ombre de contact : un simple dégradé sous la voiture. */
function buildBlob(): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 6, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(0,0,0,.62)');
    gradient.addColorStop(0.6, 'rgba(0,0,0,.4)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 2.9),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(-0.1, 0.09, 0.1);
  return blob;
}

/** Contact au sol vu de près : l'ombre s'épaissit sous la caisse et devient noire au pied de chaque pneu. */
function buildContact(): THREE.Mesh {
  const [length, width, scale] = [5.6, 2.8, 64];
  const canvas = document.createElement('canvas');
  canvas.width = length * scale;
  canvas.height = width * scale;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    /** Rectangle aux bords fondus sur `blur` mètres, centré en `x`, `z` : seule son ombre portée tombe dans l'image. */
    const smudge = (x: number, z: number, l: number, w: number, blur: number, alpha: number) => {
      ctx.shadowColor = `rgba(0,0,0,${alpha})`;
      ctx.shadowBlur = blur * scale;
      ctx.shadowOffsetX = canvas.width * 2;
      ctx.fillRect((length / 2 + x - l / 2) * scale - canvas.width * 2, (width / 2 + z - w / 2) * scale, l * scale, w * scale);
    };
    smudge(0, 0, 4.5, 1.75, 0.5, 0.72);
    for (const { x, z } of AXLES) for (const side of [-1, 1]) smudge(x, z * side, 0.5, 0.36, 0.22, 0.9);
  }
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(length, width),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -30, polygonOffsetUnits: -60,
    }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.02;
  contact.visible = false;
  return contact;
}

/** Repère rouge au-dessus de la voiture quand le circuit est vu de loin. */
function buildMarker(): THREE.Mesh {
  const geometry = new THREE.ConeGeometry(2.1, 3.6, 3);
  geometry.rotateX(Math.PI);
  geometry.translate(0, 5.4, 0);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#c4161c' }));
}

/** Pièce de la voiture : alpha nul dans l'image intermédiaire, pour que le flou de mouvement la laisse nette (raceEffects.ts). */
function keepSharp<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSharpMask = sharpMask;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSharpMask;')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 1. - uSharpMask;');
  };
  return material;
}

/**
 * Porsche 992 GT3 R « Rexy », d'après le modèle de toddeppe (Sketchfab, CC BY 4.0), allégé pour le web.
 * Repère en mètres : x vers l'avant, y vers le haut, z vers la droite.
 * Les roues existent tout de suite, la géométrie arrive avec `ready`.
 */
export function buildCar(assets: CarAssets, { lite, anisotropy }: Quality) {
  const group = new THREE.Group();
  group.rotation.order = 'YZX';
  /** Ce qui reste au sol quand la caisse prend du roulis ou plonge au freinage. */
  const chassis = new THREE.Group();
  chassis.rotation.order = 'XZY';
  group.add(chassis);
  const wheels: Wheel[] = [];
  for (const { x, radius, z, front } of AXLES) {
    for (const side of [-1, 1]) {
      const hub = new THREE.Group();
      const spin = new THREE.Group();
      hub.position.set(x, radius, z * side);
      hub.add(spin);
      chassis.add(hub);
      wheels.push({ hub, spin, radius, front, side });
    }
  }
  const tail = keepSharp(new THREE.MeshBasicMaterial({ color: BRAKE_OFF }));
  const blob = buildBlob();
  const contact = buildContact();
  const marker = buildMarker();
  chassis.add(contact);
  group.add(blob, marker);

  /** Pièces pleines, les seules qui projettent une ombre. */
  const solids: THREE.Mesh[] = [];
  let casting = false;

  const [here, eye] = [new THREE.Vector3(), new THREE.Vector3()];
  /** Trop petite à l'écran pour que tous ses triangles se voient. */
  const isSmall = ({ projectionMatrix, matrixWorld }: THREE.Camera) => {
    const distance = here.setFromMatrixPosition(group.matrixWorld).distanceTo(eye.setFromMatrixPosition(matrixWorld));
    return (LENGTH * group.scale.x * projectionMatrix.elements[5]) / distance < LIGHT_SHARE;
  };

  const load = async () => {
    const [{ scale, geometries }, body, trim, surface] = await Promise.all([
      loadGeometries(assets.mesh),
      loadTexture(assets.body, anisotropy, { flipY: false }),
      loadTexture(assets.trim, anisotropy, { flipY: false }),
      loadTexture(assets.surface, anisotropy, { flipY: false, srgb: false }),
    ]);

    const side = THREE.DoubleSide;
    const paint = lite
      ? new THREE.MeshStandardMaterial({ map: body, roughness: 0.3, envMapIntensity: 0.8, side })
      : new THREE.MeshPhysicalMaterial({ map: body, roughness: 0.42, envMapIntensity: 0.75, clearcoat: 0.7, clearcoatRoughness: 0.12, side });
    const parts = new THREE.MeshStandardMaterial({
      map: trim, roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1, envMapIntensity: 0.85, side,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: '#0b0e10', roughness: 0.06, metalness: 0, envMapIntensity: 1.3, transparent: true, opacity: 0.42, depthWrite: false, side,
    });
    const lamp = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true });

    const add = (parent: THREE.Object3D, name: string, material: THREE.Material, solid = true, shading = solid) => {
      const geometry = geometries.get(name);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.setScalar(scale);
      const full = geometry?.drawRange.count ?? 0;
      const light = (geometry?.index?.count ?? 0) - full;
      if (geometry && light) {
        const draw = (lightened: boolean) => geometry.setDrawRange(lightened ? full : 0, lightened ? light : full);
        mesh.onBeforeShadow = () => draw(true);
        mesh.onBeforeRender = (_, __, camera) => draw(isSmall(camera));
      }
      mesh.receiveShadow = solid;
      // Dessinée en premier : ce qu'elle cache n'est pas calculé.
      if (solid) mesh.renderOrder = -20;
      mesh.castShadow = shading && casting;
      if (shading) solids.push(mesh);
      parent.add(mesh);
      return mesh;
    };
    add(group, 'body', keepSharp(paint));
    // Pour l'ombre, un simple plancher remplace les pièces intérieures, qui doubleraient son coût.
    add(group, 'trim', keepSharp(parts), true, false);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, 1.5), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    floor.position.set(-0.05, 0.6, 0);
    floor.castShadow = casting;
    solids.push(floor);
    group.add(floor);
    add(group, 'tail', tail, false);
    add(group, 'lamp', lamp, false).renderOrder = 2;
    add(group, 'glazing', glass, false).renderOrder = 1;
    for (const wheel of wheels) {
      add(wheel.spin, wheel.front ? 'wheelF' : 'wheelR', parts).rotation.y = wheel.side > 0 ? Math.PI : 0;
      if (wheel.front) add(wheel.hub, 'calF', parts, false).scale.z *= -wheel.side;
    }
  };

  return {
    group,
    blob,
    contact,
    marker,
    ready: load(),
    /** Fait rouler les roues sur `distance` mètres et braque les roues avant. */
    roll(distance: number, steer: number) {
      for (const wheel of wheels) {
        wheel.spin.rotation.z = -(distance % (wheel.radius * Math.PI * 2)) / wheel.radius;
        if (wheel.front) wheel.hub.rotation.y = steer;
      }
    },
    /** Oriente la voiture sur la route : `lean` et `dip` ne penchent que la caisse, les pneus restent au sol. */
    pose(yaw: number, pitch: number, lean: number, dip: number) {
      group.rotation.set(lean, yaw, pitch + dip);
      chassis.rotation.set(-lean, 0, -dip);
    },
    brake(on: boolean) {
      tail.color.set(on ? BRAKE_ON : BRAKE_OFF);
    },
    castShadow(on: boolean) {
      casting = on;
      for (const mesh of solids) mesh.castShadow = on;
    },
  };
}

export type Car = ReturnType<typeof buildCar>;
