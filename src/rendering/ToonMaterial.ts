import * as THREE from 'three';

let sharedGradientMap: THREE.DataTexture | null = null;

/**
 * Crisp 3-step cel-shading ramp inspired by Messenger:
 * shadow band stays bright pastel (~62%) so world stays airy and painterly.
 */
export function getToonGradientMap(): THREE.DataTexture {
  if (sharedGradientMap) return sharedGradientMap;

  const data = new Uint8Array([
    176, 176, 176, 255, // Shadow band (bright airy pastel shade)
    224, 224, 224, 255, // Midtone band
    255, 255, 255, 255, // Sunlit band
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedGradientMap = tex;
  return tex;
}

export interface ToonMaterialOptions {
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  side?: THREE.Side;
  vertexColors?: boolean;
  map?: THREE.Texture | null;
  transparent?: boolean;
  opacity?: number;
}

export function createToonMaterial(
  color: THREE.ColorRepresentation,
  options: ToonMaterialOptions = {},
): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({
    color,
    gradientMap: getToonGradientMap(),
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 1,
    side: options.side ?? THREE.FrontSide,
    vertexColors: options.vertexColors ?? false,
    map: options.map ?? null,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
  });
}

export function createUnlitMaterial(
  color: THREE.ColorRepresentation,
  options: { transparent?: boolean; opacity?: number; side?: THREE.Side; depthWrite?: boolean } = {},
): THREE.MeshBasicMaterial {
  const transparent = options.transparent ?? false;
  return new THREE.MeshBasicMaterial({
    color,
    transparent,
    opacity: options.opacity ?? 1,
    side: options.side ?? THREE.FrontSide,
    depthWrite: options.depthWrite ?? !transparent,
  });
}
