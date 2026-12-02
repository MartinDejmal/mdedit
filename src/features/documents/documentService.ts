/**
 * Document service.
 *
 * Orchestrates open/save workflow by combining the Tauri bridge (native I/O),
 * markdown conversion and the document store.
 */
import { useDocumentStore } from "../../stores/documentStore";
import * as bridge from "../../services/tauriBridge";
import {
  parseMarkdownToEditorContent,
  serializeEditorToMarkdown,
} from "../../services/markdownService";
import type {
  OpenDocumentResult,
  ReloadDocumentResult,
  SaveDocumentResult,
} from "../../types";

// A conversion started in a previous document must never dirty the next one.
let documentGeneration = 0;
let reconciliationVersion = 0;
let editorProjection: { generation: number; html: string; markdown: string } | null = null;

/** Invalidates asynchronous conversions still pending for the previously active tab. */
export function beginDocumentSession() {
  documentGeneration++;
  reconciliationVersion++;
  editorProjection = null;
}

/** Keep source formatting when the rendered projection has not been edited. */
export function registerEditorProjection(html: string, markdown: string) {
  reconciliationVersion++;
  editorProjection = { generation: documentGeneration, html, markdown };
}

export function reconcileSourceMarkdown(markdown: string): string {
  reconciliationVersion++;
  const state = useDocumentStore.getState();
  const baseline = state.activeDocument.rawLoadedContent;
  const unchanged = markdown === baseline.replace(/\r\n?/g, "\n");
  const content = unchanged ? baseline : markdown;
  useDocumentStore.setState({ currentCanonicalMarkdown: content, isDirty: !unchanged });
  return content;
}

export type ConfirmDiscardChanges = () => Promise<boolean>;
export const EMPTY_UNTITLED_EDITOR_HTML = "<p></p>";
export const EMPTY_UNTITLED_CANONICAL_MARKDOWN = "\n";

interface OpenDocumentOptions {
  confirmDiscardChanges?: ConfirmDiscardChanges;
}

async function loadPathIntoStore(
  filePath: string,
  source: "open" | "reload"
): Promise<OpenDocumentResult> {
  const rawMarkdown = await bridge.readTextFile(filePath);
  const { editorContent, canonicalMarkdown } =
    await parseMarkdownToEditorContent(rawMarkdown);
  const metadata = await bridge.getFileMetadata(filePath);

  documentGeneration++;
  useDocumentStore.getState().markLoaded({
    rawMarkdown,
    canonicalMarkdown,
    path: filePath,
    fileMtime: metadata.modifiedMs,
    source,
  });

  return { kind: "opened", html: editorContent, path: filePath };
}

/**
 * Open flow with dirty-check confirmation.
 */
export async function openDocument(
  options: OpenDocumentOptions = {}
): Promise<OpenDocumentResult> {
  const { isDirty } = useDocumentStore.getState();

  if (isDirty && options.confirmDiscardChanges) {
    const canDiscard = await options.confirmDiscardChanges();
    if (!canDiscard) {
      return { kind: "cancelled" };
    }
  }

  const filePath = await bridge.openFileDialog();
  if (!filePath) {
    return { kind: "cancelled" };
  }

  return loadPathIntoStore(filePath, "open");
}

/** Opens a known path (used by recent files and startup restore). */
export async function openDocumentFromPath(
  filePath: string,
  options: OpenDocumentOptions = {}
): Promise<OpenDocumentResult> {
  const { isDirty } = useDocumentStore.getState();

  if (isDirty && options.confirmDiscardChanges) {
    const canDiscard = await options.confirmDiscardChanges();
    if (!canDiscard) {
      return { kind: "cancelled" };
    }
  }

  try {
    return await loadPathIntoStore(filePath, "open");
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to open selected file.";

    return { kind: "error", message, path: filePath };
  }
}

/** Creates a fresh untitled document baseline. */
export function createNewUntitledDocument(): { html: string } {
  documentGeneration++;
  useDocumentStore.getState().markNewUntitled({
    canonicalMarkdown: EMPTY_UNTITLED_CANONICAL_MARKDOWN,
  });

  return { html: EMPTY_UNTITLED_EDITOR_HTML };
}

/** Save flow. If no file path exists, falls back to Save As. */
export async function saveDocument(isPathOpen: (path: string) => boolean = () => false): Promise<SaveDocumentResult> {
  const { currentFilePath, currentCanonicalMarkdown, markSaved } =
    useDocumentStore.getState();

  if (!currentFilePath) {
    return saveDocumentAs(isPathOpen);
  }

  await bridge.saveTextFile(currentFilePath, currentCanonicalMarkdown);
  const metadata = await bridge.getFileMetadata(currentFilePath);

  if (useDocumentStore.getState().currentFilePath === currentFilePath) {
    const latestMarkdown = useDocumentStore.getState().currentCanonicalMarkdown;
    markSaved({ canonicalMarkdown: currentCanonicalMarkdown, path: currentFilePath, fileMtime: metadata.modifiedMs });
    if (latestMarkdown !== currentCanonicalMarkdown) {
      useDocumentStore.setState({ currentCanonicalMarkdown: latestMarkdown, isDirty: true });
    }
  }

  return { kind: "saved", path: currentFilePath };
}

/** Save As flow. Always opens native save dialog. */
export async function saveDocumentAs(isPathOpen: (path: string) => boolean = () => false): Promise<SaveDocumentResult> {
  const { currentCanonicalMarkdown, markSaved } = useDocumentStore.getState();

  const savedPath = await bridge.chooseSaveFilePath();
  if (!savedPath) {
    return { kind: "cancelled" };
  }
  if (isPathOpen(savedPath)) throw new Error("This file is already open in another tab.");
  await bridge.saveTextFile(savedPath, currentCanonicalMarkdown);

  const metadata = await bridge.getFileMetadata(savedPath);

  const latestMarkdown = useDocumentStore.getState().currentCanonicalMarkdown;
  markSaved({ canonicalMarkdown: currentCanonicalMarkdown, path: savedPath, fileMtime: metadata.modifiedMs });
  if (latestMarkdown !== currentCanonicalMarkdown) {
    useDocumentStore.setState({ currentCanonicalMarkdown: latestMarkdown, isDirty: true });
  }
  return { kind: "saved", path: savedPath };
}

/** Explicit reload flow for the currently open document path. */
export async function reloadDocumentFromDisk(
  options: OpenDocumentOptions = {}
): Promise<ReloadDocumentResult> {
  const { currentFilePath, isDirty } = useDocumentStore.getState();

  if (!currentFilePath) {
    return { kind: "noop" };
  }

  if (isDirty && options.confirmDiscardChanges) {
    const canDiscard = await options.confirmDiscardChanges();
    if (!canDiscard) {
      return { kind: "cancelled" };
    }
  }

  try {
    const loaded = await loadPathIntoStore(currentFilePath, "reload");
    return { kind: "reloaded", html: loaded.html };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to reload document from disk.";

    return { kind: "error", message };
  }
}

/**
 * Helper used by editor controller to synchronise editor content into canonical markdown.
 */
export async function reconcileCanonicalFromEditorHtml(
  editorHtml: string
): Promise<string> {
  if (editorProjection?.generation === documentGeneration && editorProjection.html === editorHtml) {
    return reconcileSourceMarkdown(editorProjection.markdown);
  }
  const generation = documentGeneration;
  const version = ++reconciliationVersion;
  const canonicalMarkdown = await serializeEditorToMarkdown(editorHtml);
  if (generation === documentGeneration && version === reconciliationVersion) {
    useDocumentStore.getState().reconcileCurrentCanonicalMarkdown(canonicalMarkdown);
  }
  return canonicalMarkdown;
}
