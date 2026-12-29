import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Locator, Page } from "@playwright/test";

import { TEST_HIDDIFY_ID_USER } from "../src/__tests__/constants";
import {
  type ControlExpectation,
  expectControlInventory,
  trackPageHealth,
} from "./control-inventory";
import { expect, test } from "./fixtures";

const require = createRequire(import.meta.url);
const jsQrPath = require.resolve("jsqr");

const constantsSource = readFileSync(
  new URL("../src/config/constants.ts", import.meta.url),
  "utf8"
);

function constantString(name: string) {
  const match = constantsSource.match(
    new RegExp(`export const ${name}\\s*=\\s*"([^"]+)"`)
  );
  if (!match) {
    throw new Error(`Could not read ${name} from src/config/constants.ts`);
  }
  return match[1];
}

const setupLinkMatch = constantsSource.match(/setupLink:\s*"([^"]+)"/);
if (!setupLinkMatch) {
  throw new Error("Could not read HIDDIFY_SERVERS.setupLink");
}

const SETUP_LINK = setupLinkMatch[1];
const FILE_DOWNLOAD_URL = constantString("FILE_DOWNLOAD_URL");
const APPLE_SUPPORT_REGION = constantString("APPLE_SUPPORT_REGION");
const APPLE_CONFIGURATOR_URL = constantString("APPLE_CONFIGURATOR_URL");
const XCODE_URL = constantString("XCODE_URL");
const APP_STORE_HIDDIFY = constantString("APP_STORE_HIDDIFY");
const APP_STORE_SHADOWROCKET = constantString("APP_STORE_SHADOWROCKET");
const PLAY_STORE_HIDDIFY = constantString("PLAY_STORE_HIDDIFY");

const HIDDIFY_CONFIG = JSON.stringify(
  JSON.parse(
    readFileSync(new URL("../src/assets/config.json", import.meta.url), "utf8")
  )
);

const CLIENTS = [
  { label: "Hiddify", suffix: "" },
  { label: "ShadowRocket/V2Ray", suffix: "/sub64" },
  { label: "Xray", suffix: "/xray" },
  { label: "Clash Meta", suffix: "/clashmeta" },
] as const;

type ClientLabel = (typeof CLIENTS)[number]["label"];

const PLATFORMS = [
  { name: "Android", tab: /android/i, downloadFile: "Hiddify.apk" },
  { name: "PC", tab: /^pc/i, downloadFile: "Hiddify.exe" },
  { name: "Mac", tab: /^mac/i, downloadFile: "Hiddify.dmg" },
  { name: "iOS", tab: /ios/i, downloadFile: null },
] as const;

type PlatformSpec = (typeof PLATFORMS)[number];

const NAV_LINKS = [
  "logo SSS-VPN",
  "Dashboard",
  "Installation",
  "Tips & Tricks",
  "Upgrade Plan",
];

const USER_MENU_BUTTON = /^(?:[A-Z] )?Toggle user menu$/;
const DOWNLOAD_FOR_CONTROL = /^Download for\s*(?:Download icon)?$/;
const APP_STORE_CONTROL = /^US App Store\s*(?:Download icon)?$/;
const SHADOWROCKET_CONTROL = /^Shadowrocket\s*(?:Download icon)?$/;
const IPA_DOWNLOAD_CONTROL = /^Download \.ipa\s*(?:Download icon)?$/;
const MAC_ITUNES_CONTROL = /^MacOS iTunes\s*(?:Download icon)?$/;
const WINDOWS_ITUNES_CONTROL = /^Windows iTunes\s*(?:Download icon)?$/;

const IOS_GUIDE_CONTROLS: ControlExpectation = {
  link: [
    ...NAV_LINKS,
    "Back",
    "here",
    "link",
    "link",
    IPA_DOWNLOAD_CONTROL,
    MAC_ITUNES_CONTROL,
    WINDOWS_ITUNES_CONTROL,
  ],
  button: [
    "Toggle theme",
    USER_MENU_BUTTON,
    IPA_DOWNLOAD_CONTROL,
    MAC_ITUNES_CONTROL,
    WINDOWS_ITUNES_CONTROL,
  ],
};

function installationControls(platform: PlatformSpec): ControlExpectation {
  const link: ControlExpectation["link"] = [
    ...NAV_LINKS,
    "here",
    "Tips & Tricks",
  ];
  const button: ControlExpectation["button"] = [
    "Toggle theme",
    USER_MENU_BUTTON,
    "Copy",
    "Copy",
    "Hiddify",
    "ShadowRocket/V2Ray",
    "Xray",
    "Clash Meta",
  ];

  if (platform.downloadFile) {
    link.push(DOWNLOAD_FOR_CONTROL);
    button.push(DOWNLOAD_FOR_CONTROL);
  }
  if (platform.name === "Android") {
    link.push("here");
  }
  if (platform.name === "iOS") {
    link.push(
      "instructions here",
      APP_STORE_CONTROL,
      "Manual Install Guide",
      SHADOWROCKET_CONTROL
    );
    button.push(
      APP_STORE_CONTROL,
      "Manual Install Guide",
      SHADOWROCKET_CONTROL
    );
  }

  return { link, button };
}

async function selectPlatform(page: Page, platform: PlatformSpec) {
  const tab = page.getByRole("tab", { name: platform.tab });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

async function expectInstallationInventory(page: Page, platform: PlatformSpec) {
  await expectControlInventory(page, installationControls(platform));
  await expect(page.getByRole("tab")).toHaveCount(PLATFORMS.length);
  for (const candidate of PLATFORMS) {
    const tab = page.getByRole("tab", { name: candidate.tab });
    await expect(tab).toBeVisible();
    await expect(tab).toHaveAttribute(
      "aria-selected",
      candidate.name === platform.name ? "true" : "false"
    );
  }
}

async function gotoInstall(page: Page) {
  await page.goto("/dashboard/install");
  await expect(
    page.getByRole("button", { name: USER_MENU_BUTTON, exact: true })
  ).toBeVisible();
}

function subscriptionUrl(email: string, suffix: string) {
  return `${SETUP_LINK}/${TEST_HIDDIFY_ID_USER}${suffix}/#${email}`;
}

function expectedSubscriptionUrls(email: string) {
  return {
    Hiddify: subscriptionUrl(email, ""),
    "ShadowRocket/V2Ray": subscriptionUrl(email, "/sub64"),
    Xray: subscriptionUrl(email, "/xray"),
    "Clash Meta": subscriptionUrl(email, "/clashmeta"),
  };
}

function field(page: Page, label: string) {
  const input = page.getByRole("textbox", { name: label, exact: true });
  const copy = input
    .locator("xpath=..")
    .getByRole("button", { name: "Copy", exact: true });
  return { input, copy };
}

async function expectClipboard(page: Page, expected: string) {
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(expected);
}

async function expectClientState(
  page: Page,
  label: ClientLabel,
  expectedUrl: string
) {
  for (const client of CLIENTS) {
    await expect(
      page.getByRole("button", { name: client.label, exact: true })
    ).toHaveAttribute(
      "aria-pressed",
      client.label === label ? "true" : "false"
    );
  }
  await expect(
    page.getByRole("textbox", {
      name: `${label} subscription link`,
      exact: true,
    })
  ).toHaveValue(expectedUrl);
}

async function expectClientLink(
  page: Page,
  label: ClientLabel,
  expectedUrl: string
) {
  await expectClientState(page, label, expectedUrl);
  const { copy } = field(page, `${label} subscription link`);
  await expect(copy).toBeEnabled();
  await copy.click();
  await expectClipboard(page, expectedUrl);
}

async function rapidSwitch(page: Page, labels: ClientLabel[]) {
  for (const label of labels) {
    await page.getByRole("button", { name: label, exact: true }).click();
  }
}

function qrImage(page: Page) {
  return page.getByRole("img", { name: "Subscription QR code", exact: true });
}

async function decodeQr(page: Page, image: Locator) {
  if ((await image.count()) === 0) return null;
  const src = await image.first().getAttribute("src");
  if (!src?.startsWith("data:image/")) return null;
  try {
    return await page.evaluate(async (dataUrl) => {
      const decodedImage = new Image();
      decodedImage.src = dataUrl;
      await decodedImage.decode();
      const canvas = document.createElement("canvas");
      canvas.width = decodedImage.naturalWidth;
      canvas.height = decodedImage.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("2D canvas context unavailable");
      context.drawImage(decodedImage, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const decode = (
        window as unknown as {
          jsQR: (
            data: Uint8ClampedArray,
            width: number,
            height: number
          ) => { data: string } | null;
        }
      ).jsQR;
      return decode(pixels.data, pixels.width, pixels.height)?.data ?? null;
    }, src);
  } catch {
    return null;
  }
}

async function expectQrDecodesTo(page: Page, expected: string) {
  const image = qrImage(page);
  await expect(image).toBeVisible();
  await expect
    .poll(() => decodeQr(page, image), { timeout: 15_000 })
    .toBe(expected);
}

test.beforeEach(async ({ memberPage }) => {
  await memberPage
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"]);
});

test("installation platforms expose guide links, downloads and copied settings", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);
  const urls = expectedSubscriptionUrls(member.email);
  const requestedDownloads: string[] = [];
  const clickedDownloads: string[] = [];

  await page.route(
    (url) => url.href.startsWith(FILE_DOWNLOAD_URL),
    async (route) => {
      const url = route.request().url();
      requestedDownloads.push(url);
      const fileName = url.slice(FILE_DOWNLOAD_URL.length);
      await route.fulfill({
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": `attachment; filename="${fileName}"`,
        },
        body: "stub download",
      });
    }
  );

  await page.goto("/dashboard/install");

  for (const platform of PLATFORMS) {
    const tab = page.getByRole("tab", { name: platform.tab });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");

    const settings = field(page, "Hiddify settings");
    await expect(settings.input).toHaveValue(HIDDIFY_CONFIG);
    await settings.copy.click();
    await expectClipboard(page, HIDDIFY_CONFIG);

    const subscription = field(page, "Hiddify subscription link");
    await expect(subscription.input).toHaveValue(urls.Hiddify);
    await subscription.copy.click();
    await expectClipboard(page, urls.Hiddify);

    if (platform.downloadFile) {
      const downloadUrl = `${FILE_DOWNLOAD_URL}${platform.downloadFile}`;
      const link = page.getByRole("link", { name: /download for/i });
      await expect(link).toHaveAttribute("href", downloadUrl);
      const downloadPromise = page.waitForEvent("download");
      await link.click();
      const download = await downloadPromise;
      expect(download.url()).toBe(downloadUrl);
      expect(download.suggestedFilename()).toBe(platform.downloadFile);
      await download.cancel();
      clickedDownloads.push(downloadUrl);
    }

    if (platform.name === "Android") {
      const playStore = page.locator(`a[href="${PLAY_STORE_HIDDIFY}"]`);
      await expect(playStore).toBeVisible();
      await expect(playStore).toHaveText("here");
      await expect(playStore).toHaveAttribute("target", "_blank");
    }

    if (platform.name === "iOS") {
      const instructions = page.getByRole("link", {
        name: "instructions here",
        exact: true,
      });
      await expect(instructions).toHaveAttribute("href", APPLE_SUPPORT_REGION);
      await expect(instructions).toHaveAttribute("target", "_blank");

      const appStore = page.getByRole("link", { name: /US App Store/ });
      await expect(appStore).toHaveAttribute("href", APP_STORE_HIDDIFY);
      await expect(appStore).toHaveAttribute("target", "_blank");

      const shadowrocket = page.getByRole("link", { name: /Shadowrocket/ });
      await expect(shadowrocket).toHaveAttribute(
        "href",
        APP_STORE_SHADOWROCKET
      );
      await expect(shadowrocket).toHaveAttribute("target", "_blank");

      const manualGuide = page.getByRole("link", {
        name: "Manual Install Guide",
        exact: true,
      });
      await expect(manualGuide).toHaveAttribute("href", "/dashboard/ios");

      await expect(
        page.locator(`a[href="${FILE_DOWNLOAD_URL}Hiddify.ipa"]`)
      ).toHaveCount(0);
    }
  }

  expect(requestedDownloads).toEqual(clickedDownloads);

  await page
    .getByRole("link", { name: "Manual Install Guide", exact: true })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/ios$/);
  await expect(
    page.getByRole("heading", { name: "Installing an .ipa on iPhone/iOS" })
  ).toBeVisible();
  health.assertClean();
});

test("install page switches and copies every client link", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);
  const urls = expectedSubscriptionUrls(member.email);

  await page.goto("/dashboard/install");
  await expectClientLink(page, "Hiddify", urls.Hiddify);

  for (const client of CLIENTS) {
    if (client.label === "Hiddify") continue;
    await page.getByRole("button", { name: client.label, exact: true }).click();
    await expectClientLink(page, client.label, urls[client.label]);
  }

  await rapidSwitch(page, ["Xray", "Clash Meta", "ShadowRocket/V2Ray", "Xray"]);
  await expectClientLink(page, "Xray", urls.Xray);

  await page.getByRole("button", { name: "Hiddify", exact: true }).click();
  await expectClientLink(page, "Hiddify", urls.Hiddify);
  health.assertClean();
});

test("shows loading state and disables copying until the subscription loads", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);
  const urls = expectedSubscriptionUrls(member.email);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const userRoute = (url: URL) => /\/api\/user\/?$/.test(url.pathname);

  await page.route(userRoute, async (route) => {
    await gate;
    await route.continue();
  });

  try {
    await page.goto("/dashboard/install");

    const subscription = field(page, "Hiddify subscription link");
    await expect(subscription.input).toHaveValue("Loading...");
    await expect(subscription.copy).toBeDisabled();
    await expect(field(page, "Hiddify settings").input).toHaveValue(
      HIDDIFY_CONFIG
    );

    release();
    await expect(subscription.input).toHaveValue(urls.Hiddify);
    await expect(subscription.copy).toBeEnabled();
  } finally {
    release();
    await page.unroute(userRoute);
  }
  health.assertClean();
});

test("selects the link and warns when clipboard access is blocked", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);
  const urls = expectedSubscriptionUrls(member.email);

  await page.addInitScript(() => {
    const reject = () =>
      Promise.reject(
        new DOMException("Clipboard access blocked", "NotAllowedError")
      );
    if (navigator.clipboard) {
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: reject,
        configurable: true,
      });
    } else {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: reject },
        configurable: true,
      });
    }
  });

  await page.goto("/dashboard/install");

  const subscription = field(page, "Hiddify subscription link");
  await expect(subscription.input).toHaveValue(urls.Hiddify);
  await subscription.copy.click();

  await expect(
    page.getByText("Clipboard access blocked. Copy the selected text manually.")
  ).toBeVisible();
  await expect(subscription.input).toBeFocused();

  const selection = await subscription.input.evaluate((element) => {
    const input = element as HTMLInputElement;
    return {
      start: input.selectionStart,
      end: input.selectionEnd,
      length: input.value.length,
    };
  });
  expect(selection).toEqual({
    start: 0,
    end: urls.Hiddify.length,
    length: urls.Hiddify.length,
  });
  health.assertClean();
});

test("account links switch, copy and encode the QR code", async ({
  memberPage,
  member,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);
  const urls = expectedSubscriptionUrls(member.email);

  await page.goto("/dashboard/account");
  await page.addScriptTag({ path: jsQrPath });

  await expect(
    page.getByRole("link", { name: "Installation guide", exact: true })
  ).toHaveAttribute("href", "/dashboard/install");

  await expectClientLink(page, "Hiddify", urls.Hiddify);
  await expectQrDecodesTo(page, urls.Hiddify);

  for (const client of CLIENTS) {
    if (client.label === "Hiddify") continue;
    await page.getByRole("button", { name: client.label, exact: true }).click();
    await expectClientLink(page, client.label, urls[client.label]);
    await expectQrDecodesTo(page, urls[client.label]);
  }

  await rapidSwitch(page, [
    "Xray",
    "ShadowRocket/V2Ray",
    "Clash Meta",
    "ShadowRocket/V2Ray",
  ]);
  await expectClientLink(
    page,
    "ShadowRocket/V2Ray",
    urls["ShadowRocket/V2Ray"]
  );
  await expectQrDecodesTo(page, urls["ShadowRocket/V2Ray"]);

  await page.getByRole("button", { name: "Hiddify", exact: true }).click();
  await expectClientLink(page, "Hiddify", urls.Hiddify);
  await expectQrDecodesTo(page, urls.Hiddify);
  health.assertClean();
});

for (const platform of PLATFORMS) {
  test(`installation ${platform.name} controls are inventoried and local actions work`, async ({
    memberPage,
    member,
  }) => {
    const page = memberPage;
    const health = trackPageHealth(page);
    const urls = expectedSubscriptionUrls(member.email);

    await gotoInstall(page);
    await selectPlatform(page, platform);
    await expect(
      page.getByRole("textbox", {
        name: "Hiddify subscription link",
        exact: true,
      })
    ).toHaveValue(urls.Hiddify);
    await expectInstallationInventory(page, platform);

    if (platform.downloadFile) {
      await expect(
        page.locator(`a[href="${FILE_DOWNLOAD_URL}${platform.downloadFile}"]`)
      ).toBeVisible();
    }

    const settings = field(page, "Hiddify settings");
    await expect(settings.input).toHaveValue(HIDDIFY_CONFIG);
    await settings.copy.click();
    await expectClipboard(page, HIDDIFY_CONFIG);

    for (const client of CLIENTS) {
      await page
        .getByRole("button", { name: client.label, exact: true })
        .click();
      await expectClientState(page, client.label, urls[client.label]);
    }

    await page.getByRole("button", { name: "Hiddify", exact: true }).click();
    await expectClientState(page, "Hiddify", urls.Hiddify);
    const subscription = field(page, "Hiddify subscription link");
    await expect(subscription.copy).toBeEnabled();
    await subscription.copy.click();
    await expectClipboard(page, urls.Hiddify);

    await page
      .locator('[x-chunk="Step"]')
      .last()
      .getByRole("link", { name: "here", exact: true })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/pricing$/);
    await expect(
      page.getByRole("heading", { name: "Plans", exact: true })
    ).toBeVisible();

    await gotoInstall(page);
    await selectPlatform(page, platform);
    await page
      .locator('[x-chunk="Step"]')
      .last()
      .getByRole("link", { name: "Tips & Tricks", exact: true })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/tips$/);
    await expect(
      page.getByRole("heading", { name: "Tips & Tricks", exact: true })
    ).toBeVisible();

    if (platform.name === "iOS") {
      await gotoInstall(page);
      await selectPlatform(page, platform);
      await page
        .getByRole("link", { name: "Manual Install Guide", exact: true })
        .click();
      await expect(page).toHaveURL(/\/dashboard\/ios$/);
      await expect(
        page.getByRole("heading", {
          name: "Installing an .ipa on iPhone/iOS",
          exact: true,
        })
      ).toBeVisible();
    }

    health.assertClean();
  });
}

test("iOS manual install guide inventories controls and returns to installation", async ({
  memberPage,
}) => {
  const page = memberPage;
  const health = trackPageHealth(page);

  await page.goto("/dashboard/ios");
  await expect(
    page.getByRole("button", { name: USER_MENU_BUTTON, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Installing an .ipa on iPhone/iOS",
      exact: true,
    })
  ).toBeVisible();
  await expectControlInventory(page, IOS_GUIDE_CONTROLS);
  await expect(page.getByRole("tab")).toHaveCount(0);

  await expect(
    page.getByRole("link", { name: "Back", exact: true })
  ).toHaveAttribute("href", "/dashboard/install");
  await expect(
    page.getByRole("link", { name: IPA_DOWNLOAD_CONTROL })
  ).toHaveAttribute("href", `${FILE_DOWNLOAD_URL}Hiddify.ipa`);
  await expect(
    page.getByRole("button", { name: IPA_DOWNLOAD_CONTROL })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: MAC_ITUNES_CONTROL })
  ).toHaveAttribute("href", `${FILE_DOWNLOAD_URL}iTunes.dmg`);
  await expect(
    page.getByRole("link", { name: WINDOWS_ITUNES_CONTROL })
  ).toHaveAttribute("href", `${FILE_DOWNLOAD_URL}iTunes64.exe`);
  await expect(
    page.getByRole("button", { name: MAC_ITUNES_CONTROL })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: WINDOWS_ITUNES_CONTROL })
  ).toBeVisible();

  const appleConfigurator = page.locator(`a[href="${APPLE_CONFIGURATOR_URL}"]`);
  await expect(appleConfigurator).toHaveText("here");
  await expect(appleConfigurator).toHaveAttribute("target", "_blank");

  const xcode = page.locator(`a[href="${XCODE_URL}"]`);
  await expect(xcode).toHaveText("link");
  await expect(xcode).toHaveAttribute("target", "_blank");

  const legacyItunes = page.locator(
    `a[href="${FILE_DOWNLOAD_URL}iTunes32.exe"]`
  );
  await expect(legacyItunes).toHaveText("link");
  await expect(legacyItunes).not.toHaveAttribute("target", "_blank");

  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/install$/);
  await expect(
    page.getByRole("heading", { name: "Installation", exact: true })
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(PLATFORMS.length);

  health.assertClean();
});
