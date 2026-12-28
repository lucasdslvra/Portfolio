import * as THREE from 'three';

/**
 * Lumière d'ambiance reçue par une face selon son orientation `n`. Courbes ajustées sur les reflets que calculent
 * `buildEnvironment` du circuit et de la maquette ; elles remplacent une dizaine de lectures de texture par pixel.
 */
const AMBIENCES = {
  /** Plein air : du sol sombre au ciel clair. */
  sky: 'vec3(.414, .448, .462) + n.y * (vec3(.41, .456, .508) + n.y * (vec3(-.058, -.042, -.024) + n.y * vec3(-.141, -.144, -.147)))',
  /** Studio blanc de la maquette. */
  studio: 'vec3(.731, .731, .718) + n.y * (.166 + n.y * (.37 + n.y * .26)) - .087 * n.x + .087 * n.z - .036 * n.x * n.y + .145 * n.y * n.z',
};

const LIGHTING = `
  #define ROUGH .6
  vec3 n = inverseTransformDirection(normal, viewMatrix);
  vec3 skylight = AMBIENCE;
  irradiance += PI * ambience * skylight;
  // Léger voile du ciel, puis reflet rasant du soleil : la piste s'éclaircit à contre-jour.
  reflectedLight.indirectDiffuse += .02 * ambience * skylight;
  vec3 halfway = normalize(directLight.direction + geometryViewDir);
  float toSun = saturate(dot(normal, directLight.direction));
  float toEye = saturate(dot(normal, geometryViewDir));
  float facing = saturate(dot(normal, halfway));
  float spread = 1. - facing * facing * (1. - ROUGH);
  float fresnel = .04 + .96 * pow(1. - saturate(dot(geometryViewDir, halfway)), 5.);
  float masking = .5 / max(toSun * sqrt(ROUGH + (1. - ROUGH) * toEye * toEye) + toEye * sqrt(ROUGH + (1. - ROUGH) * toSun * toSun), 1e-6);
  reflectedLight.directSpecular += toSun * directLight.color * fresnel * masking * RECIPROCAL_PI * ROUGH / (spread * spread);
`;

/** Matière mate du décor : même rendu qu'une matière complète très rugueuse, pour bien moins de calculs. */
export function matte(
  options: THREE.MeshLambertMaterialParameters,
  ambience = 0.5,
  place: keyof typeof AMBIENCES = 'sky',
): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial(options);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.ambience = { value: ambience };
    shader.fragmentShader = `uniform float ambience;\n${shader.fragmentShader}`
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n${LIGHTING.replace('AMBIENCE', AMBIENCES[place])}`)
      .replace('reflectedLight.directDiffuse + reflectedLight.indirectDiffuse', '$& + reflectedLight.directSpecular');
  };
  // Le texte de la fonction ci-dessus ne dit pas de quel lieu il s'agit.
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
      if ( corners == 0.0 || corners == 5.0 ) return corners / 5.0;
      ${filter}
    ${end}`,
  );
}
