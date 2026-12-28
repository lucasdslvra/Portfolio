import * as THREE from 'three';
import { loadTexture } from './meshes';
import { atmosphere } from './realism';

/** Courbe de l'image du ciel, inverse de celle de scripts/build-sky.py. */
const RANGE = 24;
const CURVE = 40;
/** Azimut du soleil dans l'image, en part de tour. */
const SUN_AT = 0.595;

const VERTEX = `
  varying vec3 direction;
  void main() {
    direction = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const FRAGMENT = `
  varying vec3 direction;
  uniform sampler2D uImage;
  uniform float uLoaded, uTurn;
  uniform vec3 uSun, uHaze, uGlow;
  void main() {
    vec3 v = normalize(direction);
    // Le temps que l'image arrive, ou si elle manque : un simple dégradé.
    vec3 color = mix(vec3(.62, .72, .84), vec3(.2, .36, .64), sqrt(max(v.y, 0.)));
    if (uLoaded > .5) {
      // Vers l'horizon, on s'arrête juste avant le bord de l'image.
      vec2 at = vec2(fract(atan(v.z, v.x) / 6.2831853 + uTurn), 1. - acos(clamp(v.y, .003, 1.)) / 1.5707963);
      color = (exp(texture2D(uImage, at).rgb * ${Math.log1p(RANGE * CURVE).toFixed(5)}) - 1.) / ${CURVE.toFixed(1)};
      color *= vec3(1.22, 1.2, 1.16);
    }
    // La brume monte de l'horizon et s'éclaire du côté du soleil.
    float toSun = pow(max(dot(v, uSun), 0.), 3.);
    color = mix(color, mix(uHaze, uGlow, toSun), exp(-max(v.y, 0.) * 14.) * .9);
    gl_FragColor = vec4(color, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Ciel HDRI du hot lap : une vraie photo du ciel, qui se reflète aussi dans la voiture et les vitrages. */
export function buildSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, url: string) {
  const { x, z } = atmosphere.sun.value;
  const uniforms = {
    uImage: { value: null as THREE.Texture | null },
    uLoaded: { value: 0 },
    uTurn: { value: SUN_AT - Math.atan2(z, x) / (Math.PI * 2) + 1 },
    uSun: atmosphere.sun,
    uHaze: atmosphere.haze,
    uGlow: atmosphere.glow,
  };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(3000, 24, 16),
    new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 9; // dessiné en dernier : seulement là où rien ne le cache
  scene.add(mesh);

  let light: THREE.WebGLRenderTarget | null = null;
  /** Reflets : le ciel et le sol, vus depuis la piste. */
  const reflect = () => {
    const around = new THREE.Scene();
    const floor = new THREE.Mesh(new THREE.CircleGeometry(2900, 32), new THREE.MeshBasicMaterial({ color: '#4c4f45' }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -40;
    const dome = mesh.clone();
    dome.position.set(0, 0, 0);
    around.add(dome, floor);
    const generator = new THREE.PMREMGenerator(renderer);
    const next = generator.fromScene(around, 0.03, 1, 4000);
    generator.dispose();
    floor.geometry.dispose();
    floor.material.dispose();
    scene.environment = next.texture;
    light?.dispose();
    light = next;
  };

  loadTexture(url, 1, { srgb: false })
    .then((image) => {
      image.generateMipmaps = false;
      image.minFilter = THREE.LinearFilter;
      image.wrapS = THREE.RepeatWrapping;
      uniforms.uImage.value = image;
      uniforms.uLoaded.value = 1;
      // Le circuit est déjà construit : ses reflets passent au vrai ciel.
      if (light) reflect();
    })
    .catch((error) => console.warn('[scène 3D] ciel non chargé', error));

  return { mesh, reflect };
}
