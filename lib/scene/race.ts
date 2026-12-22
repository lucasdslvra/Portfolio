import * as THREE from 'three';
import type { Viewport } from './camera';
import type { Car } from './car';
import type { LapFrame } from './lapData';
import { clamp, wrapAngle } from './math';
import { buildRealWorld, type RealWorld } from './realWorld';
import type { Track } from './track';
import type { Decor, Quality } from './types';

export type RaceView = 'chase' | 'heli';

/**
 * Hot lap en 3D : la voiture sur sa trajectoire, caméra derrière elle ou en hélicoptère, tout en mètres.
 * Le circuit à l'échelle 1 n'est construit qu'à la première ouverture (ou au calme, voir `prepare`).
 */
export function createRace(renderer: THREE.WebGLRenderer, track: Track, decor: Decor, car: Car, quality: Quality) {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.3, 4000);
  let world: RealWorld | null = null;
  /** Position lissée de la caméra ; null : à replacer d'un coup derrière la voiture. */
  let rig: { yaw: number; y: number; lean: number; dip: number } | null = null;

  const withToneMapping = (run: () => void) => {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    run();
    renderer.toneMapping = THREE.NoToneMapping;
  };
  const prepare = () => {
    if (!world) {
      const built = buildRealWorld(renderer, track, decor, quality);
      world = built;
      withToneMapping(() => void renderer.compileAsync(built.scene, camera).catch(() => undefined));
    }
    return world;
  };

  return {
    isReady: () => world !== null,
    prepare,
    resetCamera() {
      rig = null;
    },
    render(frame: LapFrame, dt: number, view: RaceView, viewport: Viewport & { canvasHeight: number; narrow: boolean }) {
      const { scene, carAt, follow } = prepare();
      const { step, trackHeight } = track;
      const heli = view === 'heli';
      const u = track.uOf(frame.distance);
      const p = carAt(u);
      const behind = carAt(u - 1.6);
      const ahead = carAt(u + 1.6);
      const yawOf = (a: number[], b: number[]) => Math.atan2(b[2] - a[2], b[0] - a[0]);
      const heading = yawOf(behind, ahead);
      const curvature = wrapAngle(yawOf(p, carAt(u + 5)) - yawOf(carAt(u - 5), p)) / (5 * step);
      const speed = frame.speed / 3.6;

      // Caisse et caméra suivent avec un léger retard.
      const follows = (rate: number) => (dt ? 1 - Math.exp(-dt * rate) : 1);
      rig ??= { yaw: heading, y: p[1], lean: 0, dip: 0 };
      rig.lean += (clamp(-speed * speed * curvature * 0.0011, -0.022, 0.022) - rig.lean) * follows(7);
      rig.dip += (frame.throttle * 0.004 - frame.brake * 0.013 - rig.dip) * follows(8);
      rig.yaw += wrapAngle(heading - rig.yaw) * follows(heli ? 1.5 : 5.5);
      if (!heli) rig.yaw = heading - clamp(wrapAngle(heading - rig.yaw), -0.38, 0.38);
      rig.y += (p[1] - rig.y) * follows(12);

      if (car.group.parent !== scene) {
        scene.add(car.group);
        car.castShadow(true);
        car.blob.visible = car.marker.visible = false;
      }
      const pitch = Math.atan2(ahead[1] - behind[1], Math.hypot(ahead[0] - behind[0], ahead[2] - behind[2]));
      car.group.scale.setScalar(1);
      car.group.position.set(...p);
      car.group.rotation.set(rig.lean, -heading, pitch + rig.dip);
      car.roll(frame.distance, clamp(-curvature * 3.4, -0.3, 0.3));

      const { width, height, canvasHeight, narrow } = viewport;
      const [cx, cz] = [Math.cos(rig.yaw), Math.sin(rig.yaw)];
      const roadAt = (meters: number) => trackHeight(u + meters / step);
      const lookAhead = 7;
      if (heli) {
        const back = narrow ? 46 : 38;
        camera.position.set(p[0] - cx * back + cz * 9, rig.y + (narrow ? 40 : 31), p[2] - cz * back - cx * 9);
      } else {
        const back = narrow ? 8.8 : 7.3;
        camera.position.set(p[0] - cx * back, Math.max(roadAt(-back), rig.y) + 2.05, p[2] - cz * back);
      }
      // Le champ s'ouvre avec la vitesse.
      const fov = heli ? 34 : 46 + (8 * frame.speed) / 249;
      camera.fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * (canvasHeight / height)) * 180) / Math.PI;
      camera.aspect = width / canvasHeight;
      camera.lookAt(p[0] + cx * lookAhead, heli ? p[1] : roadAt(lookAhead) + 0.7, p[2] + cz * lookAhead);
      const raise = narrow ? 0.17 : heli ? 0 : 0.07;
      camera.setViewOffset(width, height, 0, height * raise, width, height);

      follow(car.group.position, camera.position, heli ? 75 : 48);
      renderer.shadowMap.needsUpdate = true;
      withToneMapping(() => renderer.render(scene, camera));
    },
  };
}

export type Race = ReturnType<typeof createRace>;
