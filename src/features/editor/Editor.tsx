/**
 * Editor component.
 *
 * Renders the Tiptap `EditorContent` area.  The `editor` instance itself is
 * created in App so it can be shared with the Toolbar without prop-drilling
 * through extra wrapper components.
 */
import type { SourceSearchSelection } from "./fileSearchNavigation";
import SourceEditor from "../../components/SourceEditor";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { FilePlus, FolderOpen, Sparkles } from "lucide-react";
import { EditorContent, type Editor } from "@tiptap/react";
import { basename } from "../../lib/utils";
import OutlineSidebar from "../../components/OutlineSidebar";
import { useLinkHover, useVisualLinkEvents } from "./linkInteraction";
import {
  areOutlineHeadingsEqual,
  extractOutlineFromDoc,
  getActiveHeadingId,
  navigateToHeading,
  type OutlineHeading,
} from "./outline";

interface EditorProps {
  sourceSelection?: SourceSearchSelection | null;
  sourceMode: boolean;
  sourceText: string;
  sourceDocumentRevision: number;
  onSourceChange: (text: string) => void;
  onSourceCursor: (offset: number) => void;
  sourceCursor: number;
  sourceScrollTop: number;
  sourceReadOnly: boolean;
  editor: Editor | null;
  zoom: number;
  viewportRef: RefObject<HTMLDivElement>;
  showEmptyState: boolean;
  recentFiles: string[];
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent: (path: string) => void;
  isOutlineVisible: boolean;
  outlineSidebarWidth: number;
  onOutlineWidthChange: (width: number) => void;
  documentKey: string;
  onFollowLink: (href: string) => void;
}

export default function EditorArea({
  sourceSelection, sourceMode, sourceText, sourceDocumentRevision, onSourceChange, onSourceCursor, sourceCursor, sourceScrollTop, sourceReadOnly,
  editor,
  zoom,
  viewportRef,
  showEmptyState,
  recentFiles,
  onNew,
  onOpen,
  onOpenRecent,
  isOutlineVisible,
  outlineSidebarWidth,
  onOutlineWidthChange,
  documentKey,
  onFollowLink,
}: EditorProps) {
  const links = useLinkHover(`${documentKey}:${sourceMode}:${sourceDocumentRevision}`);
  useVisualLinkEvents(editor, !sourceMode && !showEmptyState, links.hover, onFollowLink);
  const [outlineHeadings, setOutlineHeadings] = useState<OutlineHeading[]>([]);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const outlineRef = useRef<OutlineHeading[]>([]);

  const updateOutline = useCallback(() => {
    if (!editor) {
      outlineRef.current = [];
      setOutlineHeadings([]);
      setActiveHeadingId(null);
      return;
    }

    const nextOutline = extractOutlineFromDoc(editor.state.doc);
    outlineRef.current = nextOutline;

    setOutlineHeadings((previous) =>
      areOutlineHeadingsEqual(previous, nextOutline) ? previous : nextOutline
    );
    setActiveHeadingId(getActiveHeadingId(nextOutline, editor.state.selection.from));
  }, [editor]);

  const updateActiveHeading = useCallback(() => {
    if (!editor) {
      setActiveHeadingId(null);
      return;
    }

    setActiveHeadingId(
      getActiveHeadingId(outlineRef.current, editor.state.selection.from)
    );
  }, [editor]);

  useEffect(() => {
    if (!editor) {
      updateOutline();
      return;
    }

    updateOutline();

    editor.on("update", updateOutline);
    editor.on("selectionUpdate", updateActiveHeading);

    return () => {
      editor.off("update", updateOutline);
      editor.off("selectionUpdate", updateActiveHeading);
    };
  }, [editor, updateActiveHeading, updateOutline, documentKey]);

  const handleSelectHeading = useCallback(
    (heading: OutlineHeading) => {
      if (!editor) return;
      navigateToHeading(editor, heading.pos);
      setActiveHeadingId(heading.id);
    },
    [editor]
  );

  if (showEmptyState) {
    return (
      <div ref={viewportRef} className="editor-wrapper empty-state-shell">
        <div className="empty-state-panel">
          <div className="empty-state-title-row">
            <Sparkles size={16} strokeWidth={1.8} aria-hidden />
            <h1>mdedit</h1>
          </div>
          <p>Start a new document or open an existing Markdown file.</p>
          <div className="empty-state-actions">
            <button className="empty-state-primary" onClick={onNew}>
              <FilePlus size={16} strokeWidth={1.9} aria-hidden />
              New
            </button>
            <button className="empty-state-primary" onClick={onOpen}>
              <FolderOpen size={16} strokeWidth={1.9} aria-hidden />
              Open
            </button>
          </div>
          {recentFiles.length > 0 ? (
            <ul className="empty-state-recent-list" aria-label="Recent files">
              {recentFiles.slice(0, 5).map((path) => (
                <li key={path}>
                  <button
                    className="empty-state-recent-item"
                    onClick={() => onOpenRecent(path)}
                    title={path}
                  >
                    {basename(path)}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className={`editor-main${links.modifier ? " editor-link-modifier" : ""}`}>
      {links.tooltip}
      {isOutlineVisible && !sourceMode ? (
        <OutlineSidebar
          headings={outlineHeadings}
          activeHeadingId={activeHeadingId}
          onSelectHeading={handleSelectHeading}
          width={outlineSidebarWidth}
          onWidthChange={onOutlineWidthChange}
        />
      ) : null}
      <div ref={viewportRef} className="editor-wrapper">
        <div className="editor-zoom" style={{ zoom: zoom / 100 }}>
          {sourceMode && <SourceEditor searchSelection={sourceSelection} text={sourceText} onChange={onSourceChange} documentRevision={sourceDocumentRevision} onCursor={onSourceCursor} cursor={sourceCursor} scrollTop={sourceScrollTop} readOnly={sourceReadOnly} onLinkHover={links.hover} onFollowLink={onFollowLink} linkModifier={links.modifier && !!links.hovered} />}
          <div hidden={sourceMode}><EditorContent editor={editor} className="editor-content" /></div>
        </div>
      </div>
    </div>
  );
}
