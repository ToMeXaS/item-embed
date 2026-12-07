import { describe, it, expect } from 'vitest';
import { boxQuads } from '../src/player/box';
import { normalizeSkin } from '../src/player/skin';
import { armorPieces, bonePivots, skinParts, wingPieces } from '../src/player/model';
import type { Quad } from '../src/geometry';

const tex = { id: 't', width: 64, height: 64 };
const face = (quads: Quad[], n: [number, number, number]) => quads.find((q) => q.normal.every((v, i) => v === n[i]))!;
const uvRect = (q: Quad) => [q.uvs[0][0] * 64, q.uvs[0][1] * 64, q.uvs[2][0] * 64, q.uvs[2][1] * 64];

describe('boxQuads (Minecraft box unwrap)', () => {
  const head = boxQuads({ from: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }, tex);

  it('maps the six skin regions onto the right faces (front = +Z)', () => {
    expect(uvRect(face(head, [0, 0, 1]))).toEqual([8, 8, 16, 16]); // face
    expect(uvRect(face(head, [0, 0, -1]))).toEqual([24, 8, 32, 16]); // back of head
    expect(uvRect(face(head, [-1, 0, 0]))).toEqual([0, 8, 8, 16]); // model's right side
    expect(uvRect(face(head, [1, 0, 0]))).toEqual([16, 8, 24, 16]); // model's left side
    expect(uvRect(face(head, [0, 1, 0]))).toEqual([8, 0, 16, 8]); // top
    expect(uvRect(face(head, [0, -1, 0]))).toEqual([16, 8, 24, 0]); // bottom: front edge on row v+d (vanilla)
  });

  it('places the box at its pixel coordinates and inflates without moving UVs', () => {
    const front = face(head, [0, 0, 1]);
    expect(front.positions[0]).toEqual([-4, 32, 4]); // TL of the face
    const hat = boxQuads({ from: [-4, 24, -4], size: [8, 8, 8], uv: [32, 0], inflate: 0.5 }, tex);
    expect(face(hat, [0, 0, 1]).positions[0]).toEqual([-4.5, 32.5, 4.5]);
    expect(uvRect(face(hat, [0, 0, 1]))).toEqual([40, 8, 48, 16]);
  });

  it('mirror swaps the side regions and flips U on every face', () => {
    const arm = boxQuads({ from: [4, 12, -2], size: [4, 12, 4], uv: [40, 16], mirror: true }, tex);
    expect(uvRect(face(arm, [-1, 0, 0]))).toEqual([52, 20, 48, 32]); // was the left-side region, flipped
    expect(uvRect(face(arm, [0, 0, 1]))).toEqual([48, 20, 44, 32]);
  });
});

describe('normalizeSkin', () => {
  const blank = (w: number, h: number) => ({ width: w, height: h, data: new Uint8Array(w * h * 4) });

  it('makes base regions opaque, keeps overlay transparency, detects legacy skins', () => {
    const { image, legacy } = normalizeSkin(blank(64, 64));
    expect(legacy).toBe(false);
    const alpha = (x: number, y: number) => image.data[(y * 64 + x) * 4 + 3];
    expect(alpha(8, 8)).toBe(255); // head front
    expect(alpha(40, 8)).toBe(0); // hat stays transparent
    expect(alpha(20, 52)).toBe(255); // left leg base (16..48, 48..64)
    expect(alpha(4, 52)).toBe(0); // left pants overlay
    expect(normalizeSkin(blank(64, 32)).legacy).toBe(true);
  });

  it('rejects other sizes', () => {
    expect(() => normalizeSkin(blank(32, 32))).toThrow(/64×64 or 64×32/);
  });
});

describe('player model', () => {
  it('classic skin: 12 parts (6 base + 6 overlays), arms 4 wide', () => {
    const parts = skinParts(false, false);
    expect(parts).toHaveLength(12);
    const armR = parts.find((p) => p.name === 'arm_r')!;
    expect(armR.box.from).toEqual([-8, 12, -2]);
    expect(armR.box.size).toEqual([4, 12, 4]);
    expect(parts.find((p) => p.name === 'hat')!.box.inflate).toBe(0.5);
    expect(parts.find((p) => p.name === 'jacket')!.box.inflate).toBe(0.25);
  });

  it('slim skin: arms 3 wide and half a pixel lower', () => {
    const armL = skinParts(true, false).find((p) => p.name === 'arm_l')!;
    expect(armL.box.from).toEqual([4, 11.5, -2]);
    expect(armL.box.size).toEqual([3, 12, 4]);
    expect(bonePivots(true).arm_r).toEqual([-5, 21.5, 0]);
  });

  it('legacy 64×32 skin: 7 parts, left limbs mirror the right UVs', () => {
    const parts = skinParts(false, true);
    expect(parts.map((p) => p.name)).toEqual(['head', 'hat', 'body', 'arm_r', 'arm_l', 'leg_r', 'leg_l']);
    const legL = parts.find((p) => p.name === 'leg_l')!;
    expect(legL.box.uv).toEqual([0, 16]);
    expect(legL.box.mirror).toBe(true);
  });

  it('armour pieces: chestplate covers body + both arms at inflate 1, leggings at 0.5', () => {
    const t = { id: 'a', width: 64, height: 32 };
    const chest = armorPieces('chestplate');
    expect(chest.map((p) => p.bone)).toEqual(['body', 'arm_r', 'arm_l']);
    const body = chest[0].quads(t, 0xffffff);
    expect(face(body, [0, 0, 1]).positions[0]).toEqual([-5, 25, 3]);
    const legs = armorPieces('leggings');
    expect(legs.map((p) => p.bone)).toEqual(['body', 'leg_r', 'leg_l']);
    expect(face(legs[0].quads(t, 0xffffff), [0, 0, 1]).positions[0]).toEqual([-4.5, 24.5, 2.5]);
    expect(armorPieces('helmet').map((p) => p.bone)).toEqual(['head']);
    expect(armorPieces('boots').map((p) => p.bone)).toEqual(['leg_r', 'leg_l']);
  });

  it('extraInflate grows armour boxes further (trim layers)', () => {
    const t = { id: 'a', width: 64, height: 32 };
    const q = armorPieces('helmet')[0].quads(t, 0xffffff, 0.01);
    expect(face(q, [0, 0, 1]).positions[0][2]).toBeCloseTo(5.01);
  });

  it('elytra wings sit behind the back and mirror each other', () => {
    const t = { id: 'w', width: 64, height: 32 };
    const [left, right] = wingPieces();
    expect([left.bone, right.bone]).toEqual(['wing_l', 'wing_r']);
    const l = left.quads(t, 0xffffff).flatMap((q) => q.positions);
    const r = right.quads(t, 0xffffff).flatMap((q) => q.positions);
    expect(Math.max(...l.map((p) => p[2]))).toBeLessThan(0);
    expect(Math.max(...r.map((p) => p[2]))).toBeLessThan(0);
    const sortKey = (ps: number[][]) => ps.map((p) => `${p[1].toFixed(3)},${p[2].toFixed(3)}`).sort();
    expect(sortKey(l)).toEqual(sortKey(r)); // same heights/depths
    expect(Math.min(...l.map((p) => p[0]))).toBeCloseTo(-Math.max(...r.map((p) => p[0])), 3); // mirrored in X
  });
});
