import type { Page } from "@playwright/test";

import { TEST_HIDDIFY_ID_USER } from "../src/__tests__/constants";
import {
  type ControlExpectation,
  expectControlInventory,
  trackPageHealth,
} from "./control-inventory";
import { expect, test } from "./fixtures";

const GITHUB_URL = "https://github.com/swang62";
const SITE_EMAIL = "hello@sss-vpn.com";
const STRIPE_URL = "https://stripe.com/";
const UPTIME_API_BADGE_URL =
  "https://uptime.stronglybrewed.dev/api/badge/8/status";

const TURNSTILE_SCRIPT = `
window.turnstile = {
  render: function (_container, options) {
    setTimeout(function () {
      if (options && typeof options.callback === "function") {
        options.callback("test-token");
      }
    }, 0);
    return "test-widget";
  },
  remove: function () {},
  reset: function () {},
  getResponse: function () {
    return "test-token";
  },
};
if (typeof window.onloadTurnstileCallback === "function") {
  window.onloadTurnstileCallback();
}
`;

const GUEST_HOME_CONTROLS: ControlExpectation = {
  link: [
    "logo SSS-VPN",
    "About",
    "Features",
    "Pricing",
    "FAQs",
    "Log in",
    "Me",
    "Privacy Policy",
  ],
  button: [
    "Toggle theme",
    "Get started",
    "Get started",
    "CONNECT",
    "How does the trial period work?",
    "The VPN suddenly stopped working, what should I do?",
    "Why don't my other apps work when the VPN is turned on?",
    "How do I unsubscribe?",
  ],
};

const SIGNED_IN_HOME_CONTROLS: ControlExpectation = {
  link: [
    "logo SSS-VPN",
    "About",
    "Features",
    "Pricing",
    "FAQs",
    "Me",
    "Privacy Policy",
  ],
  button: [
    "Toggle theme",
    "Get started",
    "CONNECT",
    "How does the trial period work?",
    "The VPN suddenly stopped working, what should I do?",
    "Why don't my other apps work when the VPN is turned on?",
    "How do I unsubscribe?",
    /^(?:[A-Z] )?Toggle user menu$/,
  ],
};

const SIGNED_IN_HOME_MENU_CONTROLS: ControlExpectation = {
  link: ["Dashboard", "My account", "Contact me", "Settings"],
  button: ["Dashboard", "My account", "Contact me", "Settings", "Log out"],
};

const LOGIN_CONTROLS: ControlExpectation = {
  link: ["Back home", "Forgot?", "Sign up", "ENCRYPTED NO-LOGS GLOBAL"],
  button: ["Toggle theme", "Show password", "Log in"],
};

const SIGNUP_CONTROLS: ControlExpectation = {
  link: ["Back home", "Log in", "ENCRYPTED NO-LOGS GLOBAL"],
  button: [
    "Toggle theme",
    "provider",
    "Show password",
    "Show password",
    "Create account",
  ],
};

const FORGOT_CONTROLS: ControlExpectation = {
  link: ["Back home", "Back to login", "ENCRYPTED NO-LOGS GLOBAL"],
  button: ["Toggle theme", "Send reset link"],
};

const RESET_CONTROLS: ControlExpectation = {
  link: ["Back home", "ENCRYPTED NO-LOGS GLOBAL"],
  button: ["Toggle theme", "Show password", "Show password", "Reset"],
};

const NOT_FOUND_PATH = "/this-page-does-not-exist";
const NOT_FOUND_CONTROLS: ControlExpectation = {
  link: [""],
  button: [],
};

const ERROR_500_CONTROLS: ControlExpectation = {
  link: ["Woops! Time to fix the toaster..."],
  button: [],
};

const HOME_ANCHORS = [
  { hash: "about", heading: "Why I built this site", link: "About" },
  {
    hash: "features",
    heading: "What makes this VPN unique?",
    link: "Features",
  },
  { hash: "pricing", heading: "Simple pricing", link: "Pricing" },
  {
    hash: "faqs",
    heading: /Frequently Asked\s+Questions/,
    link: "FAQs",
  },
] as const;

const PRIVACY_CONTROLS: ControlExpectation = {
  link: [
    "logo SSS-VPN",
    "About",
    "Features",
    "Pricing",
    "FAQs",
    "Log in",
    "Stripe",
    "Me",
    "Privacy Policy",
  ],
  button: ["Toggle theme", "Get started"],
};

function memberLetter(name: string) {
  return name.charAt(0).toUpperCase();
}

async function stubTurnstile(page: Page) {
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      body: TURNSTILE_SCRIPT,
      contentType: "application/javascript",
      status: 200,
    })
  );
}

async function expectPasswordToggle(page: Page, inputLabel: string) {
  const input = page.getByLabel(inputLabel, { exact: true });
  const wrapper = input.locator("xpath=..");
  await expect(input).toHaveAttribute("type", "password");
  await wrapper
    .getByRole("button", { name: "Show password", exact: true })
    .click();
  await expect(input).toHaveAttribute("type", "text");
  await expect(
    wrapper.getByRole("button", { name: "Hide password", exact: true })
  ).toBeVisible();
  await wrapper
    .getByRole("button", { name: "Hide password", exact: true })
    .click();
  await expect(input).toHaveAttribute("type", "password");
  await expect(
    wrapper.getByRole("button", { name: "Show password", exact: true })
  ).toBeVisible();
}

async function expectThemeToggleFlips(page: Page) {
  const html = page.locator("html");
  const initiallyDark = await html.evaluate((element) =>
    element.classList.contains("dark")
  );
  await page.getByRole("button", { name: "Toggle theme", exact: true }).click();
  await expect
    .poll(() => html.evaluate((element) => element.classList.contains("dark")))
    .toBe(!initiallyDark);
}

async function clickHomeAnchor(
  page: Page,
  anchor: (typeof HOME_ANCHORS)[number]
) {
  await page.getByRole("link", { name: anchor.link, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/#${anchor.hash}$`));
  await expect(
    page.getByRole("heading", { name: anchor.heading })
  ).toBeInViewport();
}

async function clickLogoAndExpectHome(page: Page) {
  await page.getByRole("link", { name: "logo SSS-VPN", exact: true }).click();
  await expect(page).toHaveURL(/\/#top$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeInViewport();
}

async function stubMemberDashboard(
  page: Page,
  member: { id: string; name: string; email: string }
) {
  await page.route(
    (url) => url.pathname === "/api/hiddify/usage",
    async (route) => {
      await route.fulfill({
        json: {
          usage: {
            current_usage_GB: 1,
            enable: true,
            is_active: true,
            last_online: null,
            mode: "no_reset",
            name: member.email,
            package_days: 3,
            start_date: new Date().toISOString().slice(0, 10),
            usage_limit_GB: 3,
            uuid: TEST_HIDDIFY_ID_USER,
          },
          user: {
            email: member.email,
            id: member.id,
            name: member.name,
            profile: { subscriptionType: "trial" },
            role: "user",
          },
        },
      });
    }
  );
  await page.route(
    (url) => url.href === UPTIME_API_BADGE_URL,
    (route) => route.fulfill({ body: "Up", contentType: "text/plain" })
  );
}

test("guest homepage inventories controls, anchors, FAQ and theme toggle", async ({
  page,
}) => {
  const health = trackPageHealth(page);

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();
  await expectControlInventory(page, GUEST_HOME_CONTROLS);

  const expectedLinks = new Map([
    ["logo SSS-VPN", "/#top"],
    ["About", "/#about"],
    ["Features", "/#features"],
    ["Pricing", "/#pricing"],
    ["FAQs", "/#faqs"],
    ["Log in", "/login"],
    ["Me", GITHUB_URL],
    ["Privacy Policy", "/privacy"],
  ]);
  for (const [name, href] of expectedLinks) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      href
    );
  }

  for (const anchor of HOME_ANCHORS) {
    await clickHomeAnchor(page, anchor);
  }
  await clickLogoAndExpectHome(page);

  const faqs = [
    {
      answer: /trial period will last for 3 days/,
      question: "How does the trial period work?",
    },
    {
      answer: /Sometimes during chinese holidays/,
      question: "The VPN suddenly stopped working, what should I do?",
    },
    {
      answer: /geo-restricted to only work within China/,
      question: "Why don't my other apps work when the VPN is turned on?",
    },
    {
      answer: /No shady practices here/,
      question: "How do I unsubscribe?",
    },
  ];
  for (const item of faqs) {
    const trigger = page.getByRole("button", {
      name: item.question,
      exact: true,
    });
    await trigger.scrollIntoViewIfNeeded();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(async () => {
      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "true", {
        timeout: 1000,
      });
    }).toPass();
    await expect(page.getByText(item.answer)).toBeVisible();
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  }

  await expectThemeToggleFlips(page);

  await page.getByRole("link", { name: "Privacy Policy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();
  await expectControlInventory(page, PRIVACY_CONTROLS);
  await expect(
    page.getByRole("link", { name: "Stripe", exact: true })
  ).toHaveAttribute("href", STRIPE_URL);

  health.assertClean();
});

test("privacy page exercises local navigation, theme and external destinations", async ({
  page,
}) => {
  const health = trackPageHealth(page);

  await page.goto("/privacy");
  await expect(page).toHaveTitle(/Privacy/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Terms & Conditions", exact: true })
  ).toBeVisible();
  await expect(page.getByText(/do not torrent anything illegal/)).toBeVisible();
  await expectControlInventory(page, PRIVACY_CONTROLS);
  await expect(
    page.getByRole("link", { name: "Stripe", exact: true })
  ).toHaveAttribute("href", STRIPE_URL);
  await expect(
    page.getByRole("link", { name: "Me", exact: true })
  ).toHaveAttribute("href", GITHUB_URL);

  await expectThemeToggleFlips(page);

  await page.getByRole("link", { name: "Privacy Policy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();

  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Log in", exact: true })
  ).toBeVisible();

  await page.goto("/privacy");
  await page.getByRole("button", { name: "Get started", exact: true }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(
    page.getByRole("heading", { name: "Create an account", exact: true })
  ).toBeVisible();

  await page.goto("/privacy");
  for (const anchor of HOME_ANCHORS) {
    await clickHomeAnchor(page, anchor);
  }
  await clickLogoAndExpectHome(page);

  health.assertClean();
});

test("homepage CTAs navigate to signup and login", async ({ page }) => {
  const health = trackPageHealth(page);
  await stubTurnstile(page);

  await page.goto("/");
  const connect = page.locator("#top button");
  await expect(connect).toContainText("CONNECT");
  await connect.click();
  await expect(connect).toContainText("CONNECTING...");
  await page.waitForURL("**/signup");
  await expect(
    page.getByRole("heading", { name: "Create an account", exact: true })
  ).toBeVisible();

  await page.goto("/");
  const getStarted = page.getByRole("button", {
    name: "Get started",
    exact: true,
  });
  await expect(getStarted).toHaveCount(2);
  await page
    .locator("header")
    .getByRole("button", { name: "Get started", exact: true })
    .click();
  await page.waitForURL("**/signup");
  await expect(
    page.getByRole("heading", { name: "Create an account", exact: true })
  ).toBeVisible();

  await page.goto("/");
  const pricingCta = page
    .locator("#pricing")
    .getByRole("button", { name: "Get started", exact: true });
  await expect(pricingCta).toBeVisible();
  await pricingCta.click();
  await page.waitForURL("**/signup");
  await expect(
    page.getByRole("heading", { name: "Create an account", exact: true })
  ).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Log in", exact: true })
  ).toBeVisible();

  health.assertClean();
});

test("member login validates, signs in and logs out", async ({
  page,
  member,
}) => {
  const health = trackPageHealth(page);
  await stubMemberDashboard(page, member);
  await stubTurnstile(page);

  let signInRequests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/sign-in")) signInRequests++;
  });

  await page.goto("/login");
  await expectControlInventory(page, LOGIN_CONTROLS);
  await expectPasswordToggle(page, "Password");
  await expectThemeToggleFlips(page);

  await page.getByRole("link", { name: "Forgot?", exact: true }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(
    page.getByRole("heading", { name: "Forgot password?", exact: true })
  ).toBeVisible();

  await page.getByRole("link", { name: "Back to login", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Log in", exact: true })
  ).toBeVisible();

  await page.getByRole("link", { name: "Sign up", exact: true }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(
    page.getByRole("heading", { name: "Create an account", exact: true })
  ).toBeVisible();

  await page.goto("/login");
  await page.getByRole("link", { name: "Back home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();

  await page.goto("/login");
  await page
    .getByRole("link", { name: "ENCRYPTED NO-LOGS GLOBAL", exact: true })
    .click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();

  await page.goto("/login");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByText("Invalid input", { exact: true })).toBeVisible();
  expect(signInRequests).toBe(0);

  await page.getByLabel("Email", { exact: true }).fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(member.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL("**/dashboard");
  expect(signInRequests).toBe(1);

  const avatar = page.getByRole("button", {
    name: `${memberLetter(member.name)} Toggle user menu`,
    exact: true,
  });
  await avatar.click();
  await expect(page.getByText(member.email, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/");
  await avatar.click();
  await expect(page.getByText(member.email, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("link", { name: "Log in", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Toggle user menu/ })
  ).toHaveCount(0);

  health.assertClean({ allowHttpErrors: [/\/api\/auth\/revoke-session/] });
});

test("signup validates fields and sends a verification email", async ({
  page,
}) => {
  const health = trackPageHealth(page);
  await stubTurnstile(page);

  let signUpBody: unknown = null;
  let captchaHeader: string | undefined;
  const verificationBodies: unknown[] = [];

  await page.route(
    (url) => url.pathname === "/api/auth/sign-up/email",
    async (route) => {
      signUpBody = route.request().postDataJSON();
      captchaHeader = route.request().headers()["x-captcha-response"];
      await route.fulfill({
        json: {
          token: "test-token",
          user: {
            email: (signUpBody as { email?: string } | null)?.email,
            id: "new-user",
            name: "",
          },
        },
      });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/auth/send-verification-email",
    async (route) => {
      verificationBodies.push(route.request().postDataJSON());
      await route.fulfill({ json: { status: true } });
    }
  );

  await page.goto("/signup");
  await expect(
    page.getByRole("heading", { name: "Create an account", exact: true })
  ).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expectControlInventory(page, SIGNUP_CONTROLS);
  await expectPasswordToggle(page, "Password");
  await expectPasswordToggle(page, "Confirm Password");
  await expectThemeToggleFlips(page);

  await page
    .getByRole("link", { name: "ENCRYPTED NO-LOGS GLOBAL", exact: true })
    .click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();

  await page.goto("/signup");
  await page.getByRole("link", { name: "Back home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();

  await page.goto("/signup");
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "provider", exact: true }).click();
  await expect(page.getByText("qq.com", { exact: true })).toBeVisible();
  await expect(page.getByText("icloud.com", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  const email = page.getByLabel("Email", { exact: true });
  const password = page.getByLabel("Password", { exact: true });
  const confirm = page.getByLabel("Confirm Password", { exact: true });
  const submit = page.getByRole("button", {
    name: "Create account",
    exact: true,
  });
  await expect(submit).toBeEnabled();

  await email.fill("not-an-email");
  await password.fill("short");
  await confirm.fill("different");
  await submit.click();
  await expect(page.getByText("Invalid input", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Password must be at least 8 characters", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("Passwords don't match", { exact: true })
  ).toBeVisible();
  expect(signUpBody).toBeNull();

  const newEmail = `new-${Date.now()}@example.com`;
  await email.fill(newEmail);
  await password.fill("longenough");
  await confirm.fill("longenough");
  await submit.click();
  await expect(
    page.getByText("Email sent! Check your inbox.", { exact: true })
  ).toBeVisible();
  expect(signUpBody).toMatchObject({
    email: newEmail,
    name: "",
    password: "longenough",
  });
  expect(captchaHeader).toBe("test-token");
  expect(verificationBodies).toEqual([
    { callbackURL: "/dashboard", email: newEmail },
  ]);
  await expect(password).toHaveValue("");

  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Log in", exact: true })
  ).toBeVisible();

  health.assertClean();
});

test("forgot password validates, checks the account and requests reset", async ({
  page,
  member,
}) => {
  const health = trackPageHealth(page);

  const resetBodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/auth/request-password-reset",
    async (route) => {
      resetBodies.push(route.request().postDataJSON());
      await route.fulfill({ json: { status: true } });
    }
  );

  await page.goto("/forgot-password");
  await expect(
    page.getByRole("heading", { name: "Forgot password?", exact: true })
  ).toBeVisible();
  await expectControlInventory(page, FORGOT_CONTROLS);
  await expectThemeToggleFlips(page);

  await page.getByRole("link", { name: "Back to login", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Log in", exact: true })
  ).toBeVisible();

  await page.goto("/forgot-password");
  await page.getByRole("link", { name: "Back home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();

  await page.goto("/forgot-password");
  await page
    .getByRole("link", { name: "ENCRYPTED NO-LOGS GLOBAL", exact: true })
    .click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();

  await page.goto("/forgot-password");
  await expect(
    page.getByRole("heading", { name: "Forgot password?", exact: true })
  ).toBeVisible();

  const email = page.getByLabel("Email address", { exact: true });
  const submit = page.getByRole("button", {
    name: "Send reset link",
    exact: true,
  });

  await submit.click();
  await expect(page.getByText("Invalid input", { exact: true })).toBeVisible();

  await email.fill(`missing-${Date.now()}@example.com`);
  await submit.click();
  await expect(
    page.getByText("Email does not exist.", { exact: true })
  ).toBeVisible();
  expect(resetBodies).toHaveLength(0);

  await email.fill(member.email);
  await submit.click();
  await expect(
    page.getByText("Email sent! Check your inbox.", { exact: true })
  ).toBeVisible();
  expect(resetBodies).toEqual([
    { email: member.email, redirectTo: "/reset-password" },
  ]);

  await page.goto("/reset-password");
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(
    page.getByRole("heading", { name: "Forgot password?", exact: true })
  ).toBeVisible();

  health.assertClean();
});

test("guest dashboard routes redirect to login", async ({ page }) => {
  const health = trackPageHealth(page);
  const paths = [
    "/dashboard",
    "/dashboard/account",
    "/dashboard/settings",
    "/dashboard/pricing",
    "/dashboard/tips",
    "/dashboard/install",
    "/dashboard/ios",
    "/dashboard/debug",
  ];

  for (const path of paths) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByRole("heading", { name: "Log in", exact: true })
    ).toBeVisible();
  }

  health.assertClean();
});

test("valid reset form validates, submits and redirects to login", async ({
  page,
  member,
  resetToken,
}) => {
  const health = trackPageHealth(page);

  const resetBodies: unknown[] = [];
  const signInBodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/auth/reset-password",
    async (route) => {
      resetBodies.push(route.request().postDataJSON());
      await route.fulfill({ json: { status: true } });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/auth/sign-in/email",
    async (route) => {
      signInBodies.push(route.request().postDataJSON());
      await route.fulfill({
        json: { message: "Invalid email or password" },
        status: 401,
      });
    }
  );

  await page.goto(`/reset-password?token=${resetToken}`);
  await expect(
    page.getByRole("heading", { name: "Reset password", exact: true })
  ).toBeVisible();
  await expectControlInventory(page, RESET_CONTROLS);
  await expectPasswordToggle(page, "Password");
  await expectPasswordToggle(page, "Confirm Password");
  await expectThemeToggleFlips(page);

  await page
    .getByRole("link", { name: "ENCRYPTED NO-LOGS GLOBAL", exact: true })
    .click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy Policy", exact: true })
  ).toBeVisible();

  await page.goto(`/reset-password?token=${resetToken}`);
  await page.getByRole("link", { name: "Back home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();

  await page.goto(`/reset-password?token=${resetToken}`);
  await expect(
    page.getByRole("heading", { name: "Reset password", exact: true })
  ).toBeVisible();

  const password = page.getByLabel("Password", { exact: true });
  const confirm = page.getByLabel("Confirm Password", { exact: true });
  const submit = page.getByRole("button", { name: "Reset", exact: true });

  await password.fill("short");
  await confirm.fill("different");
  await submit.click();
  await expect(
    page.getByText("Password must be at least 8 characters", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("Passwords don't match", { exact: true })
  ).toBeVisible();
  expect(resetBodies).toHaveLength(0);

  const newPassword = "new-password-123";
  await password.fill(newPassword);
  await confirm.fill(newPassword);
  await submit.click();
  await expect(
    page.getByText("Password reset. Redirecting...", { exact: true })
  ).toBeVisible();
  await expect.poll(() => resetBodies.length).toBe(1);
  expect(resetBodies[0]).toEqual({
    newPassword,
    token: resetToken,
  });

  await expect(page).toHaveURL(/\/login$/);
  expect(signInBodies).toHaveLength(1);
  expect(signInBodies[0]).toMatchObject({
    email: member.email,
    password: newPassword,
  });

  health.assertClean({
    allowHttpErrors: [/\/api\/auth\/sign-in\/email/],
  });
});

test("missing page shows the 404 screen and returns home", async ({ page }) => {
  const health = trackPageHealth(page);

  const response = await page.goto(NOT_FOUND_PATH);
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle(/Not Found/);
  await expectControlInventory(page, NOT_FOUND_CONTROLS);
  const homeLink = page.locator("main a");
  await expect(homeLink).toBeVisible();
  await expect(homeLink.locator("svg")).toBeVisible();

  await homeLink.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();

  health.assertClean({
    allowHttpErrors: [/\/this-page-does-not-exist/],
  });
});

test("server error page shows the 500 screen and returns home", async ({
  page,
}) => {
  const health = trackPageHealth(page);

  const response = await page.goto("/500.html");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/Oh No!/);
  await expectControlInventory(page, ERROR_500_CONTROLS);
  await expect(
    page.getByRole("heading", {
      name: "Woops! Time to fix the toaster...",
      exact: true,
    })
  ).toBeVisible();
  const homeLink = page.locator("main a");
  await expect(homeLink.locator("svg")).toBeVisible();

  await homeLink.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Welcome to Steve's/ })
  ).toBeVisible();

  health.assertClean();
});

test("signed-in member sees avatar menu destinations on the homepage", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);
  await stubMemberDashboard(page, member);

  await page.goto("/");
  const avatar = page.getByRole("button", {
    name: `${memberLetter(member.name)} Toggle user menu`,
    exact: true,
  });
  await expect(avatar).toBeVisible();
  await expectControlInventory(page, SIGNED_IN_HOME_CONTROLS);

  await avatar.click();
  await expect(page.getByText(member.name, { exact: true })).toBeVisible();
  await expect(page.getByText(member.email, { exact: true })).toBeVisible();
  await expectControlInventory(page, SIGNED_IN_HOME_MENU_CONTROLS);

  const menuLinks = new Map([
    ["Dashboard", "/dashboard"],
    ["My account", "/dashboard/account"],
    ["Contact me", `mailto:${SITE_EMAIL}`],
    ["Settings", "/dashboard/settings"],
  ]);
  for (const [name, href] of menuLinks) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      href
    );
  }
  await expect(
    page.getByRole("button", { name: "Admin API", exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Log out", exact: true })
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Log out", exact: true })
  ).toHaveCount(0);

  const destinations = [
    {
      content: "Data usage",
      heading: "Dashboard",
      link: "Dashboard",
      url: /\/dashboard$/,
    },
    {
      content: "Plan details",
      heading: "My account",
      link: "My account",
      url: /\/dashboard\/account$/,
    },
    {
      content: "Personal info",
      heading: "Settings",
      link: "Settings",
      url: /\/dashboard\/settings$/,
    },
  ];
  for (const destination of destinations) {
    await page.goto("/");
    await expect(avatar).toBeVisible();
    await avatar.click();
    await page
      .getByRole("link", { name: destination.link, exact: true })
      .click();
    await expect(page).toHaveURL(destination.url);
    await expect(
      page.getByRole("heading", { name: destination.heading, exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(destination.content, { exact: true })
    ).toBeVisible();
  }

  health.assertClean();
});
