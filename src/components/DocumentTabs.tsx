import { X } from "lucide-react";

export interface DocumentTabItem {
  id: string;
  path: string | null;
  name: string;
  dirty: boolean;
  active: boolean;
}

export default function DocumentTabs({ tabs, onActivate, onClose }: {
  tabs: DocumentTabItem[];
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}) {
  if (!tabs.length) return null;
  return <div className="document-tabs" role="tablist" aria-label="Open documents">
    {tabs.map(tab => <div key={tab.id} className={`document-tab${tab.active ? " active" : ""}`} role="presentation">
      <button type="button" role="tab" aria-selected={tab.active} title={tab.path ?? tab.name}
        onClick={() => onActivate(tab.id)} onKeyDown={event => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const next = tabs[(tabs.findIndex(item => item.id === tab.id) + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
            onActivate(next.id);
            document.querySelector<HTMLButtonElement>(`[data-document-tab="${CSS.escape(next.id)}"]`)?.focus();
          }
        }} data-document-tab={tab.id}>
        <span className="document-tab-name">{tab.name}</span>
        {tab.dirty ? <span className="document-tab-dirty" aria-label="Unsaved changes">●</span> : null}
      </button>
      <button type="button" className="document-tab-close" aria-label={`Close ${tab.name}`} title={`Close ${tab.name}`}
        onClick={() => onClose(tab.id)}><X size={14} aria-hidden /></button>
    </div>)}
  </div>;
}
