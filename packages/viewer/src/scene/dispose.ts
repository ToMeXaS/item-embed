import * as THREE from 'three';

/** Disposes geometries, materials and their textures under `obj`, each resource once. */
export function disposeObject(obj: THREE.Object3D): void {
  const seen = new Set<{ dispose(): void }>();
  const once = (r: { dispose(): void } | null | undefined) => {
    if (r && !seen.has(r)) {
      seen.add(r);
      r.dispose();
    }
  };
  obj.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    once(mesh.geometry);
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      const m = material as THREE.Material & { map?: THREE.Texture | null; uniforms?: Record<string, { value: unknown }> };
      once(m.map);
      for (const u of Object.values(m.uniforms ?? {})) {
        if ((u.value as THREE.Texture | null)?.isTexture) once(u.value as THREE.Texture);
      }
      once(m);
    }
  });
}
