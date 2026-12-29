import { expect, test } from "@playwright/test";
import scenario from "./scenario.json" with { type: "json" };

test("saves version 1 and replays the fixed March quotes", async ({ page }) => {
  const { account, bot, expected } = scenario;
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/feed$/);

  await page.goto(`/bots/${bot.id}`);
  const save = page.waitForResponse((response) => {
    const request = response.request();
    return request.method() === "POST" && new URL(request.url()).pathname === "/rest/v1/rpc/save_bot"
      && request.postDataJSON()?.p_bot?.revisions?.some(({ number }) => number === 1);
  });
  await page.getByRole("button", { name: "Save revision", exact: true }).click();
  expect((await save).ok()).toBe(true);
  await page.reload();
  await expect(page.getByText("Current rules · Version 1")).toBeVisible();

  await page.getByRole("tab", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("tabpanel", { name: "Replay", exact: true });
  await expect(replay.getByLabel("Historical market").locator("option:checked")).toHaveText(`${expected.market} (sample)`);
  await replay.getByLabel("Strategy revision").selectOption({ label: "Version 1" });
  await replay.getByRole("button", { name: "Run replay", exact: true }).click();

  const result = replay.locator("section").filter({ has: page.getByRole("heading", { name: "Version 1 result" }) });
  await expect(result.getByText(`${expected.market} · Sample data`)).toBeVisible();
  await expect(result.getByText("Simulated net P&L").locator("..").getByText(expected.netPnl, { exact: true })).toBeVisible();
  await expect(result.getByText("Simulated fills").locator("..").getByText(expected.fills, { exact: true })).toBeVisible();
  const trades = result.getByRole("table").getByRole("row");
  await expect(trades).toHaveCount(3);
  await expect(trades.nth(1).getByRole("cell")).toHaveText([
    expected.entry.time, "entry", "YES", "1", expected.entry.price, expected.entry.fee, "—",
  ]);
  await expect(trades.nth(2).getByRole("cell")).toHaveText([
    expected.settlement.time, "settlement", "YES", "1", expected.settlement.price, expected.settlement.fee, expected.netPnl,
  ]);
});
