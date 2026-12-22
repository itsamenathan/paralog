// Everything that opens over the journal and closes with Escape: dialogs, sheets,
// the lightbox, menus, and focus mode. Only the one opened last hears Escape, and
// not when something inside it, such as Vim or a suggestion menu, already used it.
type Overlay = { close: () => void };
type KeyTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;

export function createOverlayStack(target: () => KeyTarget) {
  const open: Overlay[] = [];

  function onKeyDown(event: Event) {
    if ((event as KeyboardEvent).key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    open.at(-1)?.close();
  }

  // Puts an overlay on top until the returned function is called.
  return function push(close: () => void) {
    const overlay = { close };
    if (open.push(overlay) === 1) target().addEventListener("keydown", onKeyDown);
    return () => {
      const index = open.indexOf(overlay);
      if (index < 0) return;
      open.splice(index, 1);
      if (open.length === 0) target().removeEventListener("keydown", onKeyDown);
    };
  };
}
