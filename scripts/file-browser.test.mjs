import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "vite";
import { chromium } from "playwright-core";

async function withFileBrowser(run) {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: false }, logLevel: "error" });
  let browser;
  try {
    await server.listen();
    const executablePath = process.env.CHROMIUM_PATH ?? ["/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
    assert(executablePath, 'Install Chromium or set CHROMIUM_PATH');
    browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.addInitScript(() => {
      if (!localStorage.getItem('mdedit.appState.v1')) localStorage.setItem('mdedit.appState.v1', JSON.stringify({ settings: { openFilesInNewTabs: false } }));
      let nextId = 0;
      const callbacks = new Map();
      window.menus = new Map();
      window.files = { '/work/a.md': 'Original text', '/work/dest/c.md': 'Keep target' };
      window.directories = new Set(['/', '/work', '/work/dest', '/work/notes.md', '/work/.md', '/work/stale.md']);
      files['/work/notes.md/inside.md'] = 'Inside';
      files['/work/.md/hidden.md'] = 'Hidden';
      window.created = [];
      window.failCreation = false;
      window.activateNew = () => {
        const file = [...menus.values()].findLast(menu => menu.options?.text === 'File');
        const item = file.options.items.find(item => item.id === 'file-new');
        callbacks.get(item.handler.id)({ index: 0, message: 'file-new' });
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback(fn) { const id = ++nextId; callbacks.set(id, fn); return id; },
        unregisterCallback(id) { callbacks.delete(id); },
        async invoke(command, args) {
          if (command === 'plugin:menu|new') {
            const id = args.options?.id ?? String(++nextId);
            menus.set(id, args);
            return [++nextId, id];
          }
          if (command === 'plugin:menu|set_as_app_menu') return null;
          if (command === 'plugin:event|listen') return ++nextId;
          if (['plugin:event|unlisten', 'plugin:window|set_title'].includes(command)) return;
          if (command === 'get_launch_args') return ['/work/a.md'];
          if (command === 'open_folder_dialog') return '/work/dest';
          if (command === 'list_markdown_directory') {
            const parent = path => path.slice(0, path.lastIndexOf('/')) || '/';
            return [...directories].filter(path => path !== args.path && parent(path) === args.path).map(path => ({ path, name: path.split('/').pop(), isDirectory: path !== '/work/stale.md' }))
              .concat(Object.keys(files).filter(path => parent(path) === args.path).map(path => ({ path, name: path.split('/').pop(), isDirectory: false })));
          }
          if (command === 'rename_browser_directory') {
            const target = args.source.slice(0, args.source.lastIndexOf('/') + 1) + args.name;
            if (directories.has(target) || target in files) throw 'Destination already exists';
            if (!directories.has(args.source)) throw 'Folder not found';
            if (window.holdRename) await new Promise(resolve => { window.completeRename = resolve; });
            const move = path => path === args.source || path.startsWith(args.source + '/')
              ? target + path.slice(args.source.length) : path;
            window.directories = new Set([...directories].map(move));
            window.files = Object.fromEntries(Object.entries(files).map(([path, text]) => [move(path), text]));
            return target;
          }
          if (command === 'relocate_markdown_document') {
            const path = args.folder + '/' + (args.name ?? args.source.split('/').pop());
            if (path in files) throw 'Destination already exists';
            files[path] = files[args.source]; delete files[args.source]; return path;
          }
          if (command === 'delete_markdown_document') { delete files[args.path]; return; }
          if (command === 'create_browser_directory') {
            const path = args.parent.replace(/\/$/, '') + '/' + args.name;
            if (directories.has(path)) throw 'Folder already exists';
            directories.add(path); return path;
          }
          if (command === 'save_text_file') { files[args.path] = args.content; return; }
          if (command === 'create_markdown_document') {
            if (failCreation) throw 'Folder is read-only';
            let index = 1, path;
            do { path = args.folder + '/Untitled' + (index === 1 ? '' : ' ' + index) + '.md'; index++; } while (path in files);
            files[path] = '';
            created.push(path);
            return path;
          }
          if (command === 'read_text_file') return files[args.path];
          if (command === 'get_file_metadata') return { modifiedMs: 1, isDirectory: directories.has(args.path) };
          throw new Error('Unsupported mock: ' + command);
        },
      };
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await run(page);
  } finally { await browser?.close(); await server.close(); }
}

// Simulate the native channel independently of the Rust traversal tests. Keep
// cancelled jobs around so that a late IPC message can be delivered deliberately.
async function openFileSearch(page) {
  page.setDefaultTimeout(6000);
  await page.locator('.status-path[title="/work/a.md"]').waitFor();
  await page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__;
    const invoke = api.invoke;
    window.searches = [];
    window.cancelled = [];
    api.invoke = async (command, args) => {
      if (command === 'cancel_file_search') { cancelled.push(args.jobId); return; }
      if (command !== 'start_file_search') return invoke(command, args);
      searches.push(args);
    };
    window.sendResults = (index, path, finish = true) => {
      const { jobId, query, onEvent, root } = searches[index];
      const matches = [];
      files[path].split(/\r?\n/).forEach((snippet, i) => {
        for (let start = snippet.indexOf(query); start >= 0; start = snippet.indexOf(query, start + query.length)) {
          const end = start + query.length;
          matches.push({ path, relativePath: path.slice(root.length + 1), value: query, line: i + 1,
            start, end, snippet, snippetStart: start, snippetEnd: end,
            linePrefix: snippet.slice(0, start), lineSuffix: snippet.slice(end) });
        }
      });
      const counts = { jobId, scannedFiles: 1, matchedFiles: 1, skippedFiles: 0, skippedDirectories: 0 };
      onEvent.onmessage({ ...counts, type: 'batch', matches });
      if (finish) onEvent.onmessage({ ...counts, type: 'done', status: 'completed' });
    };
  });
  await page.getByRole('button', { name: 'Toggle file browser', exact: true }).click();
  await page.locator('.folder-root[title="/work"]').waitFor();
  await page.locator('.folder-tree-item[title="/work/dest"]').click();
  await page.getByRole('button', { name: 'Search in files', exact: true }).click();
  return page.getByLabel('Search saved Markdown files', { exact: true });
}

test('#82 Cancels stale searches, preserves partial results and restores the expanded tree', () => withFileBrowser(async page => {
  const field = await openFileSearch(page);
  const results = page.locator('.file-search-match');
  await field.fill('Original');
  await field.press('Enter');
  await field.fill('target');
  await field.press('Enter');
  await page.waitForFunction(() => searches.length === 2 && cancelled.includes(searches[0].jobId));
  await page.evaluate(() => {
    sendResults(1, '/work/dest/c.md', false);
    sendResults(0, '/work/a.md');
  });
  await results.first().waitFor();
  assert.deepEqual(await results.locator('mark').allTextContents(), ['target']);
  await field.press('Escape');
  await page.waitForFunction(() => cancelled.includes(searches[1].jobId));
  await page.evaluate(() => sendResults(1, '/work/dest/c.md'));
  assert.equal(await results.count(), 1);
  await field.press('Escape');
  await page.locator('.folder-tree-item[title="/work/dest/c.md"]').waitFor();
}));

test('#82 Distinguishes unreadable roots, skipped files and stale results after navigation', () => withFileBrowser(async page => {
  const field = await openFileSearch(page);
  await field.fill('Original');
  await field.press('Enter');
  await page.waitForFunction(() => searches.length === 1);
  await page.evaluate(() => {
    const { jobId, onEvent } = searches[0];
    onEvent.onmessage({ type: 'done', jobId, status: 'error', error: 'Access denied',
      scannedFiles: 0, matchedFiles: 0, skippedFiles: 0, skippedDirectories: 0 });
  });
  await page.locator('.file-search-error').getByText(/Access denied/).waitFor();
  await page.getByRole('button', { name: 'Retry search' }).click();
  await page.waitForFunction(() => searches.length === 2);
  await page.evaluate(() => {
    const { jobId, onEvent } = searches[1];
    onEvent.onmessage({ type: 'done', jobId, status: 'completed', scannedFiles: 3,
      matchedFiles: 0, skippedFiles: 2, skippedDirectories: 1 });
  });
  const status = page.locator('.file-search-status');
  await status.filter({ hasText: /No matches/ }).waitFor();
  assert.match(await status.innerText(), /Incomplete results/i);
  await field.press('Enter');
  await page.waitForFunction(() => searches.length === 3);
  await page.getByRole('button', { name: 'Parent folder', exact: true }).click();
  await page.waitForFunction(() => cancelled.includes(searches[2].jobId));
  await page.evaluate(() => sendResults(2, '/work/a.md'));
  await page.locator('.folder-root[title="/"]').waitFor();
  assert.equal(await page.locator('.file-search-match').count(), 0);
}));

test('#82 Opens a formatted occurrence, distinguishes a hidden URL and selects its source range', () => withFileBrowser(async page => {
  const field = await openFileSearch(page);
  await page.evaluate(() => { files['/work/dest/c.md'] = '😀 **Praha** a [Praha](Praha.md)'; });
  await field.fill('Praha');
  await field.press('Enter');
  await page.waitForFunction(() => searches.length === 1);
  await page.evaluate(() => sendResults(0, '/work/dest/c.md'));
  const results = page.locator('.file-search-match');
  await results.nth(2).waitFor();
  await field.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('.status-path[title="/work/dest/c.md"]').waitFor();
  await page.waitForFunction(() => window.getSelection()?.toString() === 'Praha' &&
    window.getSelection().getRangeAt(0).intersectsNode(document.querySelector('.ProseMirror strong')));
  await results.nth(2).click();
  await page.getByRole('button', { name: 'Show in Markdown' }).click();
  const source = page.getByRole('textbox', { name: 'Markdown source', exact: true });
  await source.waitFor();
  await page.waitForFunction(() => {
    const input = document.activeElement;
    return input instanceof HTMLTextAreaElement && input.selectionStart === input.value.lastIndexOf('Praha')
      && input.selectionEnd === input.selectionStart + 5;
  });
  await source.press('Control+End');
  await source.press('Enter');
  await source.pressSequentially(' unsaved');
  await results.first().click();
  await page.waitForFunction(() => document.activeElement?.selectionStart === 5);
  assert.match(await source.inputValue(), / unsaved$/);
}));

test("file browser navigates, renames, moves, creates folders and confirms deletion", () => withFileBrowser(async page => {
    assert.deepEqual(await page.evaluate(async () => {
      const { parentDirectory } = await import('/src/lib/utils.ts');
      return ['/work/a.md', '/', 'C:\\notes\\a.md', 'C:\\', '\\\\server\\share\\a.md', '\\\\server\\share'].map(parentDirectory);
    }), ['/work', '/', 'C:\\notes', 'C:\\', '\\\\server\\share', '\\\\server\\share']);
    const row = path => page.locator('.folder-tree-item').filter({ has: page.locator('span') }).and(page.locator(`[title="${path}"]`));
    const waitPath = path => page.waitForFunction(path => document.querySelector('.status-path')?.getAttribute('title') === path, path);
    const dialog = page.getByRole('dialog');
    await waitPath('/work/a.md');
    await page.getByRole('button', { name: 'Toggle file browser', exact: true }).click();
    await page.getByRole('button', { name: 'work', exact: true }).waitFor();
    await row('/work/notes.md').click();
    await row('/work/notes.md/inside.md').waitFor();
    assert.equal(await row('/work/notes.md').getAttribute('aria-expanded'), 'true');
    await row('/work/.md').click();
    await row('/work/.md/hidden.md').waitFor();
    assert.equal(await page.locator('.status-path').getAttribute('title'), '/work/a.md');
    assert.equal(await dialog.count(), 0, 'folders never open a document or save dialog');
    // A stale file-like row is reclassified from actual filesystem metadata.
    await row('/work/stale.md').click();
    await page.locator('.folder-root[title="/work/stale.md"]').waitFor();
    assert.equal(await page.locator('.status-path').getAttribute('title'), '/work/a.md');
    await page.getByRole('button', { name: 'Parent folder', exact: true }).click();
    await row('/work/a.md').waitFor();
    await row('/work/a.md').click();
    await dialog.getByRole('textbox').fill('renamed.md');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await waitPath('/work/renamed.md');
    assert.equal(await page.evaluate(() => files['/work/a.md']), undefined);
    await page.locator('[contenteditable=true]').fill('Unsaved editor content');
    await row('/work/renamed.md').dragTo(row('/work/dest'));
    await waitPath('/work/dest/renamed.md');
    await row('/work/dest/renamed.md').waitFor();
    assert.equal(await page.locator('[contenteditable=true]').innerText(), 'Unsaved editor content');
    assert.equal(await page.locator('.status-dirty').innerText(), 'Modified');
    await page.getByRole('button', { name: 'Save file (Ctrl/Cmd+S)', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.status-dirty')?.textContent === 'Saved');
    assert((await page.evaluate(() => files['/work/dest/renamed.md'])).includes('Unsaved editor content'));
    await page.getByRole('button', { name: 'Toggle file browser', exact: true }).click();
    await page.getByRole('button', { name: 'Toggle file browser', exact: true }).click();
    await page.getByRole('button', { name: 'dest', exact: true }).waitFor();
    await row('/work/dest/renamed.md').waitFor();
    await row('/work/dest/renamed.md').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
    await dialog.getByRole('textbox').fill('c.md');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await page.getByText('Destination already exists', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await page.locator('.status-path').getAttribute('title'), '/work/dest/renamed.md');
    await row('/work/dest/renamed.md').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert(await page.evaluate(() => '/work/dest/renamed.md' in files));
    await page.locator('[contenteditable=true]').fill('Do not silently lose me');
    await row('/work/dest/renamed.md').press('Delete');
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.status-path')?.textContent === 'Untitled');
    assert.equal(await page.evaluate(() => '/work/dest/renamed.md' in files), false);
    await page.getByRole('button', { name: 'Parent folder', exact: true }).click();
    await page.getByRole('button', { name: 'work', exact: true }).waitFor();
    await page.getByRole('button', { name: 'New folder', exact: true }).click();
    await dialog.getByRole('textbox').fill('New notes');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await row('/work/New notes').waitFor();
    assert(await page.evaluate(() => directories.has('/work/New notes')));
    await page.getByRole('button', { name: 'Parent folder', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.folder-root')?.title === '/');
    assert(await page.getByRole('button', { name: 'Parent folder', exact: true }).isDisabled());
}));

test("pinned folders persist, support keyboard editing and preserve the tree on failed or stale navigation", async () => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: false }, logLevel: "error" });
  let browser;
  try {
    await server.listen();
    const executablePath = process.env.CHROMIUM_PATH ?? ["/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
    assert(executablePath, 'Install Chromium or set CHROMIUM_PATH');
    browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
    await page.addInitScript(() => {
      if (!localStorage.getItem('mdedit.appState.v1')) localStorage.setItem('mdedit.appState.v1', JSON.stringify({
        settings: { pinnedFolders: ['/one/notes', '/two/notes', '/missing', '/slow', '/slow-error'] },
      }));
      let nextId = 0;
      const callbacks = new Map();
      window.menus = new Map();
      window.isTauri = true;
      window.folderChoices = [];
      window.directoryCalls = [];
      window.pendingDirectories = {};
      window.availableMissing = false;
      window.activateSettings = () => {
        const view = [...menus.values()].findLast(menu => menu.options?.text === 'View');
        const item = view.options.items.find(item => item.id === 'view-settings');
        callbacks.get(item.handler.id)({ index: 0, message: item.id });
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback(fn) { const id = ++nextId; callbacks.set(id, fn); return id; },
        unregisterCallback(id) { callbacks.delete(id); },
        async invoke(command, args) {
          if (command === 'plugin:menu|new') {
            const id = args.options?.id ?? String(++nextId); menus.set(id, args); return [++nextId, id];
          }
          if (command === 'plugin:menu|set_as_app_menu') return null;
          if (command === 'plugin:event|listen') return ++nextId;
          if (['plugin:event|unlisten', 'plugin:window|set_title'].includes(command)) return;
          if (command === 'get_launch_args') return [];
          if (command === 'list_font_families') return ['Arial'];
          if (command === 'open_folder_dialog') return folderChoices.shift() ?? null;
          if (command === 'list_markdown_directory') {
            directoryCalls.push(args.path);
            if (args.path === '/missing' && !availableMissing) throw 'Drive disconnected';
            if (args.path === '/slow' || args.path === '/slow-error') return new Promise((resolve, reject) => {
              pendingDirectories[args.path] = { resolve, reject };
            });
            if (args.path === '/one/notes') return [{ path: '/one/notes/child', name: 'child', isDirectory: true }];
            return [{ path: args.path + '/file.md', name: 'file.md', isDirectory: false }];
          }
          throw new Error('Unsupported mock: ' + command);
        },
      };
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    // Legacy preferences and malformed storage need no user migration. Windows paths
    // compare case-insensitively; POSIX paths retain their case and insertion order.
    const normalized = await page.evaluate(async () => {
      const { loadAppState, normalizePinnedFolders } = await import('/src/services/appStateService.ts');
      const original = localStorage.getItem('mdedit.appState.v1');
      localStorage.setItem('mdedit.appState.v1', JSON.stringify({ settings: {} }));
      const legacy = loadAppState().settings.pinnedFolders;
      localStorage.setItem('mdedit.appState.v1', original);
      return { legacy, bad: normalizePinnedFolders('invalid'), paths: normalizePinnedFolders([
        null, 7, '', 'relative', 'C:relative', 'C:\\Notes', 'c:/notes/',
        '\\\\Server\\Share\\Notes', '//server/share/notes/', '/Notes', '/notes', '/notes/',
      ]) };
    });
    assert.deepEqual(normalized, { legacy: [], bad: [], paths: ['C:\\Notes', '\\\\Server\\Share\\Notes', '/Notes', '/notes'] });
    await page.getByRole('button', { name: 'Toggle file browser', exact: true }).click();
    const pins = page.getByRole('region', { name: 'Pinned folders', exact: true });
    const pin = path => pins.getByRole('button', { name: `Open pinned folder ${path}`, exact: true });
    await pin('/one/notes').waitFor();
    assert.equal(await page.locator('.folder-root').count(), 0, 'pins work before selecting a root');
    assert.deepEqual(await page.evaluate(() => directoryCalls), [], 'pin availability is checked only on activation');
    assert.equal(await pins.getByText('notes', { exact: true }).count(), 2);
    assert.equal(await pin('/one/notes').getAttribute('title'), '/one/notes');
    assert.equal(await pin('/two/notes').getAttribute('title'), '/two/notes');
    await page.getByRole('button', { name: 'New document (Ctrl/Cmd+N)', exact: true }).click();
    await page.locator('.ProseMirror').fill('Unsaved pinned folder test');
    await page.waitForFunction(() => document.querySelector('.status-dirty')?.textContent === 'Modified');
    const documentBefore = await page.locator('.ProseMirror').innerHTML();
    const tabsBefore = await page.getByRole('tab').allTextContents();
    await pin('/one/notes').press('Enter');
    await page.waitForFunction(() => document.querySelector('.folder-root')?.title === '/one/notes');
    await page.locator('.folder-tree-item[title="/one/notes/child"]').click();
    await page.locator('.folder-tree-item[title="/one/notes/child/file.md"]').waitFor();
    const togglePin = async (target, action) => {
      await target.click({ button: 'right' });
      await page.getByRole('menuitem', { name: action, exact: true }).click();
    };
    const savedPins = () => page.evaluate(() => JSON.parse(localStorage.getItem('mdedit.appState.v1')).settings.pinnedFolders);
    const child = page.locator('.folder-tree-item[title="/one/notes/child"]');
    await togglePin(child, 'Pin folder');
    await pin('/one/notes/child').waitFor();
    assert.equal((await savedPins()).at(-1), '/one/notes/child');
    await togglePin(child, 'Unpin folder');
    assert.equal(await pin('/one/notes/child').count(), 0);
    const root = page.locator('.folder-root');
    await togglePin(root, 'Unpin folder');
    assert.equal(await pin('/one/notes').count(), 0);
    await togglePin(root, 'Pin folder');
    assert.equal(await pin('/one/notes').count(), 1);
    assert.equal(await child.getAttribute('aria-expanded'), 'true');
    const treeBefore = await page.getByRole('navigation', { name: 'Markdown files' }).innerHTML();
    await pin('/missing').press('Space');
    await page.getByRole('alert').filter({ hasText: 'Drive disconnected' }).waitFor();
    assert.equal(await page.locator('.folder-root').getAttribute('title'), '/one/notes');
    assert.equal(await page.getByRole('navigation', { name: 'Markdown files' }).innerHTML(), treeBefore);
    assert.equal(await pin('/missing').count(), 1);
    await pin('/slow').click();
    await page.waitForFunction(() => !!pendingDirectories['/slow']);
    await pin('/two/notes').click();
    await page.waitForFunction(() => document.querySelector('.folder-root')?.title === '/two/notes');
    await page.evaluate(() => pendingDirectories['/slow'].resolve([]));
    await page.waitForFunction(() => !document.querySelector('.folder-message[role="status"]'));
    assert.equal(await page.locator('.folder-root').getAttribute('title'), '/two/notes');
    await pin('/slow-error').click();
    await page.waitForFunction(() => !!pendingDirectories['/slow-error']);
    await pin('/one/notes').click();
    await page.waitForFunction(() => document.querySelector('.folder-root')?.title === '/one/notes');
    await page.evaluate(() => pendingDirectories['/slow-error'].reject('Late failure'));
    await page.waitForFunction(() => !document.querySelector('.folder-message[role="status"]'));
    assert.equal(await page.getByRole('alert').count(), 0, 'stale errors cannot replace the current result');
    await page.evaluate(() => { availableMissing = true; });
    await pin('/missing').press('Enter');
    await page.waitForFunction(() => document.querySelector('.folder-root')?.title === '/missing');
    assert.equal(await page.locator('.ProseMirror').innerHTML(), documentBefore);
    assert.deepEqual(await page.getByRole('tab').allTextContents(), tabsBefore);
    assert.equal(await page.locator('.status-dirty').innerText(), 'Modified');

    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    const openSettings = async () => {
      await page.waitForFunction(() => [...menus.values()].some(menu => menu.options?.text === 'View'));
      await page.evaluate(() => activateSettings());
      await settings.waitFor();
    };
    const addFolder = async path => {
      await page.evaluate(path => folderChoices.push(path), path);
      await settings.getByRole('button', { name: 'Add folder…', exact: true }).press('Enter');
      await page.waitForFunction(() => ![...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Add folder…')?.disabled);
    };
    await openSettings();
    await addFolder(null);
    assert.equal(await settings.locator('.settings-pinned-folders li').count(), 5);
    await addFolder('/one/notes/');
    assert.equal(await settings.locator('.settings-pinned-folders li').count(), 5, 'duplicate picker paths are ignored');
    await addFolder('/added/notes');
    await settings.getByRole('button', { name: 'Remove pinned folder /two/notes', exact: true }).press('Enter');
    await settings.press('Escape');
    assert.equal(await pin('/two/notes').count(), 1);
    assert.equal(await pin('/added/notes').count(), 0, 'Escape discards draft additions and removals');
    await page.setViewportSize({ width: 640, height: 480 });
    await openSettings();
    const fontControl = settings.getByLabel('Editor font', { exact: true });
    await fontControl.scrollIntoViewIfNeeded();
    const fontBounds = await fontControl.boundingBox();
    const okBounds = await settings.getByRole('button', { name: 'OK', exact: true }).boundingBox();
    assert(fontBounds && fontBounds.y >= 0 && fontBounds.y + fontBounds.height <= 480, 'font controls remain reachable at small heights');
    assert(okBounds && okBounds.y >= 0 && okBounds.y + okBounds.height <= 480, 'OK stays visible at small heights');
    await addFolder('/added/notes');
    await settings.getByRole('button', { name: 'Remove pinned folder /two/notes', exact: true }).press('Space');
    await settings.getByRole('button', { name: 'OK', exact: true }).press('Enter');
    await pin('/added/notes').waitFor();
    assert.equal(await pin('/two/notes').count(), 0);
    const expected = ['/missing', '/slow', '/slow-error', '/one/notes', '/added/notes'];
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mdedit.appState.v1')).settings.pinnedFolders), expected);
    assert.deepEqual(await pins.locator('button').evaluateAll(nodes => nodes.map(node => node.title)), expected);
    assert.equal(await page.locator('.ProseMirror').innerHTML(), documentBefore);
    await page.reload();
    await page.getByRole('button', { name: 'Toggle file browser', exact: true }).click();
    await pin('/added/notes').waitFor();
    assert.deepEqual(await pins.locator('button').evaluateAll(nodes => nodes.map(node => node.title)), expected);
    await togglePin(pin('/missing'), 'Unpin folder');
    assert.equal(await pin('/missing').count(), 0);
    assert.deepEqual(await savedPins(), expected.slice(1));
    assert.deepEqual(await page.evaluate(() => directoryCalls), [], 'unpin works without loading an unavailable folder');
  } finally { await browser?.close(); await server.close(); }
});

test('#81 Files resizing, folder navigation and renaming preserve open documents', () => withFileBrowser(async page => {
  page.setDefaultTimeout(5000);
  const filesButton = page.getByRole('button', { name: 'Toggle file browser', exact: true });
  const browser = page.getByRole('complementary', { name: 'File browser' });
  const root = page.locator('.folder-root');
  const row = path => page.locator('.folder-tree-item[title="' + path + '"]');
  const menu = async (target, name) => {
    await target.click({ button: 'right' });
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const editor = page.locator('.ProseMirror');
  const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('mdedit.appState.v1')));
  const waitRoot = path => page.waitForFunction(path => document.querySelector('.folder-root')?.title === path, path);
  await page.locator('.status-path[title="/work/a.md"]').waitFor();
  await filesButton.click();
  await waitRoot('/work');
  const handle = page.getByRole('separator', { name: 'Resize file browser' });
  const width = async () => Math.round((await browser.boundingBox()).width);
  const initial = await width();
  await handle.press('ArrowRight');
  assert(await width() > initial);
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 95, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const resized = await width();
  assert(resized > initial + 70);
  await page.reload();
  await page.locator('.status-path[title="/work/a.md"]').waitFor();
  await filesButton.click();
  await waitRoot('/work');
  assert.equal(await width(), resized);
  await page.setViewportSize({ width: 640, height: 480 });
  await page.waitForFunction(() => document.querySelector('.editor-wrapper').clientWidth > 100);
  await page.setViewportSize({ width: 1600, height: 900 });

  await page.evaluate(() => {
    directories.add('/work/notes.md/sub');
    directories.add('/work/notes.md2');
    files['/work/notes.md/sub/second.md'] = 'Original second';
  });
  await page.getByRole('button', { name: 'Refresh folder' }).click();
  await menu(row('/work/notes.md2'), 'Pin folder');
  await row('/work/notes.md').dblclick();
  await waitRoot('/work/notes.md');
  assert.equal(await page.locator('.status-path').getAttribute('title'), '/work/a.md');
  await menu(root, 'Pin folder');
  await menu(row('/work/notes.md/sub'), 'Pin folder');
  await row('/work/notes.md/inside.md').click({ modifiers: ['Shift'] });
  await page.locator('.status-path[title="/work/notes.md/inside.md"]').waitFor();
  await editor.fill('First draft');
  await page.getByText('Modified', { exact: true }).waitFor();
  await row('/work/notes.md/sub').click();
  await row('/work/notes.md/sub/second.md').click({ modifiers: ['Shift'] });
  await page.locator('.status-path[title="/work/notes.md/sub/second.md"]').waitFor();
  await editor.fill('Second draft');
  await page.getByText('Modified', { exact: true }).waitFor();
  const input = page.getByRole('dialog', { name: 'Rename folder' }).getByRole('textbox');
  await menu(root, 'Rename…');
  await page.waitForFunction(() => document.querySelector('.dialog-input')?.value === 'notes.md');
  await input.press('Escape');
  await waitRoot('/work/notes.md');
  await menu(root, 'Rename…');
  await input.fill('dest');
  await input.press('Enter');
  await page.getByText('Destination already exists', { exact: true }).waitFor();
  assert.equal(await root.getAttribute('title'), '/work/notes.md');
  await menu(root, 'Rename…');
  await input.fill('Archive');
  await page.evaluate(() => { window.holdRename = true; });
  await input.press('Enter');
  await page.waitForFunction(() => !!window.completeRename);
  await page.keyboard.press('Control+s');
  assert.equal(await page.evaluate(() => files['/work/notes.md/sub/second.md']), 'Original second');
  await page.evaluate(() => { window.holdRename = false; window.completeRename(); });
  await waitRoot('/work/Archive');
  const state = await prefs();
  assert.deepEqual(state.settings.pinnedFolders, ['/work/notes.md2', '/work/Archive', '/work/Archive/sub']);
  assert(state.recentFiles.includes('/work/Archive/inside.md'));
  assert.equal(state.lastOpenedFilePath, '/work/Archive/sub/second.md');
  assert.equal(await editor.innerText(), 'Second draft');
  await editor.press('Control+s');
  await page.waitForFunction(() => files['/work/Archive/sub/second.md']?.includes('Second draft'));
  await page.locator('[role="tab"][title="/work/Archive/inside.md"]').click();
  assert.equal(await editor.innerText(), 'First draft');
  await editor.press('Control+s');
  await page.waitForFunction(() => files['/work/Archive/inside.md']?.includes('First draft'));
  assert.equal(await page.evaluate(() => Object.keys(files).some(path => path.startsWith('/work/notes.md/'))), false);
  await menu(row('/work/Archive/sub'), 'Rename…');
  await input.fill('Nested.md');
  await input.press('Enter');
  await row('/work/Archive/Nested.md').waitFor();
  await page.locator('[role="tab"][title="/work/Archive/Nested.md/second.md"]').waitFor();
  assert((await prefs()).settings.pinnedFolders.includes('/work/Archive/Nested.md'));
}));
