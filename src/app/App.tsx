import FindBar, { openFind } from "../components/FindBar";
import { useAppTheme } from "../features/editor/useAppTheme";
import { useEditorZoom } from "../features/editor/useEditorZoom";
import { isTauri } from "@tauri-apps/api/core";
import SettingsDialog from "../components/SettingsDialog";
import { editorFontStyle } from "../lib/editorFontStyle";
import HelpDialog from "../components/HelpDialog";
import FolderSidebar from "../components/FolderSidebar";
import Layout from "../components/Layout";
import Toolbar from "../components/Toolbar";
import EditorArea from "../features/editor/Editor";
import StatusBar from "../components/StatusBar";
import DocumentTabs from "../components/DocumentTabs";

import { useDocumentStore } from "../stores/documentStore";
import { useEditorController } from "../features/editor/useEditorController";
import { AppUxProvider } from "../features/ux/useAppUx";

function AppContent() {
  const { zoom, selectZoom, viewportRef } = useEditorZoom();
  const { isDirty, currentFilePath, activeDocument, currentCanonicalMarkdown } = useDocumentStore();
  const {
    sourceMode, sourceText, sourceDocumentRevision, sourceCursor, sourceScrollTop, reportSourceCursor, changeSource, toggleSource, switchingMode,
    documentSwitching, sourceSelection, fileSearchNotice, dismissFileSearchNotice, showFileSearchInMarkdown, handleOpenSearchResult,
    sourceCanUndo, sourceCanRedo, undoSource, redoSource,
    activeDialog,
    showSettings,
    closeDialog,
    appearanceSettings,
    applySettings,
    togglePinnedFolder,
    fileBrowserWidth,
    handleFileBrowserWidthChange,
    editor,
    recentFiles,
    hasActiveDocument,
    isDragOver,
    handleNew,
    handleOpen,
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
    isOutlineVisible,
    handleToggleOutline,
    outlineSidebarWidth,
    handleOutlineWidthChange,
    tabs, activateTab, closeTab,
  } = useEditorController();

  const resolvedTheme = useAppTheme(appearanceSettings.theme);

  return (
    <Layout isDragOver={isDragOver}>
      <Toolbar
        sourceMode={sourceMode} onToggleSource={() => void toggleSource()} canToggleSource={hasActiveDocument && !switchingMode}
        onUndo={sourceMode ? undoSource : undefined} onRedo={sourceMode ? redoSource : undefined}
        canUndo={sourceCanUndo} canRedo={sourceCanRedo}
        onFind={() => openFind()}
        editor={sourceMode ? null : editor}
        zoom={zoom}
        onZoomChange={selectZoom}
        onNew={() => void handleNew()}
        onOpen={() => void handleOpen()}
        onReload={() => void handleReload()}
        onSave={() => void handleSave()}
        onSaveAs={() => void handleSaveAs()}
        onExportHtml={() => void handleExportHtml()}
        onExportPdf={() => void handleExportPdf()}
        onInsertLink={() => void handleInsertLink()}
        onRemoveLink={handleRemoveLink}
        onInsertImage={() => void handleInsertImage()}
        canReload={Boolean(currentFilePath)}
        highlightReload={activeDocument.hasExternalChangeWarning}
        activeCodeBlockLanguage={activeCodeBlockLanguage}
        onToggleCodeBlock={handleToggleCodeBlock}
        onSetCodeBlockLanguage={handleSetCodeBlockLanguage}
        isBrowserVisible={isBrowserVisible}
        onToggleBrowser={handleToggleBrowser}
        isOutlineVisible={isOutlineVisible}
        onToggleOutline={handleToggleOutline}
        onShowSettings={isTauri() ? undefined : showSettings}
      />
      <FindBar source={sourceMode ? { text: sourceText, onChange: changeSource } : undefined} editor={editor} enabled={hasActiveDocument} filePath={currentFilePath} documentKey={tabs.find(tab => tab.active)?.id ?? "none"} />
      {fileSearchNotice && <div role="status" className="file-search-editor-notice">
        <span>Could not verify the exact match from saved line {fileSearchNotice.line}. The document may have changed or the match may be hidden Markdown syntax.</span>{" "}
        {fileSearchNotice.canShowMarkdown && <button type="button" onClick={() => void showFileSearchInMarkdown()}>Show in Markdown</button>}{" "}
        <button type="button" aria-label="Dismiss search navigation notice" onClick={dismissFileSearchNotice}>Dismiss</button>
      </div>}
      <DocumentTabs tabs={tabs.map(tab => ({ ...tab, active: tab.id === tabs.find(item => item.active)?.id }))}
        onActivate={activateTab} onClose={id => void closeTab(id)} />
      <div className="workspace-main" style={editorFontStyle(appearanceSettings)}>
        <FolderSidebar
          visible={isBrowserVisible}
          pinnedFolders={appearanceSettings.pinnedFolders}
          onTogglePinnedFolder={togglePinnedFolder}
          width={fileBrowserWidth}
          onWidthChange={handleFileBrowserWidthChange}
          outlineWidth={isOutlineVisible ? outlineSidebarWidth : 0}
          location={browserLocation}
          operations={browserOperations}
          selectedFolder={selectedBrowserFolder}
          onSelectFolder={handleSelectBrowserFolder}
          folderRefresh={folderRefresh}
          currentFilePath={currentFilePath}
          onOpenFile={handleOpenBrowserFile}
          onOpenSearchResult={handleOpenSearchResult}
        />
        <EditorArea
          onFollowLink={href => void handleFollowLink(href)}
          sourceSelection={sourceSelection}
          sourceMode={sourceMode} sourceText={sourceText} sourceDocumentRevision={sourceDocumentRevision}
          onSourceChange={changeSource} onSourceCursor={reportSourceCursor} sourceCursor={sourceCursor} sourceScrollTop={sourceScrollTop}
          sourceReadOnly={documentSwitching}
          editor={editor}
          zoom={zoom}
          viewportRef={viewportRef}
          showEmptyState={!hasActiveDocument}
          recentFiles={recentFiles}
          onNew={() => void handleNew()}
          onOpen={() => void handleOpen()}
          onOpenRecent={(path) => void handleOpenRecent(path)}
          isOutlineVisible={isOutlineVisible}
          outlineSidebarWidth={outlineSidebarWidth}
          onOutlineWidthChange={handleOutlineWidthChange}
          documentKey={tabs.find(tab => tab.active)?.id ?? "none"}
        />
      </div>
      {activeDialog === "settings" && (
        <SettingsDialog settings={appearanceSettings} onApply={applySettings} onClose={closeDialog} />
      )}
      <HelpDialog theme={resolvedTheme} view={activeDialog === "settings" ? null : activeDialog} onClose={closeDialog} />
      <StatusBar
        editor={editor}
        source={sourceMode ? { text: sourceText, cursor: sourceCursor } : undefined}
        markdown={currentCanonicalMarkdown}
        isDirty={isDirty}
        filePath={currentFilePath}
        hasActiveDocument={hasActiveDocument}
        hasExternalChangeWarning={activeDocument.hasExternalChangeWarning}
        documentKey={tabs.find(tab => tab.active)?.id ?? "none"}
      />
    </Layout>
  );
}

export default function App() {
  return (
    <AppUxProvider>
      <AppContent />
    </AppUxProvider>
  );
}
