import * as THREE from 'three';
import type { ItemMeshJson, MeshQuad } from '@mcr/core/wire';

/** `origin` (pixels) becomes the geometry's 0,0,0; the default centres a 16-px item. Units: blocks. */
export function quadsToGeometry(quads: MeshQuad[], origin: [number, number, number] = [8, 8, 8]): THREE.BufferGeometry {
  const positions = new Float32Array(quads.length * 12);
  const normals = new Float32Array(quads.length * 12);
  const colors = new Float32Array(quads.length * 12);
  const uvs = new Float32Array(quads.length * 8);
  const index: number[] = [];
  const color = new THREE.Color();
  quads.forEach((q, i) => {
    color.setHex(q.tint, THREE.SRGBColorSpace);
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 3;
      positions.set([(q.positions[v * 3] - origin[0]) / 16, (q.positions[v * 3 + 1] - origin[1]) / 16, (q.positions[v * 3 + 2] - origin[2]) / 16], o);
      normals.set(q.normal, o);
      colors.set([color.r, color.g, color.b], o);
      uvs.set([q.uvs[v * 2], q.uvs[v * 2 + 1]], (i * 4 + v) * 2);
    }
    const b = i * 4;
    index.push(b, b + 3, b + 2, b, b + 2, b + 1); // corners are TL,TR,BR,BL clockwise → CCW triangles
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

export function buildItemObject(mesh: ItemMeshJson, atlas: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  // Solid/cutout faces first; translucent ones (stained glass, ice) blended over them without writing depth,
  // like Minecraft's translucent layer.
  for (const translucent of [false, true]) {
    for (const shade of [true, false]) {
      const quads = mesh.quads.filter((q) => q.shade === shade && (q.translucent === true) === translucent);
      if (quads.length === 0) continue;
      const params = { map: atlas, vertexColors: true, alphaTest: 0.1, ...(translucent ? { transparent: true, depthWrite: false } : {}) };
      const material = shade ? new THREE.MeshLambertMaterial(params) : new THREE.MeshBasicMaterial(params);
      const m = new THREE.Mesh(quadsToGeometry(quads), material);
      m.name = `${shade ? 'shaded' : 'flat'}${translucent ? '-translucent' : ''}`;
      m.renderOrder = translucent ? 1 : 0;
      group.add(m);
    }
  }
  return group;
}
