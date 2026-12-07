import { describe, it, expect } from 'vitest';
import { compose, rotationX, rotationY, rotationZ, transformPoint, translation } from '../src/player/mat4';
import { handTransform, heldItemMatrix } from '../src/player/held';

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('mat4', () => {
  it('rotations follow the right-hand rule and compose right-to-left', () => {
    close(transformPoint(rotationX(Math.PI / 2), [0, 1, 0]), [0, 0, 1]);
    close(transformPoint(rotationY(Math.PI / 2), [0, 0, 1]), [1, 0, 0]);
    close(transformPoint(rotationZ(Math.PI / 2), [1, 0, 0]), [0, 1, 0]);
    close(transformPoint(compose(translation(1, 0, 0), rotationZ(Math.PI / 2)), [1, 0, 0]), [1, 1, 0]);
  });
});

describe('heldItemMatrix', () => {
  it('with no item transform, the item centre lands in front of the hand (right = −X)', () => {
    close(transformPoint(heldItemMatrix(false, undefined, false), [0, 0, 0]), [-0.375, 0.75, 0.125]);
    close(transformPoint(heldItemMatrix(true, undefined, false), [0, 0, 0]), [0.375, 0.75, 0.125]);
  });

  it('slim arms move the hand half a pixel inwards and down', () => {
    close(transformPoint(heldItemMatrix(false, undefined, true), [0, 0, 0]), [-5.5 / 16, 0.75 - 0.5 / 16, 0.125]);
  });

  it('applies the display translation in pixels, mirrored in X for the left hand', () => {
    const t = { translation: [16, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const r = transformPoint(heldItemMatrix(false, t, false), [0, 0, 0]);
    const l = transformPoint(heldItemMatrix(true, t, false), [0, 0, 0]);
    // after the hand's 180°/−90° turn, item +X points outwards: −X for the right hand, +X (mirrored) for the left
    close(r, [-0.375 - 1, 0.75, 0.125]);
    close(l, [0.375 + 1, 0.75, 0.125]);
  });
});

describe('handTransform', () => {
  it('left hand falls back to the right-hand transform', () => {
    const right = { translation: [0, 1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    expect(handTransform({ thirdperson_righthand: right }, true)).toBe(right);
    expect(handTransform({ thirdperson_righthand: right }, false)).toBe(right);
    expect(handTransform({}, true)).toBeUndefined();
  });
});
