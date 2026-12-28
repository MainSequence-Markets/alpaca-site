// Explicit, opt-in. Sends one read-only prompt to the local Agent using the configured provider.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { PORTS } from "../scripts/dev-stack.mjs";

const origin = `http://127.0.0.1:${PORTS.site}`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on("response", response => {
    if (response.status() >= 400) errors.push([new URL(response.url()).pathname, response.status()]);
  });
  // This check must never open a hosted session or send the prompt to a hosted Agent.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith("/__mainsequence__")) {
      errors.push([url.pathname, "unexpected origin or platform proxy"]);
      return route.abort();
    }
    return route.continue();
  });
  for (const path of ["assets", "accounts", "bars", "signals", "rebalance-configurations", "portfolios"]) {
    await page.goto(origin + "/" + path);
    await expect(page.getByRole("columnheader").first()).toBeVisible({ timeout: 60000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, path);
    console.log("Rendered " + path);
  }
  const health = await (await page.request.get(origin + "/__agent__/health")).json();
  assert.equal(health.mode, "local");
  assert.deepEqual(health.local_mcp_applications, ["alpaca"]);
  await page.getByRole("button", { name: "Ask Alpaca Agent" }).click();
  const rail = page.getByRole("region", { name: "Alpaca Agent" });
  await expect(rail).toContainText("Local Alpaca tools");
  await expect(rail.getByRole("button", { name: "Model", exact: true })).toBeVisible();
  const proof = "ALPACA_OK_" + Date.now();
  const calls = rail.getByText(/Used alpaca MCP tool alpaca_query_assets/);
  const previous = await calls.count();
  const prompt = "Use alpaca_query_assets once, operation list, limit 1. Do not change data. " +
    "If the tool succeeded reply with exactly " + proof + " followed by the number of items on this page. Otherwise report the error.";
  await rail.getByRole("textbox").fill(prompt);
  await rail.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(rail.getByText(new RegExp("^" + proof + " [01]$")).last()).toBeVisible({ timeout: 120000 });
  await expect.poll(() => calls.count()).toBeGreaterThan(previous);
  assert.deepEqual(errors, []);
  console.log("Local Agent used alpaca_query_assets through MCP and returned a verified reply.");
} finally {
  await browser.close();
}
