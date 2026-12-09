// Regenerates packages/core/src/creative-order.ts: Minecraft's creative-inventory item order for VERSION.
//
// Minecraft defines that order only in code (CreativeModeTabs), so it comes from the client jar:
// - unobfuscated jars (26.1+): run the game's own creative tabs after loading the vanilla data pack like a server
//   (scripts/creative-order/CreativeOrder.java) and read what they list;
// - obfuscated jars (before 26.1): disassemble CreativeModeTabs, Items and Blocks with javap and Mojang's mappings,
//   walking the tabs in registration order through helpers and lambdas.
//
// Needs a JDK (javac/java/javap): set JAVA_HOME, or have them on PATH. Usage: pnpm creative-order
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchClient, jdkTool, obfClass, ROOT } from './mc-client.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../minecraft-version.json', import.meta.url), 'utf8')).minecraft;
const OUT = join(ROOT, 'packages', 'core', 'src', 'creative-order.ts');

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

/**
 * Unobfuscated jars (26.1+): run the game's own creative tabs (scripts/creative-order/CreativeOrder.java) and read
 * the order they produce. Robust to however Mojang structures the tab code.
 */
function runCreativeTabs(dir, jar, libs) {
  const work = join(dir, 'creative-order');
  mkdirSync(work, { recursive: true });
  const sep = process.platform === 'win32' ? ';' : ':';
  const classpath = [jar, ...libs].join(sep);
  execFileSync(jdkTool('javac'), ['-cp', classpath, '-d', join(work, 'classes'), join(ROOT, 'scripts', 'creative-order', 'CreativeOrder.java')], { stdio: 'inherit' });
  const out = join(work, 'order.json');
  // run inside the cache: Minecraft's logging writes logs/ to the working directory
  execFileSync(jdkTool('java'), ['-cp', [join(work, 'classes'), classpath].join(sep), 'mcrdump.CreativeOrder', out], { cwd: work, stdio: 'ignore' });
  return JSON.parse(readFileSync(out, 'utf8')).map((id) => id.replace(/^minecraft:/, ''));
}

/** Obfuscated jars (before 26.1): read the order from CreativeModeTabs' bytecode with Mojang's mappings. */
function readCreativeTabs(jar, mappings) {
  const javap = jdkTool('javap');
  const disassemble = (official, verbose) =>
    execFileSync(javap, [...(verbose ? ['-v'] : []), '-c', '-p', '-cp', jar, obfClass(mappings, official)], { encoding: 'utf8', maxBuffer: 1 << 28 }).split(/\r?\n/);
  const { order, perTab, unresolved } = extractCreativeOrder({
    tabs: disassemble('net.minecraft.world.item.CreativeModeTabs', true),
    items: disassemble('net.minecraft.world.item.Items', false),
    blocks: disassemble('net.minecraft.world.level.block.Blocks', false),
    mappings,
  });
  console.log(perTab);
  if (unresolved.length) throw new Error(`unresolved: ${unresolved.join(', ')}`);
  return order;
}

async function main() {
  const probe = await fetchClient(VERSION);
  const { dir, jar, libs, mappings } = probe.mappings ? probe : await fetchClient(VERSION, { libraries: true });
  const order = mappings ? readCreativeTabs(jar, mappings) : runCreativeTabs(dir, jar, libs);
  if (order.length < 1000) throw new Error(`only ${order.length} items found; the extraction needs updating`);

  const body = order.map((id) => `  '${id}',`).join('\n');
  writeFileSync(
    OUT,
    `// Generated by scripts/creative-order.mjs from the Minecraft ${VERSION} client (CreativeModeTabs).\n` +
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
