import { useEffect, useRef } from "react";
import { requestLinkUrl } from "../features/editor/editorCommands";
import { insertSourceLink, toggleSourceMark, type SourceEdit } from "../features/editor/sourceFormatting";
import { useAppUx } from "../features/ux/useAppUx";

export default function SourceEditor({ text, onChange, documentRevision, onCursor, cursor, scrollTop, readOnly }: {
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
