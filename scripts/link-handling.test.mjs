import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

// Browser IPC mocks exercise editor behavior; native URL opening/path validation
// remains covered by the Rust tests and requires a real desktop smoke test.
const home = [
  '# Home',
  '[Visible label](https://example.test/hidden?x=1&y=2)',
  '[**Formatted label**](https://example.test/formatted)',
  '[Email](mailto:hello@example.test)',
  '[Manual](./manual.md#žluťoučký-kůň-1)',
  '[Parent](../README.md)',
  '[Here](#home)',
  '[Missing anchor](#does-not-exist)',
  '[Missing file](./missing.md)',
  '[Program](./tool.exe)',
  '[PDF](./manual.pdf)',
  '[Javascript](javascript:alert%281%29)',
  '[Data](data:text/html,test)',
  '[Unknown](custom:target)',
  '`[Inline sample](https://example.test/inline-code)`',
  '```text\n[Fenced sample](https://example.test/fenced-code)\n```',
].join('\n\n');

async function start(browser, url, mode, newTabs = true, untitled = false) {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(({ home, newTabs, untitled }) => {
    localStorage.setItem('mdedit.appState.v1', JSON.stringify({ settings: { openFilesInNewTabs: newTabs } }));
    let id = 0;
    window.files = {
      '/docs/home.md': home,
      '/docs/manual.md': '# Manual\n\n[Back](./home.md)\n\n## Žluťoučký kůň\n\nFirst\n\n## Žluťoučký kůň\n\nSecond\n',
      '/README.md': '# Parent\n',
    };
    window.externalLinks = []; window.resolvedLinks = []; window.writes = [];
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback() { return ++id; },
      async invoke(command, args) {
        if (command === 'plugin:event|listen') return ++id;
        if (['plugin:event|unlisten', 'plugin:window|set_title'].includes(command)) return;
        if (command === 'get_launch_args') return untitled ? [] : ['/docs/home.md'];
        if (command === 'get_file_metadata') return { modifiedMs: 1 };
        if (command === 'read_text_file') {
          if (!(args.path in files)) throw new Error('File not found');
          return files[args.path];
        }
        if (command === 'save_text_file') { writes.push(args); files[args.path] = args.content; return; }
        if (command === 'open_external_link') { externalLinks.push(args); return; }
        if (command === 'resolve_markdown_link') {
          resolvedLinks.push(args);
          if (!args.documentPath) throw new Error('Save the current document before opening relative links.');
          const path = new URL(args.path, 'file://' + args.documentPath).pathname;
          if (!(path in files)) throw new Error('Markdown file not found: ' + args.path);
          return path;
        }
        throw new Error('Unsupported mock: ' + command);
      },
    };
  }, { home, newTabs, untitled });
  await page.goto(url);
  if (!untitled) await waitPath(page, 'home.md');
  else await page.getByRole('button', { name: 'New document (Ctrl/Cmd+N)', exact: true }).click();
  if (mode === 'source') await page.getByRole('button', { name: 'Toggle Markdown source', exact: true }).click();
  return page;
}
const waitPath = (page, name) => page.waitForFunction(name => document.querySelector('.status-path')?.textContent === name, name);
const source = page => page.getByRole('textbox', { name: 'Markdown source', exact: true });
async function point(page, mode, label) {
  if (mode === 'visual') {
    const link = page.locator('.ProseMirror a').filter({ hasText: label }).first();
    await link.scrollIntoViewIfNeeded();
    const box = await link.boundingBox();
    assert(box, `visible link ${label}`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  return source(page).evaluate((node, label) => {
    const offset = node.value.indexOf(label);
    if (offset < 0) throw new Error('Missing source label: ' + label);
    const before = node.value.slice(0, offset + Math.min(3, label.length));
    const lines = before.split('\n');
    const style = getComputedStyle(node);
    const lineHeight = parseFloat(style.lineHeight);
    node.scrollTop = Math.max(0, (lines.length - 1) * lineHeight - node.clientHeight / 2);
    node.scrollLeft = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d'); ctx.font = style.font;
    const box = node.getBoundingClientRect();
    return {
      x: box.left + parseFloat(style.paddingLeft) + ctx.measureText(lines.at(-1)).width,
      y: box.top + parseFloat(style.paddingTop) + (lines.length - 0.5) * lineHeight - node.scrollTop,
    };
  }, label);
}
async function hover(page, mode, label) {
  const p = await point(page, mode, label);
  await page.mouse.move(p.x, p.y);
  return p;
}
async function follow(page, mode, label) {
  const p = await hover(page, mode, label);
  await page.keyboard.down('Control');
  await page.mouse.click(p.x, p.y);
  await page.keyboard.up('Control');
}
async function errorAfter(page, action) {
  while (await page.getByRole('button', { name: 'Dismiss notification', exact: true }).count()) await page.getByRole('button', { name: 'Dismiss notification', exact: true }).first().click();
  await action();
  await page.locator('.toast-warning').waitFor();
  assert((await page.locator('.toast-warning').innerText()).trim().length > 5);
}

for (const mode of ['visual', 'source']) {
  test(`${mode}: link hover/edit/activation, local navigation and security`, async () => {
    const server = await createServer({ server: { host: '127.0.0.1', port: 24283, strictPort: false }, logLevel: 'error' });
    let browser;
    try {
      await server.listen();
      const executablePath = process.env.CHROMIUM_PATH ?? ['/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(existsSync);
      assert(executablePath, 'Install Chromium or set CHROMIUM_PATH');
      browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
      const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
      const page = await start(browser, url, mode);
      const tooltip = page.getByRole('tooltip');
      const original = mode === 'source' ? await source(page).inputValue() : await page.locator('.ProseMirror').innerHTML();
      const undo = page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)', exact: true });
      const undoBefore = await undo.isDisabled();
      await hover(page, mode, 'Visible label');
      assert.equal(await tooltip.count(), 0, 'tooltip has a hover delay');
      await tooltip.waitFor();
      assert((await tooltip.innerText()).includes('https://example.test/hidden?x=1&y=2'));
      assert((await tooltip.innerText()).includes('Ctrl + click to open link'));
      assert.equal(await page.locator('.status-dirty').innerText(), 'Saved');
      assert.equal(await undo.isDisabled(), undoBefore, 'hover creates no undo step');
      assert.equal(mode === 'source' ? await source(page).inputValue() : await page.locator('.ProseMirror').innerHTML(), original);
      const tipBox = await tooltip.boundingBox();
      assert(tipBox.x >= 0 && tipBox.y >= 0 && tipBox.x + tipBox.width <= 1800 && tipBox.y + tipBox.height <= 1100, 'tooltip stays inside the viewport');
      // Keep the pointer stationary to exercise mode reset rather than mouseleave.
      const toggle = page.getByRole('button', { name: 'Toggle Markdown source', exact: true });
      await toggle.evaluate(node => node.click());
      await tooltip.waitFor({ state: 'detached' });
      await toggle.evaluate(node => node.click());
      assert.equal(await page.locator('.status-dirty').innerText(), 'Saved');
      await page.mouse.move(5, 5);
      for (const label of ['Inline sample', 'Fenced sample']) {
        if (mode === 'source') await hover(page, mode, label);
        else await page.locator('.ProseMirror code').filter({ hasText: label }).hover();
        await page.waitForTimeout(500);
        assert.equal(await tooltip.count(), 0, 'code examples are not links');
      }
      const p = await hover(page, mode, 'Visible label');
      await page.keyboard.down('Control');
      await page.waitForFunction(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor === 'pointer', p);
      await page.keyboard.up('Control');
      await page.mouse.click(p.x, p.y);
      assert.deepEqual(await page.evaluate(() => externalLinks), []);
      await page.keyboard.type('X');
      await page.waitForFunction(() => document.querySelector('.status-dirty')?.textContent === 'Modified');
      await page.keyboard.press('Control+z');
      await page.waitForFunction(() => document.querySelector('.status-dirty')?.textContent === 'Saved');
      await follow(page, mode, 'Visible label');
      await page.waitForFunction(() => externalLinks.length === 1);
      await page.waitForTimeout(150);
      assert.deepEqual(await page.evaluate(() => externalLinks), [{ url: 'https://example.test/hidden?x=1&y=2' }]);
      assert.equal(page.url(), url, 'editor WebView stays on the app');
      await follow(page, mode, 'Formatted label');
      await follow(page, mode, 'Email');
      await page.waitForFunction(() => externalLinks.length === 3);
      assert.deepEqual(await page.evaluate(() => externalLinks.slice(1)), [{ url: 'https://example.test/formatted' }, { url: 'mailto:hello@example.test' }]);
      await follow(page, mode, 'Here');
      if (mode === 'source') await page.waitForFunction(() => document.querySelector('.source-editor').selectionStart === 0);
      else await page.waitForFunction(() => window.getSelection()?.anchorNode?.parentElement?.closest('h1')?.textContent === 'Home');
      assert.equal(await page.getByRole('tab').count(), 1);
      await errorAfter(page, () => follow(page, mode, 'Missing anchor'));
      await errorAfter(page, () => follow(page, mode, 'Missing file'));
      for (const label of ['Program', 'PDF', 'Javascript', 'Data', 'Unknown']) await errorAfter(page, () => follow(page, mode, label));
      assert.equal(await page.evaluate(() => externalLinks.length), 3, 'blocked links never reach native opener');
      await follow(page, mode, 'Manual');
      await waitPath(page, 'manual.md');
      if (mode === 'source') {
        await page.waitForFunction(() => {
          const node = document.querySelector('.source-editor');
          return node?.selectionStart === node?.value.lastIndexOf('## Žluťoučký kůň');
        });
      } else {
        await page.waitForFunction(() => {
          const heading = window.getSelection()?.anchorNode?.parentElement?.closest('h2');
          return heading && heading === [...document.querySelectorAll('.ProseMirror h2')].at(-1);
        });
      }
      assert.equal(await page.getByRole('tab').count(), 2);
      assert.deepEqual(await page.evaluate(() => resolvedLinks.find(item => item.path === './manual.md')), { documentPath: '/docs/home.md', path: './manual.md' });
      // Edit the target, then re-open it through a link: its tab/content must survive.
      if (mode === 'source') await source(page).press('Control+End');
      else await page.locator('.ProseMirror').press('Control+End');
      await page.keyboard.type('Unsaved target');
      await page.getByRole('tab', { name: 'home.md', exact: true }).click();
      await follow(page, mode, 'Manual');
      await waitPath(page, 'manual.md');
      assert.equal(await page.getByRole('tab').count(), 2);
      assert.equal(await page.locator('.status-dirty').innerText(), 'Modified');
      assert((mode === 'source' ? await source(page).inputValue() : await page.locator('.ProseMirror').innerText()).includes('Unsaved target'));
      await hover(page, mode, 'Back');
      await tooltip.waitFor();
      await page.getByRole('tab', { name: 'home.md', exact: true }).evaluate(node => node.click());
      await tooltip.waitFor({ state: 'detached' });
      await follow(page, mode, 'Parent');
      await waitPath(page, 'README.md');
      assert.equal(await page.evaluate(() => writes.length), 0);
      await page.close();

      const replace = await start(browser, url, mode, false);
      // Preserve links while making the source document dirty.
      const editable = mode === 'source' ? source(replace) : replace.locator('.ProseMirror');
      await editable.press('Control+End'); await replace.keyboard.type('Unsaved home');
      await follow(replace, mode, 'Manual');
      await replace.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await replace.locator('.status-path').innerText(), 'home.md');
      assert.equal(await replace.locator('.status-dirty').innerText(), 'Modified');
      await follow(replace, mode, 'Manual');
      await replace.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click();
      await waitPath(replace, 'manual.md');
      assert.equal(await replace.getByRole('tab').count(), 1, 'preference replaces active document');
      await replace.close();

      const untitled = await start(browser, url, mode, true, true);
      if (mode === 'source' && await source(untitled).count() === 0) await untitled.getByRole('button', { name: 'Toggle Markdown source', exact: true }).click();
      if (mode === 'source') await source(untitled).fill('[Relative](./manual.md)');
      else {
        await untitled.getByRole('button', { name: 'Toggle Markdown source', exact: true }).click();
        await source(untitled).fill('[Relative](./manual.md)');
        await untitled.getByRole('button', { name: 'Toggle Markdown source', exact: true }).click();
      }
      await errorAfter(untitled, () => follow(untitled, mode, 'Relative'));
      assert.equal(await untitled.evaluate(() => externalLinks.length), 0);
    } finally { await browser?.close(); await server.close(); }
  });
}
