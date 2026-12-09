// Regenerates packages/core/src/entity-models.json: the exact geometry of the entity models Minecraft's special
// item renderers draw (chests, shulker boxes, banners, heads, shield, trident, conduit, decorated pot,
// copper golem statue). Minecraft builds these in code, so this runs the game's own layer functions once (Java,
// with the client jar and its libraries) and saves the parts, cubes and poses they produce.
//
// Needs a JDK (javac + java): set JAVA_HOME, or have them on PATH. Usage: pnpm entity-models
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchClient, jdkTool, obfClass, obfMember, ROOT } from './mc-client.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../minecraft-version.json', import.meta.url), 'utf8')).minecraft;
const OUT = join(ROOT, 'packages', 'core', 'src', 'entity-models.json');

const P = 'net.minecraft.client.model';
const R = 'net.minecraft.client.renderer.blockentity';
/** name → [official class, factory method, extra args (standing flag / texture size for mesh-only factories)]. */
const MODELS = {
  shulker_box: [`${P}.monster.shulker.ShulkerModel`, 'createBoxLayer'],
  chest: [`${P}.object.chest.ChestModel`, 'createSingleBodyLayer'],
  trident: [`${P}.object.projectile.TridentModel`, 'createLayer'],
  conduit_shell: [`${R}.ConduitRenderer`, 'createShellLayer'],
  skull_mob: [`${P}.object.skull.SkullModel`, 'createMobHeadLayer'],
  skull_humanoid: [`${P}.object.skull.SkullModel`, 'createHumanoidHeadLayer'],
  dragon_head: [`${P}.object.skull.DragonHeadModel`, 'createHeadLayer'],
  piglin_head: [`${P}.object.skull.PiglinHeadModel`, 'createHeadModel', '64 64'],
  shield: [`${P}.object.equipment.ShieldModel`, 'createLayer'],
  banner_standing: [`${P}.object.banner.BannerModel`, 'createBodyLayer', 'true'],
  banner_flag_standing: [`${P}.object.banner.BannerFlagModel`, 'createFlagLayer', 'true'],
  decorated_pot_base: [`${R}.DecoratedPotRenderer`, 'createBaseLayer'],
  decorated_pot_sides: [`${R}.DecoratedPotRenderer`, 'createSidesLayer'],
  copper_golem: [`${P}.animal.golem.CopperGolemModel`, 'createBodyLayer'],
  copper_golem_running: [`${P}.animal.golem.CopperGolemModel`, 'createRunningPoseBodyLayer'],
  copper_golem_sitting: [`${P}.animal.golem.CopperGolemModel`, 'createSittingPoseBodyLayer'],
  copper_golem_star: [`${P}.animal.golem.CopperGolemModel`, 'createStarPoseBodyLayer'],
  boat: [`${P}.object.boat.BoatModel`, 'createBoatModel'],
  chest_boat: [`${P}.object.boat.BoatModel`, 'createChestBoatModel'],
  raft: [`${P}.object.boat.RaftModel`, 'createRaftModel'],
  chest_raft: [`${P}.object.boat.RaftModel`, 'createChestRaftModel'],
  minecart: [`${P}.object.cart.MinecartModel`, 'createBodyLayer'],
  armor_stand: [`${P}.object.armorstand.ArmorStandModel`, 'createBodyLayer'],
  end_crystal: [`${P}.object.crystal.EndCrystalModel`, 'createBodyLayer'],
};

/** Data the dumper reads, by official class and member name. */
const FIELDS = {
  LayerDefinition: ['material'],
  MaterialDefinition: ['xTexSize', 'yTexSize'],
  ModelPart: ['x', 'y', 'z', 'xRot', 'yRot', 'zRot', 'xScale', 'yScale', 'zScale', 'cubes', 'children'],
  'ModelPart$Cube': ['polygons'],
  'ModelPart$Polygon': ['vertices', 'normal'],
  'ModelPart$Vertex': ['x', 'y', 'z', 'u', 'v'],
};
const METHODS = { LayerDefinition: ['create', 'bakeRoot'] };
const TYPE = {
  LayerDefinition: 'net.minecraft.client.model.geom.builders.LayerDefinition',
  MeshDefinition: 'net.minecraft.client.model.geom.builders.MeshDefinition',
  MaterialDefinition: 'net.minecraft.client.model.geom.builders.MaterialDefinition',
  ModelPart: 'net.minecraft.client.model.geom.ModelPart',
  'ModelPart$Cube': 'net.minecraft.client.model.geom.ModelPart$Cube',
  'ModelPart$Polygon': 'net.minecraft.client.model.geom.ModelPart$Polygon',
  'ModelPart$Vertex': 'net.minecraft.client.model.geom.ModelPart$Vertex',
};

async function main() {
  const { dir, jar, libs, mappings } = await fetchClient(VERSION, { libraries: true });
  const config = [
    `type.LayerDefinition=${obfClass(mappings, TYPE.LayerDefinition)}`,
    `type.MeshDefinition=${obfClass(mappings, TYPE.MeshDefinition)}`,
    ...Object.entries(METHODS).flatMap(([type, methods]) => methods.map((m) => `method.${type}.${m}=${obfMember(mappings, TYPE[type], m)}`)),
    ...Object.entries(FIELDS).flatMap(([type, fields]) => fields.map((f) => `field.${type}.${f}=${obfMember(mappings, TYPE[type], f)}`)),
    ...Object.entries(MODELS).map(([name, [cls, method, extra]]) => `model.${name}=${obfClass(mappings, cls)} ${obfMember(mappings, cls, method)}${extra ? ` ${extra}` : ''}`),
  ];
  const work = join(dir, 'entity-models');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'config.txt'), `${config.join('\n')}\n`);

  // compiled into its own package: the client jar is signed, and its classes share the default package
  execFileSync(jdkTool('javac'), ['-d', join(work, 'classes'), join(ROOT, 'scripts', 'entity-models', 'Dump.java')], { stdio: 'inherit' });
  const sep = process.platform === 'win32' ? ';' : ':';
  const classpath = [join(work, 'classes'), jar, ...libs].join(sep);
  // run inside the cache: Minecraft's logging writes logs/ to the working directory
  const json = execFileSync(jdkTool('java'), ['-cp', classpath, 'mcrdump.Dump', join(work, 'config.txt')], { encoding: 'utf8', maxBuffer: 1 << 26, cwd: work });
  const models = JSON.parse(json);
  writeFileSync(OUT, `${JSON.stringify({ version: VERSION, models }, null, 1)}\n`);
  console.log(`wrote ${Object.keys(models).length} models to ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
