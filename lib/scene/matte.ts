import * as THREE from 'three';
import { atmosphere, detailTexture, type OcclusionMap } from './realism';

/**
 * Lumière d'ambiance reçue par une face selon son orientation `n`. Courbes ajustées sur les reflets que calculent
 * `buildEnvironment` du circuit et de la maquette ; elles remplacent une dizaine de lectures de texture par pixel.
 */
const AMBIENCES = {
  /** Plein air : du sol sombre au ciel bleu, un peu plus clair du côté du soleil ; la piste éclairée renvoie de la lumière sur les murs. */
  sky: 'vec3(.34, .37, .43) + n.y * (vec3(.166, .226, .422) + n.y * (.035 - n.y * vec3(.027, .046, .099))) + dot(n.xz, uSun.xz) * vec3(.13, .15, .19)',
  /** Studio blanc de la maquette. */
  studio: 'vec3(.731, .731, .718) + n.y * (.166 + n.y * (.37 + n.y * .26)) - .087 * n.x + .087 * n.z - .036 * n.x * n.y + .145 * n.y * n.z',
};

/** Relief et usure d'une surface, tirés d'une seule petite texture de bruit (voir realism.ts). */
export type Surface = {
  /** ground : sol, motif posé à plat ; wall : ouvrage, motif plaqué sur ses faces. */
  kind: 'ground' | 'wall';
  /** Côté du motif de bruit, dans l'unité de la scène. */
  tile: number;
  /** Contraste du grain, puis des grandes taches. */
  grain?: number;
  patches?: number;
  /** Hauteur apparente du relief. */
  relief?: number;
  /** Variation de la rugosité, et part de brillance gagnée là où les sommets sont polis (gomme) ; voir batch.ts. */
  wear?: number;
  polish?: number;
  /** Pénombre au pied de ce qui se dresse. */
  occlusion?: OcclusionMap;
};
type Finish = {
  surface?: Surface;
  /** Lumière qui traverse la matière quand on regarde vers le soleil : feuillage, herbe. */
  translucency?: number;
};

const PARS = `
  uniform float uAmbience;
  uniform sampler2D uDetail;
  uniform vec4 uGrain; // côté du motif, grain, taches, relief
  uniform vec3 uFinish; // usure, poli, translucidité
  uniform sampler2D uOccluder;
  uniform vec4 uOccluderBounds;
  uniform vec3 uSun, uHaze, uGlow;
  #ifdef USE_SPOT
    varying vec3 vSpot;
  #endif
  #ifdef PACKED_COLOR
    varying float vGloss;
  #endif
`;

/** Avant l'éclairage : grain, taches et relief de la surface. */
const SURFACE = `
  #include <normal_fragment_maps>
  vec3 n = inverseTransformDirection(normal, viewMatrix);
  float rough = .6;
  #ifdef WALL
    vec3 facing = abs(n);
    vec2 at = facing.y > .7 ? vSpot.xz : facing.x > facing.z ? vSpot.zy : vSpot.xy;
    vec4 grain = texture2D(uDetail, at / uGrain.x);
    vec2 tilt = grain.rg - .5;
    n = normalize(n - (facing.y > .7 ? vec3(tilt.x, 0., tilt.y) : facing.x > facing.z ? vec3(0., tilt.y, tilt.x) : vec3(tilt, 0.)) * uGrain.w);
  #endif
  #ifdef GROUND
    vec4 grain = texture2D(uDetail, vSpot.xz / uGrain.x);
    // Deuxième lecture, tournée et bien plus large : de loin, elle remplace le grain fin, dont on verrait la répétition.
    vec4 broad = texture2D(uDetail, mat2(.8, .6, -.6, .8) * vSpot.xz / (uGrain.x * 27.3));
    grain = vec4(mix(broad.rgb * .4 + .3, grain.rgb, 1. / (1. + dot(vViewPosition, vViewPosition) * .0016)), broad.a);
    n = normalize(n - vec3(grain.r - .5, 0., grain.g - .5) * uGrain.w);
  #endif
  #if defined(WALL) || defined(GROUND)
    normal = (viewMatrix * vec4(n, 0.)).xyz;
    grain.ba -= .5;
    diffuseColor.rgb *= max(0., 1. + grain.b * uGrain.y + grain.a * uGrain.z);
    rough += (grain.b + grain.a) * uFinish.x;
    #ifdef PACKED_COLOR
      rough -= vGloss * uFinish.y;
    #endif
    rough = clamp(rough, .15, 1.);
  #endif
`;

const LIGHTING = `
  #include <lights_fragment_begin>
  vec3 skylight = AMBIENCE;
  irradiance += PI * uAmbience * skylight;
  // Léger voile du ciel, puis reflet rasant du soleil : la piste s'éclaircit à contre-jour.
  reflectedLight.indirectDiffuse += .02 * uAmbience * skylight;
  vec3 halfway = normalize(directLight.direction + geometryViewDir);
  float toSun = saturate(dot(normal, directLight.direction));
  float toEye = saturate(dot(normal, geometryViewDir));
  float near = saturate(dot(normal, halfway));
  float spread = 1. - near * near * (1. - rough);
  float fresnel = .04 + .96 * pow(1. - saturate(dot(geometryViewDir, halfway)), 5.);
  float masking = .5 / max(toSun * sqrt(rough + (1. - rough) * toEye * toEye) + toEye * sqrt(rough + (1. - rough) * toSun * toSun), 1e-6);
  reflectedLight.directSpecular += toSun * directLight.color * fresnel * masking * RECIPROCAL_PI * rough / (spread * spread);
`;

/** Après l'éclairage : pénombre, lumière à travers les feuilles. */
const SHADE = `
  #if defined(OCCLUDED) || defined(TRANSLUCENT)
    float open = 1.;
  #endif
  #ifdef OCCLUDED
    vec2 shade = texture2D(uOccluder, vec2(vSpot.x - uOccluderBounds.x, uOccluderBounds.w - vSpot.z + uOccluderBounds.y) / uOccluderBounds.zw).rg;
    open -= min(shade.r * .5 + shade.g * .5, .82);
    reflectedLight.indirectDiffuse *= open;
    reflectedLight.directDiffuse *= .6 + .4 * open;
    reflectedLight.directSpecular *= open;
  #endif
  #ifdef TRANSLUCENT
    float through = saturate(.4 - .6 * dot(geometryViewDir, normalize(directionalLights[0].direction + normal * .4)));
    reflectedLight.directDiffuse += directionalLights[0].color * material.diffuseColor * vec3(.9, 1., .35)
      * (through * through * through * open * uFinish.z * RECIPROCAL_PI);
  #endif
`;

/** Brume : le voile du lointain, plus l'air proche du sol qui s'éclaire face au soleil. */
const HAZE = `
  {
    vec3 ray = vSpot - cameraPosition;
    float reach = length(ray);
    float toSun = max(dot(ray / reach, uSun), 0.);
    toSun *= toSun * toSun;
    float air = 1. - exp(-reach * .0004 * (1. + 2. * toSun) / (1. + max(vSpot.y, 0.) * .02));
    outgoingLight = mix(outgoingLight, mix(uHaze, uGlow, toSun), max(smoothstep(350., 2300., reach), air));
  }
  #include <opaque_fragment>
`;

/**
 * Matière mate du décor : le rendu d'une matière complète très rugueuse, pour bien moins de calculs.
 * `surface` lui donne du relief et de l'usure ; sur le circuit, la brume est calculée ici.
 */
export function matte(
  options: THREE.MeshLambertMaterialParameters,
  ambience = 0.5,
  place: keyof typeof AMBIENCES = 'sky',
  { surface, translucency = 0 }: Finish = {},
): THREE.MeshLambertMaterial {
  const outdoors = place === 'sky';
  const material = new THREE.MeshLambertMaterial({ ...options, fog: !outdoors });
  const { kind, tile = 1, grain = 0, patches = 0, relief = 0, wear = 0, polish = 0, occlusion } = surface ?? {};
  const defines: Record<string, string> = {};
  if (outdoors || surface) defines.USE_SPOT = '';
  if (kind) defines[kind.toUpperCase()] = '';
  if (occlusion) defines.OCCLUDED = '';
  if (translucency) defines.TRANSLUCENT = '';
  material.defines = defines;
  const uniforms = {
    uAmbience: { value: ambience },
    ...(surface && { uDetail: { value: detailTexture() }, uGrain: { value: new THREE.Vector4(tile, grain, patches, relief) } }),
    uFinish: { value: new THREE.Vector3(wear, polish, translucency) },
    ...(occlusion && { uOccluder: occlusion.texture, uOccluderBounds: occlusion.bounds }),
    uSun: atmosphere.sun,
    uHaze: atmosphere.haze,
    uGlow: atmosphere.glow,
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n#ifdef USE_SPOT\nvarying vec3 vSpot;\n#endif')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #ifdef USE_SPOT
          vec4 spot = vec4(transformed, 1.);
          #ifdef USE_INSTANCING
            spot = instanceMatrix * spot;
          #endif
          vSpot = (modelMatrix * spot).xyz;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <normal_fragment_maps>', SURFACE)
      .replace('#include <lights_fragment_begin>', LIGHTING.replace('AMBIENCE', AMBIENCES[place]))
      .replace('#include <aomap_fragment>', SHADE)
      .replace('reflectedLight.directDiffuse + reflectedLight.indirectDiffuse', '$& + reflectedLight.directSpecular');
    if (outdoors) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', HAZE);
  };
  // Le texte de la fonction ci-dessus ne dit pas de quel lieu il s'agit ; le reste passe par `defines`, compté à part.
  material.customProgramCacheKey = () => `matte-${place}`;
  return material;
}

const SOFT_SHADOW = /(#elif defined\( SHADOWMAP_TYPE_PCF_SOFT \)[\s\S]*?uv -= f \* texelSize;)([\s\S]*?)(#elif defined\( SHADOWMAP_TYPE_VSM \))/;

/**
 * Ombres douces moins chères : les coins et le centre de la zone sont lus d'abord. En pleine lumière ou en pleine ombre
 * (presque toute l'image), on s'arrête là ; seul le bord des ombres demande les seize lectures.
 */
export function cheapenSoftShadows(): void {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (chunk.includes('float corners')) return;
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(
    SOFT_SHADOW,
    (_, start: string, filter: string, end: string) => `${start}
      float corners =
        texture2DCompare( shadowMap, uv - texelSize, shadowCoord.z ) +
        texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, - dy ), shadowCoord.z ) +
        texture2DCompare( shadowMap, uv + vec2( - dx, 2.0 * dy ), shadowCoord.z ) +
        texture2DCompare( shadowMap, uv + 2.0 * texelSize, shadowCoord.z ) +
        texture2DCompare( shadowMap, uv, shadowCoord.z );
      if ( corners == 5.0 ) return 1.0;
      // Un filet de lumière peut passer entre ces cinq points : quatre de plus avant de conclure à l'ombre.
      if ( corners == 0.0 ) {
        corners =
          texture2DCompare( shadowMap, uv + vec2( 0.5 * dx, - dy ), shadowCoord.z ) +
          texture2DCompare( shadowMap, uv + vec2( 0.5 * dx, 2.0 * dy ), shadowCoord.z ) +
          texture2DCompare( shadowMap, uv + vec2( - dx, 0.5 * dy ), shadowCoord.z ) +
          texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 0.5 * dy ), shadowCoord.z );
        if ( corners == 0.0 ) return 0.0;
      }
      ${filter}
    ${end}`,
  );
}
