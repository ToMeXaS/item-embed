import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DisplayContext, ItemMeshJson, PlayerMeshJson } from '@mcr/core/wire';
import { buildItemObject } from './item-object';
import { buildPlayerObject, idlePose } from './player-object';
import { applyDisplay } from './display';
import { addGlints } from './glint';
import { buildItemLights } from './lights';
import { disposeObject } from './dispose';
import { loadAtlasTexture } from './texture';
import { CAMERA, RENDERER } from './render-config';
import { modelPointAt, pointerNdc } from './cursor-zoom';
import { clampOffset, draggedOffset, offsetKeeping, offsetLimit, type ViewOffset } from './view-offset';
import { createFrameLoop, type FrameLoop } from './frame-loop';
import { sceneOffsetY, sceneRotationY } from './scene-backdrop';

export interface ViewOptions { bg: string; lighting: 'item' | 'studio'; autoRotate: number }
export type GlintMode = 'auto' | 'on' | 'off';

export class ItemView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, CAMERA.near, CAMERA.far);
  private readonly controls: OrbitControls;
  private readonly lights = new THREE.Group();
  private readonly displayRoot = new THREE.Group();
  private readonly clock = new THREE.Clock();
  private glints: { update(seconds: number): void }[] = [];
  /** Run every frame while something is shown (the player's idle arm bob); frames keep coming while there are any. */
  private animations: ((seconds: number) => void)[] = [];
  private guiLight: 'front' | 'side' = 'side';
  private mode: 'item' | 'player' = 'item';
  /** Draws only when something changed or moves (see frame-loop.ts). */
  private readonly loop: FrameLoop;
  private readonly resizeObserver: ResizeObserver;
  private readonly visibilityObserver: IntersectionObserver;
  /** Where the item has been moved to on screen; the camera always orbits the item's own centre. */
  private offset: ViewOffset = { x: 0, y: 0 };
  /** For the wheel step in progress: the model point under the pointer (world space) and the pointer (NDC). */
  private zoomAnchor: { point: THREE.Vector3; pointer: { x: number; y: number } } | null = null;
  private drag: { id: number; x: number; y: number } | null = null;
  /** The schematic backdrop: its own scene and camera (a far plane fitted to it), drawn before the item. */
  private readonly backdrop = new THREE.Scene();
  private readonly backdropCamera = new THREE.PerspectiveCamera();
  private backdropObject: THREE.Object3D | null = null;
  private backdropFar: number = CAMERA.far;

  constructor(private readonly canvas: HTMLCanvasElement, private options: ViewOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: RENDERER.antialias, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    canvas.addEventListener('wheel', this.onWheel, { passive: true });
    // shift + drag (or right-drag) moves the item on screen. OrbitControls' own pan would move the orbit point, so
    // rotating would swing the item around the middle of the view; this shifts the view instead.
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    this.controls = new OrbitControls(this.camera, canvas);
    // OrbitControls zooms inside its own wheel handler: onWheel (registered before it) notes the pointer and the
    // distance, onWheelZoomed (after it) sees the new distance
    canvas.addEventListener('wheel', this.onWheelZoomed, { passive: true });
    this.controls.enableDamping = true;
    this.controls.enablePan = false; // shift + left drag: OrbitControls then does nothing, the handler above moves
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
    this.controls.minDistance = CAMERA.minDistance;
    this.controls.maxDistance = CAMERA.maxDistance;
    // a frame runs only when needed: the controls report every camera change (drag, wheel, keys)
    this.loop = createFrameLoop(() => this.step());
    this.controls.addEventListener('change', this.invalidate);
    this.controls.addEventListener('start', this.invalidate);
    this.scene.add(this.lights, this.displayRoot);
    this.setOptions(options);
    this.resetView();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    // off screen (scrolled away, or a hidden tab: requestAnimationFrame stops there anyway) nothing is drawn
    this.visibilityObserver = new IntersectionObserver((entries) => {
      for (const e of entries) this.loop.setVisible(e.isIntersecting);
    });
    this.visibilityObserver.observe(canvas);
    this.resize();
    this.invalidate();
  }

  private readonly invalidate = (): void => this.loop.invalidate();

  /** One frame; true while something still moves (auto-rotation, damping after a drag, a glint), so frames go on. */
  private step(): boolean {
    const moved = this.controls.update();
    const t = this.clock.getElapsedTime();
    for (const g of this.glints) g.update(t);
    for (const animate of this.animations) animate(t);
    this.renderFrame();
    return moved || this.glints.length > 0 || this.animations.length > 0;
  }

  setOptions(opts: Partial<ViewOptions>): void {
    this.options = { ...this.options, ...opts };
    const { bg, lighting, autoRotate } = this.options;
    if (bg === 'transparent') this.renderer.setClearColor(0x000000, 0);
    else this.renderer.setClearColor(new THREE.Color(bg), 1);
    this.controls.autoRotate = autoRotate > 0;
    this.controls.autoRotateSpeed = autoRotate * 2;
    this.lights.clear();
    if (lighting === 'studio') {
      this.lights.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.2));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(2, 3, 4);
      this.lights.add(key);
    } else {
      this.lights.add(...buildItemLights(this.guiLight));
    }
    this.loop?.invalidate(); // (setOptions runs once from the constructor before the loop exists)
  }

  async show(mesh: ItemMeshJson, display: DisplayContext | 'none', glint: GlintMode): Promise<void> {
    const atlas = await loadAtlasTexture(mesh.atlas.png);
    const item = buildItemObject(mesh, atlas);
    let glints: { update(seconds: number): void }[] = [];
    const wantGlint = glint === 'on' || (glint === 'auto' && mesh.glint);
    if (wantGlint && mesh.glintTexture) {
      const glintTexture = await loadAtlasTexture(mesh.glintTexture);
      glints = addGlints(item, glintTexture, atlas);
    }
    this.clearItem();
    this.glints = glints;
    if (this.guiLight !== mesh.guiLight) {
      this.guiLight = mesh.guiLight;
      this.setOptions({});
    }
    applyDisplay(this.displayRoot, display === 'none' ? undefined : mesh.display[display]);
    this.displayRoot.add(item);
    if (this.mode === 'player') {
      this.mode = 'item';
      this.placeBackdrop();
      this.resetView();
    } else {
      this.setOffset({ x: 0, y: 0 }); // a new item starts in the middle, at the user's angle and distance
    }
    this.invalidate();
  }

  async showPlayer(mesh: PlayerMeshJson, glint: GlintMode): Promise<void> {
    const atlas = await loadAtlasTexture(mesh.atlas.png);
    const heldAtlases = await Promise.all(mesh.held.map((h) => loadAtlasTexture(h.mesh.atlas.png)));
    const player = buildPlayerObject(mesh, atlas, heldAtlases);
    let glints: { update(seconds: number): void }[] = [];
    if (glint !== 'off' && mesh.glintTexture) {
      const glintTexture = await loadAtlasTexture(mesh.glintTexture);
      player.traverse((obj) => {
        if (!obj.name.startsWith('part:') && !obj.name.startsWith('held:')) return;
        if (glint === 'auto' && !obj.userData.glint) return;
        const isHeld = obj.name.startsWith('held:');
        const index = isHeld ? mesh.held.findIndex((h) => `held:${h.slot}` === obj.name) : -1;
        glints = glints.concat(addGlints(isHeld ? obj.children[0] : obj, glintTexture, isHeld ? heldAtlases[index] : atlas));
      });
    }
    this.clearItem();
    this.glints = glints;
    // Minecraft's idle arm bob; a still player for those who ask their system for reduced motion
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.animations = [(t) => idlePose(player, t)];
    const enteringPlayer = this.mode !== 'player';
    this.mode = 'player';
    if (enteringPlayer) this.placeBackdrop();
    if (this.guiLight !== 'side') {
      this.guiLight = 'side';
      this.setOptions({});
    }
    applyDisplay(this.displayRoot, undefined);
    this.displayRoot.add(player);
    if (enteringPlayer) this.resetView();
    this.invalidate();
  }

  resetView(): void {
    if (this.mode === 'player') this.camera.position.set(2.6, 0.5, 4.2);
    else this.camera.position.set(0, 0, 3.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.setOffset({ x: 0, y: 0 });
  }

  screenshot(size?: number): string {
    if (!size) {
      this.renderFrame();
      return this.canvas.toDataURL('image/png');
    }
    const prev = new THREE.Vector2();
    this.renderer.getSize(prev);
    const prevRatio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.camera.aspect = 1;
    this.applyOffset(size, size);
    this.renderFrame();
    const url = this.canvas.toDataURL('image/png');
    this.renderer.setPixelRatio(prevRatio);
    this.renderer.setSize(prev.x, prev.y, false);
    this.resize();
    return url;
  }

  /** Removes the currently shown item (e.g. after a failed load). */
  clear(): void {
    this.clearItem();
    this.invalidate();
  }

  /** Shows a scene backdrop behind the item (null removes it); the previous one is disposed. */
  setScene(obj: THREE.Object3D | null): void {
    if (this.backdropObject) {
      this.backdrop.remove(this.backdropObject);
      disposeObject(this.backdropObject);
    }
    this.backdropObject = obj;
    if (obj) this.backdrop.add(obj);
    this.placeBackdrop();
    this.loop?.invalidate(); // (dispose clears the scene after the loop is gone)
  }

  /**
   * Puts the scene where the shown thing needs it (a player stands on its ground), turned to the uploader's facing
   * (a player looks the way they did; for an item, the camera does), and fits the far plane to it.
   */
  private placeBackdrop(): void {
    const obj = this.backdropObject;
    if (!obj) return;
    obj.position.y = sceneOffsetY(this.mode);
    obj.rotation.y = sceneRotationY(this.mode, obj.userData.facing as number | undefined);
    obj.updateMatrixWorld(true);
    const sphere = new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
    this.backdropFar = sphere.center.length() + sphere.radius + CAMERA.maxDistance + 1;
  }

  private readonly onWheel = (e: WheelEvent): void => {
    const pointer = pointerNdc(e.clientX, e.clientY, this.canvas.getBoundingClientRect());
    const point = modelPointAt(this.camera, this.displayRoot, pointer);
    this.zoomAnchor = point ? { point, pointer } : null;
  };

  /** After OrbitControls zoomed: over the model, shift the view so the exact point that was under the pointer is
   *  under it again (elsewhere the item stays where it is, kept in view). */
  private readonly onWheelZoomed = (): void => {
    const limit = this.offsetLimit();
    if (this.zoomAnchor) {
      this.camera.updateMatrixWorld();
      const drawn = this.zoomAnchor.point.clone().project(this.camera);
      this.setOffset(offsetKeeping(this.offset, this.zoomAnchor.pointer, drawn, limit));
    } else {
      this.setOffset(clampOffset(this.offset, limit)); // zoomed out: keep the shrinking model in view
    }
    this.zoomAnchor = null;
  };

  /** How far the item may be moved right now: its centre may leave the view while part of the model stays in it. */
  private offsetLimit(): ViewOffset {
    const box = new THREE.Box3().setFromObject(this.displayRoot);
    if (box.isEmpty()) return { x: 0.5, y: 0.5 };
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = sphere.radius + sphere.center.distanceTo(this.controls.target); // about the orbit point
    const { clientWidth: w, clientHeight: h } = this.canvas;
    return offsetLimit(radius, this.camera.position.distanceTo(this.controls.target), this.camera.fov, w && h ? w / h : 1);
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    const move = (e.button === 0 && e.shiftKey) || e.button === 2;
    if (!move || this.drag) return;
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    this.canvas.setPointerCapture(e.pointerId);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.setOffset(draggedOffset(this.offset, e.clientX - this.drag.x, e.clientY - this.drag.y, w || 1, h || 1, this.offsetLimit()));
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.drag?.id === e.pointerId) this.drag = null;
  };

  private setOffset(o: ViewOffset): void {
    this.offset = o;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (w && h) this.applyOffset(w, h);
  }

  /** Shifts the rendered view (not the camera) so the item sits at `offset` on a w x h frame. */
  private applyOffset(w: number, h: number): void {
    if (this.offset.x === 0 && this.offset.y === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, -this.offset.x * w, -this.offset.y * h, w, h);
    this.camera.updateProjectionMatrix();
    this.loop?.invalidate();
  }

  dispose(): void {
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('wheel', this.onWheelZoomed);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.loop.dispose();
    this.controls.removeEventListener('change', this.invalidate);
    this.controls.removeEventListener('start', this.invalidate);
    this.resizeObserver.disconnect();
    this.visibilityObserver.disconnect();
    this.clearItem();
    this.setScene(null);
    this.controls.dispose();
    this.renderer.dispose();
  }

  private clearItem(): void {
    for (const old of [...this.displayRoot.children]) {
      this.displayRoot.remove(old);
      disposeObject(old);
    }
    this.glints = [];
    this.animations = [];
  }

  /**
   * With a scene, the build and the item share one depth buffer and one projection: the camera's own (position, orbit,
   * view offset, near plane) with the far plane pushed out to the build. The build's walls then hide the item where
   * they are in front of it. Depth precision is set by the near plane, so the item's coplanar faces stay apart (see
   * render-config.ts). Order: the build's solid faces, the item, then the build's translucent faces (glass, water),
   * which don't write depth, so the item shows through them.
   */
  private renderFrame(): void {
    const build = this.backdropObject;
    if (!build) {
      this.renderer.autoClear = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.renderer.autoClear = false;
    this.renderer.clear();
    this.backdropCamera.copy(this.camera);
    this.backdropCamera.far = this.backdropFar;
    this.backdropCamera.updateProjectionMatrix();
    const layer = (name: string) => build.children.forEach((c) => (c.visible = c.name === name));
    layer('scene-opaque');
    this.renderer.render(this.backdrop, this.backdropCamera);
    this.renderer.render(this.scene, this.backdropCamera);
    layer('scene-translucent');
    this.renderer.render(this.backdrop, this.backdropCamera);
    build.children.forEach((c) => (c.visible = true));
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyOffset(w, h);
  }
}
