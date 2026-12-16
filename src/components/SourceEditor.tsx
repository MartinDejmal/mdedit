import { useEffect, useRef } from "react";
import { requestLinkUrl } from "../features/editor/editorCommands";
import { insertSourceLink, toggleSourceMark, type SourceEdit } from "../features/editor/sourceFormatting";
import type { SourceSearchSelection } from "../features/editor/fileSearchNavigation";
import { useAppUx } from "../features/ux/useAppUx";

export default function SourceEditor({ text, onChange, documentRevision, onCursor, cursor, scrollTop, readOnly, searchSelection }: {
  searchSelection?: SourceSearchSelection | null;
  text: string; onChange: (text: string) => void; documentRevision: number; onCursor: (offset: number, scrollTop?: number) => void; cursor: number; scrollTop: number; readOnly: boolean;
}) {
  const { requestInput } = useAppUx();
  const ref = useRef<HTMLTextAreaElement>(null);
  const revisionRef = useRef(documentRevision);
  revisionRef.current = documentRevision;
  const linkPending = useRef(false);
  const report = () => {
    const node = ref.current;
    if (node) onCursor(node.selectionDirection === "backward" ? node.selectionStart : node.selectionEnd, node.scrollTop);
  };
  useEffect(() => {
    const node = ref.current!;
    node.setSelectionRange(cursor, cursor);
    node.scrollTop = scrollTop;
    if (!document.querySelector("dialog[open]")) node.focus({ preventScroll: true });
  }, [documentRevision]);
  useEffect(() => {
    const node = ref.current;
    if (!node || !searchSelection || node.value !== searchSelection.text || readOnly) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(searchSelection.from, searchSelection.to);
    // wrap=off makes the source line number a reliable scrolling coordinate.
    const line = node.value.slice(0, searchSelection.from).split("\n").length - 1;
    const style = getComputedStyle(node);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
    node.scrollTop = Math.max(0, line * lineHeight - node.clientHeight / 2);
    const column = searchSelection.from - node.value.lastIndexOf("\n", searchSelection.from - 1) - 1;
    node.scrollLeft = Math.max(0, column * parseFloat(style.fontSize) * 0.6 - node.clientWidth / 2);
    report();
  }, [searchSelection, documentRevision, readOnly]);
  useEffect(() => { report(); }, [text]);
  const format = async (key: string) => {
    const node = ref.current;
    if (!node || readOnly || linkPending.current) return;
    const original = node.value;
    const start = node.selectionStart;
    const end = node.selectionEnd;
    const direction = node.selectionDirection;
    const top = node.scrollTop;
    const left = node.scrollLeft;
    const revision = documentRevision;
    let edit: SourceEdit | null;
    if (key === "k") {
      linkPending.current = true;
      let url: string | null;
      try {
        url = await requestLinkUrl(requestInput);
      } finally {
        linkPending.current = false;
      }
      // A pending dialog must never apply a captured edit to another document
      // or overwrite a change that happened while the dialog was open.
      if (ref.current !== node || revisionRef.current !== revision || node.value !== original || node.readOnly) return;
      edit = url === null ? null : insertSourceLink(original, start, end, url);
    } else {
      edit = toggleSourceMark(original, start, end, key === "b" ? 2 : 1);
    }
    if (edit) {
      node.value = edit.text;
      onChange(edit.text);
    }
    node.focus({ preventScroll: true });
    node.setSelectionRange(edit?.start ?? start, edit?.end ?? end, direction);
    node.scrollTop = top;
    node.scrollLeft = left;
    report();
  };
  return <textarea ref={ref} className="source-editor" aria-label="Markdown source" spellCheck={false} wrap="off"
    onKeyDown={event => {
      const key = event.key.toLowerCase();
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey || event.nativeEvent.isComposing || !["b", "i", "k"].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void format(key);
    }}
    value={text} readOnly={readOnly} onChange={event => onChange(event.target.value)} onSelect={report} onKeyUp={report} onClick={report} onScroll={report} />;
}
