"use client";

import { useEffect, useRef } from "react";
import { createOverlayStack } from "@/lib/overlay-stack";

const pushOverlay = createOverlayStack(() => window);
let scrollLocks = 0;
let overflowBefore = "";

function lockScroll() {
  if (scrollLocks++ === 0) {
    overflowBefore = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  return () => { if (--scrollLocks === 0) document.body.style.overflow = overflowBefore; };
}

// Makes something on screen an overlay while `open`: Escape closes it, unless
// another was opened on top. `modal` also keeps the page behind from scrolling.
export function useOverlay(open: boolean, onClose: () => void, { modal = false }: { modal?: boolean } = {}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const pop = pushOverlay(() => close.current());
    const unlock = modal ? lockScroll() : undefined;
    return () => { pop(); unlock?.(); };
  }, [open, modal]);
}
