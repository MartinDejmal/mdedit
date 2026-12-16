import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

interface ToolbarMenuProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
  onOpen?: () => void;
  onSelect: (value: string) => void;
  focusAfterSelect?: boolean;
}

/** An anchored radio menu shared by the toolbar and its overflow panel. */
export default function ToolbarMenu({ label, value, options, children, disabled, className = "", onOpen, onSelect, focusAfterSelect = true }: ToolbarMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0, maxHeight: 300 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const show = () => { if (!disabled) { onOpen?.(); setOpen(true); } };
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!anchor || !menu) return;
      const maxHeight = Math.max(50, window.innerHeight - anchor.bottom - 12);
      setPosition({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - menu.offsetWidth - 8)), top: anchor.bottom + 4, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  return <>
    <button ref={triggerRef} type="button" className={`icon-button toolbar-menu-trigger ${className}`} title={label} aria-label={label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled} data-zoom={label === "Editor zoom" ? value : undefined}
      onClick={() => open ? close() : show()}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); show(); }
      }}>
      {children}<ChevronDown size={12} aria-hidden="true" />
    </button>
    {/* A portal prevents clipping by the toolbar row or scrollable overflow panel. */}
    {open && createPortal(<div ref={menuRef} id={id} role="menu" aria-label={label} className="toolbar-popup-menu" data-toolbar-popup="true"
      style={position} onKeyDown={event => {
        const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault(); event.stopPropagation();
          const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        } else if (event.key === "Escape") {
          event.preventDefault(); event.stopPropagation(); close(true);
        } else if (event.key === "Tab") { close(true); }
      }}>
      {options.map(option => <button key={option.value} type="button" tabIndex={-1} role="menuitemradio" aria-checked={option.value === value} onClick={() => {
        close(focusAfterSelect);
        onSelect(option.value);
        // Let overflow close only after a choice, not when opening this menu.
        triggerRef.current?.dispatchEvent(new CustomEvent("toolbar-action", { bubbles: true }));
      }}><span className="toolbar-menu-check" aria-hidden="true">{option.value === value && <Check size={14} />}</span>{option.label}</button>)}
    </div>, document.body)}
  </>;
}
