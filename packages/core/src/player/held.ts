import type { DisplayContext, Transform } from '../types';
import { compose, rotationX, rotationY, rotationZ, scaling, translation, type Mat4 } from './mat4';

const deg = (d: number) => (d * Math.PI) / 180;

export function handTransform(display: Partial<Record<DisplayContext, Transform>>, left: boolean): Transform | undefined {
  return left ? display.thirdperson_lefthand ?? display.thirdperson_righthand : display.thirdperson_righthand;
}

/**
 * Minecraft's held-item chain (in its model space: block units, Y down, origin at the neck), mapped to ours:
 *   to ours: translate(0, 1.5, 0) · scale(1, −1, −1)
 *   arm:     translate(arm pivot) — PlayerModel.translateToHand (slim shifts the pivot 0.5 px inwards)
 *   hand:    rotX(−90°) · rotY(180°) · translate(±1/16, 2/16, −10/16) — ItemInHandLayer (+1 right, −1 left)
 *   item:    translate(t/16, X mirrored for left) · rotX · rotY · rotZ (Y/Z mirrored for left) · scale
 * The item's own −0.5 centring is already in the viewer's item-object space.
 */
export function heldItemMatrix(left: boolean, t: Transform | undefined, slim: boolean): Mat4 {
  const side = left ? -1 : 1;
  const pivotX = (slim ? 4.5 : 5) * (left ? 1 : -1);
  const pivotY = slim ? 2.5 : 2;
  const tr = t ?? { translation: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  return compose(
    translation(0, 1.5, 0),
    scaling(1, -1, -1),
    translation(pivotX / 16, pivotY / 16, 0),
    rotationX(deg(-90)),
    rotationY(deg(180)),
    translation(side / 16, 2 / 16, -10 / 16),
    translation((tr.translation[0] * side) / 16, tr.translation[1] / 16, tr.translation[2] / 16),
    rotationX(deg(tr.rotation[0])),
    rotationY(deg(tr.rotation[1] * side)),
    rotationZ(deg(tr.rotation[2] * side)),
    scaling(tr.scale[0], tr.scale[1], tr.scale[2]),
  );
}

/**
 * Minecraft's CustomHeadLayer chain for non-skull items worn on the head (same model space and conversion as
 * heldItemMatrix). The head pivot is Minecraft's origin, so no bone translation:
 *   to ours: translate(0, 1.5, 0) · scale(1, −1, −1)
 *   head:    translate(0, −0.25, 0) · rotY(180°) · scale(0.625, −0.625, −0.625)
 *   item:    translate(t/16) · rotX · rotY · rotZ · scale — `t` is the model's display.head (never mirrored)
 */
export function headItemMatrix(t: Transform | undefined): Mat4 {
  const tr = t ?? { translation: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  return compose(
    translation(0, 1.5, 0),
    scaling(1, -1, -1),
    translation(0, -0.25, 0),
    rotationY(deg(180)),
    scaling(0.625, -0.625, -0.625),
    translation(tr.translation[0] / 16, tr.translation[1] / 16, tr.translation[2] / 16),
    rotationX(deg(tr.rotation[0])),
    rotationY(deg(tr.rotation[1])),
    rotationZ(deg(tr.rotation[2])),
    scaling(tr.scale[0], tr.scale[1], tr.scale[2]),
  );
}
