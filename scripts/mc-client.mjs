// Shared by the data generators: the Minecraft client jar, Mojang's official mappings, the client's libraries,
// and the local JDK. Everything is cached under .cache/mc-client-<version>/ and sha1-checked.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.json();
}

async function download(url, sha1, file) {
  if (existsSync(file) && (!sha1 || createHash('sha1').update(readFileSync(file)).digest('hex') === sha1)) return file;
  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (sha1) {
    const actual = createHash('sha1').update(bytes).digest('hex');
    if (actual !== sha1) throw new Error(`${file}: sha1 ${actual} != ${sha1}`);
  }
  writeFileSync(file, bytes);
  return file;
}

/** Client jar + mappings (always), and the client's Java libraries (when `libraries` is set; natives skipped). */
export async function fetchClient(version, { libraries = false } = {}) {
  const dir = join(ROOT, '.cache', `mc-client-${version}`);
  mkdirSync(join(dir, 'libs'), { recursive: true });
  const entry = (await getJson(MANIFEST)).versions.find((v) => v.id === version);
  if (!entry) throw new Error(`version ${version} not in Mojang manifest`);
  const meta = await getJson(entry.url);
  const jar = await download(meta.downloads.client.url, meta.downloads.client.sha1, join(dir, 'client.jar'));
  // Since 26.1 Mojang ships unobfuscated jars and no mappings: names in the jar are the official ones.
  const m = meta.downloads.client_mappings;
  const mappingsFile = m ? await download(m.url, m.sha1, join(dir, 'client.txt')) : undefined;
  const libs = [];
  if (libraries) {
    for (const lib of meta.libraries) {
      const a = lib.downloads?.artifact;
      if (!a || /natives/.test(a.path)) continue;
      libs.push(await download(a.url, a.sha1, join(dir, 'libs', basename(a.path))));
    }
  }
  return { dir, jar, libs, mappings: mappingsFile ? readFileSync(mappingsFile, 'utf8').split(/\r?\n/) : null };
}

/** Obfuscated name of an official class (`a.b.C` or `a.b.C$D`); the official name itself for unobfuscated jars. */
export function obfClass(mappings, official) {
  if (!mappings) return official;
  const line = mappings.find((l) => l.startsWith(`${official} -> `));
  if (!line) throw new Error(`class ${official} not in mappings`);
  return line.split(' -> ')[1].replace(':', '');
}

/** Obfuscated name of an official member (method or field) of an official class; itself for unobfuscated jars. */
export function obfMember(mappings, official, member) {
  if (!mappings) return member;
  let i = mappings.findIndex((l) => l.startsWith(`${official} -> `));
  if (i < 0) throw new Error(`class ${official} not in mappings`);
  for (i++; i < mappings.length && /^[ #]/.test(mappings[i]); i++) {
    const m = /^\s+(?:\d+:\d+:)?\S+ ([\w$<>]+)(?:\(.*\))? -> ([\w$<>]+)$/.exec(mappings[i]);
    if (m && m[1] === member) return m[2];
  }
  throw new Error(`${official}.${member} not in mappings`);
}

/** A JDK tool (javap, javac, java): JAVA_HOME, else next to the `java` on PATH, else PATH. */
export function jdkTool(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', exe))) return join(process.env.JAVA_HOME, 'bin', exe);
  // `java -XshowSettings:properties` prints java.home (to stderr)
  const props = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
  const home = /java\.home = (.+)/.exec(`${props.stdout ?? ''}${props.stderr ?? ''}`)?.[1]?.trim();
  if (home && existsSync(join(home, 'bin', exe))) return join(home, 'bin', exe);
  return exe;
}
