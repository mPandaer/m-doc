import { test, expect, type Page } from '@playwright/test';

const PASSWORD = 'e2e-password';

/** Log in from the library root, asserting the unauthenticated redirect first. */
async function login(page: Page) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByPlaceholder('访问口令').fill(PASSWORD);
  await page.getByRole('button', { name: '进入', exact: true }).click();
  await expect(page.getByRole('button', { name: '新建文档', exact: true })).toBeVisible();
}

/**
 * Create a fresh document with a unique title and put the cursor in the body.
 * The click on the body blurs the title field, which commits the title.
 */
async function createDoc(page: Page, title: string) {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const titleInput = page.getByPlaceholder('未命名文档');
  await expect(titleInput).toBeVisible();
  await titleInput.fill(title);
  await page.locator('.ProseMirror').click();
}

/**
 * Log in and create a document with two headings and enough text between them
 * that the second heading starts below the fold (so an outline jump scrolls).
 */
async function loginAndCreateDoc(page: Page, title: string) {
  await login(page);
  await createDoc(page, title);
  await page.keyboard.type('# 一');
  await page.keyboard.press('Enter');
  await page.keyboard.type('正文');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('填'.repeat(3000));
  await page.keyboard.press('Enter');
  await page.keyboard.type('## 二');
  await page.keyboard.press('Enter');
  await page.keyboard.type('结尾');
}

test('login, write, embed a whiteboard, draw in it, and keep it after reload', async ({
  page,
}) => {
  await login(page);
  await createDoc(page, 'E2E 白板文档');

  await page.keyboard.type('# 标题');
  await page.keyboard.press('Enter');
  await page.keyboard.type('正文内容');

  // `/` opens the slash menu at the start of a new line; choosing 白板 creates
  // the board and opens it. (The suggestion ends the previous line: a slash
  // typed mid-word does not trigger.)
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.getByRole('option', { name: '白板', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '白板编辑器' })).toBeVisible();

  const body = page.getByTestId('board-canvas');
  await expect(body).toBeVisible();
  // Excalidraw is lazy-loaded, so wait for its real canvas.
  const canvas = body.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  // Draw a rectangle: `r` selects the rectangle tool, then drag on the canvas.
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error('whiteboard canvas has no bounding box');
  const startX = box.x + box.width * 0.35;
  const startY = box.y + box.height * 0.35;
  await page.mouse.click(startX, startY);
  await page.keyboard.press('r');
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 180, startY + 120, { steps: 12 });
  await page.mouse.up();

  // Closing saves the scene and generates the card thumbnail before unmounting.
  await page.getByRole('button', { name: '关闭白板', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '白板编辑器' })).toBeHidden();

  await expect(page.getByText('白板 · 未命名', { exact: true })).toBeVisible();
  const thumbnail = page.locator('.whiteboard-card-thumb');
  await expect(thumbnail).toHaveAttribute('src', /\/api\/boards\/[^/]+\/thumbnail/);
  await expect
    .poll(() => thumbnail.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

  // The drawn element reached the server, not just the canvas.
  const src = await thumbnail.getAttribute('src');
  const boardId = /\/api\/boards\/([^/]+)\/thumbnail/.exec(src ?? '')?.[1];
  expect(boardId).toBeTruthy();
  const boardResponse = await page.request.get(`/api/boards/${boardId}`);
  expect(boardResponse.ok()).toBe(true);
  const board = (await boardResponse.json()) as { scene?: string };
  const elements = (JSON.parse(board.scene ?? '{}').elements ?? []) as Array<{
    type?: string;
  }>;
  expect(elements.some((element) => element.type === 'rectangle')).toBe(true);

  // Wait for the document autosave, then reload and check both text and card.
  await expect(page.locator('.doc-save-status')).toHaveText('已保存');
  await page.reload();
  await expect(page.locator('.ProseMirror')).toContainText('正文内容');
  await expect(page.getByText('白板 · 未命名', { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('.whiteboard-card-thumb')
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
});

test('outline jumps to a heading and export downloads a zip', async ({ page }) => {
  await loginAndCreateDoc(page, 'E2E 目录与导出文档');

  const outline = page.getByRole('navigation', { name: '目录' });
  const secondHeading = outline.getByRole('button', { name: '二', exact: true });
  await expect(secondHeading).toBeVisible();
  await secondHeading.click();
  await expect(outline.locator('.outline-item-active')).toHaveText('二');
  // The jump must scroll the editor column down to the second heading.
  await expect
    .poll(() => page.locator('.app-main').evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  await page.getByRole('menuitem', { name: '导出 Markdown', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
});
