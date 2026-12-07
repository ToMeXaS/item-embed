import * as THREE from 'three';

/**
 * Minecraft's GUI item lighting, expressed for three.js (Lambert divides by pi, hence the factors).
 * `side`: ambient 0.4 + 0.6 * max(n.l, 0) over two lights. `front`: flat items lit head-on.
 */
export function buildItemLights(guiLight: 'front' | 'side'): THREE.Light[] {
  const lights: THREE.Light[] = [new THREE.AmbientLight(0xffffff, 0.4 * Math.PI)];
  const dirs: [number, number, number][] = guiLight === 'front'
    ? [[0.2, 0.3, 1], [-0.2, 0.3, 1]]
    : [[0.2, 1, -0.7], [-0.2, 1, 0.7]];
  const intensity = guiLight === 'front' ? 0.3 * Math.PI : 0.6 * Math.PI;
  for (const [x, y, z] of dirs) {
    const light = new THREE.DirectionalLight(0xffffff, intensity);
    light.position.set(x, y, z).normalize();
    lights.push(light);
  }
  return lights;
}
