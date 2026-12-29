import type { Locator, Page } from "@playwright/test";

export type ControlName = string | RegExp;

export interface ControlInventory {
  link: string[];
  button: string[];
}

export interface ControlExpectation {
  link: ControlName[];
  button: ControlName[];
}

export interface InventoryOptions {
  excludeSelectors?: string[];
}

export interface PageHealthOptions {
  allowFailedRequests?: RegExp[];
  allowHttpErrors?: RegExp[];
  allowPageErrors?: RegExp[];
}

export interface PageHealth {
  assertClean(options?: PageHealthOptions): void;
}

const SNAPSHOT_CONTROL = /^\s*-\s+(link|button)(?:\s+"((?:\\.|[^"])*)")?/;

function normalizeAccessibleName(name: string) {
  return name.replace(/\\"/g, '"').replace(/\s+/g, " ").trim();
}

async function accessibleNames(
  root: Page | Locator,
  role: "link" | "button",
  excludeSelectors: string[] = []
) {
  const locators = await root.getByRole(role).all();
  const names: string[] = [];

  for (const locator of locators) {
    if (excludeSelectors.length) {
      const excluded = await locator.evaluate(
        (element, selectors) =>
          selectors.some((selector) => element.closest(selector)),
        excludeSelectors
      );
      if (excluded) continue;
    }

    const snapshot = await locator.ariaSnapshot();
    const firstLine = snapshot.split("\n", 1)[0] ?? "";
    const match = firstLine.match(SNAPSHOT_CONTROL);
    if (match?.[1] === role) {
      names.push(normalizeAccessibleName(match[2] ?? ""));
    } else {
      names.push("");
    }
  }

  return names;
}

export async function collectControlInventory(
  root: Page | Locator,
  options: InventoryOptions = {}
): Promise<ControlInventory> {
  const excludeSelectors = options.excludeSelectors ?? [];
  return {
    link: await accessibleNames(root, "link", excludeSelectors),
    button: await accessibleNames(root, "button", excludeSelectors),
  };
}

function matchesExpected(expected: ControlName, actual: string) {
  if (typeof expected === "string") return expected === actual;
  const flags = expected.flags.replaceAll("g", "");
  return new RegExp(expected.source, flags).test(actual);
}

function describeExpected(expected: ControlName) {
  return typeof expected === "string" ? `"${expected}"` : String(expected);
}

export async function expectControlInventory(
  root: Page | Locator,
  expected: ControlExpectation,
  options: InventoryOptions = {}
): Promise<ControlInventory> {
  const actual = await collectControlInventory(root, options);
  const problems: string[] = [];

  for (const role of ["link", "button"] as const) {
    const remaining = [...actual[role]];
    const missing: ControlName[] = [];

    for (const expectedName of expected[role]) {
      const index = remaining.findIndex((name) =>
        matchesExpected(expectedName, name)
      );
      if (index === -1) {
        missing.push(expectedName);
        continue;
      }
      remaining.splice(index, 1);
    }

    if (missing.length || remaining.length) {
      problems.push(
        [
          `${role}:`,
          `  unaccounted: ${JSON.stringify(remaining.sort())}`,
          `  missing: ${JSON.stringify(missing.map(describeExpected).sort())}`,
        ].join("\n")
      );
    }
  }

  if (problems.length) {
    throw new Error(
      [
        "Control inventory mismatch.",
        ...problems,
        `Actual inventory: ${JSON.stringify({
          button: [...actual.button].sort(),
          link: [...actual.link].sort(),
        })}`,
      ].join("\n")
    );
  }

  return actual;
}

export function trackPageHealth(page: Page): PageHealth {
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const httpErrors: string[] = [];

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "unknown failure";
    if (failure === "net::ERR_ABORTED") return;
    failedRequests.push(`${request.method()} ${request.url()} (${failure})`);
  });

  page.on("response", (response) => {
    if (response.status() < 400) return;
    const request = response.request();
    httpErrors.push(
      `${request.method()} ${response.url()} -> ${response.status()}`
    );
  });

  return {
    assertClean(options: PageHealthOptions = {}) {
      const unexpectedPageErrors = pageErrors.filter(
        (message) =>
          !options.allowPageErrors?.some((pattern) => pattern.test(message))
      );
      const unexpectedFailedRequests = failedRequests.filter(
        (request) =>
          !options.allowFailedRequests?.some((pattern) => pattern.test(request))
      );
      const unexpectedHttpErrors = httpErrors.filter(
        (error) =>
          !options.allowHttpErrors?.some((pattern) => pattern.test(error))
      );

      if (
        unexpectedPageErrors.length ||
        unexpectedFailedRequests.length ||
        unexpectedHttpErrors.length
      ) {
        throw new Error(
          [
            "Unexpected page health problems.",
            `Page errors: ${JSON.stringify(unexpectedPageErrors)}`,
            `Failed requests: ${JSON.stringify(unexpectedFailedRequests)}`,
            `HTTP errors: ${JSON.stringify(unexpectedHttpErrors)}`,
          ].join("\n")
        );
      }
    },
  };
}
