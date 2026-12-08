# Agent guidelines

Guidelines for AI coding agents (and humans) working in this repository.

## Workflow
- Keep context focused: only load the scripts and dependencies relevant to the task.
- Checking your work (Node 22: `nvm use`):
  - `npm run check`: types (tsgo, the native TypeScript compiler, incremental) + oxlint, listing only problems in files changed vs HEAD. Takes seconds; run it once when a task is done, not after every edit. `-- --all` lists everything; `-- --types` / `-- --lint` runs one of the two.
  - Tests: run only the test files that cover your change, `npx jest --no-watchman <test file paths>`. Avoid `--findRelatedTests` (a shared file pulls in dozens of suites) and never run the full suite or `npm test` unless asked.
  - Do not run `tsc`, `npm run typecheck:tsc`, ESLint or full builds to check work; they are slow and tsgo reports the same errors.
- If you have any suggestions or other ideas for improving or adding features that could actually by useful, please add them to your message. 
- Any changes to the plugin API must be updated to ../docs as well. 
- `test/main/architecture.test.ts` enforces layering, import cycles and dead files. Run it after moving or deleting modules; only shrink its allowlists.

## Coding
- Write clean, readable code that follows the existing conventions. Keep it simple and maintainable, and simplify existing code where possible.
- Only implement what the task requires; avoid unnecessary code.
- Avoid duplication and remove code that is no longer needed.
- Keep changes small; reformat, deduplicate or remove code when that keeps a change lean.
- Write efficient code and avoid unnecessary overhead.
- Do not use Electron `safeStorage`; it can prompt users for their system password.

## UI (React)
- Split large components into smaller, reusable ones.
- Do not hardcode colors; use the Ant Design theme tokens.
- Use current Ant Design components. Do not use the deprecated `List` component, and only use `Alert` when it adds real value.
- Keep the UI consistent with the rest of the app.
- Avoid unnecessary re-renders. Only use `memo` when it is really needed.
- Do not use the `Drawer` component; use the side panel (`src/renderer/components/other/botSideBar/SidePanel.tsx`).
- Do not add useless text, subtitles, titles, tags, descriptions or labels to the UI. Only add them if it's really needed.

## Mobile app
The mobile app ([JNbot-mobile](https://github.com/usserwout/JNbot-mobile)) shares this backend; only the React layer differs. When changing the React UI here, make the same change in the mobile app. Mobile supports a subset of the desktop features, but shared features must behave the same.
