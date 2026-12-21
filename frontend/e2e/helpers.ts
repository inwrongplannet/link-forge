import { randomBytes } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";

// Aliases and accounts are unique in the database, so every test makes its own.
export const unique = (prefix: string) => `${prefix}${randomBytes(4).toString("hex")}`;

export interface Account { username: string; email: string; password: string }

export function newAccount(): Account {
  const username = unique("e2e");
  return { username, email: `${username}@example.com`, password: randomBytes(12).toString("base64url") };
}

// The "Sign in" / "Create account" tabs share their names with the submit button.
export const submitButton = (page: Page) => page.locator("form button.primary");

export async function register(page: Page, account = newAccount()) {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Username").fill(account.username);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await submitButton(page).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  return account;
}

export const row = (page: Page, alias: string): Locator =>
  page.locator(".table .tr").filter({ has: page.getByRole("checkbox", { name: `Select ${alias}`, exact: true }) });

export async function fillLinkForm(page: Page, url: string, alias: string) {
  await page.getByLabel("Destination URL").fill(url);
  await page.getByLabel("Custom alias").fill(alias);
  await page.getByRole("button", { name: "Shorten" }).click();
}

export async function createLink(page: Page, url: string, alias = unique("a")) {
  await fillLinkForm(page, url, alias);
  await expect(row(page, alias)).toBeVisible();
  return alias;
}

/** Where the short link sends a visitor, without following the redirect. */
export async function visit(page: Page, alias: string) {
  const res = await page.request.get(`/${alias}`, { maxRedirects: 0 });
  return { status: res.status(), location: res.headers()["location"] };
}
