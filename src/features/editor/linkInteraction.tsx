import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import "./linkInteraction.css";

export interface HoveredLink { href: string; rect: DOMRect }
export const isMacLinkModifier = () => /Mac|iPhone|iPad/.test(navigator.platform);
export const hasLinkModifier = (event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }) =>
  (isMacLinkModifier() ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey;

export function useLinkHover(resetKey: string) {
  const [hovered, setHovered] = useState<HoveredLink | null>(null);
  const [visible, setVisible] = useState(false);
  const [modifier, setModifier] = useState(false);
  const current = useRef<HoveredLink | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const hover = useCallback((link: HoveredLink | null) => {
    if (current.current?.href === link?.href && current.current?.rect.top === link?.rect.top && current.current?.rect.left === link?.rect.left) return;
    clearTimeout(timer.current);
    current.current = link;
    setHovered(link);
    setVisible(false);
    if (link) timer.current = setTimeout(() => setVisible(true), 400);
  }, []);
  useEffect(() => {
    clearTimeout(timer.current);
    current.current = null;
    setHovered(null);
    setVisible(false);
    return () => { clearTimeout(timer.current); };
  }, [resetKey, hover]);
  useEffect(() => {
    const key = (event: KeyboardEvent | MouseEvent) => setModifier(hasLinkModifier(event));
    const clear = () => { setModifier(false); hover(null); };
    const scroll = () => hover(null);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("mousemove", key);
    window.addEventListener("blur", clear);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("keydown", key); window.removeEventListener("keyup", key);
      window.removeEventListener("mousemove", key); window.removeEventListener("blur", clear);
      window.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", clear);
    };
  }, [hover]);
  return { hover, modifier, hovered, tooltip: visible && hovered ? <LinkTooltip link={hovered} /> : null };
}

function LinkTooltip({ link }: { link: HoveredLink }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: window.innerHeight - 16 });
  useLayoutEffect(() => {
    const box = ref.current!.getBoundingClientRect();
    const left = Math.max(8, Math.min(link.rect.left, window.innerWidth - box.width - 8));
    const below = link.rect.bottom + 8;
    const belowSpace = Math.max(0, window.innerHeight - below - 8);
    const aboveSpace = Math.max(0, link.rect.top - 16);
    const useBelow = box.height <= belowSpace || belowSpace >= aboveSpace;
    const maxHeight = useBelow ? belowSpace : aboveSpace;
    const top = useBelow ? below : Math.max(8, link.rect.top - Math.min(box.height, maxHeight) - 8);
    setPosition({ left, top, maxHeight });
  }, [link]);
  return createPortal(<div ref={ref} role="tooltip" className="editor-link-tooltip" style={position}>
    <span>{link.href}</span><small>{isMacLinkModifier() ? "⌘ + click to open link" : "Ctrl + click to open link"}</small>
  </div>, document.body);
}

export function useVisualLinkEvents(editor: Editor | null, enabled: boolean, hover: (link: HoveredLink | null) => void, follow: (href: string) => void) {
  useEffect(() => {
    if (!editor || !enabled) return;
    const key = new PluginKey("editorLinkInteraction");
    const anchor = (event: Event) => event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    editor.registerPlugin(new Plugin({ key, props: { handleDOMEvents: {
      mousemove: (_view, event) => { const a = anchor(event); hover(a ? { href: a.getAttribute("href")!, rect: a.getBoundingClientRect() } : null); return false; },
      mouseleave: () => { hover(null); return false; },
      mousedown: (_view, event) => { if (anchor(event) && event.button === 0 && hasLinkModifier(event)) { event.preventDefault(); return true; } return false; },
      click: (_view, event) => {
        const a = anchor(event);
        if (!a) return false;
        event.preventDefault();
        if (event.button === 0 && hasLinkModifier(event)) { hover(null); follow(a.getAttribute("href")!); return true; }
        return false;
      },
      auxclick: (_view, event) => { if (anchor(event)) { event.preventDefault(); return true; } return false; },
    } } }));
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(key); };
  }, [editor, enabled, hover, follow]);
}
