// biome-ignore-all lint/correctness/noEmptyPattern: Playwright fixture functions require a destructuring parameter
import {
  type Browser,
  test as base,
  expect,
  type Page,
} from "@playwright/test";
import {
  type AuthStorageState,
  readAuthStorage,
  runtimeDirFromEnv,
} from "./runtime/auth";
import {
  type Account,
  loadE2eConfig,
  memberAccount,
  type Role,
  resetToken,
  unverifiedAccount,
} from "./runtime/config";

type ContextOptions = NonNullable<Parameters<Browser["newContext"]>[0]>;

interface Fixtures {
  _combinedContextOptions: ContextOptions;
  member: Account;
  memberPage: Page;
  resetToken: string;
  signIn: (page: Page, role: Role) => Promise<void>;
  unverified: Account;
  unverifiedPage: Page;
}

interface WorkerFixtures {
  _memberStorage: AuthStorageState;
  _unverifiedStorage: AuthStorageState;
}

const config = loadE2eConfig();

const turnstileShim = `(() => {
  const token = "e2e-turnstile-token";
  const callbacks = new Map();
  window.turnstile = {
    render(container, options = {}) {
      const id = "e2e-turnstile-" + Math.random().toString(36).slice(2);
      callbacks.set(id, options);
      setTimeout(() => {
        try {
          options.callback?.(token);
        } catch (error) {
          options["error-callback"]?.(error);
        }
      }, 0);
      return id;
    },
    remove(id) {
      callbacks.delete(id);
    },
    reset(id) {
      const options = callbacks.get(id);
      if (options) {
        setTimeout(() => options.callback?.(token), 0);
      }
    },
    execute(id) {
      const options = callbacks.get(id);
      if (options) {
        setTimeout(() => options.callback?.(token), 0);
      }
    },
    isExpired() {
      return false;
    },
    getResponse() {
      return token;
    },
  };
  if (typeof window.onloadTurnstileCallback === "function") {
    window.onloadTurnstileCallback();
  }
})();`;

function stripeFixturePage(title: string) {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>${title}</title></head>
  <body><h1>${title}</h1></body>
</html>`;
}

function browserProviderStub(
  url: URL
): { body: string; contentType: string } | null {
  const host = url.hostname.toLowerCase();
  if (
    host === "challenges.cloudflare.com" &&
    url.pathname === "/turnstile/v0/api.js"
  ) {
    return {
      body: turnstileShim,
      contentType: "application/javascript",
    };
  }
  if (host === "uptime.stronglybrewed.dev") {
    return {
      body: "Up",
      contentType: "text/plain",
    };
  }
  if (host === "checkout.stripe.com") {
    return {
      body: stripeFixturePage("Stripe Checkout fixture"),
      contentType: "text/html",
    };
  }
  if (host === "billing.stripe.com") {
    return {
      body: stripeFixturePage("Stripe Billing Portal fixture"),
      contentType: "text/html",
    };
  }
  return null;
}

async function createGuardedContext(
  browser: Browser,
  contextOptions: ContextOptions = {},
  storageState?: AuthStorageState
) {
  const context = await browser.newContext({
    baseURL: config.baseURL,
    ...contextOptions,
    ...(storageState ? { storageState } : {}),
  });

  await context.route("**/*", async (route) => {
    const requestUrl = route.request().url();
    let url: URL;
    try {
      url = new URL(requestUrl);
    } catch {
      await route.fallback();
      return;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      await route.fallback();
      return;
    }

    if (url.origin === config.baseURL) {
      await route.fallback();
      return;
    }

    const stub = browserProviderStub(url);
    if (stub) {
      await route.fulfill({
        body: stub.body,
        contentType: stub.contentType,
        status: 200,
      });
      return;
    }

    await route.abort("blockedbyclient");
  });

  return context;
}

async function signInPage(page: Page, role: Role) {
  const state = readAuthStorage(runtimeDirFromEnv(), role);
  await page.context().clearCookies();
  await page.context().addCookies(state.cookies);
}

const test = base.extend<Fixtures, WorkerFixtures>({
  _memberStorage: [
    async ({}, use) => {
      await use(readAuthStorage(runtimeDirFromEnv(), "member"));
    },
    { scope: "worker" },
  ],
  _unverifiedStorage: [
    async ({}, use) => {
      await use(readAuthStorage(runtimeDirFromEnv(), "unverified"));
    },
    { scope: "worker" },
  ],
  member: async ({}, use) => {
    await use(memberAccount);
  },
  unverified: async ({}, use) => {
    await use(unverifiedAccount);
  },
  resetToken: async ({}, use) => {
    await use(resetToken);
  },
  context: async ({ browser, _combinedContextOptions }, use) => {
    const context = await createGuardedContext(
      browser,
      _combinedContextOptions
    );
    await use(context);
    await context.close();
  },
  memberPage: async (
    { browser, _combinedContextOptions, _memberStorage },
    use
  ) => {
    const context = await createGuardedContext(
      browser,
      _combinedContextOptions,
      _memberStorage
    );
    const page = await context.newPage();
    await use(page);
    await page.close();
    await context.close();
  },
  unverifiedPage: async (
    { browser, _combinedContextOptions, _unverifiedStorage },
    use
  ) => {
    const context = await createGuardedContext(
      browser,
      _combinedContextOptions,
      _unverifiedStorage
    );
    const page = await context.newPage();
    await use(page);
    await page.close();
    await context.close();
  },
  signIn: async ({}, use) => {
    await use(signInPage);
  },
});

export { expect, memberAccount, test, unverifiedAccount };
