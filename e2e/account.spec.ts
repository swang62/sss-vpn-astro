import type { Page, Request } from "@playwright/test";

import {
  TEST_HIDDIFY_ID_USER,
  TEST_STRIPE_CUSTOMER_ID_USER,
} from "../src/__tests__/constants";
import {
  type ControlExpectation,
  expectControlInventory,
  trackPageHealth,
} from "./control-inventory";
import { expect, test } from "./fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;

type MemberFixture = { id: string; email: string; name: string };

const NAV_LINKS = [
  "logo SSS-VPN",
  "Dashboard",
  "Installation",
  "Tips & Tricks",
  "Upgrade Plan",
];

const ACCOUNT_ACTIVE_CONTROLS: ControlExpectation = {
  link: [...NAV_LINKS, "Upgrade", "Installation guide"],
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Upgrade",
    "Enable auto-renew",
    "Visit portal",
    "Copy",
    "Hiddify",
    "ShadowRocket/V2Ray",
    "Xray",
    "Clash Meta",
  ],
};

const ACCOUNT_EMPTY_CONTROLS: ControlExpectation = {
  link: [...NAV_LINKS, "Upgrade", "Installation guide"],
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Upgrade",
    "Cancel subscription",
    "Visit portal",
    "Copy",
    "Hiddify",
    "ShadowRocket/V2Ray",
    "Xray",
    "Clash Meta",
  ],
};

const SETTINGS_CONTROLS: ControlExpectation = {
  link: NAV_LINKS,
  button: ["Toggle theme", /^(?:[A-Z] )?Toggle user menu$/, "Save"],
};

function memberView(
  member: MemberFixture,
  profileOverrides: Record<string, unknown> = {},
  updatedAt = "2026-01-01T00:00:00.000Z"
) {
  const now = new Date();
  return {
    banned: false,
    banExpires: null,
    banReason: null,
    createdAt: "2000-01-01T00:00:00.000Z",
    email: member.email,
    emailVerified: true,
    id: member.id,
    image: null,
    name: member.name,
    profile: {
      createdAt: now.toISOString(),
      hiddifyId: TEST_HIDDIFY_ID_USER,
      hiddifyServerId: "1",
      lastKnownIpAddress: "192.168.8.129",
      purchasedRouter: false,
      stripeCustomerId: TEST_STRIPE_CUSTOMER_ID_USER,
      subscriptionEndAt: new Date(now.getTime() + 3 * DAY_MS).toISOString(),
      subscriptionId: null,
      subscriptionItemId: null,
      subscriptionStartAt: now.toISOString(),
      subscriptionType: "trial",
      updatedAt,
      userId: member.id,
      ...profileOverrides,
    },
    role: "user",
    updatedAt,
  };
}

function proProfile(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    purchasedRouter: false,
    subscriptionEndAt: new Date(now.getTime() + 30 * DAY_MS).toISOString(),
    subscriptionId: "sub_test123",
    subscriptionItemId: "si_test123",
    subscriptionStartAt: now.toISOString(),
    subscriptionType: "pro",
    ...overrides,
  };
}

async function mockExternalPage(page: Page, url: string, title: string) {
  await page.route(
    (requestUrl) => requestUrl.href === url,
    (route) =>
      route.fulfill({
        body: `<!doctype html><html><head><title>${title}</title></head><body>${title}</body></html>`,
        contentType: "text/html",
        status: 200,
      })
  );
}

function requestJson(request: Request) {
  try {
    return request.postDataJSON();
  } catch {
    return request.postData();
  }
}

function toast(page: Page, text: string) {
  return page.locator("[data-sonner-toast]").filter({ hasText: text });
}

async function expectAccountShell(page: Page) {
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Upgrade", exact: true })
  ).toHaveAttribute("href", "/dashboard/pricing");
  await expect(
    page.getByRole("link", { name: "Installation guide", exact: true })
  ).toHaveAttribute("href", "/dashboard/install");
}

test("member account shows trial plan details and opens the portal", async ({
  memberPage,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const portalRequests: { method: string; path: string }[] = [];
  await page.route(
    (url) => url.pathname === "/api/stripe/customer-portal",
    async (route) => {
      portalRequests.push({
        method: route.request().method(),
        path: new URL(route.request().url()).pathname,
      });
      await route.fulfill({
        json: { url: "https://billing.stripe.com/session/test" },
      });
    }
  );
  await mockExternalPage(
    page,
    "https://billing.stripe.com/session/test",
    "Stripe Billing Portal Mock"
  );

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("button", { name: "Copy", exact: true })
  ).toBeEnabled();
  await expectAccountShell(page);
  await expectControlInventory(page, ACCOUNT_ACTIVE_CONTROLS);

  const planDetails = page.locator('[x-chunk="Plan details"]');
  await expect(planDetails).toContainText("Trial");
  await expect(planDetails).toContainText("Ends on");
  await expect(planDetails).toContainText("Off");
  await expect(
    planDetails.getByRole("button", { name: "Enable auto-renew", exact: true })
  ).toBeDisabled();

  const planLinks = page.locator('[x-chunk="Plan links"]');
  await expect(planLinks).toContainText("Useful links");

  await page.getByRole("button", { name: "Visit portal", exact: true }).click();
  await page.waitForURL("https://billing.stripe.com/session/test");
  await expect(page).toHaveTitle("Stripe Billing Portal Mock");
  expect(portalRequests).toEqual([
    { method: "POST", path: "/api/stripe/customer-portal" },
  ]);

  health.assertClean();
});

test("member account local links navigate to pricing and installation", async ({
  memberPage,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("heading", { name: "My account", exact: true })
  ).toBeVisible();
  await expect(page.getByText("Plan details", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Upgrade", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Plans", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Get Basic", exact: true })
  ).toBeVisible();

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("heading", { name: "My account", exact: true })
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Installation guide", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Installation", exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("Select your platform below", { exact: true })
  ).toBeVisible();

  health.assertClean();
});

test("member account shows empty plan state and disabled subscription controls", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const user = memberView(member, {
    hiddifyId: null,
    subscriptionEndAt: null,
    subscriptionId: null,
    subscriptionItemId: null,
    subscriptionStartAt: null,
    subscriptionType: "none",
  });
  await page.route(
    (url) => url.pathname === "/api/user",
    async (route) => {
      await route.fulfill({ json: { session: null, user } });
    }
  );

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expectAccountShell(page);
  await expectControlInventory(page, ACCOUNT_EMPTY_CONTROLS);

  const planDetails = page.locator('[x-chunk="Plan details"]');
  await expect(planDetails.getByText("-", { exact: true })).toHaveCount(2);
  await expect(planDetails).toContainText("Off");
  await expect(
    planDetails.getByRole("button", {
      name: "Cancel subscription",
      exact: true,
    })
  ).toBeDisabled();

  const subscriptionLink = page.getByRole("textbox", {
    name: "Hiddify subscription link",
    exact: true,
  });
  await expect(subscriptionLink).toHaveValue("Loading...");
  await expect(
    page.getByRole("button", { name: "Copy", exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole("img", { name: "Subscription QR code", exact: true })
  ).toHaveCount(0);

  health.assertClean();
});

test("member account enables auto-renew and refreshes plan state", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  let currentUser = memberView(member, proProfile());
  const renewBodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/user",
    async (route) => {
      await route.fulfill({ json: { session: null, user: currentUser } });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/stripe/renew-plan",
    async (route) => {
      renewBodies.push(requestJson(route.request()));
      currentUser = memberView(
        member,
        proProfile({ subscriptionEndAt: null }),
        new Date().toISOString()
      );
      await route.fulfill({
        json: { message: "Successfully updated subscription" },
      });
    }
  );

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy", exact: true })
  ).toBeEnabled();
  await expectControlInventory(page, ACCOUNT_ACTIVE_CONTROLS);

  const planDetails = page.locator('[x-chunk="Plan details"]');
  await expect(planDetails).toContainText("Pro");
  await expect(planDetails).toContainText("300GB data/month");
  await expect(planDetails).toContainText("Ends on");
  await expect(planDetails).toContainText("Off");

  const enableButton = planDetails.getByRole("button", {
    name: "Enable auto-renew",
    exact: true,
  });
  await expect(enableButton).toBeEnabled();
  await enableButton.click();

  await expect.poll(() => renewBodies.length).toBe(1);
  expect(renewBodies[0]).toEqual({ renew: true });
  await expect(
    planDetails.getByRole("button", {
      name: "Cancel subscription",
      exact: true,
    })
  ).toBeVisible();
  await expect(planDetails).toContainText("Renews on the");
  await expect(planDetails.getByText("On", { exact: true })).toBeVisible();
  await expectControlInventory(page, ACCOUNT_EMPTY_CONTROLS);

  health.assertClean();
});

test("member account cancels auto-renew and refreshes plan state", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  let currentUser = memberView(member, proProfile({ subscriptionEndAt: null }));
  const renewBodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/user",
    async (route) => {
      await route.fulfill({ json: { session: null, user: currentUser } });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/stripe/renew-plan",
    async (route) => {
      renewBodies.push(requestJson(route.request()));
      currentUser = memberView(member, proProfile(), new Date().toISOString());
      await route.fulfill({
        json: { message: "Successfully updated subscription" },
      });
    }
  );

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy", exact: true })
  ).toBeEnabled();
  await expectControlInventory(page, ACCOUNT_EMPTY_CONTROLS);

  const planDetails = page.locator('[x-chunk="Plan details"]');
  await expect(planDetails).toContainText("Pro");
  await expect(planDetails).toContainText("300GB data/month");
  await expect(planDetails).toContainText("Renews on the");
  await expect(planDetails.getByText("On", { exact: true })).toBeVisible();

  const cancelButton = planDetails.getByRole("button", {
    name: "Cancel subscription",
    exact: true,
  });
  await expect(cancelButton).toBeEnabled();
  await cancelButton.click();

  await expect.poll(() => renewBodies.length).toBe(1);
  expect(renewBodies[0]).toEqual({ renew: false });
  await expect(
    planDetails.getByRole("button", { name: "Enable auto-renew", exact: true })
  ).toBeVisible();
  await expect(planDetails).toContainText("Ends on");
  await expect(planDetails.getByText("Off", { exact: true })).toBeVisible();
  await expectControlInventory(page, ACCOUNT_ACTIVE_CONTROLS);

  health.assertClean();
});

test("member account shows renewal and portal error toasts", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const user = memberView(member, proProfile());
  const renewBodies: unknown[] = [];
  const portalRequests: { method: string; path: string }[] = [];

  await page.route(
    (url) => url.pathname === "/api/user",
    async (route) => {
      await route.fulfill({ json: { session: null, user } });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/stripe/renew-plan",
    async (route) => {
      renewBodies.push(requestJson(route.request()));
      await route.fulfill({
        json: { message: "provider failure" },
        status: 500,
      });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/stripe/customer-portal",
    async (route) => {
      portalRequests.push({
        method: route.request().method(),
        path: new URL(route.request().url()).pathname,
      });
      await route.fulfill({
        json: { message: "provider failure" },
        status: 500,
      });
    }
  );

  await page.goto("/dashboard/account");
  await expect(
    page.getByRole("button", { name: "Copy", exact: true })
  ).toBeEnabled();

  const enableButton = page.getByRole("button", {
    name: "Enable auto-renew",
    exact: true,
  });
  await enableButton.click();
  await expect.poll(() => renewBodies.length).toBe(1);
  expect(renewBodies[0]).toEqual({ renew: true });
  await expect(
    toast(page, "Failed to update subscription, please try again later.").last()
  ).toBeVisible();
  await expect(enableButton).toBeEnabled();

  await page.getByRole("button", { name: "Visit portal", exact: true }).click();
  await expect.poll(() => portalRequests.length).toBe(1);
  await expect(
    toast(page, "Unknown error, please try again later.").last()
  ).toBeVisible();
  expect(portalRequests).toEqual([
    { method: "POST", path: "/api/stripe/customer-portal" },
  ]);

  health.assertClean({
    allowHttpErrors: [/\/api\/stripe\/(renew-plan|customer-portal)/],
  });
});

test("member settings validates nickname and saves updates", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const patchBodies: unknown[] = [];
  let failPatch = false;
  await page.route(
    (url) => url.pathname === "/api/user",
    async (route) => {
      if (route.request().method() !== "PATCH") {
        await route.continue();
        return;
      }
      const body = requestJson(route.request());
      patchBodies.push(body);
      if (failPatch) {
        await route.fulfill({
          json: { message: "update failure" },
          status: 500,
        });
        return;
      }
      await route.fulfill({
        json: {
          user: {
            id: member.id,
            name: (body as { name?: string } | null)?.name,
          },
        },
      });
    }
  );

  await page.goto("/dashboard/settings");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true })
  ).toBeVisible();
  await expectControlInventory(page, SETTINGS_CONTROLS);

  const nickname = page.getByLabel("Nickname", { exact: true });
  await expect(nickname).toHaveValue(member.name);
  const save = page.getByRole("button", { name: "Save", exact: true });

  await nickname.fill("x".repeat(21));
  await save.click();
  await expect(page.getByText("Invalid input", { exact: true })).toBeVisible();
  await expect(nickname).toHaveAttribute("aria-invalid", "true");
  expect(patchBodies).toHaveLength(0);

  const updatedName = `${member.name} updated`.slice(0, 20);
  await nickname.fill(updatedName);
  await save.click();
  await expect(page.getByText("Info updated.", { exact: true })).toBeVisible();
  expect(patchBodies[0]).toEqual({ name: updatedName });

  failPatch = true;
  const failingName = `${member.name} fail`.slice(0, 20);
  await nickname.fill(failingName);
  await save.click();
  await expect(
    page.getByText("Failed to update, please try again later.", {
      exact: true,
    })
  ).toBeVisible();
  expect(patchBodies[1]).toEqual({ name: failingName });

  health.assertClean({
    allowHttpErrors: [/\/api\/user -> 500$/],
  });
});
