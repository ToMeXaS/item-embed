import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DisplayContext, ItemMeshJson } from '@mcr/core/wire';
import { buildItemObject } from './item-object';
import { applyDisplay } from './display';
import { createGlint } from './glint';
import { disposeObject } from './dispose';

export interface ViewOptions { bg: string; lighting: 'item' | 'studio'; autoRotate: number }
export type GlintMode = 'auto' | 'on' | 'off';

async function loadTexture(base64: string): Promise<THREE.Texture> {
  const texture = await new THREE.TextureLoader().loadAsync(`data:image/png;base64,${base64}`);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class ItemView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  private readonly controls: OrbitControls;
  private readonly lights = new THREE.Group();
  private readonly displayRoot = new THREE.Group();
  private readonly clock = new THREE.Clock();
  private glints: { update(seconds: number): void }[] = [];
  private frame = 0;
  private readonly resizeObserver: ResizeObserver;

  constructor(private readonly canvas: HTMLCanvasElement, private options: ViewOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.scene.add(this.lights, this.displayRoot);
    this.setOptions(options);
    this.resetView();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.controls.update();
      const t = this.clock.getElapsedTime();
      for (const g of this.glints) g.update(t);
      this.renderer.render(this.scene, this.camera);
    };
    loop();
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
      // Minecraft's item lighting: two fixed directional lights plus ambient.
      this.lights.add(new THREE.AmbientLight(0xffffff, 1.2));
      for (const [x, y, z] of [[0.2, 1, -0.7], [-0.2, 1, 0.7]]) {
        const light = new THREE.DirectionalLight(0xffffff, 1.2);
        light.position.set(x, y, z);
        this.lights.add(light);
      }
    }
  }

  async show(mesh: ItemMeshJson, display: DisplayContext | 'none', glint: GlintMode): Promise<void> {
    const atlas = await loadTexture(mesh.atlas.png);
    const item = buildItemObject(mesh, atlas);
    this.glints = [];
    const wantGlint = glint === 'on' || (glint === 'auto' && mesh.glint);
    if (wantGlint && mesh.glintTexture) {
      const glintTexture = await loadTexture(mesh.glintTexture);
      for (const child of [...item.children] as THREE.Mesh[]) {
        const g = createGlint(child.geometry, glintTexture, atlas);
        item.add(g.mesh);
        this.glints.push(g);
      }
    }
    this.clearItem();
    applyDisplay(this.displayRoot, display === 'none' ? undefined : mesh.display[display]);
    this.displayRoot.add(item);
  }

  resetView(): void {
    this.camera.position.set(0, 0, 3.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  screenshot(size?: number): string {
    if (!size) {
      this.renderer.render(this.scene, this.camera);
      return this.canvas.toDataURL('image/png');
    }
    const prev = new THREE.Vector2();
    this.renderer.getSize(prev);
    const prevRatio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    const url = this.canvas.toDataURL('image/png');
    this.renderer.setPixelRatio(prevRatio);
    this.renderer.setSize(prev.x, prev.y, false);
    this.resize();
    return url;
  }

  /** Removes the currently shown item (e.g. after a failed load). */
  clear(): void {
    this.clearItem();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.clearItem();
    this.controls.dispose();
    this.renderer.dispose();
  }

  private clearItem(): void {
    for (const old of [...this.displayRoot.children]) {
      this.displayRoot.remove(old);
      disposeObject(old);
    }
    this.glints = [];
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
