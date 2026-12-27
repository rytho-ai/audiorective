import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { expect, test } from "vitest";
import Faces from "../../src/demos/faces/Faces";

test("the pattern survives removal of all views and edits flow in both directions", async () => {
  render(<Faces />);
  const button = (name: RegExp) => page.getByRole("button", { name });
  const step = button(/^kick 2$/);
  await step.click();
  await button(/Orbit/).click();
  await expect.element(step).toHaveAttribute("aria-pressed", "true");
  await step.click();
  await button(/No UI/).click();
  await expect.element(step).not.toBeInTheDocument();
  await button(/Machine/).click();
  await expect.element(step).toHaveAttribute("aria-pressed", "false");
});

test("film mode hides the controls and keeps the pattern through a manual cut", async () => {
  render(<Faces />);
  const key = (code: string, key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code, key }));
  const step = page.getByRole("button", { name: /^kick 2$/ });
  await step.click();
  await page.getByRole("button", { name: "Film", exact: true }).click();
  await expect.element(page.getByRole("button", { name: /Exit film/ })).toBeInTheDocument();
  key("Digit2", "2");
  await expect.element(page.getByRole("region", { name: "Orbit" })).toBeInTheDocument();
  await expect.element(step).toHaveAttribute("aria-pressed", "true");
  key("Escape", "Escape");
  await expect.element(page.getByRole("button", { name: "Film", exact: true })).toBeVisible();
});
