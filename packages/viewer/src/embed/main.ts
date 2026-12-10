import type { ApiError, ItemMeshJson, PlayerMeshJson } from '@mcr/core/wire';
import type { SceneMeshJson } from '@mcr/core/wire';
import { buildSceneObject } from '../scene/scene-backdrop';
import { loadAtlasTexture } from '../scene/texture';
import { disposeObject } from '../scene/dispose';
import { ItemView } from '../scene/view';
import { applySet, meshUrl, parseEmbedParams, playerMeshUrl, type EmbedParams } from './params';
import { isInbound, post } from './protocol';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const errorBox = document.getElementById('error') as HTMLDivElement;
const ui = document.getElementById('ui') as HTMLDivElement;
const displaySelect = document.getElementById('display') as HTMLSelectElement;

let params = parseEmbedParams(location.search);
const view = new ItemView(canvas, { bg: params.bg, lighting: params.lighting, autoRotate: params.autoRotate });
let loadToken = 0;

function showError(code: string, message: string, clearView = true): void {
  if (clearView) view.clear();
  errorBox.textContent = `${code}: ${message}`;
  errorBox.style.display = 'block';
  post({ type: 'mcr:error', code, message });
}

async function load(p: EmbedParams): Promise<void> {
  const token = ++loadToken;
  const stale = () => token !== loadToken; // a newer request superseded this one
  errorBox.style.display = 'none';
  if (p.view === 'item' && !p.item) return showError('UNKNOWN_ITEM', 'missing ?item= parameter');
  try {
    const res = await fetch(p.view === 'player' ? playerMeshUrl(p) : meshUrl(p));
    if (stale()) return;
    if (!res.ok) {
      const err = (await res.json().catch(() => ({ code: 'INTERNAL', message: res.statusText }))) as ApiError;
      if (stale()) return;
      return showError(err.code, err.message);
    }
    if (p.view === 'player') {
      const mesh = (await res.json()) as PlayerMeshJson;
      if (stale()) return;
      await view.showPlayer(mesh, p.glint);
      if (stale()) return;
      post({ type: 'mcr:loaded', item: 'player', resolvedModels: mesh.held.flatMap((h) => h.mesh.resolvedModels), warnings: mesh.warnings });
      return;
    }
    const mesh = (await res.json()) as ItemMeshJson;
    if (stale()) return;
    await view.show(mesh, p.display, p.glint);
    if (stale()) return;
    post({ type: 'mcr:loaded', item: mesh.item, resolvedModels: mesh.resolvedModels, warnings: mesh.warnings });
  } catch (e) {
    if (stale()) return;
    showError('INTERNAL', (e as Error).message);
  }
}

let sceneToken = 0;

/** Draws a scene behind the item (from this server only), or removes it. Failures leave the item as it is. */
async function loadScene(pack: string, name: string | null): Promise<void> {
  const token = ++sceneToken;
  if (!name) return view.setScene(null);
  try {
    const q = new URLSearchParams();
    if (pack !== 'vanilla') q.set('pack', pack);
    const res = await fetch(`/api/scenes/${encodeURIComponent(name)}/mesh?${q}`);
    if (token !== sceneToken) return;
    if (!res.ok) {
      const err = (await res.json().catch(() => ({ message: res.statusText }))) as { message: string };
      if (token === sceneToken) post({ type: 'mcr:error', code: 'SCENE', message: err.message });
      return;
    }
    const mesh = (await res.json()) as SceneMeshJson;
    const obj = buildSceneObject(mesh, await loadAtlasTexture(mesh.atlas.png));
    if (token !== sceneToken) return disposeObject(obj);
    view.setScene(obj);
  } catch (e) {
    if (token === sceneToken) post({ type: 'mcr:error', code: 'SCENE', message: (e as Error).message });
  }
}

function setupUi(): void {
  displaySelect.hidden = params.view === 'player';
  ui.style.display = params.ui ? 'flex' : 'none';
  displaySelect.replaceChildren(
    ...['gui', 'ground', 'fixed', 'head', 'thirdperson_righthand', 'firstperson_righthand', 'none'].map((d) => new Option(d, d, false, d === params.display)),
  );
}

displaySelect.addEventListener('change', () => {
  params = { ...params, display: displaySelect.value as EmbedParams['display'] };
  void load(params);
});
document.getElementById('reset')!.addEventListener('click', () => view.resetView());

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!isInbound(msg)) return;
  switch (msg.type) {
    case 'mcr:set': {
      const next = applySet(params, msg);
      view.setOptions({ bg: next.bg, lighting: next.lighting, autoRotate: next.autoRotate });
      const keys = ['item', 'components', 'pack', 'display', 'glint', 'use', 'view', 'skin', 'model'] as const;
      const reload = keys.some((k) => next[k] !== params[k]) || JSON.stringify(next.slots) !== JSON.stringify(params.slots);
      params = next;
      setupUi();
      if (reload) void load(params);
      break;
    }
    case 'mcr:resetView':
      view.resetView();
      break;
    case 'mcr:scene':
      void loadScene(typeof msg.pack === 'string' ? msg.pack : 'vanilla', typeof msg.name === 'string' ? msg.name : null);
      break;
    case 'mcr:screenshot': {
      const size = typeof msg.size === 'number' && msg.size > 0 ? Math.min(2048, Math.round(msg.size)) : undefined;
      try {
        post({ type: 'mcr:screenshot', id: msg.id, dataUrl: view.screenshot(size) });
      } catch (e) {
        showError('INTERNAL', (e as Error).message, false);
      }
      break;
    }
  }
});

setupUi();
post({ type: 'mcr:ready' });
void load(params);
