import { expect, test } from "@playwright/test";

test("immediate decisions omit calendar event fields and retain an editable name", async ({ page }) => {
  await page.goto("/rebalance-configurations");
  await page.getByRole("button", { name: "Create rebalance configuration", exact: true }).click();
  const form = page.locator("form.workflow-form");
  await form.getByLabel("Name").fill("Observe each change");
  await form.getByRole("button", { name: "Strategy" }).click();
  await page.getByRole("option", { name: /Immediate Signal/ }).click();
  await expect(form.getByLabel("Market event")).toHaveCount(0);
  await expect(form.getByLabel("Cadence")).toHaveCount(0);
  const write = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/portfolio-rebalance-configurations"));
  await form.getByRole("button", { name: "Create configuration" }).click();
  expect((await write).postDataJSON()).toEqual({
    name: "Observe each change", description: null, strategy: "immediate_signal",
    calendar_identifier: "NYSE", session_label: "regular",
  });
  const row = page.getByRole("row", { name: /Observe each change/ });
  await expect(row).toContainText("Immediate Signal");
  await expect(row).not.toContainText("Market close");
});

test("Bars resolves once, scopes the history and waits for the update outcome", async ({ page }) => {
  const base = "**/v1/market-data/bar-configurations/bars-existing/actions/";
  const identifier = "ALPACA::11111111-1111-4111-8111-111111111111";
  let resolves = 0;
  let submissions = 0;
  let polls = 0;
  await page.route(base + "resolve", async route => {
    resolves++;
    await route.fulfill({ json: {
      configuration: { name: "Daily paper holdings", uid: "bars-existing", enabled: true },
      asset_count: 1, asset_uids: ["asset-aapl"], asset_identifiers: [identifier],
      dataset: { uid: "dataset-bars", frequency_id: "1d", feed: "sip", adjustment: "raw", row_count: 120,
        earliest_observation: "2026-04-01T20:00:00Z", latest_observation: "2026-10-01T20:00:00Z" },
    } });
  });
  await page.route("**/datasets/dataset-bars", route => route.fulfill({ json: { row_count: 121 } }));
  await page.route("**/datasets/dataset-bars/observations?*", async route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("asset_identifier")).toBe(identifier);
    expect(params.get("ordering")).toBe("-time_index");
    await route.fulfill({ json: {
      items: [{ time_index: "2026-09-11T20:00:00Z", open: 100, close: 102.25, high: 104, low: 98, volume: 420 }],
      pageInfo: { totalItems: 1, hasNextPage: false, hasPreviousPage: false },
    } });
  });
  await page.route(base + "update", async route => {
    submissions++;
    expect(route.request().postDataJSON()).toEqual({});
    await route.fulfill({ status: 202, json: { job_run_uid: "bar-run", configuration_uid: "bars-existing",
      status: "QUEUED", status_url: "/v1/operations/job-runs/bar-run", poll_after_ms: 300 } });
  });
  await page.route("**/v1/operations/job-runs/bar-run", async route => {
    polls++;
    await route.fulfill({ json: { uid: "bar-run", status: polls === 1 ? "RUNNING" : "SUCCEEDED" } });
  });
  await page.goto("/bars");
  await page.getByText("Daily paper holdings", { exact: true }).click();
  await expect(page.getByText("102.25")).toBeVisible();
  expect(submissions).toBe(0);
  const update = page.getByRole("button", { name: "Update bars" });
  await update.click();
  await expect(update).toBeDisabled();
  await expect(page.getByText(/Daily paper holdings · SUCCEEDED/)).toBeVisible();
  await expect(page.getByText(/121 rows/)).toBeVisible();
  expect([resolves, submissions, polls]).toEqual([1, 1, 2]);
});

test("a failed account sync is visible even on HTTP 200 and a deferred allocation keeps the snapshot", async ({ page }) => {
  let syncs = 0;
  await page.route("**/v1/accounts/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/actions/sync", async route => {
    syncs++;
    expect(route.request().postData()).toBeNull();
    const timestamp = "2026-10-01T20:00:00Z";
    const failed = syncs === 1;
    const status = failed ? "failed" : "succeeded";
    await route.fulfill({ json: {
      action:"account_sync", operation_uid:"44444444-4444-4444-8444-44444444444"+syncs,
      request:{account_uid:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}, status, current_step:null,
      created_at:timestamp, updated_at:timestamp, completed_at:timestamp,
      steps:[{key:"capture_holdings",label:"Capture holdings",status}],
      error:failed ? {code:"positions_unavailable",message:"Positions unavailable"} : null,
      result:failed ? null : {
        account_uid:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",holdings_set_uid:"33333333-3333-4333-8333-333333333333",
        holdings_rows:2,time_index:timestamp,lines:[],allocation_applied:false,
        allocation_deferred:{code:"portfolio_rebalance_pending",message:"Awaiting a rebalance",
          portfolios:[{portfolio_uid:"55555555-5555-4555-8555-555555555555", first_rebalance_at:"2026-10-02T13:30:00Z",recorded:false}]},
      },
    } });
  });
  await page.goto("/accounts");
  await page.getByText("Paper account", { exact: true }).first().click();
  const sync = page.getByRole("button", { name: "Sync holdings" });
  await sync.click();
  const dialog = page.getByRole("dialog", { name: "Account sync failed" });
  await expect(dialog).toContainText("Positions unavailable");
  await dialog.getByRole("button").last().click();
  await sync.click();
  await expect(page.getByText(/Snapshot saved/)).toBeVisible();
  await expect(page.getByText(/Allocation deferred/)).toBeVisible();
  await expect(page.getByText(/Pending first rebalance/)).toContainText("2026-10-02T13:30:00Z");
  const history = page.waitForRequest(req => new URL(req.url()).pathname.endsWith("/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/holdings"));
  await page.getByRole("button", { name: "View holdings history" }).click();
  expect(new URL((await history).url()).searchParams.get("ordering")).toBe("-time_index");
  await expect(page.getByRole("row", { name: /USD/ }).first()).toBeVisible();
  expect(syncs).toBe(2);
});

test("successful portfolio runs can await rebalance, failures never report completion", async ({ page }) => {
  await page.route("**/v1/portfolio-configurations/portfolio-config-existing/runs?*", route =>
    route.fulfill({ json: [{ uid: "first", status: "SUCCEEDED", execution_start: "2026-01-02T00:00:00Z",
      first_rebalance: { rebalanced: false, first_rebalance_at: null, message: "The next eligible session has not closed." } }] }));
  // Keep this failed submission isolated from the shared host's successful runs.
  await page.route("**/v1/portfolio-configurations/portfolio-config-existing/actions/run", route =>
    route.fulfill({ status: 202, json: {
      configuration_uid: "portfolio-config-existing", job_run_uid: "no-coverage", status: "PENDING",
      status_url: "/v1/operations/job-runs/no-coverage", poll_after_ms: 250,
    } }));
  await page.route("**/v1/operations/job-runs/no-coverage", route => route.fulfill({ json: {
    uid: "no-coverage", status: "FAILED", error: { message: "Price coverage missing" },
  } }));
  await page.goto("/portfolios");
  await page.getByText("Daily momentum portfolio", { exact: true }).click();
  await page.getByText("Recent portfolio runs").click();
  await expect(page.getByText("The next eligible session has not closed.")).toBeVisible();
  await page.getByRole("button", { name: "Back to portfolios" }).click();
  await page.getByRole("row", { name: /Daily momentum portfolio/ }).getByRole("button", { name: "Run now" }).click();
  await expect(page.getByText("Price coverage missing")).toBeVisible();
  await expect(page.getByText("Complete", { exact: true })).toHaveCount(0);
});

test("account lookups reach the next page, a retryable startup read backs off and writes are never replayed", async ({ page }) => {
  const offsets: number[] = [];
  let writes = 0;
  const starting = { status: 503, headers: { "Retry-After": "0" },
    json: { detail: { code: "dependency_starting", message: "Markets is starting", retryable: true } } };
  await page.route("**/v1/accounts?*", async route => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
    offsets.push(offset);
    if (offsets.length === 1) return route.fulfill(starting);
    await route.fulfill({ json: {
      items: Array.from({ length: offset ? 1 : 100 }, (_, index) => ({
        uid: "row-" + (offset + index), account_uid: "account-" + (offset + index), account_is_active: true, account_name: "Paper " + (offset + index), is_paper: true, unique_identifier: "id",
      })),
      pageInfo: { totalItems: 101, pageIndex: offset / 100, pageSize: 100, hasNextPage: !offset, hasPreviousPage: !!offset },
    } });
  });
  await page.route("**/v1/market-data/bar-configurations/*/actions/resolve", route => {
    writes++;
    return route.fulfill(starting);
  });
  await page.goto("/bars");
  await page.getByRole("button", { name: "Create bars feed" }).click();
  await expect(page.getByLabel("Registered Alpaca account").locator("option").last()).toContainText("Paper 100");
  await expect(page.getByLabel("Registered Alpaca account").locator("option").last()).toHaveAttribute("value", "account-100");
  expect(offsets).toEqual([0, 0, 100]);
  await page.getByText("Daily paper holdings", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Markets is starting");
  expect(writes).toBe(1);
});

test("a run status error retries only the read and an inline rebalance survives while followed", async ({ page }) => {
  let starts = 0;
  let reads = 0;
  await page.route("**/portfolio-configurations/*/actions/run", async route => {
    starts++;
    const configuration_uid = new URL(route.request().url()).pathname.split("/").at(-3);
    await route.fulfill({ status: 202, json: {
      configuration_uid, job_run_uid: "retry-status", poll_after_ms: 250,
      status: "PENDING", status_url: "/v1/operations/job-runs/retry-status",
    } });
  });
  await page.route("**/operations/job-runs/retry-status", route => {
    reads++;
    return reads === 1 ? route.fulfill({ status: 503, json: { detail: "Status offline" } }) :
      route.fulfill({ json: { uid: "retry-status", status: "SUCCEEDED" } });
  });
  await page.route("**/portfolio-configurations/portfolio-config-existing", route =>
    route.request().method() === "DELETE" ? route.fulfill({ json: {
      deleted: true, rebalance_configuration: { state: "followed", uid: "rule" },
    } }) : route.continue());
  await page.goto("/portfolios");
  const row = page.getByRole("row", { name: /Daily momentum portfolio/ });
  await row.getByRole("button", { name: "Run now" }).click();
  await page.getByRole("button", { name: "Check status" }).click();
  await expect(page.getByText(/Daily momentum portfolio · SUCCEEDED/)).toBeVisible();
  expect([starts, reads]).toEqual([1, 2]);
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete portfolio" });
  await expect(dialog).toContainText("inline rebalance rule");
  await dialog.getByLabel("Confirmation word").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/Another portfolio uses the rebalance rule/)).toBeVisible();
});

test("account access follows API switches even when legacy labels advertise writes", async ({ page }) => {
  const accountCalls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/v1/accounts")) accountCalls.push(path);
  });
  await page.route("**/v1/project-state/capabilities", async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    await route.fulfill({ response, json: { ...catalog, accounts: { list: true } } });
  });
  await page.goto("/accounts");
  await expect(page.getByRole("row", { name: /Paper account/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Register account" })).toHaveCount(0);
  expect(accountCalls).not.toContain("/v1/accounts/key-requests");
});
