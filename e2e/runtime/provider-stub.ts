import http from "node:http";
import { TEST_PRODUCT_IDS } from "../../src/__tests__/constants";
import {
  hiddifyDeleteResponse,
  hiddifyUser,
} from "../../src/__tests__/fixtures/hiddify";
import {
  stripeBillingPortalSession,
  stripeCheckoutSession,
  stripeCustomer,
  stripeSubscription,
} from "../../src/__tests__/fixtures/stripe";
import type { HiddifyUser } from "../../src/config/types";

export interface BlockedRequest {
  host: string;
  id: number;
  method: string;
  timestamp: string;
  url: string;
}

export interface ProviderStub {
  close: () => Promise<void>;
  url: string;
}

interface ProviderResponse {
  body: unknown;
  contentType?: string;
  handled: boolean;
  status: number;
}

function parseBody(raw: string, contentType: string | undefined): unknown {
  if (!raw) return undefined;
  if (contentType?.includes("application/json")) {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (contentType?.includes("x-www-form-urlencoded")) {
    const params = new URLSearchParams(raw);
    const entries: Record<string, string | string[]> = {};
    for (const [key, value] of params) {
      const existing = entries[key];
      if (existing === undefined) entries[key] = value;
      else if (Array.isArray(existing)) existing.push(value);
      else entries[key] = [existing, value];
    }
    return entries;
  }
  return raw;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function stripeSearchResult(customers: ReturnType<typeof stripeCustomer>[]) {
  return {
    data: customers,
    has_more: false,
    next_page: null,
    object: "search_result",
    url: "/v1/customers/search",
  };
}

function stripeList(data: unknown[]) {
  return {
    data,
    has_more: false,
    object: "list",
    url: "/v1/subscriptions",
  };
}

function stripeDefault(
  method: string,
  pathname: string,
  body: unknown
): ProviderResponse {
  const bodyRecord = asRecord(body);

  if (pathname === "/v1/customers/search" && method === "GET") {
    return {
      body: stripeSearchResult([]),
      handled: true,
      status: 200,
    };
  }

  if (pathname === "/v1/customers" && method === "POST") {
    const customer = stripeCustomer({
      email:
        typeof bodyRecord.email === "string" ? bodyRecord.email : undefined,
      id: "cus_e2e_created",
      name: typeof bodyRecord.name === "string" ? bodyRecord.name : undefined,
    });
    return { body: customer, handled: true, status: 200 };
  }

  const customerMatch = pathname.match(/^\/v1\/customers\/([^/]+)$/);
  if (customerMatch) {
    const id = decodeURIComponent(customerMatch[1]);
    if (method === "GET" || method === "POST") {
      return {
        body: stripeCustomer({
          id,
          ...(method === "POST" && typeof bodyRecord.name === "string"
            ? { name: bodyRecord.name }
            : {}),
        }),
        handled: true,
        status: 200,
      };
    }
    if (method === "DELETE") {
      return {
        body: { deleted: true, id, object: "customer" },
        handled: true,
        status: 200,
      };
    }
  }

  if (pathname === "/v1/checkout/sessions" && method === "POST") {
    return {
      body: stripeCheckoutSession({
        customer:
          typeof bodyRecord.customer === "string" ? bodyRecord.customer : null,
      }),
      handled: true,
      status: 200,
    };
  }

  if (pathname === "/v1/billing_portal/sessions" && method === "POST") {
    return {
      body: stripeBillingPortalSession({
        customer:
          typeof bodyRecord.customer === "string"
            ? bodyRecord.customer
            : stripeBillingPortalSession().customer,
      }),
      handled: true,
      status: 200,
    };
  }

  if (pathname === "/v1/subscriptions" && method === "GET") {
    return {
      body: stripeList([stripeSubscription()]),
      handled: true,
      status: 200,
    };
  }

  if (pathname === "/v1/subscriptions" && method === "POST") {
    return { body: stripeSubscription(), handled: true, status: 200 };
  }

  const subscriptionMatch = pathname.match(/^\/v1\/subscriptions\/([^/]+)$/);
  if (subscriptionMatch) {
    const id = decodeURIComponent(subscriptionMatch[1]);
    return {
      body: stripeSubscription({ id }),
      handled: true,
      status: 200,
    };
  }

  const priceMatch = pathname.match(/^\/v1\/prices\/([^/]+)$/);
  if (priceMatch && method === "GET") {
    return {
      body: {
        active: true,
        currency: "usd",
        id: decodeURIComponent(priceMatch[1]),
        lookup_key: "basic",
        object: "price",
        product: TEST_PRODUCT_IDS.basic.productId,
        unit_amount: 400,
      },
      handled: true,
      status: 200,
    };
  }

  return {
    body: {
      error: {
        message: `E2E provider stub has no Stripe fixture for ${method} ${pathname}`,
        type: "invalid_request_error",
      },
    },
    handled: false,
    status: 404,
  };
}

function hiddifyDefault(
  method: string,
  pathname: string,
  body: unknown
): ProviderResponse {
  const bodyRecord = asRecord(body);
  const apiPrefixMatch = pathname.match(
    /^(.*\/api\/v2)\/admin\/user(?:\/([^/]+))?$/
  );
  if (!apiPrefixMatch) {
    return {
      body: {
        detail: `E2E provider stub has no Hiddify fixture for ${method} ${pathname}`,
      },
      handled: false,
      status: 404,
    };
  }

  const id = apiPrefixMatch[2]
    ? decodeURIComponent(apiPrefixMatch[2])
    : undefined;

  if (!id && method === "GET") {
    return {
      body: [hiddifyUser()],
      handled: true,
      status: 200,
    };
  }

  if (!id && method === "POST") {
    return {
      body: hiddifyUser({
        enable: bodyRecord.enable !== false,
        name:
          typeof bodyRecord.name === "string"
            ? bodyRecord.name
            : hiddifyUser().name,
        package_days:
          typeof bodyRecord.package_days === "number"
            ? bodyRecord.package_days
            : hiddifyUser().package_days,
        start_date:
          typeof bodyRecord.start_date === "string"
            ? bodyRecord.start_date
            : hiddifyUser().start_date,
        usage_limit_GB:
          typeof bodyRecord.usage_limit_GB === "number"
            ? bodyRecord.usage_limit_GB
            : hiddifyUser().usage_limit_GB,
        uuid: "00000000-0000-0000-0000-000000000003",
      }),
      handled: true,
      status: 200,
    };
  }

  if (id && method === "GET") {
    return {
      body: hiddifyUser({
        enable: bodyRecord.enable !== false,
        name:
          typeof bodyRecord.name === "string"
            ? bodyRecord.name
            : hiddifyUser().name,
        package_days:
          typeof bodyRecord.package_days === "number"
            ? bodyRecord.package_days
            : hiddifyUser().package_days,
        usage_limit_GB:
          typeof bodyRecord.usage_limit_GB === "number"
            ? bodyRecord.usage_limit_GB
            : hiddifyUser().usage_limit_GB,
        uuid: id,
      }),
      handled: true,
      status: 200,
    };
  }

  if (id && (method === "PATCH" || method === "POST")) {
    return {
      body: hiddifyUser({
        enable: bodyRecord.enable !== false,
        mode:
          typeof bodyRecord.mode === "string"
            ? (bodyRecord.mode as HiddifyUser["mode"])
            : hiddifyUser().mode,
        package_days:
          typeof bodyRecord.package_days === "number"
            ? bodyRecord.package_days
            : hiddifyUser().package_days,
        start_date:
          typeof bodyRecord.start_date === "string"
            ? bodyRecord.start_date
            : hiddifyUser().start_date,
        usage_limit_GB:
          typeof bodyRecord.usage_limit_GB === "number"
            ? bodyRecord.usage_limit_GB
            : hiddifyUser().usage_limit_GB,
        uuid: id,
      }),
      handled: true,
      status: 200,
    };
  }

  if (id && method === "DELETE") {
    return { body: hiddifyDeleteResponse(), handled: true, status: 200 };
  }

  return {
    body: {
      detail: `E2E provider stub has no Hiddify fixture for ${method} ${pathname}`,
    },
    handled: false,
    status: 404,
  };
}

function turnstileDefault(method: string, pathname: string): ProviderResponse {
  if (method === "POST" && pathname === "/turnstile/v0/siteverify") {
    return {
      body: {
        "error-codes": [],
        challenge_ts: new Date().toISOString(),
        hostname: "localhost",
        success: true,
      },
      handled: true,
      status: 200,
    };
  }
  return {
    body: {},
    handled: false,
    status: 404,
  };
}

function defaultResponse(
  host: string,
  method: string,
  pathname: string,
  body: unknown
): ProviderResponse {
  if (host === "api.stripe.com") {
    return stripeDefault(method, pathname, body);
  }
  if (host === "link.sss-vpn.com") {
    return hiddifyDefault(method, pathname, body);
  }
  if (host === "challenges.cloudflare.com") {
    return turnstileDefault(method, pathname);
  }
  return {
    body: { error: `No E2E provider fixture for ${host}` },
    handled: false,
    status: 501,
  };
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  contentType = "application/json"
) {
  const payload =
    typeof body === "string"
      ? body
      : body === undefined
        ? ""
        : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": `${contentType}; charset=utf-8`,
  });
  res.end(payload);
}

export async function startProviderStub(): Promise<ProviderStub> {
  const blocked: BlockedRequest[] = [];
  let nextBlockedId = 1;

  const server = http.createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      if (pathname === "/__e2e/blocked-request") {
        blocked.push({
          host: String(req.headers["x-e2e-original-host"] || ""),
          id: nextBlockedId++,
          method: String(req.headers["x-e2e-original-method"] || method),
          timestamp: new Date().toISOString(),
          url: String(req.headers["x-e2e-original-url"] || ""),
        });
        sendJson(res, 502, {
          error: {
            message: "Blocked external request in E2E",
            type: "e2e_blocked",
          },
        });
        return;
      }

      if (pathname === "/__e2e/blocked" && method === "GET") {
        sendJson(res, 200, blocked);
        return;
      }

      const host = String(req.headers["x-e2e-provider-host"] || "");
      if (!host) {
        sendJson(res, 404, { message: "Not found" });
        return;
      }

      const rawBody = await readBody(req);
      const contentType = req.headers["content-type"];
      const parsedBody = parseBody(
        rawBody,
        Array.isArray(contentType) ? contentType[0] : contentType
      );
      const response = defaultResponse(host, method, pathname, parsedBody);
      sendJson(res, response.status, response.body, response.contentType);
    } catch (error) {
      sendJson(res, 500, {
        error: {
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Provider stub failed to bind a port");
  }

  return {
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
    url: `http://127.0.0.1:${address.port}`,
  };
}
