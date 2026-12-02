import { useEffect, useRef } from "react";

export default function SourceEditor({ text, onChange, documentRevision, onCursor, cursor, scrollTop, readOnly }: {
  text: string; onChange: (text: string) => void; documentRevision: number; onCursor: (offset: number, scrollTop?: number) => void; cursor: number; scrollTop: number; readOnly: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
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
  return <textarea ref={ref} className="source-editor" aria-label="Markdown source" spellCheck={false} wrap="off"
    value={text} readOnly={readOnly} onChange={event => onChange(event.target.value)} onSelect={report} onKeyUp={report} onClick={report} onScroll={report} />;
}
