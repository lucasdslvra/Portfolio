import * as THREE from 'three';
import { loadTexture } from './meshes';
import type { CarAssets, Quality } from './types';

/** Un maillage compressé : nombre de sommets et d'indices, octets par indice, puis position de chaque tableau. */
type PackedMesh = { v: number; i: number; w: 2 | 4; P: number; N: number; U: number; I: number };
type PackedCar = { scale: number; mesh: Record<string, PackedMesh>; data: string };

export type Wheel = { hub: THREE.Group; spin: THREE.Group; radius: number; front: boolean; side: number };

const BRAKE_OFF = '#c4121c';
const BRAKE_ON = '#ff4338';

const AXLES = [
  { x: 1.2254, radius: 0.334, z: 0.8521, front: true },
  { x: -1.2911, radius: 0.3514, z: 0.8665, front: false },
];

function unpack(buffer: ArrayBuffer, mesh: PackedMesh, scale: number): THREE.BufferGeometry {
  const packed = new Int16Array(buffer, mesh.P, mesh.v * 3);
  const position = Float32Array.from(packed, (value) => (value / 32767) * scale);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buffer, mesh.N, mesh.v * 3), 3, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buffer, mesh.U, mesh.v * 2), 2, true));
  const Index = mesh.w === 2 ? Uint16Array : Uint32Array;
  geometry.setIndex(new THREE.BufferAttribute(new Index(buffer, mesh.I, mesh.i), 1));
  return geometry;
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

/** Repère rouge au-dessus de la voiture quand le circuit est vu de loin. */
function buildMarker(): THREE.Mesh {
  const geometry = new THREE.ConeGeometry(2.1, 3.6, 3);
  geometry.rotateX(Math.PI);
  geometry.translate(0, 5.4, 0);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#c4161c' }));
}

/**
 * Porsche 992 GT3 R « Rexy », d'après le modèle de toddeppe (Sketchfab, CC BY 4.0), allégé pour le web.
 * Repère en mètres : x vers l'avant, y vers le haut, z vers la droite.
 * Les roues existent tout de suite, la géométrie arrive avec `ready`.
 */
export function buildCar(assets: CarAssets, { lite, anisotropy }: Quality) {
  const group = new THREE.Group();
  group.rotation.order = 'YZX';
  const wheels: Wheel[] = [];
  for (const { x, radius, z, front } of AXLES) {
    for (const side of [-1, 1]) {
      const hub = new THREE.Group();
      const spin = new THREE.Group();
      hub.position.set(x, radius, z * side);
      hub.add(spin);
      group.add(hub);
      wheels.push({ hub, spin, radius, front, side });
    }
  }
  const tail = new THREE.MeshBasicMaterial({ color: BRAKE_OFF });
  const blob = buildBlob();
  const marker = buildMarker();
  group.add(blob, marker);

  /** Pièces pleines, les seules qui projettent une ombre. */
  const solids: THREE.Mesh[] = [];
  let casting = false;

  const load = async () => {
    const [packed, body, trim, surface] = await Promise.all([
      fetch(assets.mesh).then((r) => r.json() as Promise<PackedCar>),
      loadTexture(assets.body, anisotropy, { flipY: false }),
      loadTexture(assets.trim, anisotropy, { flipY: false }),
      loadTexture(assets.surface, anisotropy, { flipY: false, srgb: false }),
    ]);
    const buffer = Uint8Array.from(atob(packed.data), (c) => c.charCodeAt(0)).buffer;
    const geometries = new Map(Object.entries(packed.mesh).map(([name, mesh]) => [name, unpack(buffer, mesh, packed.scale)]));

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

    const add = (parent: THREE.Object3D, name: string, material: THREE.Material, solid = true) => {
      const mesh = new THREE.Mesh(geometries.get(name), material);
      mesh.receiveShadow = solid;
      mesh.castShadow = solid && casting;
      if (solid) solids.push(mesh);
      parent.add(mesh);
      return mesh;
    };
    add(group, 'body', paint);
    add(group, 'trim', parts);
    add(group, 'tail', tail, false);
    add(group, 'lamp', lamp, false).renderOrder = 2;
    add(group, 'glazing', glass, false).renderOrder = 1;
    for (const wheel of wheels) {
      add(wheel.spin, wheel.front ? 'wheelF' : 'wheelR', parts).rotation.y = wheel.side > 0 ? Math.PI : 0;
      if (wheel.front) add(wheel.hub, 'calF', parts, false).scale.z = -wheel.side;
    }
  };

  return {
    group,
    blob,
    marker,
    ready: load(),
    /** Fait rouler les roues sur `distance` mètres et braque les roues avant. */
    roll(distance: number, steer: number) {
      for (const wheel of wheels) {
        wheel.spin.rotation.z = -(distance % (wheel.radius * Math.PI * 2)) / wheel.radius;
        if (wheel.front) wheel.hub.rotation.y = steer;
      }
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
