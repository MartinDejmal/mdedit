import { resolveFileSearchSource, resolveFileSearchVisual, type SourceSearchSelection } from "./fileSearchNavigation";
import { classifyLinkTarget, resolveSourceAnchor, resolveVisualAnchor } from "./linkNavigation";
import type { FileSearchMatch } from "../../services/tauriBridge";
import { useSourceBuffer } from "./useSourceBuffer";
import { parseMarkdownToEditorContent } from "../../services/markdownService";
import { openFind } from "../../components/FindBar";
import type { HelpView } from "../../components/HelpDialog";
import { EditorState } from "@tiptap/pm/state";
import { useBrowserFileOperations, type BrowserFileOperations } from "../documents/useBrowserFileOperations";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor, type Editor } from "@tiptap/react";
import { CheckMenuItem, Menu, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";

import { createEditorExtensions } from "./editorSchema";

import { parentDirectory, basename, remapPathBranch, isPathInBranch } from "../../lib/utils";
import { saveAppState, normalizePinnedFolders, pinnedFolderKey, type AppSettings } from "../../services/appStateService";
import * as bridge from "../../services/tauriBridge";
import { useAppUx } from "../ux/useAppUx";
import { useDocumentStore } from "../../stores/documentStore";
import {
  getInitialPersistedState,
  runNewAction,
  runOpenAction,
  runOpenBrowserAction,
  runOpenRecentAction,
  runReloadAction,
  runSaveAction,
  runSaveAsAction,
  runExportHtmlAction,
  runExportPdfAction,
  runStartupReopenAction,
  runOpenFromArgAction,
  createDiscardChangesConfirmOptions,
  type FileActionContext,
} from "../documents/fileActionService";
import { beginDocumentSession, createNewUntitledDocument, reconcileCanonicalFromEditorHtml, registerEditorProjection } from "../documents/documentService";
import {
  getActiveCodeBlockLanguage,
  insertImage,
  insertLink,
  removeLink,
  setCodeBlockLanguage,
  toggleCodeBlock,
} from "./editorCommands";
import { useDragDropHandler } from "./useDragDropHandler";
import type { ActiveDocument } from "../../types";
import type { DocumentTabItem } from "../../components/DocumentTabs";

type TabDocumentSnapshot = {
  activeDocument: ActiveDocument; currentCanonicalMarkdown: string; isDirty: boolean;
  currentFilePath: string | null; isUntitled: boolean; hasActiveDocument: boolean;
};
type TabSnapshot = { document: TabDocumentSnapshot; editorState: EditorState | null; source: ReturnType<ReturnType<typeof useSourceBuffer>["capture"]>; scrollTop: number; scrollLeft: number };
const normalizedPath = (path: string) => {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^(Win|Mac)/i.test(navigator.platform) ? normalized.toLocaleLowerCase() : normalized;
};
const tabName = (doc: TabDocumentSnapshot) => doc.currentFilePath ? basename(doc.currentFilePath) : "Untitled";

const APP_VERSION = __APP_VERSION__;
const APP_NAME = `mdedit v${APP_VERSION}`;
const RELOAD_ACCELERATOR = "CmdOrCtrl+Alt+R";

const UNTITLED_NAME = "Untitled";

function buildWindowTitle(params: {
  path: string | null;
  isDirty: boolean;
  isUntitled: boolean;
}): string {
  const { path, isDirty, isUntitled } = params;
  if (!path && !isUntitled) return APP_NAME;
  if (!path && isUntitled) {
    return `${isDirty ? "*" : ""}${UNTITLED_NAME} - ${APP_NAME}`;
  }
  const prefix = isDirty ? "*" : "";
  return `${prefix}${basename(path ?? "")} - ${APP_NAME}`;
}
export interface EditorController {
  sourceSelection: SourceSearchSelection | null;
  fileSearchNotice: { line: number; canShowMarkdown: boolean } | null;
  dismissFileSearchNotice: () => void;
  showFileSearchInMarkdown: () => Promise<void>;
  handleOpenSearchResult: (match: FileSearchMatch, shiftKey?: boolean) => Promise<void>;
  sourceMode: boolean;
  sourceText: string;
  sourceDocumentRevision: number;
  sourceCursor: number;
  sourceScrollTop: number;
  documentSwitching: boolean;
  reportSourceCursor: (offset: number) => void;
  sourceCanUndo: boolean;
  sourceCanRedo: boolean;
  changeSource: (text: string) => void;
  undoSource: () => void;
  redoSource: () => void;
  toggleSource: () => Promise<void>;
  switchingMode: boolean;
  activeDialog: HelpView | "settings";
  showSettings: () => void;
  appearanceSettings: AppSettings;
  applySettings: (fonts: AppSettings) => boolean;
  togglePinnedFolder: (path: string) => boolean;
  fileBrowserWidth: number;
  handleFileBrowserWidthChange: (width: number) => void;
  closeDialog: () => void;
  browserLocation: { path: string; version: number } | null;
  browserOperations: BrowserFileOperations;
  editor: Editor | null;
  recentFiles: string[];
  hasActiveDocument: boolean;
  isDragOver: boolean;
  handleOpen: () => Promise<void>;
  handleNew: () => Promise<void>;
  handleOpenRecent: (path: string) => Promise<void>;
  handleOpenBrowserFile: (path: string, shiftKey?: boolean) => Promise<string | null>;
  handleReload: () => Promise<void>;
  handleSave: () => Promise<void>;
  handleSaveAs: () => Promise<void>;
  handleExportHtml: () => Promise<void>;
  handleExportPdf: () => Promise<void>;
  handleInsertLink: () => Promise<void>;
  handleFollowLink: (href: string) => Promise<void>;
  handleRemoveLink: () => void;
  handleInsertImage: () => Promise<void>;
  activeCodeBlockLanguage: string | null;
  handleToggleCodeBlock: () => void;
  handleSetCodeBlockLanguage: (language: string) => void;
  selectedBrowserFolder: string | null;
  handleSelectBrowserFolder: (path: string) => void;
  folderRefresh: { path: string; version: number } | null;
  isBrowserVisible: boolean;
  handleToggleBrowser: () => void;
  isOutlineVisible: boolean;
  handleToggleOutline: () => void;
  outlineSidebarWidth: number;
  handleOutlineWidthChange: (width: number) => void;
  tabs: DocumentTabItem[];
  activateTab: (id: string) => void;
  closeTab: (id: string) => Promise<void>;
}

export function useEditorController(): EditorController {
  const source = useSourceBuffer();
  const modeTicket = useRef(0);
  const fileSearchRequest = useRef(0);
  const followingLink = useRef(false);
  const [sourceSelection, setSourceSelection] = useState<SourceSearchSelection | null>(null);
  const [fileSearchFallback, setFileSearchFallback] = useState<{ match: FileSearchMatch; tab: string; request: number; ticket: number; visual: boolean } | null>(null);
  const dismissFileSearchNotice = useCallback(() => setFileSearchFallback(null), []);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [documentSwitching, setDocumentSwitching] = useState(false);
  const [activeDialog, setActiveDialog] = useState<HelpView | "settings">(null);
  const showSettings = useCallback(() => {
    if (!document.querySelector("dialog[open]")) setActiveDialog("settings");
  }, []);
  const showHelp = useCallback(() => setActiveDialog("help"), []);
  const showAbout = useCallback(() => setActiveDialog("about"), []);
  const closeDialog = useCallback(() => setActiveDialog(null), []);
  const isApplyingRemoteContent = useRef(false);
  const browserSwitchInFlight = useRef(false);
  const closeConfirmInFlightRef = useRef(false);
  const startupReopenDoneRef = useRef(false);
  const [selectedBrowserFolder, setSelectedBrowserFolder] = useState<string | null>(null);
  const [folderRefresh, setFolderRefresh] = useState<{ path: string; version: number } | null>(null);
  const handleSelectBrowserFolder = useCallback((path: string) => setSelectedBrowserFolder(path), []);
  const [isBrowserVisible, setIsBrowserVisible] = useState(false);
  const [browserLocation, setBrowserLocation] = useState<{ path: string; version: number } | null>(null);
  const handleToggleBrowser = useCallback(() => {
    const path = useDocumentStore.getState().currentFilePath;
    if (!isBrowserVisible && path) {
      const folder = parentDirectory(path);
      setSelectedBrowserFolder(folder);
      setBrowserLocation(previous => ({ path: folder, version: (previous?.version ?? 0) + 1 }));
    }
    setIsBrowserVisible(!isBrowserVisible);
  }, [isBrowserVisible]);
  const [persistedState, setPersistedState] = useState(getInitialPersistedState);
  const applySettings = useCallback((fonts: AppSettings) => {
    const current = getInitialPersistedState();
    const next = { ...current, settings: { ...current.settings, ...fonts } };
    try {
      saveAppState(next);
    } catch {
      return false;
    }
    setPersistedState(next);
    closeDialog();
    return true;
  }, [closeDialog]);
  const togglePinnedFolder = useCallback((path: string) => {
    const current = getInitialPersistedState();
    const key = pinnedFolderKey(path);
    const pinned = current.settings.pinnedFolders.some(item => pinnedFolderKey(item) === key);
    const pinnedFolders = pinned
      ? current.settings.pinnedFolders.filter(item => pinnedFolderKey(item) !== key)
      : normalizePinnedFolders([...current.settings.pinnedFolders, path]);
    const next = { ...current, settings: { ...current.settings, pinnedFolders } };
    try { saveAppState(next); } catch { return false; }
    setPersistedState(next);
    return true;
  }, []);
  const [activeCodeBlockLanguage, setActiveCodeBlockLanguage] = useState<string | null>(null);
  const [tabs, setTabs] = useState<DocumentTabItem[]>([]);
  const tabsRef = useRef<DocumentTabItem[]>([]);
  const tabSnapshots = useRef(new Map<string, TabSnapshot>());
  const activeTabId = useRef<string | null>(null);
  const pendingTabOpen = useRef<"new" | "replace" | null>(null);
  const internalTabActivation = useRef(false);
  const actionContextRef = useRef<FileActionContext | null>(null);
  const { isDirty, currentFilePath, isUntitled, hasActiveDocument, currentCanonicalMarkdown } =
    useDocumentStore();
  const { confirm, notify, requestInput, requestSaveChanges } = useAppUx();

  const editor = useEditor({
    extensions: createEditorExtensions(),
    content: "",
    onUpdate: ({ editor: nextEditor }) => {
      if (isApplyingRemoteContent.current || source.modeRef.current || !useDocumentStore.getState().hasActiveDocument) return;

      void reconcileCanonicalFromEditorHtml(nextEditor.getHTML());
    },
  });

  const publishTabs = useCallback((next: DocumentTabItem[]) => { tabsRef.current = next; setTabs(next); }, []);
  const captureTab = useCallback((id: string) => {
    const state = useDocumentStore.getState();
    const doc: TabDocumentSnapshot = { activeDocument: state.activeDocument, currentCanonicalMarkdown: state.currentCanonicalMarkdown,
      isDirty: state.isDirty, currentFilePath: state.currentFilePath, isUntitled: state.isUntitled, hasActiveDocument: state.hasActiveDocument };
    const viewport = editor?.view.dom.closest<HTMLElement>(".editor-wrapper");
    tabSnapshots.current.set(id, { document: doc, editorState: editor?.state ?? null, source: source.capture(),
      scrollTop: viewport?.scrollTop ?? 0, scrollLeft: viewport?.scrollLeft ?? 0 });
    publishTabs(tabsRef.current.map(tab => tab.id === id ? { ...tab, path: doc.currentFilePath, name: tabName(doc), dirty: doc.isDirty } : tab));
  }, [editor, publishTabs, source.capture]);

  const activateTab = useCallback((id: string) => {
    if (browserSwitchInFlight.current && !internalTabActivation.current) return;
    const target = tabSnapshots.current.get(id);
    if (!target || id === activeTabId.current) return;
    if (activeTabId.current) captureTab(activeTabId.current);
    setFileSearchFallback(null);
    setSourceSelection(null);
    activeTabId.current = id;
    modeTicket.current++;
    beginDocumentSession();
    useDocumentStore.setState(target.document);
    source.restore(target.source);
    isApplyingRemoteContent.current = true;
    if (editor && target.editorState) editor.view.updateState(target.editorState);
    isApplyingRemoteContent.current = false;
    const viewport = editor?.view.dom.closest<HTMLElement>(".editor-wrapper");
    if (viewport) { viewport.scrollTop = target.scrollTop; viewport.scrollLeft = target.scrollLeft; }
    if (editor && !target.source.mode) editor.commands.focus();
    publishTabs(tabsRef.current.map(tab => ({ ...tab, active: tab.id === id })));
    setActiveCodeBlockLanguage(editor ? getActiveCodeBlockLanguage(editor) : null);
  }, [captureTab, editor, publishTabs, source.restore]);

  const registerReplacedDocument = useCallback(() => {
    const state = useDocumentStore.getState();
    const duplicate = state.currentFilePath && tabsRef.current.find(tab => tab.path && normalizedPath(tab.path) === normalizedPath(state.currentFilePath!));
    if (duplicate && pendingTabOpen.current === "new") {
      pendingTabOpen.current = null;
      const loaded = tabSnapshots.current.get(duplicate.id);
      if (loaded) {
        activeTabId.current = duplicate.id;
        modeTicket.current++;
        beginDocumentSession();
        useDocumentStore.setState(loaded.document);
        source.restore(loaded.source);
        if (editor && loaded.editorState) { isApplyingRemoteContent.current = true; editor.view.updateState(loaded.editorState); isApplyingRemoteContent.current = false; }
        const viewport = editor?.view.dom.closest<HTMLElement>(".editor-wrapper");
        if (viewport) { viewport.scrollTop = loaded.scrollTop; viewport.scrollLeft = loaded.scrollLeft; }
        if (editor && !loaded.source.mode) editor.commands.focus();
        publishTabs(tabsRef.current.map(tab => ({ ...tab, active: tab.id === duplicate.id })));
      }
      return;
    }
    let id = activeTabId.current;
    if (pendingTabOpen.current === "new" || !id) id = crypto.randomUUID();
    pendingTabOpen.current = null;
    if (!id) return;
    activeTabId.current = id;
    beginDocumentSession();
    const doc: TabDocumentSnapshot = { activeDocument: state.activeDocument, currentCanonicalMarkdown: state.currentCanonicalMarkdown,
      isDirty: state.isDirty, currentFilePath: state.currentFilePath, isUntitled: state.isUntitled, hasActiveDocument: state.hasActiveDocument };
    const viewport = editor?.view.dom.closest<HTMLElement>(".editor-wrapper");
    tabSnapshots.current.set(id, { document: doc, editorState: editor?.state ?? null, source: source.capture(),
      scrollTop: viewport?.scrollTop ?? 0, scrollLeft: viewport?.scrollLeft ?? 0 });
    publishTabs([...tabsRef.current.filter(tab => tab.id !== id).map(tab => ({ ...tab, active: false })),
      { id, path: doc.currentFilePath, name: tabName(doc), dirty: doc.isDirty, active: true }]);
  }, [captureTab, editor, publishTabs, source.capture, source.restore]);

  const setEditorHtml = useCallback(
    (html: string) => {
      if (!editor) return;
      modeTicket.current++;
      setSourceSelection(null);
      setFileSearchFallback(null);
      isApplyingRemoteContent.current = true;
      editor.commands.setContent(html, true);
      // Undo must start with user edits in this document, not loading a file or
      // editing a previously opened document. Reinitialize plugin state/history.
      editor.view.updateState(EditorState.create({
        schema: editor.schema, doc: editor.state.doc,
        selection: editor.state.selection, plugins: editor.state.plugins,
      }));
      isApplyingRemoteContent.current = false;
      if (source.modeRef.current) {
        const state = useDocumentStore.getState();
        source.reset(state.isDirty ? state.currentCanonicalMarkdown : state.activeDocument.rawLoadedContent);
      } else editor.commands.focus("start");
      if (pendingTabOpen.current || !activeTabId.current) registerReplacedDocument();
    },
    [editor, source.modeRef, source.reset, registerReplacedDocument]
  );

  useEffect(() => {
    editor?.setEditable(!documentSwitching);
    if (!documentSwitching && editor && !source.modeRef.current && activeTabId.current && !document.querySelector("dialog[open]")) editor.commands.focus();
  }, [editor, documentSwitching, source.modeRef]);

  const toggleSource = useCallback(async () => {
    if (!editor || !useDocumentStore.getState().hasActiveDocument || switchingMode || browserSwitchInFlight.current || document.querySelector("dialog[open]")) return;
    browserSwitchInFlight.current = true;
    setSourceSelection(null);
    setFileSearchFallback(null);
    const ticket = ++modeTicket.current;
    setSwitchingMode(true);
    try {
      if (!source.modeRef.current) {
        const doc = editor.state.doc;
        await reconcileCanonicalFromEditorHtml(editor.getHTML());
        if (ticket !== modeTicket.current || editor.state.doc !== doc) return;
        const state = useDocumentStore.getState();
        source.reset(state.isDirty ? state.currentCanonicalMarkdown : state.activeDocument.rawLoadedContent);
        source.setMode(true);
      } else {
        const markdown = source.textRef.current;
        const parsed = await parseMarkdownToEditorContent(markdown);
        if (ticket !== modeTicket.current || markdown !== source.textRef.current) return;
        setEditorHtml(parsed.editorContent);
        registerEditorProjection(editor.getHTML(), markdown);
        source.setMode(false);
        editor.commands.focus("start");
      }
    } catch (error) {
      notify.error({ title: "Could not switch editor mode", message: String(error) });
    } finally { setSwitchingMode(false); browserSwitchInFlight.current = false; }
  }, [editor, switchingMode, setEditorHtml, source.modeRef, source.textRef, source.reset, source.setMode, notify]);

  const confirmDiscardUnsavedChanges = useCallback(async () => {
    if (pendingTabOpen.current === "new") return true;
    return confirm(createDiscardChangesConfirmOptions());
  }, [confirm]);

  const beginTabOpen = useCallback((mode: "new" | "replace") => {
    if (activeTabId.current) captureTab(activeTabId.current);
    pendingTabOpen.current = mode;
    setDocumentSwitching(true);
  }, [captureTab]);

  const finishTabOpen = useCallback(() => { pendingTabOpen.current = null; setDocumentSwitching(false); }, []);

  const onPathChanged = useCallback((oldPath: string, newPath: string) => {
    for (const [id, snapshot] of tabSnapshots.current) {
      if (!snapshot.document.currentFilePath || normalizedPath(snapshot.document.currentFilePath) !== normalizedPath(oldPath)) continue;
      const doc = { ...snapshot.document, currentFilePath: newPath,
        activeDocument: { ...snapshot.document.activeDocument, path: newPath, name: basename(newPath), lastKnownPath: newPath } };
      tabSnapshots.current.set(id, { ...snapshot, document: doc });
    }
    publishTabs(tabsRef.current.map(tab => tab.path && normalizedPath(tab.path) === normalizedPath(oldPath)
      ? { ...tab, path: newPath, name: basename(newPath) } : tab));
  }, [publishTabs]);

  const beforeDeletePath = useCallback(async (path: string) => {
    const tab = tabsRef.current.find(item => item.path && normalizedPath(item.path) === normalizedPath(path));
    if (!tab) return true;
    if (activeTabId.current === tab.id) captureTab(tab.id);
    const snapshot = tabSnapshots.current.get(tab.id);
    if (!snapshot?.document.isDirty) return true;
    const original = activeTabId.current;
    if (original !== tab.id) { internalTabActivation.current = true; activateTab(tab.id); internalTabActivation.current = false; }
    const choice = await requestSaveChanges();
    if (choice === "cancel") { if (original && original !== tab.id) { internalTabActivation.current = true; activateTab(original); internalTabActivation.current = false; } return false; }
    if (choice === "save") {
      if (!actionContextRef.current) return false;
      await runSaveAction(actionContextRef.current);
      if (useDocumentStore.getState().isDirty) { if (original && original !== tab.id) { internalTabActivation.current = true; activateTab(original); internalTabActivation.current = false; } return false; }
      captureTab(tab.id);
    }
    if (original && original !== tab.id) { internalTabActivation.current = true; activateTab(original); internalTabActivation.current = false; }
    return true;
  }, [activateTab, captureTab, requestSaveChanges]);

  const beforeRenameFolder = useCallback((path: string, target: string) => {
    const destinationOpen = tabsRef.current.some(tab => tab.path
      && !isPathInBranch(tab.path, path) && isPathInBranch(tab.path, target));
    if (destinationOpen) throw new Error("Close documents already open under the destination folder before renaming.");
    if (activeTabId.current) captureTab(activeTabId.current);
  }, [captureTab]);
  const onFolderRenamed = useCallback((oldPath: string, newPath: string) => {
    const remap = (path: string) => remapPathBranch(path, oldPath, newPath);
    for (const [id, snapshot] of tabSnapshots.current) {
      const path = snapshot.document.currentFilePath;
      if (!path || remap(path) === path) continue;
      const next = remap(path);
      tabSnapshots.current.set(id, { ...snapshot, document: { ...snapshot.document, currentFilePath: next,
        activeDocument: { ...snapshot.document.activeDocument, path: next, name: basename(next), lastKnownPath: next } } });
    }
    publishTabs(tabsRef.current.map(tab => tab.path && remap(tab.path) !== tab.path
      ? { ...tab, path: remap(tab.path), name: basename(remap(tab.path)) } : tab));
    setSelectedBrowserFolder(path => path ? remap(path) : path);
  }, [publishTabs]);

  const onDeletedPath = useCallback((path: string) => {
    const deleted = tabsRef.current.find(tab => tab.path && normalizedPath(tab.path) === normalizedPath(path));
    if (!deleted) return;
    const original = activeTabId.current;
    const index = tabsRef.current.findIndex(tab => tab.id === deleted.id);
    const remaining = tabsRef.current.filter(tab => tab.id !== deleted.id);
    tabSnapshots.current.delete(deleted.id);
    publishTabs(remaining);
    if (original === deleted.id) {
      activeTabId.current = null;
      if (remaining.length) { internalTabActivation.current = true; activateTab(remaining[Math.min(index, remaining.length - 1)].id); internalTabActivation.current = false; }
      else {
        activeTabId.current = null;
        source.setMode(false);
        const blank = createNewUntitledDocument();
        if (editor) { isApplyingRemoteContent.current = true; editor.commands.setContent(blank.html, true); isApplyingRemoteContent.current = false; }
        source.reset(useDocumentStore.getState().currentCanonicalMarkdown);
        registerReplacedDocument();
      }
    }
  }, [activateTab, editor, publishTabs, registerReplacedDocument, source.reset, source.setMode]);

  const isPathOpen = useCallback((path: string) => tabsRef.current.some(tab => tab.id !== activeTabId.current
    && tab.path !== null && normalizedPath(tab.path) === normalizedPath(path)), []);

  const actionContext = useMemo(
    () => ({
      getEditorHtml: () => editor?.getHTML() ?? null,
      setEditorHtml,
      reconcileCanonicalFromEditorHtml: (html: string) => source.modeRef.current
        ? Promise.resolve(useDocumentStore.getState().currentCanonicalMarkdown) : reconcileCanonicalFromEditorHtml(html),
      confirmDiscardChanges: () => confirmDiscardUnsavedChanges(),
      notify,
      onStateChanged: setPersistedState,
      onPathChanged,
      beforeRenameFolder,
      onFolderRenamed,
      beforeDeletePath,
      onDeletedPath,
      isPathOpen,
      beginNewTab: () => {
        if (browserSwitchInFlight.current) return false;
        browserSwitchInFlight.current = true;
        beginTabOpen("new");
        return true;
      },
      finishNewTab: () => { finishTabOpen(); browserSwitchInFlight.current = false; },
      activateOpenPath: (path: string) => {
        const existing = tabsRef.current.find(tab => tab.path && normalizedPath(tab.path) === normalizedPath(path));
        if (existing) { activateTab(existing.id); return true; }
        return false;
      },
    }),
    [confirmDiscardUnsavedChanges, editor, notify, setEditorHtml, source.modeRef, onPathChanged, beforeRenameFolder, onFolderRenamed, beforeDeletePath, onDeletedPath, isPathOpen, beginTabOpen, finishTabOpen, activateTab]
  );
  actionContextRef.current = actionContext;

  const browserOperations = useBrowserFileOperations(actionContext, browserSwitchInFlight);

  const handleOpenBrowserFile = useCallback(async (path: string, shiftKey = false) => {
    fileSearchRequest.current++;
    setFileSearchFallback(null);
    setSourceSelection(null);
    if (browserSwitchInFlight.current) return useDocumentStore.getState().currentFilePath;
    const alreadyOpen = tabsRef.current.find(tab => tab.path && normalizedPath(tab.path) === normalizedPath(path));
    if (alreadyOpen) { activateTab(alreadyOpen.id); return path; }
    const newTab = persistedState.settings.openFilesInNewTabs ? !shiftKey : shiftKey;
    beginTabOpen(newTab ? "new" : "replace");
    browserSwitchInFlight.current = true;
    try {
      // A directory can legally end in .md. Confirm its filesystem type before
      // opening as a document, including when a cached row is out of date.
      const metadata = await bridge.getFileMetadata(path).catch(() => null);
      if (metadata?.isDirectory) {
        setSelectedBrowserFolder(path);
        setBrowserLocation(previous => ({ path, version: (previous?.version ?? 0) + 1 }));
        setIsBrowserVisible(true);
        return useDocumentStore.getState().currentFilePath;
      }
      await runOpenBrowserAction(path, {
        ...actionContext,
        setEditorHtml: (html) => {
          setEditorHtml(html);
          // The editor DOM is reused between files, including its scroll offset.
          // Reset only when the new document has actually replaced the old one.
          const viewport = editor?.view.dom.closest(".editor-wrapper");
          if (viewport) {
            viewport.scrollTop = 0;
            viewport.scrollLeft = 0;
          }
        },
      }, requestSaveChanges, newTab);
      return useDocumentStore.getState().currentFilePath;
    } finally {
      finishTabOpen();
      browserSwitchInFlight.current = false;
    }
  }, [actionContext, activateTab, beginTabOpen, editor, finishTabOpen, persistedState.settings.openFilesInNewTabs, requestSaveChanges, setEditorHtml]);

  const handleFollowLink = useCallback(async (href: string) => {
    if (!editor || followingLink.current || browserSwitchInFlight.current || document.querySelector("dialog[open]")) return;
    followingLink.current = true;
    const originTab = activeTabId.current;
    const originTicket = modeTicket.current;
    const originDoc = editor.state.doc;
    const originText = source.textRef.current;
    let reachedDestination = false;
    const validOrigin = () => originTab === activeTabId.current && originTicket === modeTicket.current
      && originDoc === editor.state.doc && originText === source.textRef.current && !browserSwitchInFlight.current;
    try {
      const target = classifyLinkTarget(href);
      if (target.kind === "external") {
        await bridge.openExternalLink(target.url);
        return;
      }
      if (target.kind === "markdown") {
        const path = await bridge.resolveMarkdownLink(useDocumentStore.getState().currentFilePath, target.path);
        // Resolving a filesystem destination must never navigate a different tab
        // or a document edited while the native request was in flight.
        if (!validOrigin()) return;
        await handleOpenBrowserFile(path);
        if (normalizedPath(useDocumentStore.getState().currentFilePath ?? "") !== normalizedPath(path)) return;
        reachedDestination = true;
      }
      const fragment = target.fragment;
      if (fragment === null) return;
      setFileSearchFallback(null);
      const request = ++fileSearchRequest.current;
      if (source.modeRef.current) {
        const text = source.textRef.current;
        const offset = resolveSourceAnchor(text, fragment);
        if (offset === null) throw new Error(`The heading “${fragment}” was not found in this document.`);
        setSourceSelection({ from: offset, to: offset, text, request });
      } else {
        const pos = resolveVisualAnchor(editor.state.doc, fragment);
        if (pos === null) throw new Error(`The heading “${fragment}” was not found in this document.`);
        editor.chain().focus().setTextSelection(pos).scrollIntoView().run();
      }
    } catch (error) {
      // Discard failures belonging to an origin the user has left in the meantime.
      if (!reachedDestination && !validOrigin()) return;
      notify.warning({ title: "Could not open link", message: error instanceof Error ? error.message : String(error) });
    } finally { followingLink.current = false; }
  }, [editor, handleOpenBrowserFile, notify, source.modeRef, source.textRef]);

  const handleOpenSearchResult = useCallback(async (match: FileSearchMatch, shiftKey = false) => {
    if (browserSwitchInFlight.current || !editor) return;
    const initialRequest = ++fileSearchRequest.current;
    setFileSearchFallback(null);
    setSourceSelection(null);
    try {
      const metadata = await bridge.getFileMetadata(match.path);
      if (initialRequest !== fileSearchRequest.current) return;
      if (metadata.isDirectory) throw new Error("This search result is no longer a file. Search again.");
    } catch (error) {
      if (initialRequest !== fileSearchRequest.current) return;
      notify.warning({ title: "Search result unavailable", message: "The saved file is no longer available. Search again to refresh the results." });
      throw error;
    }
    if (browserSwitchInFlight.current) return;
    const opening = handleOpenBrowserFile(match.path, shiftKey);
    const request = fileSearchRequest.current;
    await opening;
    const tab = activeTabId.current;
    if (request !== fileSearchRequest.current || !tab || normalizedPath(useDocumentStore.getState().currentFilePath ?? "") !== normalizedPath(match.path)) return;
    const ticket = modeTicket.current;
    const valid = () => !browserSwitchInFlight.current && request === fileSearchRequest.current && ticket === modeTicket.current && tab === activeTabId.current
      && normalizedPath(useDocumentStore.getState().currentFilePath ?? "") === normalizedPath(match.path);
    const visual = !source.modeRef.current;
    const doc = editor.state.doc;
    if (visual) await reconcileCanonicalFromEditorHtml(editor.getHTML());
    if (!valid() || (visual && doc !== editor.state.doc)) return;
    const state = useDocumentStore.getState();
    const markdown = visual ? (state.isDirty ? state.currentCanonicalMarkdown : state.activeDocument.rawLoadedContent) : source.textRef.current;
    const range = resolveFileSearchSource(markdown, match);
    if (range && !visual) {
      setSourceSelection({ ...range, text: markdown, request });
      return;
    }
    if (range && visual) {
      try {
        const visible = await resolveFileSearchVisual(markdown, range, editor.schema, doc);
        if (!valid() || doc !== editor.state.doc) return;
        if (visible) { editor.chain().focus().setTextSelection(visible).scrollIntoView().run(); return; }
      } catch { /* An unsupported projection safely falls back to the original line notice. */ }
    }
    if (valid()) setFileSearchFallback({ match, tab, request, ticket, visual });
  }, [editor, handleOpenBrowserFile, notify, source.modeRef, source.textRef]);

  const showFileSearchInMarkdown = useCallback(async () => {
    const fallback = fileSearchFallback;
    if (!fallback || !fallback.visual || fallback.tab !== activeTabId.current || fallback.request !== fileSearchRequest.current || fallback.ticket !== modeTicket.current) return;
    await toggleSource();
    if (!source.modeRef.current || fallback.tab !== activeTabId.current || fallback.request !== fileSearchRequest.current
      || normalizedPath(useDocumentStore.getState().currentFilePath ?? "") !== normalizedPath(fallback.match.path)) return;
    const markdown = source.textRef.current;
    const range = resolveFileSearchSource(markdown, fallback.match);
    if (range) setSourceSelection({ ...range, text: markdown, request: fallback.request });
    else setFileSearchFallback({ ...fallback, ticket: modeTicket.current, visual: false });
  }, [fileSearchFallback, toggleSource, source.modeRef, source.textRef]);

  const handleOpen = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    beginTabOpen("new");
    try { await runOpenAction(actionContext); } finally { finishTabOpen(); browserSwitchInFlight.current = false; }
  }, [actionContext, beginTabOpen, finishTabOpen]);

  const { isDragOver } = useDragDropHandler(actionContext);

  const handleNew = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    beginTabOpen("new");
    try {
      const folder = isBrowserVisible ? selectedBrowserFolder : null;
      const path = await runNewAction(actionContext, folder);
      if (path && folder) setFolderRefresh((previous) => ({ path: folder, version: (previous?.version ?? 0) + 1 }));
    } finally {
      finishTabOpen();
      browserSwitchInFlight.current = false;
    }
  }, [actionContext, beginTabOpen, finishTabOpen, isBrowserVisible, selectedBrowserFolder]);

  const handleOpenRecent = useCallback(
    async (path: string) => {
      const existing = tabsRef.current.find(tab => tab.path && normalizedPath(tab.path) === normalizedPath(path));
      if (existing) { activateTab(existing.id); return; }
      if (browserSwitchInFlight.current) return;
      browserSwitchInFlight.current = true;
      beginTabOpen("new");
      try { await runOpenRecentAction(path, actionContext); } finally { finishTabOpen(); browserSwitchInFlight.current = false; }
    },
    [actionContext, activateTab, beginTabOpen, finishTabOpen]
  );

  const handleSave = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    try { await runSaveAction(actionContext); } finally { browserSwitchInFlight.current = false; }
  }, [actionContext]);

  const handleReload = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    try { await runReloadAction(actionContext); } finally { browserSwitchInFlight.current = false; }
  }, [actionContext]);

  const handleSaveAs = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    try { await runSaveAsAction(actionContext); } finally { browserSwitchInFlight.current = false; }
  }, [actionContext]);

  const closeTab = useCallback(async (id: string) => {
    if (browserSwitchInFlight.current) return;
    const item = tabsRef.current.find(tab => tab.id === id);
    const snapshot = tabSnapshots.current.get(id);
    if (!item || !snapshot) return;
    const previousActive = activeTabId.current;
    if (previousActive === id) captureTab(id);
    const currentSnapshot = tabSnapshots.current.get(id)!;
    if (currentSnapshot.document.isDirty) {
      const choice = await requestSaveChanges();
      if (choice === "cancel") return;
      if (choice === "save") {
        if (previousActive !== id) activateTab(id);
        browserSwitchInFlight.current = true;
        try { await runSaveAction(actionContext); } finally { browserSwitchInFlight.current = false; }
        if (useDocumentStore.getState().isDirty) {
          if (previousActive && previousActive !== id) { internalTabActivation.current = true; activateTab(previousActive); internalTabActivation.current = false; }
          return;
        }
        captureTab(id);
        if (previousActive && previousActive !== id) { internalTabActivation.current = true; activateTab(previousActive); internalTabActivation.current = false; }
      }
    }
    const index = tabsRef.current.findIndex(tab => tab.id === id);
    const remaining = tabsRef.current.filter(tab => tab.id !== id);
    tabSnapshots.current.delete(id);
    publishTabs(remaining);
    if (previousActive === id) {
      if (remaining.length) {
        const next = remaining[Math.min(index, remaining.length - 1)];
        // The target has been removed, so prevent activateTab from trying to preserve it.
        activeTabId.current = null;
        internalTabActivation.current = true; activateTab(next.id); internalTabActivation.current = false;
      } else {
        activeTabId.current = null;
        publishTabs([]);
        beginDocumentSession();
        useDocumentStore.setState({ activeDocument: { kind: "none", path: null, name: null, rawLoadedContent: "", lastSavedCanonicalContent: "", lastSavedAt: null, fileMtime: null, lastKnownPath: null, hasExternalChangeWarning: false, externalChangeDetectedAt: null, lastReloadedAt: null, lastObservedDiskMtime: null, isDiskVersionInSyncWithBaseline: true, hasEverBeenSaved: false }, currentCanonicalMarkdown: "", isDirty: false, currentFilePath: null, isUntitled: false, hasActiveDocument: false });
        source.setMode(false); source.reset("");
        if (editor) { isApplyingRemoteContent.current = true; editor.commands.setContent("", true); isApplyingRemoteContent.current = false; }
      }
    } else publishTabs(remaining);
  }, [activateTab, captureTab, actionContext, editor, publishTabs, requestSaveChanges, source.reset, source.setMode]);

  const confirmAllTabsBeforeWindowClose = useCallback(async () => {
    if (browserSwitchInFlight.current) return false;
    browserSwitchInFlight.current = true;
    const original = activeTabId.current;
    if (original) captureTab(original);
    try {
      for (const tab of tabsRef.current) {
        const snapshot = tabSnapshots.current.get(tab.id);
        if (!snapshot?.document.isDirty) continue;
        internalTabActivation.current = true; activateTab(tab.id); internalTabActivation.current = false;
        const choice = await requestSaveChanges();
        if (choice === "cancel") { if (original) { internalTabActivation.current = true; activateTab(original); internalTabActivation.current = false; } return false; }
        if (choice === "save") {
          await runSaveAction(actionContext);
          if (useDocumentStore.getState().isDirty) { if (original) { internalTabActivation.current = true; activateTab(original); internalTabActivation.current = false; } return false; }
          captureTab(tab.id);
        }
      }
      if (original && tabsRef.current.some(tab => tab.id === original)) { internalTabActivation.current = true; activateTab(original); internalTabActivation.current = false; }
      return true;
    } finally {
      internalTabActivation.current = false;
      browserSwitchInFlight.current = false;
    }
  }, [actionContext, activateTab, captureTab, requestSaveChanges]);

  const exportContext = useCallback(async () => {
    if (!source.modeRef.current) return actionContext;
    const { editorContent } = await parseMarkdownToEditorContent(source.textRef.current);
    return { ...actionContext, getEditorHtml: () => editorContent };
  }, [actionContext, source.modeRef, source.textRef]);
  const handleExportHtml = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    try { await runExportHtmlAction(await exportContext()); } finally { browserSwitchInFlight.current = false; }
  }, [exportContext]);

  const handleExportPdf = useCallback(async () => {
    if (browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    try { await runExportPdfAction(await exportContext()); } finally { browserSwitchInFlight.current = false; }
  }, [exportContext]);

  const handleInsertLink = useCallback(async () => {
    if (!editor || browserSwitchInFlight.current || source.modeRef.current || activeDialog !== null || document.querySelector("dialog[open]")) return;
    browserSwitchInFlight.current = true;
    try { await insertLink(editor, requestInput); } finally { browserSwitchInFlight.current = false; }
  }, [editor, requestInput, source.modeRef, activeDialog]);

  useEffect(() => {
    if (!editor) return;
    const editorElement = editor.view.dom;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.defaultPrevented || !editor.isFocused || source.modeRef.current || !useDocumentStore.getState().hasActiveDocument || activeDialog !== null || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (!event.repeat) void handleInsertLink();
    };
    editorElement.addEventListener("keydown", onKeyDown);
    return () => editorElement.removeEventListener("keydown", onKeyDown);
  }, [editor, handleInsertLink, source.modeRef, activeDialog]);

  const handleRemoveLink = useCallback(() => {
    if (!editor) return;
    removeLink(editor);
  }, [editor]);

  const handleInsertImage = useCallback(async () => {
    if (!editor || browserSwitchInFlight.current) return;
    browserSwitchInFlight.current = true;
    try { await insertImage(editor, requestInput); } finally { browserSwitchInFlight.current = false; }
  }, [editor, requestInput]);

  const handleToggleCodeBlock = useCallback(() => {
    if (!editor) return;
    toggleCodeBlock(editor);
    setActiveCodeBlockLanguage(getActiveCodeBlockLanguage(editor));
  }, [editor]);

  const handleSetCodeBlockLanguage = useCallback(
    (language: string) => {
      if (!editor) return;
      setCodeBlockLanguage(editor, language);
      setActiveCodeBlockLanguage(getActiveCodeBlockLanguage(editor));
    },
    [editor]
  );

  const handleToggleOutline = useCallback(() => {
    setPersistedState((current) => {
      const nextState = {
        ...current,
        ui: {
          ...current.ui,
          isOutlineVisible: !current.ui.isOutlineVisible,
        },
      };
      saveAppState(nextState);
      return nextState;
    });
  }, []);

  const handleOutlineWidthChange = useCallback((width: number) => {
    setPersistedState((current) => {
      const nextState = {
        ...current,
        ui: {
          ...current.ui,
          outlineSidebarWidth: width,
        },
      };
      saveAppState(nextState);
      return nextState;
    });
  }, []);
  const handleFileBrowserWidthChange = useCallback((width: number) => {
    setPersistedState(current => {
      const next = { ...current, ui: { ...current.ui, fileBrowserWidth: Math.max(170, Math.min(600, width)) } };
      try { saveAppState(next); } catch { /* Keep the width usable for this session. */ }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!editor) {
      setActiveCodeBlockLanguage(null);
      return;
    }

    const syncLanguage = () => {
      setActiveCodeBlockLanguage(getActiveCodeBlockLanguage(editor));
    };

    syncLanguage();
    editor.on("selectionUpdate", syncLanguage);
    editor.on("transaction", syncLanguage);

    return () => {
      editor.off("selectionUpdate", syncLanguage);
      editor.off("transaction", syncLanguage);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || startupReopenDoneRef.current) return;
    startupReopenDoneRef.current = true;

    const handleStartup = async () => {
      // Check for a file path passed as a command-line argument (e.g. "Open With" on Windows).
      try {
        const args = await bridge.getLaunchArgs();
        const filePath = args.find((arg) => !arg.startsWith("-"));
        if (filePath) {
          beginTabOpen("new");
          const opened = await runOpenFromArgAction(filePath, actionContext);
          finishTabOpen();
          if (opened) return; // Arg-driven open succeeded; skip startup reopen.
        }
      } catch {
        // getLaunchArgs unavailable in browser preview or other environments; fall through.
      }

      beginTabOpen("new");
      await runStartupReopenAction(actionContext, persistedState);
      finishTabOpen();
    };

    void handleStartup();
  }, [actionContext, beginTabOpen, editor, finishTabOpen, persistedState]);

  useEffect(() => {
    if (!pendingTabOpen.current && activeTabId.current) captureTab(activeTabId.current);
  }, [captureTab, isDirty, currentFilePath, hasActiveDocument, currentCanonicalMarkdown]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F1") { event.preventDefault(); if (activeDialog !== "settings") showHelp(); return; }
      if ((event.target as Element)?.closest?.("dialog[open]")) return;
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;

      const key = event.key.toLowerCase();
      if (source.modeRef.current && (key === "z" || key === "y") && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        if (key === "y" || event.shiftKey) source.redo(); else source.undo();
        return;
      }

      if (key === "w" && !event.shiftKey && activeTabId.current) {
        event.preventDefault();
        void closeTab(activeTabId.current);
        return;
      }
      if (key === "tab" && tabsRef.current.length > 1) {
        event.preventDefault();
        const index = tabsRef.current.findIndex(tab => tab.id === activeTabId.current);
        const direction = event.shiftKey ? -1 : 1;
        const next = tabsRef.current[(index + direction + tabsRef.current.length) % tabsRef.current.length];
        if (next) activateTab(next.id);
        return;
      }

      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        void handleNew();
      } else if (key === "o" && !event.shiftKey) {
        event.preventDefault();
        void handleOpen();
      } else if (key === "s" && event.shiftKey) {
        event.preventDefault();
        void handleSaveAs();
      } else if (key === "s") {
        event.preventDefault();
        void handleSave();
      } else if (key === "r" && event.altKey) {
        event.preventDefault();
        void handleReload();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNew, handleOpen, handleReload, handleSave, handleSaveAs, showHelp, activeDialog, source.modeRef, source.undo, source.redo, closeTab, activateTab]);

  useEffect(() => {
    let disposed = false;

    const installMenu = async () => {
      try {
        const recentMenu = await Submenu.new({
          id: "file-open-recent",
          text: "Open Recent",
          items:
            persistedState.recentFiles.length > 0
              ? persistedState.recentFiles.map((path, index) => ({
                  id: `recent-${index}`,
                  text: persistedState.recentFiles.filter(other => basename(other).toLocaleLowerCase() === basename(path).toLocaleLowerCase()).length > 1
                    ? `${basename(path)} — ${path}` : basename(path),
                  action: () => {
                    void handleOpenRecent(path);
                  },
                }))
              : [{ id: "recent-empty", text: "No recent files", enabled: false }],
        });

        const fileSubmenu = await Submenu.new({
          text: "File",
          enabled: activeDialog === null,
          items: [
            {
              id: "file-new",
              text: "New",
              accelerator: "CmdOrCtrl+N",
              action: () => void handleNew(),
            },
            {
              id: "file-open",
              text: "Open…",
              accelerator: "CmdOrCtrl+O",
              action: () => void handleOpen(),
            },
            {
              id: "file-save",
              text: "Save",
              accelerator: "CmdOrCtrl+S",
              action: () => void handleSave(),
            },
            {
              id: "file-save-as",
              text: "Save As…",
              accelerator: "CmdOrCtrl+Shift+S",
              action: () => void handleSaveAs(),
            },
            {
              id: "file-reload",
              text: "Reload from disk",
              accelerator: RELOAD_ACCELERATOR,
              enabled: Boolean(currentFilePath),
              action: () => void handleReload(),
            },
            await PredefinedMenuItem.new({ item: "Separator" }),
            {
              id: "file-export-html",
              text: "Export as HTML…",
              action: () => void handleExportHtml(),
            },
            {
              id: "file-export-pdf",
              text: "Export as PDF…",
              action: () => void handleExportPdf(),
            },
            await PredefinedMenuItem.new({ item: "Separator" }),
            recentMenu,
            await PredefinedMenuItem.new({ item: "Separator" }),
            await PredefinedMenuItem.new({ item: "Quit" }),
          ],
        });

        const editSubmenu = await Submenu.new({
          text: "Edit",
          enabled: activeDialog === null,
          items: [
            { id: "edit-undo", text: "Undo", accelerator: "CmdOrCtrl+Z", action: () => { if (document.activeElement instanceof HTMLInputElement) document.execCommand("undo"); else if (source.modeRef.current) source.undo(); else editor?.commands.undo(); } },
            { id: "edit-redo", text: "Redo", accelerator: "CmdOrCtrl+Shift+Z", action: () => { if (document.activeElement instanceof HTMLInputElement) document.execCommand("redo"); else if (source.modeRef.current) source.redo(); else editor?.commands.redo(); } },
            await PredefinedMenuItem.new({ item: "Separator" }),
            { id: "edit-find", text: "Find…", accelerator: "CmdOrCtrl+F", action: () => openFind() },
            { id: "edit-replace", text: "Find and Replace…", accelerator: "CmdOrCtrl+H", action: () => openFind(true) },
            await PredefinedMenuItem.new({ item: "Cut" }),
            await PredefinedMenuItem.new({ item: "Copy" }),
            await PredefinedMenuItem.new({ item: "Paste" }),
            await PredefinedMenuItem.new({ item: "Separator" }),
            await PredefinedMenuItem.new({ item: "SelectAll" }),
          ],
        });

        const viewSubmenu = await Submenu.new({
          text: "View",
          enabled: activeDialog === null,
          items: [
            await CheckMenuItem.new({
              id: "view-toggle-file-browser",
              text: "Toggle file browser",
              checked: isBrowserVisible,
              action: handleToggleBrowser,
            }),
            await CheckMenuItem.new({
              id: "view-toggle-outline",
              text: "Toggle Outline",
              checked: persistedState.ui.isOutlineVisible,
              action: () => {
                handleToggleOutline();
              },
            }),
            await CheckMenuItem.new({ id: "view-source", text: "Markdown source", checked: source.mode, enabled: hasActiveDocument, action: () => void toggleSource() }),
            { id: "view-settings", text: "Settings…", action: showSettings },
          ],
        });

        const helpSubmenu = await Submenu.new({
          text: "Help",
          enabled: activeDialog !== "settings",
          items: [
            { id: "help-guide", text: "Help", accelerator: "F1", action: showHelp },
            { id: "help-about", text: "About", action: showAbout },
          ],
        });
        const menu = await Menu.new({
          items: [fileSubmenu, editSubmenu, viewSubmenu, helpSubmenu],
        });

        if (!disposed) {
          await menu.setAsAppMenu();
        }
      } catch {
        // Menu API is unavailable in browser preview mode.
      }
    };

    void installMenu();

    return () => {
      disposed = true;
    };
  }, [
    showHelp,
    showAbout,
    showSettings,
    source.mode, source.modeRef, source.undo, source.redo, toggleSource, hasActiveDocument,
    activeDialog,
    currentFilePath,
    handleNew,
    handleOpen,
    handleOpenRecent,
    handleReload,
    handleSave,
    handleSaveAs,
    handleExportHtml,
    handleExportPdf,
    persistedState.recentFiles,
    persistedState.ui.isOutlineVisible,
    handleToggleOutline,
    isBrowserVisible,
    handleToggleBrowser,
  ]);

  useEffect(() => {
    const title = buildWindowTitle({
      path: currentFilePath,
      isDirty,
      isUntitled,
    });
    void bridge.setWindowTitle(title);
  }, [currentFilePath, isDirty, isUntitled]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void bridge
      .onWindowCloseRequested(async (event) => {
        // Handle every close ourselves so destroy errors are reported even when
        // the document is clean, rather than escaping from Tauri's listener.
        event.preventDefault();
        if (disposed || closeConfirmInFlightRef.current || browserSwitchInFlight.current) return;

        closeConfirmInFlightRef.current = true;
        try {
          closeDialog();
          const canClose = await confirmAllTabsBeforeWindowClose();
          if (!canClose || disposed) return;
          await bridge.destroyCurrentWindow();
        } catch (error) {
          if (!disposed) {
            notify.error({
              title: "Could not close window",
              message: error instanceof Error ? error.message : "Unknown error.",
            });
          }
        } finally {
          // A failed confirmation or destroy must not block subsequent attempts.
          closeConfirmInFlightRef.current = false;
        }
      })
      .then((cleanup) => {
        // Registration is asynchronous: React StrictMode may already have run
        // the effect cleanup before the listener becomes available.
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => {
        if (!disposed) {
          notify.error({
            title: "Could not register window close handler",
            message: error instanceof Error ? error.message : "Unknown error.",
          });
        }
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [confirmAllTabsBeforeWindowClose, notify, closeDialog]);

  useEffect(() => {
    let isRunning = false;

    const checkExternalChange = async () => {
      if (isRunning) return;

      const {
        currentFilePath: activePath,
        activeDocument,
        markExternalChangeWarning,
      } = useDocumentStore.getState();

      if (!activePath || activeDocument.fileMtime === null) {
        return;
      }

      isRunning = true;
      try {
        const metadata = await bridge.getFileMetadata(activePath);
        if (
          metadata.modifiedMs !== null &&
          metadata.modifiedMs !== activeDocument.fileMtime
        ) {
          markExternalChangeWarning({
            detectedAt: new Date().toISOString(),
            detectedMtime: metadata.modifiedMs,
          });
        }
      } finally {
        isRunning = false;
      }
    };

    const onFocus = () => {
      void checkExternalChange();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkExternalChange();
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return useMemo(
    () => ({
      sourceSelection,
      fileSearchNotice: fileSearchFallback && fileSearchFallback.tab === activeTabId.current && fileSearchFallback.request === fileSearchRequest.current && fileSearchFallback.ticket === modeTicket.current
        ? { line: fileSearchFallback.match.line, canShowMarkdown: fileSearchFallback.visual } : null,
      dismissFileSearchNotice, showFileSearchInMarkdown, handleOpenSearchResult,
      sourceMode: source.mode, sourceText: source.text, sourceDocumentRevision: source.documentRevision,
      sourceCursor: source.cursor, sourceScrollTop: source.scrollTop, reportSourceCursor: source.reportCursor,
      documentSwitching,
      sourceCanUndo: source.canUndo, sourceCanRedo: source.canRedo,
      changeSource: source.change, undoSource: source.undo, redoSource: source.redo, toggleSource, switchingMode,
      appearanceSettings: persistedState.settings,
      applySettings,
      togglePinnedFolder,
      fileBrowserWidth: persistedState.ui.fileBrowserWidth,
      handleFileBrowserWidthChange,
      activeDialog,
      showSettings,
      closeDialog,
      editor,
      recentFiles: persistedState.recentFiles,
      hasActiveDocument,
      isDragOver,
      handleOpen,
      handleNew,
      handleOpenRecent,
      handleOpenBrowserFile,
      handleReload,
      handleSave,
      handleSaveAs,
      handleExportHtml,
      handleExportPdf,
      handleInsertLink,
      handleFollowLink,
      handleRemoveLink,
      handleInsertImage,
      activeCodeBlockLanguage,
      handleToggleCodeBlock,
      handleSetCodeBlockLanguage,
      browserLocation,
      browserOperations,
      selectedBrowserFolder,
      handleSelectBrowserFolder,
      folderRefresh,
      isBrowserVisible,
      handleToggleBrowser,
      isOutlineVisible: persistedState.ui.isOutlineVisible,
      handleToggleOutline,
      outlineSidebarWidth: persistedState.ui.outlineSidebarWidth,
      handleOutlineWidthChange,
      tabs,
      activateTab,
      closeTab,
    }),
    [
      sourceSelection, fileSearchFallback, dismissFileSearchNotice, showFileSearchInMarkdown, handleOpenSearchResult,
      source.mode, source.text, source.documentRevision, source.canUndo, source.canRedo, source.change, source.undo, source.redo, toggleSource, switchingMode,
      source.cursor, source.scrollTop, source.reportCursor,
      documentSwitching,
      persistedState.settings,
      applySettings,
      togglePinnedFolder,
      persistedState.ui.fileBrowserWidth,
      handleFileBrowserWidthChange,
      activeDialog,
      showSettings,
      closeDialog,
      editor,
      handleOpen,
      handleNew,
      handleOpenRecent,
      handleOpenBrowserFile,
      handleReload,
      handleSave,
      handleSaveAs,
      handleExportHtml,
      handleExportPdf,
      handleInsertLink,
      handleFollowLink,
      handleRemoveLink,
      handleInsertImage,
      activeCodeBlockLanguage,
      handleToggleCodeBlock,
      handleSetCodeBlockLanguage,
      handleToggleOutline,
      handleOutlineWidthChange,
      hasActiveDocument,
      isDragOver,
      persistedState.recentFiles,
      persistedState.ui.isOutlineVisible,
      browserLocation,
      browserOperations,
      selectedBrowserFolder,
      handleSelectBrowserFolder,
      folderRefresh,
      isBrowserVisible,
      handleToggleBrowser,
      persistedState.ui.outlineSidebarWidth,
      tabs, activateTab, closeTab,
    ]
  );
}
