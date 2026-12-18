import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:3000";
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  permissions: ["clipboard-read", "clipboard-write"],
});
const page = await context.newPage();

try {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.locator("#select-files").waitFor();
  await page.locator("#file-input").setInputFiles({
    name: "browser-smoke.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("browser smoke upload"),
  });
  await page.locator(".file-card[data-file-id]").waitFor();
  assert.match(await page.locator("#file-grid").textContent(), /browser-smoke\.txt/);

  await page.locator('.file-card[data-file-id]').filter({ hasText: "browser-smoke.txt" }).locator('button[data-action="view"]').click();
  await page.locator("#file-viewer-modal").waitFor({ state: "visible" });
  assert.equal(await page.locator("#file-viewer-content").textContent(), "browser smoke upload");
  await page.locator("#file-viewer-close").click();

  await page.locator("#file-input").setInputFiles({
    name: "browser-smoke.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Markdown 标题\n\n第一行\n第二行\n\n- 列表项目"),
  });
  await page.locator('.file-card[data-file-id]').filter({ hasText: "browser-smoke.md" }).waitFor();
  await page.locator('.file-card[data-file-id]').filter({ hasText: "browser-smoke.md" }).locator('button[data-action="view"]').click();
  await page.locator("#file-viewer-modal").waitFor({ state: "visible" });
  assert.equal(await page.locator("#file-viewer-content h1").textContent(), "Markdown 标题");
  assert.equal(await page.locator("#file-viewer-content li").textContent(), "列表项目");
  assert.match(await page.locator("#file-viewer-content").innerHTML(), /第一行<br>第二行/);
  await page.locator("#file-viewer-close").click();

  await page.evaluate(() => navigator.clipboard.writeText("browser smoke right-click paste"));
  await page.locator("#drop-zone").click({ button: "right", position: { x: 120, y: 120 } });
  await page.locator("#paste-context-menu").waitFor({ state: "visible" });
  await page.locator("#paste-context-action").click();
  await page.waitForFunction(() => document.querySelectorAll(".file-card").length >= 3);
  assert.match(await page.locator("#file-grid").textContent(), /粘贴文本-/);

  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "browser smoke pasted text");
    document.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true,
      clipboardData: dataTransfer,
    }));
  });
  await page.waitForFunction(() => document.querySelectorAll(".file-card").length >= 3);
  assert.match(await page.locator("#file-grid").textContent(), /粘贴文本-/);

  await page.locator('[data-view="list"]').click();
  assert.equal(await page.locator("#file-grid").getAttribute("data-view"), "list");
  console.log("Browser smoke passed");
} finally {
  await browser.close();
}
