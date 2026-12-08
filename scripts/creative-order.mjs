// Regenerates packages/core/src/creative-order.ts: Minecraft's creative-inventory item order for VERSION.
//
// Minecraft defines that order only in code (CreativeModeTabs), so this reads it from the client jar: javap
// disassembles CreativeModeTabs, Items and Blocks, and Mojang's official mappings turn the obfuscated names back
// into real ones. Tabs are walked in registration order (Building Blocks → … → Spawn Eggs → Operator), following
// helper methods and lambdas; each item's id comes from its registration in Items/Blocks.
//
// Needs a JDK (javap): set JAVA_HOME, or have javap on PATH. Usage: node scripts/creative-order.mjs
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.21.11';
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORK = join(ROOT, '.cache', `creative-order-${VERSION}`);
const OUT = join(ROOT, 'packages', 'core', 'src', 'creative-order.ts');

async function download(url, sha1, file) {
  if (existsSync(file) && createHash('sha1').update(readFileSync(file)).digest('hex') === sha1) return;
  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const actual = createHash('sha1').update(bytes).digest('hex');
  if (actual !== sha1) throw new Error(`${file}: sha1 ${actual} != ${sha1}`);
  writeFileSync(file, bytes);
}

function javapPath() {
  const exe = process.platform === 'win32' ? 'javap.exe' : 'javap';
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', exe))) return join(process.env.JAVA_HOME, 'bin', exe);
  // `java -XshowSettings:properties` prints java.home (to stderr); the JDK's javap sits next to it
  const props = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
  const home = /java\.home = (.+)/.exec(`${props.stdout ?? ''}${props.stderr ?? ''}`)?.[1]?.trim();
  if (home && existsSync(join(home, 'bin', exe))) return join(home, 'bin', exe);
  return exe; // hope it's on PATH
}

// ---------------------------------------------------------------- extraction

export function extractCreativeOrder({ tabs: javap, items: itemsCode, blocks: blocksCode, mappings }) {
  const esc = (s) => s.replace(/[$.]/g, '\\$&');

  const classes = new Map(); // official → obfuscated
  for (const l of mappings) {
    const m = /^(\S+) -> (\S+):$/.exec(l);
    if (m) classes.set(m[1], m[2]);
  }
  const PRIM = { int: 'I', long: 'J', boolean: 'Z', byte: 'B', char: 'C', short: 'S', float: 'F', double: 'D', void: 'V' };
  const typeDesc = (t) => {
    let arr = '';
    while (t.endsWith('[]')) { arr += '['; t = t.slice(0, -2); }
    return PRIM[t] ? arr + PRIM[t] : `${arr}L${(classes.get(t) ?? t).replace(/\./g, '/')};`;
  };
  const descriptor = (params, ret) => `(${params ? params.split(',').map(typeDesc).join('') : ''})${typeDesc(ret)}`;
  /** An official class's fields (obf → official, in declaration order) and methods (obf name+descriptor → official). */
  const membersOf = (official) => {
    const fields = new Map(), methods = new Map();
    let i = mappings.findIndex((l) => l.startsWith(`${official} -> `));
    for (i++; i > 0 && i < mappings.length && /^[ #]/.test(mappings[i]); i++) {
      const meth = /^\s+(?:\d+:\d+:)?(\S+) ([\w$<>]+)\((.*)\) -> ([\w$<>]+)$/.exec(mappings[i]);
      if (meth) { methods.set(`${meth[4]}${descriptor(meth[3], meth[1])}`, meth[2]); continue; }
      const field = /^\s+\S+ (\w+) -> (\w+)$/.exec(mappings[i]);
      if (field) fields.set(field[2], field[1]);
    }
    return { fields, methods };
  };

  const TABS = classes.get('net.minecraft.world.item.CreativeModeTabs');
  const ITEMS = classes.get('net.minecraft.world.item.Items');
  const BLOCKS = classes.get('net.minecraft.world.level.block.Blocks');
  const COPPER = classes.get('net.minecraft.world.item.WeatheringCopperItems');
  const tabMembers = membersOf('net.minecraft.world.item.CreativeModeTabs');
  const copperMembers = membersOf('net.minecraft.world.item.WeatheringCopperItems');
  const itemNames = membersOf('net.minecraft.world.item.Items').fields;

  /** Static field → registered id: the last string constant before it is set, else the first block it wraps. */
  const registrations = (code, blockIds) => {
    const start = code.findIndex((l) => /^\s+static \{\};$/.test(l));
    const ids = new Map();
    let lastString = null, firstBlock = null;
    for (let i = start + 1; i < code.length; i++) {
      let m;
      if ((m = /ldc(?:_w)?\s+#\d+\s+\/\/ String (.+)$/.exec(code[i]))) lastString = m[1];
      else if (blockIds && (m = new RegExp(`getstatic .*// Field ${esc(BLOCKS)}\\.(\\w+):`).exec(code[i]))) firstBlock ??= m[1];
      else if ((m = /putstatic .*\/\/ Field (\w+):/.exec(code[i]))) {
        const id = lastString ?? (firstBlock && blockIds?.get(firstBlock));
        if (id) ids.set(m[1], id);
        lastString = null;
        firstBlock = null;
      }
    }
    return ids;
  };
  const itemIds = registrations(itemsCode, registrations(blocksCode));
  const itemId = (field) => itemIds.get(field) ?? itemNames.get(field)?.toLowerCase();

  const methods = new Map();
  for (let i = 0; i < javap.length; i++) {
    const d = /^\s+descriptor: (\S+)$/.exec(javap[i]);
    if (!d) continue;
    const head = javap[i - 1];
    const name = /static \{\};$/.test(head) ? '<clinit>' : /\b([\w$]+)\(.*\);$/.exec(head)?.[1];
    if (!name) continue;
    const code = [];
    for (let j = i + 1; j < javap.length && !/^\s{2}\S/.test(javap[j]) && javap[j] !== '}'; j++) code.push(javap[j]);
    methods.set(`${name}${d[1]}`, code);
  }
  const bootstrap = new Map();
  for (let i = javap.findIndex((l) => /^BootstrapMethods:/.test(l)) + 1, current = -1; i > 0 && i < javap.length; i++) {
    const head = /^\s+(\d+): #\d+ REF_/.exec(javap[i]);
    if (head) { current = Number(head[1]); continue; }
    const target = new RegExp(`REF_invoke\\w+ ${esc(TABS)}\\.([\\w$]+):(\\(.*?\\)\\S+)`).exec(javap[i]);
    if (target && current >= 0 && !bootstrap.has(current)) bootstrap.set(current, `${target[1]}${target[2]}`);
  }

  const order = [];
  const unresolved = [];
  const add = (id) => { if (!order.includes(id)) order.push(id); };
  const camelToSnake = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  const forEachRe = new RegExp(`invokevirtual .*// Method ${esc(COPPER)}\\.\\w+:\\(Ljava/util/function/Consumer;\\)V`);
  const accessorRe = new RegExp(`invokevirtual .*// Method ${esc(COPPER)}\\.(\\w+):(\\(\\)\\S+)`);
  const itemRe = new RegExp(`getstatic .*// Field ${esc(ITEMS)}\\.(\\w+):L([\\w$/]+);`);
  const callRe = new RegExp(`invokestatic .*// (?:Interface)?Method (?:${esc(TABS)}\\.)?([\\w$]+):(\\(.*?\\)\\S+)`);

  const walk = (key, stack = new Set()) => {
    if (stack.has(key) || !methods.has(key)) return;
    stack = new Set(stack).add(key);
    // enchanted books are built by a helper in another class: the item never appears here
    if (/EnchantmentBook/.test(tabMembers.methods.get(key) ?? '')) add('enchanted_book');
    const code = methods.get(key);
    for (let i = 0; i < code.length; i++) {
      const line = code[i];
      let m;
      if ((m = itemRe.exec(line))) {
        if (m[2] !== COPPER) {
          const id = itemId(m[1]);
          if (id) add(id);
          else unresolved.push(`item field ${m[1]}`);
          continue;
        }
        // WeatheringCopperItems: one stage's accessor, or forEach (every stage, in field order)
        const base = itemId(m[1]);
        const stageId = (stage) => (stage === 'unaffected' ? base : `${camelToSnake(stage)}_${base}`);
        const call = accessorRe.exec(code[i + 1] ?? '');
        const stage = call && copperMembers.methods.get(`${call[1]}${call[2]}`);
        if (base && stage) add(stageId(stage));
        else if (base && code.slice(i + 1, i + 8).some((l) => forEachRe.test(l))) for (const s of copperMembers.fields.values()) add(stageId(s));
        else unresolved.push(`copper group ${m[1]}`);
      } else if ((m = callRe.exec(line)) && (line.includes(`Method ${TABS}.`) || !/Method [\w$/]+\.[\w$]+:/.test(line))) {
        walk(`${m[1]}${m[2]}`, stack); // a helper in CreativeModeTabs
      } else if ((m = /invokedynamic .*\/\/ InvokeDynamic #(\d+):/.exec(line))) {
        const target = bootstrap.get(Number(m[1]));
        if (target) walk(target, stack); // a lambda in CreativeModeTabs
      }
    }
  };

  const register = [...methods.values()].find((code) => code.some((l) => l.includes('String itemGroup.buildingBlocks')));
  if (!register) throw new Error('tab registration not found');
  const tabs = [];
  for (const line of register) {
    const s = /String (itemGroup\.\w+)/.exec(line);
    if (s) { tabs.push({ name: s[1], lambda: null }); continue; }
    const dyn = /invokedynamic .*\/\/ InvokeDynamic #(\d+):accept:\(\)/.exec(line);
    const tab = tabs.at(-1);
    if (dyn && tab && !tab.lambda) tab.lambda = bootstrap.get(Number(dyn[1])) ?? null;
  }
  const perTab = {};
  for (const t of tabs) {
    if (!t.lambda) continue;
    const before = order.length;
    walk(t.lambda);
    perTab[t.name] = order.length - before;
  }
  return { order, perTab, unresolved };
}

// ---------------------------------------------------------------- main

async function main() {
  mkdirSync(WORK, { recursive: true });
  const manifest = await (await fetch(MANIFEST)).json();
  const entry = manifest.versions.find((v) => v.id === VERSION);
  if (!entry) throw new Error(`version ${VERSION} not in Mojang manifest`);
  const version = await (await fetch(entry.url)).json();
  const jar = join(WORK, 'client.jar'), map = join(WORK, 'client.txt');
  await download(version.downloads.client.url, version.downloads.client.sha1, jar);
  await download(version.downloads.client_mappings.url, version.downloads.client_mappings.sha1, map);

  const mappings = readFileSync(map, 'utf8').split(/\r?\n/);
  const obf = (official) => mappings.find((l) => l.startsWith(`${official} -> `))?.split(' -> ')[1].replace(':', '');
  const javap = javapPath();
  const disassemble = (cls, verbose) =>
    execFileSync(javap, [...(verbose ? ['-v'] : []), '-c', '-p', '-cp', jar, cls], { encoding: 'utf8', maxBuffer: 1 << 28 }).split(/\r?\n/);

  const { order, perTab, unresolved } = extractCreativeOrder({
    tabs: disassemble(obf('net.minecraft.world.item.CreativeModeTabs'), true),
    items: disassemble(obf('net.minecraft.world.item.Items'), false),
    blocks: disassemble(obf('net.minecraft.world.level.block.Blocks'), false),
    mappings,
  });
  console.log(perTab);
  if (unresolved.length) throw new Error(`unresolved: ${unresolved.join(', ')}`);
  if (order.length < 1000) throw new Error(`only ${order.length} items found; the extraction needs updating`);

  const body = order.map((id) => `  '${id}',`).join('\n');
  writeFileSync(
    OUT,
    `// Generated by scripts/creative-order.mjs from the Minecraft ${VERSION} client (CreativeModeTabs + Mojang mappings).\n` +
      `// Do not edit by hand: re-run \`pnpm creative-order\`.\n\n` +
      `/** Item ids (without namespace) in Minecraft ${VERSION}'s creative-inventory order, tab by tab, first appearance. */\n` +
      `export const CREATIVE_ORDER: readonly string[] = [\n${body}\n];\n`,
  );
  console.log(`wrote ${order.length} items to ${OUT}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
