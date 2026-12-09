import { statSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname } from 'node:path';

/**
 * Calls `onChange` once a pack file (zip) or folder has stopped changing for `debounceMs`, so a pack being
 * written (e.g. Nexo regenerating plugins/Nexo/pack/pack.zip) is read only when complete. A zip is watched through
 * its directory (editors and plugins often replace the file, which would end a watch on the file itself).
 * Returns a function that stops watching.
 */
export function watchPack(path: string, onChange: () => void, debounceMs = 1000): () => void {
  let timer: NodeJS.Timeout | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, debounceMs);
  };
  let watcher: FSWatcher;
  if (statSync(path).isDirectory()) {
    watcher = watch(path, { recursive: true }, changed);
  } else {
    const name = basename(path);
    watcher = watch(dirname(path), (_event, file) => {
      if (file === name) changed();
    });
  }
  watcher.on('error', () => {}); // a vanished directory just stops reloads; the last good pack stays live
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
