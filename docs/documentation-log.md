# Documentation review log

Every commit must update relevant documentation. When a change does not alter documented behavior or workflows, record the review here instead of making an unrelated content edit. See [CONTRIBUTING.md](../CONTRIBUTING.md).

| Date | Change subject | Documents reviewed / updated | Result |
|---|---|---|---|
| 2026-12-16 | Undo overflow regression test | Czech and English user guides, README | Use a 320 px viewport to move Undo into overflow after the toolbar was compacted. Only the test window size changed, so the documented controls and behavior remain accurate. |
| 2026-11-23 | Add bilingual offline Help and About | Czech/English user guides, README, contribution/agent instructions, product website, release snapshot notice and TC analysis | Replaced the outdated guide, documented current workflows and limitations, bundled Help, exposed version/license information and corrected stale MIT claims to match LICENSE. |
| 2026-11-23 | Add session-only editor zoom | Czech/English user guides, README and both product website languages | Documented the 50–200% selector, Ctrl+wheel scope, session lifetime, startup reset and unchanged document/export state. |
| 2026-12-02 | Open multiple documents in tabs (Issue #75) | Czech/English user guides, README and both product website languages | Documented independent editing sessions, tab close prompts, keyboard navigation, file-browser preference and Shift-click replacement. Website identifies the feature as development after 1.3.0. |
| 2026-12-02 | Release mdedit 1.4.0 | Release notes, README, Czech/English user guides, both product website languages and release workflow | Published the changes since 1.3.0, updated download metadata and included the tab regression in release CI. |

Validation for the Help/About update: 15 browser regression tests passed across Help, editor actions, file management, document switching, toolbar, PDF and Mermaid. TypeScript and the production frontend build passed; both guides and the license were verified in the generated JavaScript bundle. Native menu/window calls were exercised with mocked Tauri IPC; this is not a claim of native desktop GUI validation.
