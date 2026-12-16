export interface EditorFontSettings {
  editorFontFamily: string | null;
  codeFontFamily: string | null;
}

export type ThemePreference = "system" | "light" | "dark";
export interface AppearanceSettings extends EditorFontSettings {
  theme: ThemePreference;
}

export interface AppSettings extends AppearanceSettings {
  reopenLastFileOnStartup: boolean;
  openFilesInNewTabs: boolean;
  pinnedFolders: string[];
}

export interface AppUiState {
  isOutlineVisible: boolean;
  outlineSidebarWidth: number;
  fileBrowserWidth: number;
}

export interface PersistedAppState {
  recentFiles: string[];
  lastOpenedFilePath: string | null;
  settings: AppSettings;
  ui: AppUiState;
}

const STORAGE_KEY = "mdedit.appState.v1";
const MAX_RECENT_FILES = 10;

const DEFAULT_STATE: PersistedAppState = {
  recentFiles: [],
  lastOpenedFilePath: null,
  settings: {
    theme: "system",
    editorFontFamily: null,
    codeFontFamily: null,
    reopenLastFileOnStartup: true,
    openFilesInNewTabs: true,
    pinnedFolders: [],
  },
  ui: {
    isOutlineVisible: true,
    outlineSidebarWidth: 240,
    fileBrowserWidth: 240,
  },
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/** Keep absolute picker paths in insertion order, with Windows path equivalence. */
export function pinnedFolderKey(path: string): string {
  const windows = /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path) || /^\/\/[^/]+\/[^/]+/.test(path);
  return (windows ? path.replace(/\\/g, "/").toLowerCase() : path).replace(/\/+$/, "") || "/";
}

export function normalizePinnedFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((path): path is string => {
    if (typeof path !== "string" || /[\x00-\x1f]/.test(path)) return false;
    const windows = /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path) || /^\/\/[^/]+\/[^/]+/.test(path);
    if (!windows && !path.startsWith("/")) return false;
    const key = pinnedFolderKey(path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeState(candidate: unknown): PersistedAppState {
  if (!candidate || typeof candidate !== "object") {
    return DEFAULT_STATE;
  }

  const draft = candidate as Partial<PersistedAppState> & {
    settings?: Partial<AppSettings>;
    ui?: Partial<AppUiState>;
  };

  return {
    recentFiles: isStringArray(draft.recentFiles)
      ? draft.recentFiles.slice(0, MAX_RECENT_FILES)
      : [],
    lastOpenedFilePath:
      typeof draft.lastOpenedFilePath === "string" ? draft.lastOpenedFilePath : null,
    settings: {
      theme: draft.settings?.theme === "light" || draft.settings?.theme === "dark" ? draft.settings.theme : "system",
      editorFontFamily: typeof draft.settings?.editorFontFamily === "string"
        ? draft.settings.editorFontFamily.trim() || null : null,
      codeFontFamily: typeof draft.settings?.codeFontFamily === "string"
        ? draft.settings.codeFontFamily.trim() || null : null,
      reopenLastFileOnStartup:
        draft.settings?.reopenLastFileOnStartup ??
        DEFAULT_STATE.settings.reopenLastFileOnStartup,
      pinnedFolders: normalizePinnedFolders(draft.settings?.pinnedFolders),
      openFilesInNewTabs: typeof draft.settings?.openFilesInNewTabs === "boolean"
        ? draft.settings.openFilesInNewTabs : true,
    },
    ui: {
      isOutlineVisible:
        draft.ui?.isOutlineVisible ?? DEFAULT_STATE.ui.isOutlineVisible,
      outlineSidebarWidth:
        typeof draft.ui?.outlineSidebarWidth === "number"
          ? Math.max(150, Math.min(600, draft.ui.outlineSidebarWidth))
          : DEFAULT_STATE.ui.outlineSidebarWidth,
      fileBrowserWidth: typeof draft.ui?.fileBrowserWidth === "number" && Number.isFinite(draft.ui.fileBrowserWidth)
        ? Math.max(170, Math.min(600, draft.ui.fileBrowserWidth)) : DEFAULT_STATE.ui.fileBrowserWidth,
    },
  };
}

export function loadAppState(): PersistedAppState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;

    return normalizeState(JSON.parse(raw));
  } catch {
    return DEFAULT_STATE;
  }
}

export function saveAppState(state: PersistedAppState): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function pushRecentFile(path: string): PersistedAppState {
  const state = loadAppState();
  const deduped = state.recentFiles.filter((entry) => entry !== path);
  const nextState: PersistedAppState = {
    ...state,
    recentFiles: [path, ...deduped].slice(0, MAX_RECENT_FILES),
    lastOpenedFilePath: path,
  };

  saveAppState(nextState);
  return nextState;
}

export function removeRecentFile(path: string): PersistedAppState {
  const state = loadAppState();
  const nextState: PersistedAppState = {
    ...state,
    recentFiles: state.recentFiles.filter((entry) => entry !== path),
    lastOpenedFilePath:
      state.lastOpenedFilePath === path ? null : state.lastOpenedFilePath,
  };

  saveAppState(nextState);
  return nextState;
}
