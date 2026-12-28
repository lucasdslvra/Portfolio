import * as THREE from 'three';
import { atmosphere, createPass, sharpMask } from './realism';

/**
 * Effets d'image du hot lap, du plus simple au plus complet. Matières, brume, ciel et étalonnage sont dans les
 * nuanceurs du décor : ils restent au niveau 1.
 * - 1 : dessin direct à l'écran ;
 * - 2 : flou de mouvement ;
 * - 3 : flou plus fin, et rayons de lumière découpés par les ombres.
 */
export type EffectLevel = 1 | 2 | 3;

/** Au-delà de ce nombre de pixels, l'image intermédiaire est réduite : la mémoire reste bornée sur les grands écrans. */
const MAX_PIXELS = { lite: 2.2e6, full: 5e6 };
/** Temps de pose (s), et longueur la plus grande du flou (part de l'écran). */
const SHUTTER = 1 / 110;
const MAX_BLUR = 0.035;

const TRAME = 'float trame = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));';

const VOLUME = `
  #include <packing>
  varying vec2 vUv;
  uniform sampler2D uDepth, uShadow;
  uniform mat4 uToWorld, uShadowMatrix;
  uniform vec3 uEye, uSun;
  const float REACH = 60.;
  void main() {
    vec4 far = uToWorld * vec4(vec3(vUv, texture2D(uDepth, vUv).r) * 2. - 1., 1.);
    vec3 ray = far.xyz / far.w - uEye;
    float reach = min(length(ray), REACH);
    ray = normalize(ray);
    // Départ décalé d'un pixel à l'autre : douze pas suffisent, le lissage final efface la trame.
    ${TRAME}
    float lit = 0.;
    for (int i = 0; i < 12; i++) {
      vec3 spot = uEye + ray * reach * (float(i) + trame) / 12.;
      vec3 at = (uShadowMatrix * vec4(spot, 1.)).xyz;
      bool outside = at.x < 0. || at.x > 1. || at.y < 0. || at.y > 1. || at.z > 1.;
      lit += outside || at.z - .002 < unpackRGBAToDepth(texture2D(uShadow, at.xy)) ? 1. : 0.;
    }
    float side = .45 + .55 * pow(max(dot(ray, uSun), 0.), 2.);
    gl_FragColor = vec4(lit / 12. * (1. - exp(-reach * .03)) * side, 0., 0., 1.);
  }
`;

/** L'image est déjà en couleurs d'écran ; les mélanges se font sur leur carré, proche de la vraie lumière. */
const FINAL = `
  varying vec2 vUv;
  uniform sampler2D uColor, uDepth, uLight;
  uniform mat4 uReproject;
  uniform float uShutter, uAspect;
  uniform vec2 uLightTexel;
  uniform vec3 uGlow;
  void main() {
    vec4 sharp = texture2D(uColor, vUv);
    vec3 color = sharp.rgb * sharp.rgb;
    ${TRAME}

    // Où était ce point du décor à l'image d'avant ? La voiture, suivie par la caméra, reste nette (alpha nul).
    if (uShutter > 0. && sharp.a > .02) {
      vec4 before = uReproject * vec4(vec3(vUv, texture2D(uDepth, vUv).r) * 2. - 1., 1.);
      vec2 trail = (vUv - (before.xy / before.w * .5 + .5)) * uShutter;
      float size = length(trail * vec2(uAspect, 1.));
      if (size > .0006) {
        trail *= min(1., ${MAX_BLUR.toFixed(3)} / size);
        vec4 sum = vec4(color, 1.) * sharp.a;
        for (int i = 0; i < SAMPLES; i++) {
          vec4 other = texture2D(uColor, vUv + trail * ((float(i) + trame) / float(SAMPLES) - .5));
          sum += vec4(other.rgb * other.rgb, 1.) * other.a;
        }
        color = mix(color, sum.rgb / sum.a, sharp.a);
      }
    }

    #ifdef SHAFTS
      vec4 corner = vec4(-.75, -.75, .75, .75) * uLightTexel.xyxy;
      float light = texture2D(uLight, vUv + corner.xy).r + texture2D(uLight, vUv + corner.zy).r
        + texture2D(uLight, vUv + corner.xw).r + texture2D(uLight, vUv + corner.zw).r;
      color += uGlow * (light * .25 * .11) * (1. - color);
    #endif

    vec2 edge = vUv - .5;
    color *= 1. - dot(edge, edge) * .32;
    gl_FragColor = vec4(sqrt(color) + (trame - .5) / 255., 1.);
  }
`;

/** Flou de mouvement et lumière volumétrique du hot lap, à partir de la profondeur de la scène. */
export function createRaceEffects(renderer: THREE.WebGLRenderer, lite: boolean) {
  /** Lire la profondeur d'une image lissée demande WebGL 2 ; sinon, dessin direct. */
  const fullest: EffectLevel = !renderer.capabilities.isWebGL2 ? 1 : lite ? 2 : 3;
  let level = fullest;
  let frame: THREE.WebGLRenderTarget | null = null;
  let light: THREE.WebGLRenderTarget | null = null;
  const size = new THREE.Vector2();
  const view = new THREE.Matrix4();
  const lastView = new THREE.Matrix4();
  let hasLast = false;

  const pass = createPass();
  const volume = pass.material({
    fragmentShader: VOLUME,
    uniforms: {
      uDepth: { value: null },
      uShadow: { value: null },
      uToWorld: { value: new THREE.Matrix4() },
      uShadowMatrix: { value: null },
      uEye: { value: new THREE.Vector3() },
      uSun: atmosphere.sun,
    },
  });
  const makeFinal = (defines: Record<string, unknown>) =>
    pass.material({
      fragmentShader: FINAL,
      defines,
      uniforms: {
        uColor: { value: null },
        uDepth: { value: null },
        uLight: { value: null },
        uReproject: { value: new THREE.Matrix4() },
        uShutter: { value: 0 },
        uAspect: { value: 1 },
        uLightTexel: { value: new THREE.Vector2() },
        uGlow: atmosphere.glow,
      },
    });
  const finals = { 2: makeFinal({ SAMPLES: 5 }), 3: makeFinal({ SAMPLES: 8, SHAFTS: '' }) };

  const release = () => {
    frame?.depthTexture?.dispose();
    frame?.dispose();
    light?.dispose();
    frame = light = null;
    hasLast = false;
  };
  const allocate = () => {
    renderer.getDrawingBufferSize(size);
    const k = Math.min(1, Math.sqrt((lite ? MAX_PIXELS.lite : MAX_PIXELS.full) / (size.x * size.y)));
    const width = Math.round(size.x * k);
    const height = Math.round(size.y * k);
    if (!frame) {
      frame = new THREE.WebGLRenderTarget(width, height, {
        samples: 4,
        colorSpace: THREE.SRGBColorSpace,
        internalFormat: 'RGBA8',
        depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType),
      });
      // Mêmes nuanceurs que pour l'écran : changer de niveau ne recompile rien, et l'image pèse deux fois moins lourd.
      Object.assign(frame, { isXRRenderTarget: true });
    } else if (frame.width !== width || frame.height !== height) {
      frame.setSize(width, height);
    }
    if (level < 3) return { frame };
    const [w, h] = [Math.ceil(width / 4), Math.ceil(height / 4)];
    light ??= new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    if (light.width !== w || light.height !== h) light.setSize(w, h);
    return { frame, light };
  };

  const setLevel = (next: EffectLevel) => {
    level = Math.min(next, fullest) as EffectLevel;
    if (level === 1) release();
  };

  return {
    /** Images trop lentes : baisse d'un niveau, ou de tous (`all`). Faux s'il n'y a plus rien à enlever. */
    lighten(all: boolean): boolean {
      if (level === 1) return false;
      setLevel(all || level === 2 ? 1 : 2);
      return true;
    },
    /** Les effets n'y étaient pour rien : ils reviennent. */
    restore: () => setLevel(fullest),
    /** Oublie l'image d'avant : pas de flou après une coupure. */
    cut() {
      hasLast = false;
    },
    /** Rend la mémoire quand le hot lap se ferme. */
    release,
    /** Compile à l'avance les nuanceurs des effets. */
    async compile() {
      if (fullest === 1) return;
      for (const material of [finals[2], finals[3], volume]) await pass.compile(renderer, material);
    },
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, dt: number, still: boolean) {
      if (level === 1) {
        renderer.render(scene, camera);
        return;
      }
      const targets = allocate();
      renderer.setRenderTarget(targets.frame);
      sharpMask.value = 1;
      renderer.render(scene, camera);
      sharpMask.value = 0;
      const { texture, depthTexture } = targets.frame;

      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const shadow = sun.shadow.map;
      if (targets.light && shadow) {
        const { uniforms } = volume;
        uniforms.uDepth.value = depthTexture;
        uniforms.uShadow.value = shadow.texture;
        uniforms.uShadowMatrix.value = sun.shadow.matrix;
        uniforms.uToWorld.value.copy(view).invert();
        uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);
        pass.draw(renderer, volume, targets.light);
      }

      const final = finals[level];
      const { uniforms } = final;
      uniforms.uColor.value = texture;
      uniforms.uDepth.value = depthTexture;
      if (targets.light) {
        uniforms.uLight.value = targets.light.texture;
        uniforms.uLightTexel.value.set(1 / targets.light.width, 1 / targets.light.height);
      }
      uniforms.uReproject.value.copy(view).invert().premultiply(lastView);
      uniforms.uShutter.value = hasLast && dt > 0 && !still ? Math.min(1, SHUTTER / dt) : 0;
      uniforms.uAspect.value = camera.aspect;
      pass.draw(renderer, final, null);
      lastView.copy(view);
      hasLast = true;
    },
  };
}
