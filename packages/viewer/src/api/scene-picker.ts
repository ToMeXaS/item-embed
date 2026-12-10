/** What the Scene dropdown shows: the pack's scenes and the selection (none once the selected scene is gone). */
export function sceneChoice(scenes: { name: string }[], current: string | null): { names: string[]; selected: string | null } {
  const names = scenes.map((s) => s.name);
  return { names, selected: current !== null && names.includes(current) ? current : null };
}
