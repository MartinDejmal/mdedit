import { useRef } from "react";
import { EDITOR_ZOOM_LEVELS } from "../features/editor/useEditorZoom";
/**
 * Toolbar component.
 */
import type { Editor } from "@tiptap/react";
import {
  Bold,
  Undo2,
  Redo2,
  CheckSquare,
  Code,
  FileCode,
  FileDown,
  FilePlus,
  FolderOpen,
  Heading,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  RefreshCw,
  Save,
  SaveAll,
  Table,
  Type,
  Unlink,
  PanelLeft,
  FolderTree,
} from "lucide-react";

import { SUPPORTED_CODE_BLOCK_LANGUAGES } from "../features/editor/codeBlockSyntax";
import { cycleHeading, insertDefaultTable, insertTaskList } from "../features/editor/editorCommands";
import IconButton from "./IconButton";
import OverflowToolbar from "./OverflowToolbar";
import ToolbarMenu from "./ToolbarMenu";

const ICON_SIZE = 18;

interface ToolbarProps {
  sourceMode: boolean;
  onToggleSource: () => void;
  canToggleSource: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onFind: () => void;
  editor: Editor | null;
  zoom: number;
  onZoomChange: (value: number) => void;
  onNew: () => void;
  onOpen: () => void;
  onReload: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onExportHtml: () => void;
  onExportPdf: () => void;
  onInsertLink: () => void;
  onRemoveLink: () => void;
  onInsertImage: () => void;
  canReload: boolean;
  highlightReload: boolean;
  activeCodeBlockLanguage: string | null;
  onToggleCodeBlock: () => void;
  onSetCodeBlockLanguage: (language: string) => void;
  isBrowserVisible: boolean;
  onToggleBrowser: () => void;
  isOutlineVisible: boolean;
  onToggleOutline: () => void;
  onShowSettings?: () => void;
}

export default function Toolbar({
  sourceMode, onToggleSource, canToggleSource, onUndo, onRedo, canUndo, canRedo,
  onFind,
  editor,
  zoom,
  onZoomChange,
  onNew,
  onOpen,
  onReload,
  onSave,
  onSaveAs,
  onExportHtml,
  onExportPdf,
  onInsertLink,
  onRemoveLink,
  onInsertImage,
  canReload,
  highlightReload,
  activeCodeBlockLanguage,
  onToggleCodeBlock,
  onSetCodeBlockLanguage,
  isBrowserVisible,
  onToggleBrowser,
  isOutlineVisible,
  onToggleOutline,
  onShowSettings,
}: ToolbarProps) {
  const codeSelection = useRef<{ editor: Editor; doc: Editor["state"]["doc"]; selection: Editor["state"]["selection"] } | null>(null);
  const isCodeBlockActive = Boolean(activeCodeBlockLanguage);
  const languageLabel = activeCodeBlockLanguage ?? "plaintext";

  return (
    <OverflowToolbar>
      <div className="toolbar-group" aria-label="File actions">
        <IconButton
          onClick={onToggleBrowser}
          active={isBrowserVisible}
          title="Toggle file browser"
          icon={<FolderTree size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onNew}
          title="New document (Ctrl/Cmd+N)"
          icon={<FilePlus size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onOpen}
          title="Open Markdown file (Ctrl/Cmd+O)"
          icon={<FolderOpen size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onReload}
          disabled={!canReload}
          className={highlightReload ? "recommended" : ""}
          title={
            canReload
              ? "Reload current file from disk (Ctrl/Cmd+Alt+R)"
              : "Reload is available only for saved files"
          }
          icon={<RefreshCw size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onSave}
          title="Save file (Ctrl/Cmd+S)"
          icon={<Save size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onSaveAs}
          title="Save as... (Ctrl/Cmd+Shift+S)"
          icon={<SaveAll size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onExportHtml}
          title="Export as HTML"
          icon={<FileCode size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onExportPdf}
          title="Export as PDF"
          icon={<FileDown size={ICON_SIZE} strokeWidth={1.9} />}
        />
      </div>

      <div className="toolbar-divider" aria-hidden />

      <div className="toolbar-group" aria-label="History">
        <IconButton
          onClick={onUndo ?? (() => editor?.chain().focus().undo().run())}
          disabled={onUndo ? !canUndo : !editor || !editor.can().undo()}
          title="Undo (Ctrl/Cmd+Z)"
          icon={<Undo2 size={ICON_SIZE} strokeWidth={1.9} />}
        />
        <IconButton
          onClick={onRedo ?? (() => editor?.chain().focus().redo().run())}
          disabled={onRedo ? !canRedo : !editor || !editor.can().redo()}
          title="Redo (Ctrl/Cmd+Shift+Z)"
          icon={<Redo2 size={ICON_SIZE} strokeWidth={1.9} />}
        />
      </div>
      <div className="toolbar-divider" aria-hidden />

      <div className="toolbar-group" aria-label="Formatting">
        <IconButton
          onClick={() => editor?.chain().focus().toggleBold().run()}
          active={Boolean(editor?.isActive("bold"))}
          disabled={!editor}
          title="Bold (Ctrl+B)"
          icon={<Bold size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={() => editor?.chain().focus().toggleItalic().run()}
          active={Boolean(editor?.isActive("italic"))}
          disabled={!editor}
          title="Italic (Ctrl+I)"
          icon={<Italic size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={() => editor && cycleHeading(editor)}
          active={Boolean(editor?.isActive("heading"))}
          disabled={!editor}
          title={
            editor?.isActive("heading", { level: 1 })
              ? "Heading: H1 → H2"
              : editor?.isActive("heading", { level: 2 })
                ? "Heading: H2 → H3"
                : editor?.isActive("heading", { level: 3 })
                  ? "Heading: H3 → Normal"
                  : "Heading: Normal → H1"
          }
          icon={<Heading size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
          active={Boolean(editor?.isActive("bulletList"))}
          disabled={!editor}
          title="List"
          icon={<List size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          active={Boolean(editor?.isActive("orderedList"))}
          disabled={!editor}
          title="Ordered list"
          icon={<ListOrdered size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <div className="toolbar-code-split">
          <IconButton
            onClick={onToggleCodeBlock}
            active={Boolean(editor?.isActive("codeBlock"))}
            disabled={!editor}
            title="Code block"
            icon={<Code size={ICON_SIZE} strokeWidth={1.9} />}
          />
          <ToolbarMenu label="Code block language" value={languageLabel} disabled={!editor || !isCodeBlockActive}
            options={SUPPORTED_CODE_BLOCK_LANGUAGES.map(language => ({ value: language, label: language }))}
            focusAfterSelect={false}
            onOpen={() => { codeSelection.current = editor ? { editor, doc: editor.state.doc, selection: editor.state.selection } : null; }}
            onSelect={language => {
              const saved = codeSelection.current;
              if (!saved || saved.editor !== editor || editor?.isDestroyed || editor?.state.doc !== saved.doc) return;
              editor.commands.setTextSelection({ from: saved.selection.from, to: saved.selection.to });
              onSetCodeBlockLanguage(language);
            }} />
        </div>
      </div>

      <div className="toolbar-divider" aria-hidden />

      <div className="toolbar-group" aria-label="Insert">
        <IconButton
          onClick={onInsertLink}
          active={Boolean(editor?.isActive("link"))}
          disabled={!editor}
          title="Insert link (Ctrl/Cmd+K)"
          icon={<Link size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={onRemoveLink}
          disabled={!editor || !editor.isActive("link")}
          title="Remove link"
          icon={<Unlink size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={() => editor && insertTaskList(editor)}
          active={Boolean(editor?.isActive("taskList"))}
          disabled={!editor}
          title="Insert task list"
          icon={<CheckSquare size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={() => editor && insertDefaultTable(editor)}
          active={Boolean(editor?.isActive("table"))}
          disabled={!editor}
          title="Insert table"
          icon={<Table size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <IconButton
          onClick={onInsertImage}
          disabled={!editor}
          title="Insert image from URL"
          icon={<Image size={ICON_SIZE} strokeWidth={1.9} />}
        />
      </div>

      <div className="toolbar-divider" aria-hidden />

      <div className="toolbar-group" aria-label="View">
        <IconButton onClick={onToggleSource} active={sourceMode} pressed={sourceMode} disabled={!canToggleSource} title="Toggle Markdown source" icon={<FileCode size={ICON_SIZE} />} />
        <IconButton onClick={onFind} title="Find (Ctrl/Cmd+F)" icon={<span aria-hidden>⌕</span>} />
        <IconButton
          onClick={onToggleOutline}
          active={isOutlineVisible}
          title="Toggle outline"
          icon={<PanelLeft size={ICON_SIZE} strokeWidth={1.9} />}
        />
        {onShowSettings && <IconButton
          onClick={onShowSettings}
          title="Settings"
          icon={<Type size={ICON_SIZE} strokeWidth={1.9} />}
        />}
      </div>
      <div className="toolbar-divider" aria-hidden />
      <div className="toolbar-group" aria-label="Editor zoom">
        <ToolbarMenu label="Editor zoom" value={String(zoom)} className="zoom-control"
          options={EDITOR_ZOOM_LEVELS.map(level => ({ value: String(level), label: `${level} %` }))}
          onSelect={value => onZoomChange(Number(value))}>
          <span>{zoom} %</span>
        </ToolbarMenu>
      </div>
    </OverflowToolbar>
  );
}
