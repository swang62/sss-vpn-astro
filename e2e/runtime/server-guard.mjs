import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { URL } from "node:url";

const providerHosts = new Set([
  "api.stripe.com",
  "challenges.cloudflare.com",
  "link.sss-vpn.com",
]);

const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const stubUrlValue = process.env.E2E_PROVIDER_STUB_URL;
const stubUrl = stubUrlValue ? new URL(stubUrlValue) : null;

if (stubUrl && !isLoopbackHost(stubUrl.hostname)) {
  throw new Error(`E2E_PROVIDER_STUB_URL must be loopback: ${stubUrlValue}`);
}

const originalHttpRequest = http.request;
const originalHttpsRequest = https.request;
const originalFetch = globalThis.fetch;
const originalLookup = dns.lookup;
const originalPromisesLookup = dns.promises.lookup;

function isLoopbackHost(hostname) {
  return loopbackHosts.has(String(hostname).toLowerCase());
}

function requestTarget(input, options, defaultProtocol) {
  if (typeof input === "string" || input instanceof URL) {
    const url = new URL(String(input));
    const opts = typeof options === "object" && options !== null ? options : {};
    return {
      method: opts.method || "GET",
      options: opts,
      url,
    };
  }

  const opts = typeof input === "object" && input !== null ? input : {};
  const protocol = opts.protocol || defaultProtocol;
  const hostname = opts.hostname || opts.host || "localhost";
  const host = String(hostname).replace(/:\d+$/, "");
  const port = opts.port || (protocol === "https:" ? 443 : 80);
  const path = opts.path || "/";
  const formattedHost =
    host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const url = new URL(`${protocol}//${formattedHost}:${port}${path}`);
  return {
    method: opts.method || "GET",
    options: opts,
    url,
  };
}

function cloneHeaders(headers) {
  if (!headers) return {};
  if (Array.isArray(headers)) {
    const result = {};
    for (const [key, value] of headers) {
      if (key in result) {
        result[key] = Array.isArray(result[key])
          ? [...result[key], value]
          : [result[key], value];
      } else {
        result[key] = value;
      }
    }
    return result;
  }
  return { ...headers };
}

function removeHeader(headers, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      delete headers[key];
    }
  }
}

function createStubRequest(target, method, originalOptions, callback) {
  if (!stubUrl) {
    throw new Error(
      `Blocked external request without stub server: ${method} ${target.href}`
    );
  }

  const provider = providerHosts.has(target.hostname.toLowerCase());
  const headers = cloneHeaders(originalOptions.headers);
  removeHeader(headers, "host");
  removeHeader(headers, "agent");
  headers["x-e2e-original-url"] = target.href;
  headers["x-e2e-original-host"] = target.host;
  headers["x-e2e-original-method"] = method;
  if (provider) {
    headers["x-e2e-provider-host"] = target.host;
    removeHeader(headers, "proxy-connection");
  }

  const path = provider
    ? `${target.pathname}${target.search}`
    : "/__e2e/blocked-request";

  const options = {
    headers,
    hostname: stubUrl.hostname,
    method,
    path,
    port: Number(stubUrl.port),
    protocol: "http:",
  };

  if (originalOptions.timeout) {
    options.timeout = originalOptions.timeout;
  }
  if (originalOptions.signal) {
    options.signal = originalOptions.signal;
  }

  const req = originalHttpRequest.call(http, options, callback);

  if (target.protocol === "https:") {
    const originalEmit = req.emit;
    req.emit = function emitWithSecureConnect(event, ...args) {
      if (event === "socket" && args[0]) {
        const socket = args[0];
        const emitSecureConnect = () => {
          if (!socket.destroyed) {
            socket.emit("secureConnect");
          }
        };
        if (socket.connecting) {
          socket.once("connect", emitSecureConnect);
        } else {
          process.nextTick(emitSecureConnect);
        }
      }
      return originalEmit.call(this, event, ...args);
    };
  }

  return req;
}

function wrapRequest(original, defaultProtocol) {
  return function guardedRequest(input, options, callback) {
    let requestOptions = options;
    let requestCallback = callback;

    if (typeof options === "function") {
      requestCallback = options;
      requestOptions = undefined;
    }

    const target = requestTarget(input, requestOptions, defaultProtocol);
    const hostname = target.url.hostname.toLowerCase();

    if (isLoopbackHost(hostname)) {
      return original.apply(
        this,
        [input, options, callback].filter((value) => value !== undefined)
      );
    }

    const method = String(target.method || "GET").toUpperCase();
    const opts =
      typeof input === "object" && !(input instanceof URL)
        ? input
        : target.options;

    return createStubRequest(target.url, method, opts || {}, requestCallback);
  };
}

function wrapGet(moduleObject) {
  return function guardedGet(...args) {
    const request = moduleObject.request(...args);
    request.end();
    return request;
  };
}

http.request = wrapRequest(originalHttpRequest, "http:");
https.request = wrapRequest(originalHttpsRequest, "https:");
http.get = wrapGet(http);
https.get = wrapGet(https);

globalThis.fetch = async function guardedFetch(input, init) {
  const request =
    typeof Request !== "undefined" && input instanceof Request ? input : null;
  const target = new URL(request ? request.url : String(input));
  const hostname = target.hostname.toLowerCase();

  if (isLoopbackHost(hostname)) {
    return originalFetch.call(globalThis, input, init);
  }

  if (!stubUrl) {
    throw new Error(
      `Blocked external fetch without stub server: ${target.href}`
    );
  }

  const provider = providerHosts.has(hostname);
  const headers = new Headers(init?.headers ?? request?.headers ?? {});
  headers.delete("host");
  headers.set("x-e2e-original-url", target.href);
  headers.set("x-e2e-original-host", target.host);
  headers.set(
    "x-e2e-original-method",
    (init?.method ?? request?.method ?? "GET").toUpperCase()
  );
  if (provider) {
    headers.set("x-e2e-provider-host", target.host);
  }

  const stubTarget = new URL(
    provider ? `${target.pathname}${target.search}` : "/__e2e/blocked-request",
    stubUrl
  );
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  let body = init?.body;
  if (body === undefined && request && method !== "GET" && method !== "HEAD") {
    body = await request.clone().arrayBuffer();
  }

  return originalFetch.call(globalThis, stubTarget, {
    body,
    headers,
    method,
    signal: init?.signal,
  });
};

dns.lookup = function guardedLookup(hostname, options, callback) {
  let lookupCallback = callback;
  let lookupOptions = options;
  if (typeof options === "function") {
    lookupCallback = options;
    lookupOptions = {};
  }

  if (isLoopbackHost(hostname)) {
    return originalLookup.call(dns, hostname, lookupOptions, lookupCallback);
  }

  const error = Object.assign(
    new Error(`Blocked DNS lookup for external host: ${hostname}`),
    { code: "ENOTFOUND", hostname }
  );

  if (lookupOptions?.all) {
    process.nextTick(lookupCallback, error);
  } else {
    process.nextTick(lookupCallback, error);
  }
};

dns.promises.lookup = async function guardedPromisesLookup(hostname, options) {
  if (isLoopbackHost(hostname)) {
    return originalPromisesLookup.call(dns.promises, hostname, options);
  }
  const error = Object.assign(
    new Error(`Blocked DNS lookup for external host: ${hostname}`),
    { code: "ENOTFOUND", hostname }
  );
  throw error;
};
