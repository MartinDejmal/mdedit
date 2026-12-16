import { useMemo, type MutableRefObject } from "react";
import { basename, parentDirectory, validEntryName, remapPathBranch } from "../../lib/utils";
import * as bridge from "../../services/tauriBridge";
import { loadAppState, pushRecentFile, removeRecentFile, saveAppState, normalizePinnedFolders } from "../../services/appStateService";
import { useDocumentStore } from "../../stores/documentStore";
import { useAppUx } from "../ux/useAppUx";
import { createNewUntitledDocument } from "./documentService";
import type { FileActionContext } from "./fileActionService";

export interface BrowserFileOperations {
  renameFile: (path: string) => Promise<string | undefined>;
  renameFolder: (path: string) => Promise<string | undefined>;
  moveFile: (path: string, folder?: string) => Promise<string | undefined>;
  deleteFile: (path: string) => Promise<string | undefined>;
  createFolder: (parent: string) => Promise<string | undefined>;
}

export function useBrowserFileOperations(context: FileActionContext, lock: MutableRefObject<boolean>): BrowserFileOperations {
  const { requestInput, confirm } = useAppUx();
  return useMemo(() => {
    const run = async (action: () => Promise<string | undefined>) => {
      if (lock.current) return;
      lock.current = true;
      try { return await action(); }
      catch (error) { context.notify.error({ title: "File operation failed", message: error instanceof Error ? error.message : String(error) }); }
      finally { lock.current = false; }
    };
    const relocate = async (path: string, folder: string, name: string | null = null) => {
      const next = await bridge.relocateMarkdownDocument(path, folder, name);
      const wasCurrent = useDocumentStore.getState().currentFilePath === path;
      if (wasCurrent) useDocumentStore.getState().setFilePath(next);
      context.onPathChanged?.(path, next);
      const wasRecent = loadAppState().recentFiles.includes(path);
      const state = removeRecentFile(path);
      context.onStateChanged(wasCurrent || wasRecent ? pushRecentFile(next) : state);
      if (wasCurrent) {
        // Path changes must not clear dirty content or replace the editor document.
        const metadata = await bridge.getFileMetadata(next).catch(() => null);
        if (metadata && useDocumentStore.getState().currentFilePath === next) useDocumentStore.setState(state => ({
          activeDocument: { ...state.activeDocument, fileMtime: metadata.modifiedMs, lastObservedDiskMtime: metadata.modifiedMs },
        }));
      }
      return next;
    };
    return {
      renameFolder: (path: string) => run(async () => {
        if (parentDirectory(path) === path) throw new Error("Filesystem roots cannot be renamed.");
        const name = await requestInput({ title: "Rename folder", label: "Folder name", initialValue: basename(path.replace(/[\\/]+$/, "")), confirmLabel: "Rename",
          validation: value => validEntryName(value) ? null : "Enter a valid folder name without path separators." });
        if (!name || name === basename(path.replace(/[\\/]+$/, ""))) return;
        const parent = parentDirectory(path);
        const separator = parent.includes("\\") ? "\\" : "/";
        context.beforeRenameFolder?.(path, parent.replace(/[\\/]+$/, "") + separator + name);
        const next = await bridge.renameBrowserDirectory(path, name);
        const remap = (item: string) => remapPathBranch(item, path, next);
        // Update live documents before persistence, so even a storage failure cannot leave Save pointing at the old branch.
        const current = useDocumentStore.getState().currentFilePath;
        if (current && remap(current) !== current) useDocumentStore.getState().setFilePath(remap(current));
        context.onFolderRenamed?.(path, next);
        const state = loadAppState();
        const updated = { ...state, recentFiles: [...new Set(state.recentFiles.map(remap))],
          lastOpenedFilePath: state.lastOpenedFilePath ? remap(state.lastOpenedFilePath) : null,
          settings: { ...state.settings, pinnedFolders: normalizePinnedFolders(state.settings.pinnedFolders.map(remap)) } };
        context.onStateChanged(updated);
        try { saveAppState(updated); } catch { context.notify.error({ title: "Preferences could not be saved", message: "The folder was renamed, but recent files and pinned folders could not be saved for the next launch." }); }
        return next;
      }),
      renameFile: (path: string) => run(async () => {
        const name = await requestInput({ title: "Rename file", label: "File name (.md)", initialValue: basename(path), confirmLabel: "Rename",
          validation: value => validEntryName(value) && /.+\.md$/i.test(value) ? null : "Enter a valid file name ending in .md." });
        if (!name || name === basename(path)) return;
        return relocate(path, parentDirectory(path), name);
      }),
      moveFile: (path: string, folder?: string) => run(async () => {
        const target = folder ?? await bridge.openFolderDialog();
        if (!target) return;
        return relocate(path, target);
      }),
      deleteFile: (path: string) => run(async () => {
        const approved = context.beforeDeletePath ? await context.beforeDeletePath(path) : true;
        if (!approved) return;
        if (!await confirm({ title: "Delete file?", message: `Permanently delete “${basename(path)}”?`, confirmLabel: "Delete", cancelLabel: "Cancel", variant: "danger" })) return;
        await bridge.deleteMarkdownDocument(path);
        context.onDeletedPath?.(path);
        if (!context.onDeletedPath && useDocumentStore.getState().currentFilePath === path) context.setEditorHtml(createNewUntitledDocument().html);
        context.onStateChanged(removeRecentFile(path));
        return path;
      }),
      createFolder: (parent: string) => run(async () => {
        const name = await requestInput({ title: "New folder", label: "Folder name", initialValue: "New folder", confirmLabel: "Create",
          validation: value => validEntryName(value) ? null : "Enter a valid folder name without path separators." });
        if (!name) return;
        return bridge.createBrowserDirectory(parent, name);
      }),
    };
  }, [context, lock, requestInput, confirm]);
}
