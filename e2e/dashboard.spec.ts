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

const UPTIME_STATUS_URL = "https://uptime.stronglybrewed.dev/status/sssvpn";
const UPTIME_API_BADGE_URL =
  "https://uptime.stronglybrewed.dev/api/badge/8/status";
const SITE_EMAIL = "hello@sss-vpn.com";
const DAY_MS = 24 * 60 * 60 * 1000;

type MemberFixture = { id: string; email: string; name: string };

const NAV_LINKS = [
  "logo SSS-VPN",
  "Dashboard",
  "Installation",
  "Tips & Tricks",
  "Upgrade Plan",
];

const DASHBOARD_VERIFY_CONTROLS: ControlExpectation = {
  link: NAV_LINKS,
  button: ["Toggle theme", /^(?:[A-Z] )?Toggle user menu$/, "Resend email"],
};

const DASHBOARD_FIRST_VISIT_CONTROLS: ControlExpectation = {
  link: [
    ...NAV_LINKS,
    "installation guide",
    "Manage account",
    "SERVER STATUS ONLINE",
  ],
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Manage account",
    "Refresh",
  ],
};

const DASHBOARD_RELOAD_CONTROLS: ControlExpectation = {
  link: [...NAV_LINKS, "Manage account", "SERVER STATUS ONLINE"],
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Manage account",
    "Refresh",
  ],
};

const DASHBOARD_OFFLINE_CONTROLS: ControlExpectation = {
  link: [
    ...NAV_LINKS,
    "installation guide",
    "Manage account",
    "SERVER STATUS OFFLINE",
  ],
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Manage account",
    "Refresh",
  ],
};

const TIPS_CONTROLS: ControlExpectation = {
  link: [
    ...NAV_LINKS,
    "Selecting proxies",
    "DNS settings",
    "Updates",
    "Mobile tips",
    "here",
  ],
  button: ["Toggle theme", /^(?:[A-Z] )?Toggle user menu$/],
};

const PRICING_INACTIVE_CONTROLS: ControlExpectation = {
  link: NAV_LINKS,
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Subscription",
    "1 Month",
    "Get Basic",
    "Get Pro",
    "Get Premium",
  ],
};

const PRICING_ACTIVE_CONTROLS: ControlExpectation = {
  link: NAV_LINKS,
  button: [
    "Toggle theme",
    /^(?:[A-Z] )?Toggle user menu$/,
    "Subscription",
    "1 Month",
    "Add data",
    "Switch to Basic",
    "Switch to Premium",
    "here",
  ],
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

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

function usagePayload(
  member: MemberFixture,
  usageOverrides: Record<string, unknown> = {},
  profileOverrides: Record<string, unknown> = {}
) {
  return {
    usage: {
      current_usage_GB: 1.5,
      enable: true,
      is_active: true,
      last_online: null,
      mode: "no_reset",
      name: member.email,
      package_days: 3,
      start_date: today(),
      usage_limit_GB: 3,
      uuid: TEST_HIDDIFY_ID_USER,
      ...usageOverrides,
    },
    user: memberView(member, profileOverrides),
  };
}

async function stubUptime(
  page: Page,
  options: { body: string; status?: number }
) {
  await page.route(
    (url) => url.href === UPTIME_API_BADGE_URL,
    (route) =>
      route.fulfill({
        body: options.body,
        contentType: "text/plain",
        status: options.status ?? 200,
      })
  );
}

async function stubUser(
  page: Page,
  member: MemberFixture,
  options: { profile?: Record<string, unknown>; updatedAt?: string } = {}
) {
  const user = memberView(member, options.profile, options.updatedAt);
  await page.route(
    (url) => url.pathname === "/api/user",
    async (route) => {
      await route.fulfill({ json: { session: null, user } });
    }
  );
  return user;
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

function toast(page: Page, text: string) {
  return page.locator("[data-sonner-toast]").filter({ hasText: text });
}

function requestJson(request: Request) {
  try {
    return request.postDataJSON();
  } catch {
    return request.postData();
  }
}

async function expectNavDestinations(page: Page) {
  const links = new Map([
    ["logo SSS-VPN", "/#top"],
    ["Dashboard", "/dashboard"],
    ["Installation", "/dashboard/install"],
    ["Tips & Tricks", "/dashboard/tips"],
    ["Upgrade Plan", "/dashboard/pricing"],
  ]);
  for (const [name, href] of links) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      href
    );
  }
}

test("newly registered member sees verification state and resends email", async ({
  unverifiedPage,
}) => {
  const page = unverifiedPage;
  const health = trackPageHealth(page);

  const verificationBodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/auth/send-verification-email",
    async (route) => {
      verificationBodies.push(requestJson(route.request()));
      await route.continue();
    }
  );

  await page.goto("/dashboard");
  await expect(
    page.getByText("Please verify your email address first.", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expectControlInventory(page, DASHBOARD_VERIFY_CONTROLS);
  await expect(page.getByText("Data usage", { exact: true })).toHaveCount(0);

  const unverifiedEmail = await page.evaluate(async () => {
    const response = await fetch("/api/user");
    const payload = (await response.json()) as { user?: { email?: string } };
    return payload.user?.email;
  });
  expect(unverifiedEmail).toBeTruthy();

  const resend = page.getByRole("button", {
    name: "Resend email",
    exact: true,
  });
  await resend.click();
  await expect(toast(page, "Resent verification email.").last()).toBeVisible();
  await expect.poll(() => verificationBodies.length).toBe(1);
  expect(verificationBodies[0]).toEqual({
    callbackURL: "/dashboard",
    email: unverifiedEmail,
  });

  await resend.click();
  await expect(
    toast(page, "Please wait a sec before trying again.").last()
  ).toBeVisible();
  expect(verificationBodies).toHaveLength(1);

  await page.goto("/dashboard/account");
  await expect(
    page.getByText("Please verify your email address first.", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("Plan details", { exact: true })).toHaveCount(0);
  await expectControlInventory(page, DASHBOARD_VERIFY_CONTROLS);

  health.assertClean();
});

test("verified member dashboard shows welcome, usage refresh, status and account link", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const usageRequests: number[] = [];
  const responses = [
    usagePayload(member, {
      current_usage_GB: 1.5,
    }),
    usagePayload(member, {
      current_usage_GB: 2.5,
    }),
  ];
  await page.route(
    (url) => url.pathname === "/api/hiddify/usage",
    async (route) => {
      usageRequests.push(Date.now());
      const response =
        responses[Math.min(usageRequests.length - 1, responses.length - 1)];
      await route.fulfill({ json: response });
    }
  );
  await stubUptime(page, { body: "Up" });

  await page.goto("/dashboard");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expectNavDestinations(page);

  await expect(
    page.getByText(
      `Welcome ${member.name}! Looks like it's your first time here.`
    )
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "installation guide", exact: true })
  ).toHaveAttribute("href", "/dashboard/install");

  const statusLink = page.getByRole("link", {
    name: /SERVER STATUS ONLINE/,
  });
  await expect(statusLink).toHaveAttribute("href", UPTIME_STATUS_URL);
  await expect(page.getByText("ONLINE", { exact: true })).toBeVisible();

  const usageCard = page.locator('[x-chunk="Dashboard usage"]');
  await expect(usageCard).toContainText("Active");
  await expect(usageCard).toContainText("1.5");
  await expect(usageCard).toContainText("/ 3 GB");
  await expect(usageCard).toContainText("days until trial ends");
  await expect(usageCard).toContainText("Never");
  await expectControlInventory(page, DASHBOARD_FIRST_VISIT_CONTROLS);

  await usageCard.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(usageCard).toContainText("2.5");
  expect(usageRequests).toHaveLength(2);

  await page.reload();
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByText(
      `Welcome ${member.name}! Looks like it's your first time here.`
    )
  ).toHaveCount(0);
  await expect(page.getByText("ONLINE", { exact: true })).toBeVisible();
  await expectControlInventory(page, DASHBOARD_RELOAD_CONTROLS);

  await page
    .getByRole("button", { name: "Manage account", exact: true })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/account$/);
  await expect(
    page.getByRole("heading", { name: "My account", exact: true })
  ).toBeVisible();
  await expect(page.getByText("Plan details", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy", exact: true })
  ).toBeEnabled();

  health.assertClean();
});

test("member dashboard desktop navigation reaches every shared destination", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.route(
    (url) => url.pathname === "/api/hiddify/usage",
    async (route) => {
      await route.fulfill({ json: usagePayload(member) });
    }
  );

  const nav = page.getByRole("navigation");

  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true })
  ).toBeVisible();

  await nav.getByRole("link", { name: "Installation", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Installation", exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("Select your platform below", { exact: true })
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /android/i })).toBeVisible();

  await nav.getByRole("link", { name: "Tips & Tricks", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Tips & Tricks", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Selecting proxies",
      exact: true,
    })
  ).toBeVisible();

  await nav.getByRole("link", { name: "Upgrade Plan", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Plans", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Get Basic", exact: true })
  ).toBeVisible();

  await nav.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true })
  ).toBeVisible();
  await expect(page.getByText("Data usage", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "logo SSS-VPN", exact: true }).click();
  await expect(page).toHaveURL(/\/#top$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "CONNECT", exact: true })
  ).toBeVisible();

  health.assertClean();
});

test("member dashboard header controls theme and user menu destinations", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.route(
    (url) => url.pathname === "/api/hiddify/usage",
    async (route) => {
      await route.fulfill({ json: usagePayload(member) });
    }
  );

  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true })
  ).toBeVisible();

  const html = page.locator("html");
  const initiallyDark = await html.evaluate((element) =>
    element.classList.contains("dark")
  );
  await page.getByRole("button", { name: "Toggle theme", exact: true }).click();
  await expect
    .poll(() => html.evaluate((element) => element.classList.contains("dark")))
    .toBe(!initiallyDark);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("theme")))
    .toBe(!initiallyDark ? "dark" : "light");

  const avatar = page.getByRole("button", {
    name: /^(?:[A-Z] )?Toggle user menu$/,
    exact: true,
  });
  const menu = page.locator('[data-slot="dropdown-menu-content"]');

  await avatar.click();
  await expect(menu.getByText(member.email, { exact: true })).toBeVisible();
  await expect(
    menu.getByRole("link", { name: "Contact me", exact: true })
  ).toHaveAttribute("href", `mailto:${SITE_EMAIL}`);

  await menu.getByRole("link", { name: "My account", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "My account", exact: true })
  ).toBeVisible();
  await expect(page.getByText("Plan details", { exact: true })).toBeVisible();

  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true })
  ).toBeVisible();
  await avatar.click();
  await menu.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true })
  ).toBeVisible();
  await expect(page.getByLabel("Nickname", { exact: true })).toBeVisible();

  await page.goto("/dashboard/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true })
  ).toBeVisible();
  await avatar.click();
  await menu.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true })
  ).toBeVisible();
  await expect(page.getByText("Data usage", { exact: true })).toBeVisible();

  health.assertClean();
});

test("member dashboard welcome link opens the installation guide", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.route(
    (url) => url.pathname === "/api/hiddify/usage",
    async (route) => {
      await route.fulfill({ json: usagePayload(member) });
    }
  );

  await page.goto("/dashboard");
  await expect(
    page.getByText(/Looks like it's your first time here/)
  ).toBeVisible();

  await page
    .getByRole("link", { name: "installation guide", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Installation", exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("Select your platform below", { exact: true })
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /android/i })).toBeVisible();

  health.assertClean();
});

test("member dashboard shows inactive trial and offline status", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.route(
    (url) => url.pathname === "/api/hiddify/usage",
    async (route) => {
      await route.fulfill({
        json: usagePayload(
          member,
          {
            current_usage_GB: 0,
            enable: false,
            package_days: 0,
          },
          { subscriptionType: "trial" }
        ),
      });
    }
  );
  await stubUptime(page, { body: "Down", status: 500 });

  await page.goto("/dashboard");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(page.getByText("OFFLINE", { exact: true })).toBeVisible();
  await expectControlInventory(page, DASHBOARD_OFFLINE_CONTROLS);

  const usageCard = page.locator('[x-chunk="Dashboard usage"]');
  await expect(usageCard).toContainText("Inactive");
  await expect(usageCard).toContainText("0.0");
  await expect(usageCard).toContainText("/ 3 GB");
  await expect(usageCard).toContainText("0 days until trial ends");
  await expect(usageCard).toContainText("Never");

  health.assertClean({
    allowHttpErrors: [/\/api\/badge\/8\/status/],
  });
});

test("member tips page exposes guide links and table of contents", async ({
  memberPage,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.goto("/dashboard/tips");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Tips & Tricks", exact: true })
  ).toBeVisible();
  await expectControlInventory(page, TIPS_CONTROLS);
  await expectNavDestinations(page);

  for (const heading of [
    "Selecting proxies",
    "DNS settings",
    "Updates",
    "Mobile tips",
  ]) {
    await expect(
      page.getByRole("heading", { name: heading, exact: true, level: 2 })
    ).toBeVisible();
  }
  await expect(
    page.getByRole("link", { name: "here", exact: true })
  ).toHaveAttribute("href", UPTIME_STATUS_URL);

  for (const section of [
    { hash: "proxies", link: "Selecting proxies" },
    { hash: "options", link: "DNS settings" },
    { hash: "updates", link: "Updates" },
    { hash: "mobile", link: "Mobile tips" },
  ]) {
    await page.getByRole("link", { name: section.link, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${section.hash}$`));
    const anchor = page.locator(`#${section.hash}`);
    await expect(anchor).toBeInViewport();
    const heading = anchor.getByRole("heading", {
      level: 2,
      name: section.link,
      exact: true,
    });
    await expect(heading).toBeVisible();
    await expect(heading).toBeInViewport();
  }

  health.assertClean();
});

test("member pricing toggles billing and starts checkout", async ({
  memberPage,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const checkoutBodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/stripe/checkout",
    async (route) => {
      checkoutBodies.push(requestJson(route.request()));
      await route.fulfill({
        json: { url: "https://checkout.stripe.com/test" },
      });
    }
  );
  await mockExternalPage(
    page,
    "https://checkout.stripe.com/test",
    "Stripe Checkout Mock"
  );

  await page.goto("/dashboard/pricing");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expectControlInventory(page, PRICING_INACTIVE_CONTROLS);

  await expect(page.getByText("/month", { exact: true })).toHaveCount(3);
  await page.getByRole("button", { name: "1 Month", exact: true }).click();
  await expect(page.getByText("/month", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Subscription", exact: true }).click();
  await expect(page.getByText("/month", { exact: true })).toHaveCount(3);
  await page.getByRole("button", { name: "1 Month", exact: true }).click();
  await expect(page.getByText("/month", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Get Pro", exact: true }).click();
  await page.waitForURL("https://checkout.stripe.com/test");
  await expect(page).toHaveTitle("Stripe Checkout Mock");
  expect(checkoutBodies[0]).toEqual({ monthly: false, plan: "pro" });

  await page.goto("/dashboard/pricing");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await page.getByRole("button", { name: "Get Basic", exact: true }).click();
  await page.waitForURL("https://checkout.stripe.com/test");
  await expect(page).toHaveTitle("Stripe Checkout Mock");
  expect(checkoutBodies[1]).toEqual({ monthly: true, plan: "basic" });

  health.assertClean();
});

test("member pricing actions switch plan, add data and buy router", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const requests: { body: unknown; method: string; path: string }[] = [];
  await stubUser(page, member, {
    profile: {
      subscriptionEndAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      subscriptionId: "sub_test123",
      subscriptionItemId: "si_test123",
      subscriptionStartAt: new Date().toISOString(),
      subscriptionType: "pro",
    },
  });

  await page.route(
    (url) => url.pathname === "/api/stripe/add-data",
    async (route) => {
      requests.push({
        body: requestJson(route.request()),
        method: route.request().method(),
        path: new URL(route.request().url()).pathname,
      });
      await route.fulfill({
        json: { url: "https://checkout.stripe.com/add-data" },
      });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/stripe/customer-portal",
    async (route) => {
      requests.push({
        body: requestJson(route.request()),
        method: route.request().method(),
        path: new URL(route.request().url()).pathname,
      });
      await route.fulfill({
        json: { url: "https://billing.stripe.com/session/test" },
      });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/stripe/buy-router",
    async (route) => {
      requests.push({
        body: requestJson(route.request()),
        method: route.request().method(),
        path: new URL(route.request().url()).pathname,
      });
      await route.fulfill({
        json: { url: "https://checkout.stripe.com/router" },
      });
    }
  );
  await mockExternalPage(
    page,
    "https://checkout.stripe.com/add-data",
    "Stripe Add Data Mock"
  );
  await mockExternalPage(
    page,
    "https://billing.stripe.com/session/test",
    "Stripe Billing Portal Mock"
  );
  await mockExternalPage(
    page,
    "https://checkout.stripe.com/router",
    "Stripe Router Mock"
  );

  await page.goto("/dashboard/pricing");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await expectControlInventory(page, PRICING_ACTIVE_CONTROLS);
  await expect(page.getByText("Current plan", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Add data", exact: true }).click();
  await page.waitForURL("https://checkout.stripe.com/add-data");
  await expect(page).toHaveTitle("Stripe Add Data Mock");

  await page.goto("/dashboard/pricing");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Switch to Premium", exact: true })
    .click();
  await page.waitForURL("https://billing.stripe.com/session/test");
  await expect(page).toHaveTitle("Stripe Billing Portal Mock");

  await page.goto("/dashboard/pricing");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();
  await page.getByRole("button", { name: "here", exact: true }).click();
  await page.waitForURL("https://checkout.stripe.com/router");
  await expect(page).toHaveTitle("Stripe Router Mock");

  expect(requests.map(({ method, path }) => ({ method, path }))).toEqual([
    { method: "POST", path: "/api/stripe/add-data" },
    { method: "POST", path: "/api/stripe/customer-portal" },
    { method: "POST", path: "/api/stripe/buy-router" },
  ]);
  expect(requests[1].body).toEqual({ plan: "premium" });

  health.assertClean();
});

test("member pricing provider failures show error toasts", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  const requests: { body: unknown; path: string }[] = [];
  await stubUser(page, member, {
    profile: {
      subscriptionEndAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      subscriptionId: "sub_test123",
      subscriptionItemId: "si_test123",
      subscriptionStartAt: new Date().toISOString(),
      subscriptionType: "pro",
    },
  });

  for (const path of [
    "/api/stripe/add-data",
    "/api/stripe/customer-portal",
    "/api/stripe/buy-router",
  ]) {
    await page.route(
      (url) => url.pathname === path,
      async (route) => {
        requests.push({
          body: requestJson(route.request()),
          path,
        });
        await route.fulfill({
          json: { message: "provider failure" },
          status: 500,
        });
      }
    );
  }

  await page.goto("/dashboard/pricing");
  await expect(
    page.getByRole("button", {
      name: /^(?:[A-Z] )?Toggle user menu$/,
      exact: true,
    })
  ).toBeVisible();

  const errorToast = toast(page, "Unknown error, please try again later.");

  await page.getByRole("button", { name: "Add data", exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(errorToast.last()).toBeVisible();

  await page
    .getByRole("button", { name: "Switch to Basic", exact: true })
    .click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(errorToast.last()).toBeVisible();

  await page.getByRole("button", { name: "here", exact: true }).click();
  await expect.poll(() => requests.length).toBe(3);
  await expect(errorToast.last()).toBeVisible();

  expect(requests.map(({ path }) => path)).toEqual([
    "/api/stripe/add-data",
    "/api/stripe/customer-portal",
    "/api/stripe/buy-router",
  ]);
  expect(requests[1].body).toEqual({ plan: "basic" });

  health.assertClean({
    allowHttpErrors: [/\/api\/stripe\/(add-data|customer-portal|buy-router)/],
  });
});
