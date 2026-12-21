import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createLink, fillLinkForm, newAccount, register, row, submitButton, unique, visit } from "./helpers";

// Destinations are pages of the app itself, so the tests never depend on the internet.
let destination: (name: string) => string;
test.beforeEach(({ baseURL }) => {
  destination = (name) => new URL(`/health?e2e=${name}`, baseURL).href;
});

test("register, sign out and sign in again", async ({ page }) => {
  const account = await register(page);
  await expect(page.locator("header")).toContainText(account.email);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await submitButton(page).click();

  await expect(page.locator("header")).toContainText(account.email);
  await expect(page.getByText("Shorten your first link")).toBeVisible();
});

test("a wrong password shows a message", async ({ page }) => {
  const account = await register(page);
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(newAccount().password);
  await submitButton(page).click();

  await expect(page.getByRole("alert")).toHaveText("That email and password don't match. Check them and try again.");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
});

test("create a link with an alias", async ({ page }) => {
  await register(page);
  const alias = await createLink(page, destination("alias"));

  await expect(row(page, alias).getByRole("link", { name: new RegExp(`/${alias}$`) })).toBeVisible();
  await expect(row(page, alias)).toContainText(destination("alias"));
  await expect(page.getByRole("status")).toContainText("Link created");
});

test("a reserved alias shows an error", async ({ page }) => {
  await register(page);
  await fillLinkForm(page, destination("reserved"), "health");

  await expect(page.getByRole("alert")).toHaveText("That alias is reserved. Pick another.");
  await expect(page.getByText("Shorten your first link")).toBeVisible();
});

test("opening the short link counts a click in analytics", async ({ page }) => {
  await register(page);
  const alias = await createLink(page, destination("click"));

  const popup = page.waitForEvent("popup");
  await row(page, alias).getByRole("link", { name: new RegExp(`/${alias}$`) }).click();
  const opened = await popup;
  await expect(opened).toHaveURL(destination("click"));
  await opened.close();

  await row(page, alias).getByRole("link", { name: "Analytics" }).click();
  const total = page.locator(".stat").filter({ hasText: "Total clicks" }).locator("b");
  // Clicks are written to the database in batches every 10 seconds.
  await expect(async () => {
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(total).toHaveText("1", { timeout: 1_000 });
  }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
});

test("edit the destination", async ({ page }) => {
  await register(page);
  const alias = await createLink(page, destination("before"));
  // Visiting first caches the link, so this also checks that editing clears the cache.
  expect((await visit(page, alias)).location).toBe(destination("before"));

  await row(page, alias).getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit link" });
  await dialog.getByLabel("Destination").fill(destination("after"));
  await dialog.getByRole("button", { name: "Save changes" }).click();

  await expect(dialog).toBeHidden();
  await expect(row(page, alias)).toContainText(destination("after"));
  expect((await visit(page, alias)).location).toBe(destination("after"));
});

test("switch a link off", async ({ page }) => {
  await register(page);
  const alias = await createLink(page, destination("off"));
  expect((await visit(page, alias)).status).toBe(302);

  await row(page, alias).getByRole("switch", { name: `Switch off ${alias}` }).click();

  await expect(row(page, alias).getByRole("switch", { name: `Switch on ${alias}` })).toHaveAttribute("aria-checked", "false");
  expect((await visit(page, alias)).status).toBe(410);
});

test("select several links and delete them", async ({ page }) => {
  await register(page);
  const kept = await createLink(page, destination("kept"));
  const first = await createLink(page, destination("first"));
  const second = await createLink(page, destination("second"));

  await page.getByRole("checkbox", { name: `Select ${first}` }).check();
  await page.getByRole("checkbox", { name: `Select ${second}` }).check();
  const bar = page.getByRole("region", { name: "Actions for selected links" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete 2 links?" }).getByRole("button", { name: "Delete 2 links" }).click();

  await expect(row(page, first)).toHaveCount(0);
  await expect(row(page, second)).toHaveCount(0);
  await expect(row(page, kept)).toBeVisible();
  expect((await visit(page, first)).status).toBe(404);
  expect((await visit(page, second)).status).toBe(404);
});

test("the QR dialog saves a PNG", async ({ page }, testInfo) => {
  await register(page);
  const alias = await createLink(page, destination("qr"), unique("qr"));

  await row(page, alias).getByRole("button", { name: "QR", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "QR code" });
  await expect(dialog.getByRole("img", { name: new RegExp(`QR code for .*/${alias}$`) })).toBeVisible();

  const downloading = page.waitForEvent("download");
  await dialog.getByRole("link", { name: "Download PNG" }).click();
  const download = await downloading;

  expect(download.suggestedFilename()).toBe(`${alias}-qr.png`);
  const saved = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(saved);
  const png = await readFile(saved);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  // The image's width and height, from the PNG header.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([320, 320]);
});
