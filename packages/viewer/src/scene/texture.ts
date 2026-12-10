import * as THREE from 'three';

/** A base64 PNG atlas as a pixel-exact texture (nearest filtering, no mipmaps, no flip, sRGB). */
export async function loadAtlasTexture(base64: string): Promise<THREE.Texture> {
  const texture = await new THREE.TextureLoader().loadAsync(`data:image/png;base64,${base64}`);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
