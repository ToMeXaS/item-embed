const DIRECTIONS = ['south', 'west', 'north', 'east'];

/** The line under a scene in the picker: "9×2×9, 81 blocks", and ", faces north" when the upload saved a facing. */
export function sceneNote(scene: { size: number[]; blocks: number; facing?: number }): string {
  const parts = [scene.size.join('×'), `${scene.blocks} block${scene.blocks === 1 ? '' : 's'}`];
  if (scene.facing !== undefined) parts.push(`faces ${DIRECTIONS[Math.round((((scene.facing % 360) + 360) % 360) / 90) % 4]}`);
  return parts.join(', ');
}

/** What the Scene dropdown shows: the pack's scenes and the selection (none once the selected scene is gone). */
export function sceneChoice(scenes: { name: string }[], current: string | null): { names: string[]; selected: string | null } {
  const names = scenes.map((s) => s.name);
  return { names, selected: current !== null && names.includes(current) ? current : null };
}
