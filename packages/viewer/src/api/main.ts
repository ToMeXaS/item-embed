import { componentsOf, embedUrl, initialState, packQuery, setMessage, SLOTS, type Backdrop, type Slot, type Target } from './embed-url';
import { filterItems, namespaces, variantKey, type Variant } from './item-filter';
import { activeOptionCount, DEFAULT_OPTIONS, isArmor, TRIM_MATERIALS, TRIM_PATTERNS } from './item-options';
import { pickItemForPack } from './pack-items';
import { attachScrollbar } from './mc-scrollbar';
import { fittedRows, padGrid } from './grid-fill';
import { packFromQuery, queryWithPack } from './pack-query';
import { consoleLine } from './console-log';
import { sceneChoice, sceneNote } from './scene-picker';
import { followSections } from './toc';
import { packEntry } from './pack-picker';
import { attachListbox } from './listbox';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const origin = location.origin;
const state = initialState();
let activeSlot: Slot = 'chestplate';
/** Grid entries: item ids plus variant keys (see `variants`). */
let items: string[] = [];
/** custom_model_data variants by grid key. */
let variants = new Map<string, Variant>();
/** Display names of the pack's manifest items (real server items), by id. */
let names: Record<string, string> = {};
let namespaceFilter = '';
let gridLimit = 240;
/** Slot size in the grid (style.css: .inventory-grid columns and rows). */
const GRID_SLOT_PX = 40;

const SLOT_LABELS: Record<Slot, string> = {
  helmet: 'Helmet', chestplate: 'Chest', leggings: 'Legs', boots: 'Boots', mainhand: 'Main hand', offhand: 'Off hand',
};

/** The item or player slot the picker and options currently edit. */
const target = (): Target => (state.view === 'item' ? state.item : state.slots[activeSlot]);

const iconUrl = (id: string, components = '') => {
  const q = packQuery(state);
  if (components) q.set('components', components);
  return `/api/item/${encodeURIComponent(id)}/icon.png${q.toString() ? `?${q}` : ''}`;
};
const withNs = (id: string) => (id.includes(':') ? id : `minecraft:${id}`);
/** The grid entry that matches a target: its variant when its components select one, else its item. */
function entryOf(t: Target): string {
  const item = withNs(t.item);
  for (const [key, v] of variants) if (v.item === item && v.components === t.advanced) return key;
  return item;
}

// ---------- theme ----------
function storedTheme(): string | null {
  try { return localStorage.getItem('mcr-theme'); } catch { return null; }
}
function applyTheme(theme: string | null) {
  if (theme) document.documentElement.dataset.theme = theme;
  const dark = theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  $('theme').setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}
$('theme').addEventListener('click', () => {
  const current = document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = current === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('mcr-theme', next); } catch { /* private mode: theme just isn't remembered */ }
  applyTheme(next);
});
applyTheme(storedTheme());

// ---------- status ----------
function setStatus(state: 'ok' | 'error' | 'loading' | '', text: string) {
  const el = $('pack-status');
  el.dataset.state = state;
  el.textContent = text;
}

// ---------- items ----------
/** The latest item list asked for: an answer to an older one (another pack, chosen before it came) is dropped. */
let itemsRequest = 0;
async function loadItems(pickNew: boolean): Promise<void> {
  const q = packQuery(state);
  const request = ++itemsRequest;
  setStatus('loading', 'Loading items…');
  try {
    const res = await fetch(`/api/items${q.toString() ? `?${q}` : ''}`);
    const body = await res.json();
    if (request !== itemsRequest) return;
    variants = new Map();
    names = {};
    if (!res.ok) {
      items = [];
      setStatus('error', body.message ?? `The server answered ${res.status}`);
    } else {
      const ids = (body.items as string[]).filter((id) => id !== 'minecraft:air'); // nothing to show or wear
      for (const v of (body.variants ?? []) as Variant[]) variants.set(variantKey(v), v);
      names = (body.names ?? {}) as Record<string, string>;
      items = [...ids, ...variants.keys()];
      const custom = ids.filter((i) => !i.startsWith('minecraft:')).length + variants.size;
      setStatus('ok', custom ? `${items.length} items, ${custom} from this pack` : `${items.length} items`);
      if (pickNew && state.view === 'item') state.item.item = pickItemForPack(state.item.item, ids);
    }
  } catch {
    if (request !== itemsRequest) return;
    items = [];
    variants = new Map();
    names = {};
    setStatus('error', "Couldn't reach the server. Check your connection and try again.");
  }
  namespaceFilter = '';
  gridLimit = 240;
  renderChips();
  renderGrid();
  renderTarget();
  update();
}

function renderChips() {
  const chips = $('ns-chips');
  const list = namespaces(items);
  chips.replaceChildren(
    ...(list.length > 1 ? ['', ...list] : []).map((ns) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = ns || 'All';
      b.setAttribute('aria-pressed', String(ns === namespaceFilter));
      b.addEventListener('click', () => {
        namespaceFilter = ns;
        gridLimit = 240;
        renderChips();
        renderGrid();
      });
      return b;
    }),
  );
}

function renderGrid() {
  const matches = filterItems(items, {
    names,
    query: ($('search') as HTMLInputElement).value,
    namespace: namespaceFilter || undefined,
    slot: state.view === 'player' ? activeSlot : undefined,
  });
  const selected = entryOf(target());
  const grid = $('grid');
  grid.replaceChildren(
    ...matches.slice(0, gridLimit).map((id) => {
      const variant = variants.get(id);
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(id === selected));
      b.title = variant ? `${variant.label} (custom_model_data)` : names[id] ? `${names[id]} (${id})` : id.replace(/^minecraft:/, '');
      b.dataset.id = id;
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.src = variant ? iconUrl(variant.item, variant.components) : iconUrl(id);
      b.append(img);
      return b;
    }),
  );
  const note = $('grid-note');
  if (matches.length > gridLimit) {
    note.replaceChildren(`Showing ${gridLimit} of ${matches.length}. `, moreButton());
  } else {
    note.textContent = items.length ? `${matches.length} shown` : '';
  }
  fitGrid(); // after the note: its height counts
}

/** Moves the grid's selection to the edited target, without rebuilding the grid (and reloading its icons). */
function markSelected() {
  const selected = entryOf(target());
  $('grid').querySelectorAll<HTMLButtonElement>('button[data-id]').forEach((b) => {
    const on = b.dataset.id === selected;
    if ((b.getAttribute('aria-selected') === 'true') !== on) b.setAttribute('aria-selected', String(on));
  });
}

function moreButton() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link';
  b.textContent = 'Show more';
  b.addEventListener('click', () => {
    gridLimit += 480;
    renderGrid();
  });
  return b;
}

/** Creative-inventory scrollbar beside the grid; call after the grid's content changes. */
const syncGridScrollbar = attachScrollbar($('grid'), $('grid-track'), $('grid-thumb'));

/**
 * Desktops (style.css): the inventory fills its column with as many whole rows as fit between the grid's top and the
 * column's bottom, less what sits below the grid (its note, the panel's edge). The panel then ends right under its
 * note, and the sliver a whole row leaves over falls outside it. Elsewhere the grid shows 6 rows.
 */
const inventoryFillsColumn = matchMedia('(min-width: 901px) and (min-height: 620px)');
const MIN_GRID_ROWS = 4;
const column = $('grid').closest<HTMLElement>('.creative')!;
const panel = $('grid').closest<HTMLElement>('.inventory')!;
function fitGrid() {
  const grid = $('grid');
  let rows = 6;
  if (inventoryFillsColumn.matches) {
    const p = getComputedStyle(panel);
    const note = $('grid-note');
    const below = (note.offsetHeight ? note.offsetHeight + parseFloat(p.rowGap || '0') : 0)
      + parseFloat(p.paddingBottom) + parseFloat(p.borderBottomWidth) + parseFloat(p.marginBottom);
    rows = fittedRows(column.getBoundingClientRect().bottom - grid.getBoundingClientRect().top - below, GRID_SLOT_PX, MIN_GRID_ROWS);
  }
  grid.parentElement!.style.setProperty('--grid-h', `${rows * GRID_SLOT_PX}px`);
  // empty slots fill whole rows, and the number of columns follows the grid's width
  padGrid(grid, GRID_SLOT_PX);
  syncGridScrollbar();
}
// the column's size comes from the window (not from the grid), so this never feeds back into itself
new ResizeObserver(fitGrid).observe(column);

$('grid').addEventListener('click', (e) => {
  const button = (e.target as HTMLElement).closest('button[data-id]') as HTMLButtonElement | null;
  if (!button) return;
  const t = target();
  // in the player tab the slot's own item, clicked again, comes off (the item tab always shows an item)
  if (state.view === 'player' && t.item && entryOf(t) === button.dataset.id) {
    clearSlot();
    return;
  }
  const wasVariant = variants.has(entryOf(t));
  const variant = variants.get(button.dataset.id!);
  const id = variant ? variant.item : button.dataset.id!;
  t.item = id.startsWith('minecraft:') ? id.slice('minecraft:'.length) : id;
  if (variant) {
    // a variant is its item plus the components that select it
    t.options = { ...DEFAULT_OPTIONS };
    t.advanced = variant.components;
  } else if (wasVariant) {
    t.advanced = null; // leaving a variant: drop its custom_model_data
  }
  markSelected();
  renderTarget();
  renderSlotTabs();
  update();
});

let searchTimer: number | undefined;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    gridLimit = 240;
    renderGrid();
  }, 120);
});

// ---------- the edited item / slot ----------
function renderTarget() {
  const t = target();
  $('picker-title').textContent = state.view === 'item' ? 'Selected item' : `${SLOT_LABELS[activeSlot]} slot`;
  const variant = variants.get(entryOf(t));
  const named = names[t.item.includes(':') ? t.item : `minecraft:${t.item}`];
  $('picked-id').textContent = variant ? variant.label : named ? `${named} · ${t.item}` : t.item || 'Empty: pick an item below';
  const icon = $<HTMLImageElement>('picked-icon');
  if (t.item) icon.src = iconUrl(t.item, variant?.components);
  else icon.removeAttribute('src');
  $('clear-slot').hidden = state.view === 'item' || !t.item;
  $('trim-row').hidden = !isArmor(t.item);
  $('display-field').hidden = state.view === 'player';
  $('options-toggle').hidden = !t.item;
  if (!t.item) setOptionsOpen(false);
  const o = t.options;
  ($('opt-enchanted') as HTMLInputElement).checked = o.enchanted;
  ($('opt-dye-on') as HTMLInputElement).checked = o.dye !== null;
  ($('opt-dye') as HTMLInputElement).disabled = o.dye === null;
  if (o.dye) ($('opt-dye') as HTMLInputElement).value = o.dye;
  ($('opt-trim-material') as HTMLSelectElement).value = o.trimMaterial;
  ($('opt-trim-pattern') as HTMLSelectElement).value = o.trimPattern;
  ($('opt-damage') as HTMLInputElement).value = String(Math.round(o.damage * 100));
  renderDamageLabel();
  renderAdvanced();
  void refreshForm();
}

// ---------- 2D / 3D look (items with a 3D form: armour) ----------
let formRequest = 0;
function renderForm(available: boolean) {
  $('form-field').hidden = !available || state.view !== 'item';
  document.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.form === state.form)));
}
/** Asks the server whether the shown item has a 3D form; offers the toggle only then (else back to 2D). */
async function refreshForm() {
  const id = state.item.item;
  const request = ++formRequest;
  let available = false;
  if (id && state.view === 'item') {
    const q = packQuery(state);
    const c = componentsOf(state.item);
    if (c) q.set('components', c);
    try {
      const res = await fetch(`/api/item/${encodeURIComponent(id)}/info${q.toString() ? `?${q}` : ''}`);
      available = res.ok && (await res.json()).form3d === true;
    } catch {
      available = false;
    }
  }
  if (request !== formRequest) return; // a newer item/option change won
  if (!available && state.form !== '2d') {
    state.form = '2d';
    update();
  }
  renderForm(available);
}
document.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((b) =>
  b.addEventListener('click', () => {
    state.form = b.dataset.form === '3d' ? '3d' : '2d';
    renderForm(true);
    update();
  }),
);

function renderDamageLabel() {
  const v = Number(($('opt-damage') as HTMLInputElement).value);
  $('opt-damage-out').textContent = v === 0 ? 'New' : v >= 100 ? 'Broken' : `${v}%`;
}

function renderAdvanced() {
  const t = target();
  const area = $<HTMLTextAreaElement>('advanced-text');
  if (document.activeElement !== area) area.value = componentsOf(t);
  $('advanced-reset').hidden = t.advanced === null;
}

function onOptionsChanged() {
  const t = target();
  t.advanced = null; // the controls win again once they're used
  t.options = {
    enchanted: ($('opt-enchanted') as HTMLInputElement).checked,
    dye: ($('opt-dye-on') as HTMLInputElement).checked ? ($('opt-dye') as HTMLInputElement).value : null,
    trimMaterial: ($('opt-trim-material') as HTMLSelectElement).value,
    trimPattern: ($('opt-trim-pattern') as HTMLSelectElement).value,
    damage: Number(($('opt-damage') as HTMLInputElement).value) / 100,
  };
  ($('opt-dye') as HTMLInputElement).disabled = t.options.dye === null;
  renderDamageLabel();
  renderAdvanced();
  update();
  void refreshForm();
}
for (const id of ['opt-enchanted', 'opt-dye-on', 'opt-dye', 'opt-trim-material', 'opt-trim-pattern', 'opt-damage']) {
  $(id).addEventListener('input', onOptionsChanged);
}
$('advanced-text').addEventListener('input', () => {
  target().advanced = $<HTMLTextAreaElement>('advanced-text').value;
  $('advanced-reset').hidden = false;
  update();
  void refreshForm();
});
$('advanced-reset').addEventListener('click', () => {
  target().advanced = null;
  renderTarget();
  update();
});
$('display').addEventListener('input', () => {
  state.display = $<HTMLSelectElement>('display').value;
  update();
});
/** Empties the player slot being edited (its Remove button, or its item clicked again in the grid). */
function clearSlot() {
  state.slots[activeSlot] = { item: '', options: { ...DEFAULT_OPTIONS }, advanced: null };
  markSelected();
  renderTarget();
  renderSlotTabs();
  update();
}
$('clear-slot').addEventListener('click', clearSlot);

const fillSelect = (id: string, values: string[]) =>
  $(id).append(...values.map((v) => new Option(v.replace(/_/g, ' '), v)));
fillSelect('opt-trim-material', TRIM_MATERIALS);
fillSelect('opt-trim-pattern', TRIM_PATTERNS);

// ---------- view: item / player ----------
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    state.view = b.dataset.view as 'item' | 'player';
    document.querySelectorAll('[data-view]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    $('player-group').hidden = state.view !== 'player';
    gridLimit = 240;
    renderSlotTabs();
    renderTarget();
    renderGrid();
    update();
  }),
);

function renderSlotTabs() {
  $('slot-tabs').replaceChildren(
    ...SLOTS.map((slot) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(slot === activeSlot));
      const cell = document.createElement('span');
      cell.className = 'mc-slot';
      const item = state.slots[slot].item;
      if (item) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = iconUrl(item);
        cell.append(img);
      }
      b.append(cell, SLOT_LABELS[slot]);
      b.title = item ? `${SLOT_LABELS[slot]}: ${item}` : `${SLOT_LABELS[slot]}: empty`;
      b.addEventListener('click', () => {
        activeSlot = slot;
        gridLimit = 240;
        renderSlotTabs();
        renderTarget();
        renderGrid();
      });
      return b;
    }),
  );
}
$('skin').addEventListener('input', () => {
  state.skin = $<HTMLInputElement>('skin').value;
  update();
});
$('model').addEventListener('input', () => {
  state.model = $<HTMLSelectElement>('model').value as typeof state.model;
  update();
});

// ---------- pack source ----------
/** Keeps `?pack=` in the address bar in step with the chosen pack, so the page can be linked to. */
function rememberPack() {
  history.replaceState(null, '', `${location.pathname}${queryWithPack(location.search, state.pack.id)}${location.hash}`);
}

/** The pack picker's button shows the current pack: its icon and name (the status line below says how many items). */
function renderPackButton() {
  const id = state.pack.id;
  const entry = packEntry(id);
  const button = $('pack-button');
  button.dataset.pack = id;
  $('pack-name').textContent = entry.name;
  $<HTMLImageElement>('pack-icon').src = `/api/item/${encodeURIComponent(entry.icon)}/icon.png`;
  $('pack-list').querySelectorAll<HTMLElement>('[role="option"]').forEach((o) => o.setAttribute('aria-selected', String(o.dataset.pack === id)));
}

/** One row per pack on the server: icon, name and a note, like Minecraft's resource pack list. */
function renderPackList(packs: string[]) {
  $('pack-list').replaceChildren(
    ...packs.map((id) => {
      const entry = packEntry(id);
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.tabIndex = -1;
      li.dataset.pack = id;
      const icon = document.createElement('span');
      icon.className = 'mc-slot pack-icon';
      const img = document.createElement('img');
      img.alt = '';
      img.width = img.height = 32;
      img.src = `/api/item/${encodeURIComponent(entry.icon)}/icon.png`;
      icon.append(img);
      const text = document.createElement('span');
      text.className = 'pack-text';
      const name = document.createElement('span');
      name.className = 'pack-name';
      name.textContent = entry.name;
      const note = document.createElement('span');
      note.className = 'pack-note';
      note.textContent = entry.note;
      text.append(name, note);
      li.append(icon, text);
      return li;
    }),
  );
  renderPackButton();
}

attachListbox({
  picker: $('pack-button').parentElement!,
  button: $('pack-button'),
  list: $('pack-list'),
  key: 'pack',
  current: () => state.pack.id,
  choose: (id) => {
    if (!id || id === state.pack.id) return;
    state.pack = { mode: 'registered', id };
    renderPackButton();
    rememberPack();
    void loadItems(true);
    void loadScenes();
  },
});

// ---------- popovers over the preview (item options, embed code): one open at a time ----------
type PopoverName = 'options' | 'embed';
/** Each popover: its panel, the toolbar button that opens it, and what gets focus when it opens. */
function popoverParts(name: PopoverName) {
  return name === 'options'
    ? { panel: $('options-group'), toggle: $('options-toggle'), close: $('options-close'), focus: $('opt-enchanted') }
    : { panel: $('embed-popover'), toggle: $('embed-toggle'), close: $('embed-close'), focus: $('embed-close') };
}
const POPOVERS: PopoverName[] = ['options', 'embed'];
function setPopover(name: PopoverName, open: boolean, returnFocus = false) {
  if (open) for (const other of POPOVERS) if (other !== name) setPopover(other, false);
  const p = popoverParts(name);
  p.panel.hidden = !open;
  p.toggle.setAttribute('aria-expanded', String(open));
  if (open) p.focus.focus();
  else if (returnFocus) p.toggle.focus();
}
function setOptionsOpen(open: boolean, returnFocus = false) {
  setPopover('options', open, returnFocus);
}
/** The toolbar button's badge: how many options are set, so they show even with the popover closed. */
function renderOptionsBadge() {
  const t = target();
  const n = t.item ? activeOptionCount(t.options, { advanced: t.advanced, form: state.view === 'item' ? state.form : '2d', display: state.view === 'item' ? state.display : 'gui' }) : 0;
  const badge = $('options-count');
  badge.hidden = n === 0;
  badge.textContent = String(n);
  $('options-toggle').setAttribute('aria-label', n ? `Item options, ${n} set` : 'Item options');
}
for (const name of POPOVERS) {
  const p = popoverParts(name);
  p.toggle.addEventListener('click', () => setPopover(name, p.panel.hidden));
  p.close.addEventListener('click', () => setPopover(name, false, true));
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  for (const name of POPOVERS) if (!popoverParts(name).panel.hidden) setPopover(name, false, true);
});
// a press outside an open popover (and its button) closes it
document.addEventListener('pointerdown', (e) => {
  const el = e.target as Node;
  for (const name of POPOVERS) {
    const p = popoverParts(name);
    if (!p.panel.hidden && !p.panel.contains(el) && !p.toggle.contains(el) && !$('copy').contains(el)) setPopover(name, false);
  }
});

// ---------- preview + toolbar ----------
const frame = $<HTMLIFrameElement>('frame');
/** The embed in the frame said mcr:ready: from then on it is changed in place (mcr:set), never reloaded. */
let embedReady = false;
let updateTimer: number | undefined;
function update() {
  renderOptionsBadge();
  clearTimeout(updateTimer);
  updateTimer = window.setTimeout(() => {
    const url = embedUrl(origin, state);
    // Reloading the frame would parse the viewer's script again and make a new WebGL context: slow on low-end
    // machines. Only the first load uses the URL; a change made before the embed is ready is sent once it is.
    if (embedReady) send(setMessage(state));
    else if (!frame.getAttribute('src')) frame.src = url;
    $('snippet').textContent = `<iframe src="${url}" width="400" height="400" style="border:0" loading="lazy"></iframe>`;
  }, 80);
}

document.querySelectorAll<HTMLButtonElement>('.swatches [data-bg]').forEach((b) =>
  b.addEventListener('click', () => {
    state.bg = b.dataset.bg as Backdrop;
    document.querySelectorAll('.swatches [data-bg]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    $('stage-frame').dataset.bg = state.bg;
    update();
  }),
);
$('rotate').addEventListener('click', () => {
  state.rotate = !state.rotate;
  const label = state.rotate ? 'Stop rotating' : 'Rotate';
  $('rotate').setAttribute('aria-pressed', String(state.rotate));
  $('rotate').setAttribute('aria-label', label);
  $('rotate').title = label;
  update();
});
const send = (msg: object) => frame.contentWindow?.postMessage(msg, origin);
$('reset').addEventListener('click', () => send({ type: 'mcr:resetView' }));
$('download').addEventListener('click', () => send({ type: 'mcr:screenshot', id: `save-${Date.now()}`, size: 1024 }));

// ---------- scene backdrop (uploaded schematics; playground only) ----------
function sendScene(): void {
  send({ type: 'mcr:scene', pack: state.pack.id, name: state.scene });
}

/** The scene picker's button and list show the chosen scene (or None). */
function renderSceneButton() {
  $('scene-name').textContent = state.scene ?? 'None';
  $('scene-button').classList.toggle('active', state.scene !== null);
  $('scene-list').querySelectorAll<HTMLElement>('[role="option"]').forEach((o) => o.setAttribute('aria-selected', String((o.dataset.scene || null) === state.scene)));
}

/** One row per choice: None, then each scene with its size (and facing), like the pack picker's rows. */
function sceneOption(value: string, name: string, note: string): HTMLLIElement {
  const li = document.createElement('li');
  li.setAttribute('role', 'option');
  li.tabIndex = -1;
  li.dataset.scene = value;
  const text = document.createElement('span');
  text.className = 'pack-text';
  const title = document.createElement('span');
  title.className = 'pack-name';
  title.textContent = name;
  const sub = document.createElement('span');
  sub.className = 'pack-note';
  sub.textContent = note;
  text.append(title, sub);
  li.append(text);
  return li;
}

/** Fills the scene picker with the pack's scenes; a selection the pack no longer has falls back to none. */
let scenesRequest = 0;
async function loadScenes(): Promise<void> {
  const request = ++scenesRequest;
  let list: { name: string; size: number[]; blocks: number; facing?: number }[] = [];
  try {
    const res = await fetch(`/api/scenes?${packQuery(state)}`);
    if (res.ok) list = ((await res.json()) as { scenes: typeof list }).scenes;
  } catch {
    // no scenes
  }
  if (request !== scenesRequest) return; // another pack was chosen meanwhile
  const { names, selected } = sceneChoice(list, state.scene);
  $('scene-list').replaceChildren(
    sceneOption('', 'None', 'Only the item, on the background'),
    ...list.map((s) => sceneOption(s.name, s.name, sceneNote(s))),
  );
  $('scene-pick').hidden = names.length === 0;
  if (selected !== state.scene) {
    state.scene = selected;
    sendScene();
  }
  renderSceneButton();
}

attachListbox({
  picker: $('scene-pick'),
  button: $('scene-button'),
  list: $('scene-list'),
  key: 'scene',
  current: () => state.scene ?? '',
  choose: (name) => {
    const scene = name || null;
    if (scene === state.scene) return;
    state.scene = scene;
    renderSceneButton();
    sendScene();
  },
});

$('copy').addEventListener('click', async () => {
  const text = $('snippet').textContent ?? '';
  const button = $('copy');
  const say = (label: string) => {
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  try {
    await navigator.clipboard.writeText(text);
    button.classList.add('copied'); // the icon shows a check
    say('Copied');
  } catch {
    // no clipboard access: show the code, selected, for Ctrl+C
    setPopover('embed', true);
    getSelection()?.selectAllChildren($('snippet'));
    say('Press Ctrl+C to copy');
  }
  setTimeout(() => {
    button.classList.remove('copied');
    say('Copy embed code');
  }, 1600);
});

// ---------- events from the embed ----------
let eventCount = 0;
window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow || typeof event.data?.type !== 'string') return;
  const data = event.data as { type: string; id?: string; dataUrl?: string; message?: string; warnings?: unknown[] };
  if (data.type === 'mcr:ready') {
    embedReady = true;
    send(setMessage(state)); // anything changed while it loaded (a no-op otherwise)
    sendScene();
  }
  if (data.type === 'mcr:screenshot' && data.dataUrl && data.id?.startsWith('save-')) {
    const a = document.createElement('a');
    a.href = data.dataUrl;
    a.download = `${(target().item || 'player').replace(/[^a-z0-9_-]+/gi, '_')}.png`;
    a.click();
  }
  if (data.type === 'mcr:error' && data.message) setStatus('error', data.message);
  const text = JSON.stringify(data, (k, v) => (k === 'dataUrl' && typeof v === 'string' ? `${v.slice(0, 32)}…` : v));
  // console-style: newest at the bottom, kept in view
  const log = $('log');
  log.append(consoleLine(new Date().toLocaleTimeString([], { hour12: false }), text, data.type === 'mcr:error'));
  log.scrollTop = log.scrollHeight;
  $('event-count').textContent = `(${++eventCount})`;
});

// ---------- start ----------
async function init() {
  $('quick-snippet').textContent = `<iframe src="${origin}/embed/?item=diamond_sword" width="400" height="400" style="border:0"></iframe>`;
  renderSlotTabs();
  followSections(Array.from(document.querySelectorAll<HTMLAnchorElement>('.toc-links a')));
  // the preview loads alongside the item list, not after it; what the list changes (a linked pack, its first item)
  // reaches the embed as an mcr:set once it is ready
  update();
  let packs = ['vanilla'];
  try {
    packs = ((await (await fetch('/api/packs')).json()) as { packs: string[] }).packs;
  } catch {
    // vanilla only
  }
  // a link may name the pack: ?pack=nexo-live
  const asked = packFromQuery(location.search, packs);
  if (asked && 'id' in asked) state.pack = { mode: 'registered', id: asked.id };
  renderPackList(packs);
  await loadItems(asked !== undefined && 'id' in asked);
  await loadScenes();
  if (asked && 'error' in asked) setStatus('error', asked.error);
}
void init();
