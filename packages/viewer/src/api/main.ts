import { itemOptions, pickItemForPack } from './pack-items';

const form = document.getElementById('controls') as HTMLFormElement;
const frame = document.getElementById('frame') as HTMLIFrameElement;
const snippet = document.getElementById('snippet')!;
const quick = document.getElementById('quick-snippet')!;
const log = document.getElementById('log')!;
const shot = document.getElementById('shot') as HTMLImageElement;
const items = document.getElementById('items') as HTMLDataListElement;
const packSelect = document.getElementById('pack') as HTMLSelectElement;
const itemInput = form.elements.namedItem('item') as HTMLInputElement;
const viewSelect = document.getElementById('view') as HTMLSelectElement;
const itemFields = document.getElementById('item-fields') as HTMLDivElement;
const playerFields = document.getElementById('player-fields') as HTMLDivElement;
const PLAYER_KEYS = ['skin', 'model', 'helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand',
  'helmet_components', 'chestplate_components', 'leggings_components', 'boots_components', 'mainhand_components', 'offhand_components'];

function syncViewFields(): void {
  const player = viewSelect.value === 'player';
  itemFields.hidden = player;
  playerFields.hidden = !player;
}
viewSelect.addEventListener('change', syncViewFields);

const origin = location.origin;
quick.textContent = `<iframe src="${origin}/embed/?item=diamond_sword" width="320" height="320" style="border:0"></iframe>`;

function embedUrl(): string {
  const data = new FormData(form);
  const q = new URLSearchParams();
  const pack = String(data.get('pack') ?? 'vanilla');
  if (pack !== 'vanilla') q.set('pack', pack);
  if (data.get('view') === 'player') {
    q.set('view', 'player');
    for (const key of PLAYER_KEYS) {
      const value = String(data.get(key) ?? '').trim();
      if (value && !(key === 'model' && value === 'auto')) q.set(key, value);
    }
    for (const key of ['bg', 'glint', 'auto_rotate']) {
      const value = String(data.get(key) ?? '').trim();
      if (value) q.set(key, value);
    }
  } else {
    for (const key of ['item', 'components', 'display', 'bg', 'glint', 'auto_rotate']) {
      const value = String(data.get(key) ?? '').trim();
      if (value) q.set(key, value);
    }
  }
  if (data.get('ui')) q.set('ui', '1');
  return `${origin}/embed/?${q}`;
}

function update(): void {
  const url = embedUrl();
  if (frame.src !== url) frame.src = url;
  snippet.textContent = `<iframe src="${url}" width="320" height="320" style="border:0"></iframe>`;
}

let timer: number | undefined;
form.addEventListener('input', () => {
  clearTimeout(timer);
  timer = window.setTimeout(update, 300);
});

form.querySelectorAll<HTMLButtonElement>('[data-send]').forEach((button) =>
  button.addEventListener('click', () => {
    const type = button.dataset.send!;
    const msg = type === 'mcr:screenshot' ? { type, id: String(Date.now()), size: 256 } : { type };
    addLog('→', msg);
    frame.contentWindow?.postMessage(msg, origin);
  }),
);

function addLog(direction: '→' | '←', data: unknown): void {
  const li = document.createElement('li');
  li.className = direction === '←' ? 'in' : 'out';
  const text = JSON.stringify(data, (k, v) => (k === 'dataUrl' && typeof v === 'string' ? `${v.slice(0, 40)}…` : v));
  li.textContent = `${new Date().toLocaleTimeString([], { hour12: false })} ${direction} ${text}`;
  log.prepend(li);
}

window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow || typeof event.data?.type !== 'string') return;
  addLog('←', event.data);
  if (event.data.type === 'mcr:screenshot') {
    shot.src = event.data.dataUrl;
    shot.hidden = false;
  }
});

/** Loads the pack's item list into the autocomplete; when switching packs, picks an item that exists there. */
async function loadItems(pack: string, pickItem: boolean): Promise<void> {
  try {
    const body = (await (await fetch(`/api/items?pack=${encodeURIComponent(pack)}`)).json()) as { items: string[] };
    if (packSelect.value !== pack) return; // the user switched packs again meanwhile
    items.replaceChildren(...itemOptions(body.items).map((id) => new Option(id)));
    if (pickItem) itemInput.value = pickItemForPack(itemInput.value.trim(), body.items);
  } catch {
    // autocomplete is a convenience; the playground still works without it
  }
}

packSelect.addEventListener('change', async () => {
  await loadItems(packSelect.value, true);
  clearTimeout(timer);
  update();
});

async function init(): Promise<void> {
  syncViewFields();
  try {
    const { packs } = (await (await fetch('/api/packs')).json()) as { packs: string[] };
    packSelect.replaceChildren(...packs.map((id) => new Option(id)));
  } catch {
    // keep the static "vanilla" option
  }
  await loadItems(packSelect.value, false);
  update();
}

void init();
