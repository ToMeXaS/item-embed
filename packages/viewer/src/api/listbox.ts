import { listMove } from './pack-picker';

export interface Listbox {
  setOpen(open: boolean, focusButton?: boolean): void;
}

/**
 * A button that opens a list of options (the pack and scene pickers): the list's options are `[role=option]` with
 * their value in `data-<key>`. Opening focuses the current option; arrows, Home and End move, Enter or Space chooses,
 * Escape closes (focus back on the button), Tab and a press outside the picker close.
 */
export function attachListbox(o: {
  picker: HTMLElement;
  button: HTMLElement;
  list: HTMLElement;
  key: string;
  current: () => string;
  choose: (value: string) => void;
}): Listbox {
  const options = () => Array.from(o.list.querySelectorAll<HTMLElement>('[role="option"]'));
  const setOpen = (open: boolean, focusButton = false) => {
    o.list.hidden = !open;
    o.button.setAttribute('aria-expanded', String(open));
    if (open) (options().find((el) => el.dataset[o.key] === o.current()) ?? options()[0])?.focus();
    else if (focusButton) o.button.focus();
  };
  const choose = (el: HTMLElement) => {
    setOpen(false, true);
    o.choose(el.dataset[o.key] ?? '');
  };
  o.button.addEventListener('click', () => setOpen(o.list.hidden));
  o.list.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    if (el) choose(el);
  });
  o.list.addEventListener('keydown', (e) => {
    const all = options();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = listMove(Math.max(0, at), e.key, all.length);
    if (to !== null) {
      e.preventDefault();
      all[to].focus();
    } else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) {
      e.preventDefault();
      choose(all[at]);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false, e.key === 'Escape');
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!o.list.hidden && !o.picker.contains(e.target as Node)) setOpen(false);
  });
  return { setOpen };
}
