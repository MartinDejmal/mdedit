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
import { basename } from "../lib/utils";
import IconButton from "./IconButton";
import OverflowToolbar from "./OverflowToolbar";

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
  onOpenRecent: (path: string) => void;
  recentFiles: string[];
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
  onOpenRecent,
  recentFiles,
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
        <select
          className="toolbar-recent-select"
          value=""
          onChange={(event) => {
            const path = event.target.value;
            if (!path) return;
            onOpenRecent(path);
            event.currentTarget.value = "";
          }}
          title="Recent files"
        >
          <option value="">Recent Files…</option>
          {recentFiles.map((path) => (
            <option key={path} value={path}>
              {basename(path)}
            </option>
          ))}
        </select>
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

        <IconButton
          onClick={onToggleCodeBlock}
          active={Boolean(editor?.isActive("codeBlock"))}
          disabled={!editor}
          title="Code block"
          icon={<Code size={ICON_SIZE} strokeWidth={1.9} />}
        />

        <label className={`code-language-control ${isCodeBlockActive ? "active" : ""}`}>
          <span>Code:</span>
          <select
            value={languageLabel}
            onChange={(event) => onSetCodeBlockLanguage(event.target.value)}
            disabled={!editor || !isCodeBlockActive}
            title={
              isCodeBlockActive
                ? "Set active code block language"
                : "Place caret inside a code block to change language"
            }
          >
            {SUPPORTED_CODE_BLOCK_LANGUAGES.map((language) => (
              <option key={language} value={language}>
                {language}
              </option>
            ))}
          </select>
        </label>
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
        <label className="zoom-control">
          <span>Zoom:</span>
          <select aria-label="Editor zoom" title="Editor zoom (Ctrl + mouse wheel)" value={zoom} onChange={event => onZoomChange(Number(event.target.value))}>
            {EDITOR_ZOOM_LEVELS.map(level => <option key={level} value={level}>{level}%</option>)}
          </select>
        </label>
      </div>
    </OverflowToolbar>
  );
}
