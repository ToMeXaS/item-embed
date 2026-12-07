import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildItemLights } from '../src/scene/lights';
import { addGlints } from '../src/scene/glint';

const brightness = (lights: THREE.Light[], n: THREE.Vector3) => {
  let sum = 0;
  for (const l of lights) {
    if (l instanceof THREE.AmbientLight) sum += l.intensity / Math.PI;
    else if (l instanceof THREE.DirectionalLight) sum += (l.intensity / Math.PI) * Math.max(0, n.dot(l.position));
  }
  return sum;
};

describe('buildItemLights', () => {
  it('side: ambient 0.4 and two 0.6 lights from the Minecraft directions', () => {
    const lights = buildItemLights('side');
    expect(lights).toHaveLength(3);
    expect((lights[0] as THREE.AmbientLight).intensity).toBeCloseTo(0.4 * Math.PI);
    const dir = lights.slice(1) as THREE.DirectionalLight[];
    expect(dir.map((l) => l.intensity / Math.PI)).toEqual([0.6, 0.6].map((v) => expect.closeTo(v)));
    const expected = new THREE.Vector3(0.2, 1, -0.7).normalize();
    expect(dir[0].position.distanceTo(expected)).toBeLessThan(1e-6);
    expect(brightness(lights, new THREE.Vector3(0, 1, 0))).toBeGreaterThan(0.9);
  });

  it('front: flat item front face is near full brightness, edges darker', () => {
    const lights = buildItemLights('front');
    expect(brightness(lights, new THREE.Vector3(0, 0, 1))).toBeGreaterThan(0.95);
    expect(brightness(lights, new THREE.Vector3(1, 0, 0))).toBeLessThan(0.6);
  });
});

describe('addGlints', () => {
  it('returns updaters that drive the time uniform', () => {
    const item = new THREE.Group();
    item.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()));
    const updaters = addGlints(item, new THREE.Texture(), new THREE.Texture());
    expect(updaters).toHaveLength(1);
    expect(item.children.map((c) => c.name)).toContain('glint');
    updaters[0].update(2.5);
    const glint = item.children.find((c) => c.name === 'glint') as THREE.Mesh;
    expect((glint.material as THREE.ShaderMaterial).uniforms.time.value).toBe(2.5);
  });
});
