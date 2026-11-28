# Autosave Draft Refinement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move IndexedDB draft writes from every keystroke to the save cycle, fix the stale-base race on large-document unload, and clear the whiteboard save-error banner after a later successful save.

**Architecture:** Draft writes happen immediately before a real (non-keepalive) PUT; on success the draft is cleared when no newer edit exists, or rewritten with the server's advanced `updatedAt` when one does. `pagehide`/`beforeunload` still persist immediately. Whiteboard scene saves clear `saveError`/`closeFailed` on success. No server or API changes.

**Tech Stack:** React 18, Tiptap 3, IndexedDB draft store, Vitest + Testing Library (jsdom), existing Playwright E2E.

**Spec:** `docs/superpowers/specs/2026-11-29-autosave-draft-refine-design.md`

## Global Constraints

- No server, database, or API changes.
- `handleEditorChange` must not write a draft; drafts are written before a non-keepalive save and on `pagehide`/`beforeunload`.
- After a successful save: clear the draft only when `latestDocRef.current === doc`; otherwise rewrite it with `latestDocRef.current` and the returned `updatedAt`.
- Draft write failures are swallowed; the save must still proceed.
- Keepalive stays best-effort; it must not leave a draft with a stale base when a newer edit exists at success.
- Whiteboard: a successful `flushScene()` (debounced or close) clears `saveError` and `closeFailed`; a failed close keeps the modal open with the Chinese error and 重试/放弃修改.
- Existing 133 unit/integration tests, both typechecks, `pnpm build`, and 2 E2E tests must stay green.

## Review Focus

1. An edit lands while a save is in flight, then the page closes: the draft must hold the newest content and the advanced base, so reload restores it. (Task 1)
2. IndexedDB is unavailable or `put` rejects: the save must still reach the server. (Task 1)
3. A successful save must clear the draft only when no newer edit exists; a newer edit must cause a rewrite, not a clear. (Task 1)
4. Whiteboard close fails, then a later background save succeeds: the error banner and 重试/放弃修改 must disappear. (Task 2)
5. Whiteboard retry fails again: the modal must stay open with the error, not close. (Task 2)

## File Structure

- `client/src/pages/DocPage.tsx` — draft lifecycle moves into `saveContent`; `handleEditorChange` stops persisting.
- `client/src/editor/WhiteboardModal.tsx` — clear save-error state on successful scene saves.
- `client/test/docpage.test.tsx` — draft timing, race, failure, clear tests.
- `client/test/whiteboard-modal.test.tsx` — banner-clear and double-failure tests.

---

### Task 1: Draft writes follow the save cycle

**Files:**
- Modify: `client/src/pages/DocPage.tsx` (`saveContent`, `handleEditorChange`)
- Test: `client/test/docpage.test.tsx`

**Interfaces:**
- Consumes: `draftStore`, `isDraftNewer`, `api.saveContent`, `latestDocRef`, `currentUpdatedAtRef`.
- Produces: no public API change. `POST`/`PUT` behavior unchanged; only the draft write timing/clear/rewrite changes.

- [ ] **Step 1: Write the failing tests**

Add four tests to `client/test/docpage.test.tsx` (use the existing `docNode`, `jsonResponse`, `putBodies`, and render pattern):

```tsx
it('writes the draft once per save, not on every keystroke', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  await store.clear('a');
  const putSpy = vi.spyOn(store, 'put');

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  const editable = document.querySelector('.tiptap') as HTMLElement;
  await user.click(editable);
  await user.type(editable, 'X');

  // The debounce has not fired yet: no draft write should have happened.
  expect(putSpy).not.toHaveBeenCalled();
  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1), { timeout: 2000 });
});

it('clears the draft after a successful save with no newer edit', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  await store.clear('a');

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  await user.click(document.querySelector('.tiptap') as HTMLElement);
  await user.type(document.querySelector('.tiptap') as HTMLElement, 'X');

  await waitFor(async () => {
    expect(await store.get('a')).toBeNull();
  }, { timeout: 2000 });
});

it('keeps the newest content and advanced base when an edit lands during a save', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  await store.clear('a');

  let resolvePut: ((value: Response) => void) | undefined;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === '/api/nodes/a' && (!init || !init.method)) {
      return Promise.resolve(jsonResponse(docNode('a', '内容A')));
    }
    if (url === '/api/nodes/a/content' && init?.method === 'PUT') {
      return new Promise<Response>((resolve) => { resolvePut = resolve; });
    }
    return Promise.resolve(jsonResponse({ updatedAt: 99 }));
  });

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  const editable = document.querySelector('.tiptap') as HTMLElement;
  await user.click(editable);
  await user.type(editable, 'X');

  await waitFor(() => expect(resolvePut).toBeTruthy(), { timeout: 2000 });
  await user.type(editable, 'Y');
  resolvePut!(jsonResponse({ updatedAt: 100 }));

  await waitFor(async () => {
    const draft = await store.get('a');
    expect(JSON.stringify(draft?.content)).toContain('Y');
    expect(draft?.baseUpdatedAt).toBe(100);
  }, { timeout: 2000 });
});

it('still saves when the draft store write fails', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('idb down'));

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  const editable = document.querySelector('.tiptap') as HTMLElement;
  await user.click(editable);
  await user.type(editable, 'X');

  await waitFor(() => {
    expect(putBodies('/api/nodes/a/content')).toHaveLength(1);
  }, { timeout: 2000 });
  expect(putBodies('/api/nodes/a/content')[0]).toContain('"text":"X"');
});
```

If `renderDoc` does not exist yet, extract the existing `MemoryRouter` render block into a small local helper first (same markup as the current tests).

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run client/test/docpage.test.tsx`
Expected: the four new tests fail — current code writes a draft on every change, never rewrites with the advanced base, and does not tolerate a rejected `put`.

- [ ] **Step 3: Implement the draft lifecycle in `DocPage.tsx`**

In `saveContent`, before `api.saveContent` (skip for keepalive):

```ts
if (!saveOptions?.keepalive) {
  try {
    const store = await draftStore;
    await store.put({
      nodeId: id,
      content: doc,
      baseUpdatedAt: currentUpdatedAtRef.current,
      savedAt: Date.now(),
    });
  } catch {
    // Draft persistence is best-effort; the save must still proceed.
  }
}
```

After a successful response, replace the current clear block with:

```ts
currentUpdatedAtRef.current = updatedAt;
conflictUpdatedAtRef.current = null;
try {
  const store = await draftStore;
  if (latestDocRef.current === doc) {
    dirtyRef.current = false;
    await store.clear(id);
  } else {
    await store.put({
      nodeId: id,
      content: latestDocRef.current,
      baseUpdatedAt: updatedAt,
      savedAt: Date.now(),
    });
  }
} catch {
  // A failed clear/rewrite leaves a comparable draft; the next load decides.
}
```

Then remove `persistDraft()` from `handleEditorChange`; keep it on `pagehide`/`beforeunload`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run client/test/docpage.test.tsx`
Expected: PASS (all DocPage tests).

- [ ] **Step 5: Run the full suite and typecheck**

Run: `pnpm test && pnpm exec tsc --noEmit`
Expected: 30 files / ≥137 tests pass; no type errors.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/DocPage.tsx client/test/docpage.test.tsx
git commit -m "fix: write drafts on the save cycle and keep the newest base"
```

---

### Task 2: Clear the whiteboard save-error banner on success

**Files:**
- Modify: `client/src/editor/WhiteboardModal.tsx`
- Test: `client/test/whiteboard-modal.test.tsx`

**Interfaces:**
- Consumes: existing `flushScene`, `saveError`, `closeFailed`.
- Produces: a successful scene save clears `saveError`/`closeFailed`; failure behavior unchanged.

- [ ] **Step 1: Write the failing tests**

```tsx
it('clears a failed-close banner after a later background save succeeds', async () => {
  vi.mocked(api.updateBoard).mockRejectedValueOnce(new Error('network'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  expect(await screen.findByText('白板保存失败，请重试')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();

  // A later edit schedules a background save; the mock now succeeds.
  await userEvent.click(screen.getByRole('button', { name: '触发文件' }));
  await waitFor(() => expect(screen.queryByText('白板保存失败，请重试')).toBeNull(), {
    timeout: 2000,
  });
  expect(onClose).not.toHaveBeenCalled();
});

it('keeps the modal open when retry fails again', async () => {
  vi.mocked(api.updateBoard).mockRejectedValue(new Error('network'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  await screen.findByText('白板保存失败，请重试');
  await userEvent.click(screen.getByRole('button', { name: '重试' }));

  expect(await screen.findByText('白板保存失败，请重试')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run client/test/whiteboard-modal.test.tsx`
Expected: the banner remains after the background save; the second test currently passes only if retry keeps the modal open (it should already) — if it passes, keep it as a regression pin.

- [ ] **Step 3: Clear the error state on successful saves**

In `scheduleSave`, after a successful `flushScene()`:

```ts
void flushScene()
  .then(() => {
    setSaveError(null);
    setCloseFailed(false);
  })
  .catch(() => setSaveError('白板保存失败，请重试'));
```

In `handleClose`, after `await flushScene()` succeeds and before `saveThumbnail`, call `setSaveError(null); setCloseFailed(false);` (so a successful retry also clears the prior failure).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run client/test/whiteboard-modal.test.tsx`
Expected: PASS (all modal tests).

- [ ] **Step 5: Run the full suite, typecheck, build, and E2E**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm exec tsc -p tsconfig.server.json --noEmit && pnpm build && pnpm test:e2e`
Expected: all green; port 4173 free afterwards.

- [ ] **Step 6: Commit**

```bash
git add client/src/editor/WhiteboardModal.tsx client/test/whiteboard-modal.test.tsx
git commit -m "fix: clear whiteboard save errors after a successful save"
```

---

## Self-Review

- Spec §4.1–4.3 map to Task 1 (draft timing/clear/rewrite) and Task 2 (banner); §4.4 (keepalive/unload) stays unchanged and is pinned by the existing unload/restore tests plus Review Focus 1.
- Type consistency: `DraftRecord { nodeId, content, baseUpdatedAt, savedAt }` and `draftStore.put/get/clear` are unchanged; no new public types.
- Review Focus tests: 1 and 3 in Task 1 (race + clear), 2 in Task 1 (put rejection), 4 and 5 in Task 2.
- No server/API changes; no new dependencies.
