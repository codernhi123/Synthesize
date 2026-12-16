/// <reference types="node" />

import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { chromium, type BrowserContext, type Page, type Worker } from "@playwright/test"

export type ExtensionHarness = {
  context: BrowserContext
  serviceWorker: Worker
  extensionId: string
  close: () => Promise<void>
}

/**
 * Launches Chromium with the production build loaded. Set CHROMIUM_PATH to use a
 * browser other than the one bundled with the installed Playwright version.
 */
export async function launchExtension(
  options: { colorScheme?: "light" | "dark"; deviceScaleFactor?: number } = {}
): Promise<ExtensionHarness> {
  const extensionPath = path.resolve("build/chrome-mv3-prod")
  const userDataDir = await mkdtemp(path.join(tmpdir(), "synthesize-playwright-"))
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: process.env.CHROMIUM_PATH ? undefined : "chromium",
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    colorScheme: options.colorScheme ?? "light",
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`
    ]
  })

  let [serviceWorker] = context.serviceWorkers()

  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent("serviceworker")
  }

  return {
    context,
    serviceWorker,
    extensionId: new URL(serviceWorker.url()).host,
    close: async () => {
      await context.close()
      await rm(userDataDir, { recursive: true, force: true })
    }
  }
}

export async function openPopupPage(
  context: BrowserContext,
  extensionId: string
): Promise<Page> {
  const openPopup = context.pages().find((page) => page.url().includes("/popup.html"))

  if (openPopup) {
    return openPopup
  }

  const popupPage = await context.newPage()
  await popupPage.goto(`chrome-extension://${extensionId}/popup.html`)
  return popupPage
}

/** Serves `html` at https://synthesize.test/<pathname> for this context. */
export async function serveArticle(context: BrowserContext, pathname: string, html: string) {
  await context.route(`https://synthesize.test/${pathname}`, (route) =>
    route.fulfill({ contentType: "text/html", body: html })
  )
}
