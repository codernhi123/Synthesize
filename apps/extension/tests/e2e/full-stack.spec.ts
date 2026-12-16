/// <reference types="node" />

import path from "node:path"

import { expect, request, test, type Page } from "@playwright/test"

import { launchExtension, openPopupPage, serveArticle } from "./helpers"

/**
 * Needs the real backend (with a database) at SYNTHESIZE_E2E_BACKEND, the URL the
 * extension was built against (default http://localhost:8000). Use a throwaway
 * database and the fake OpenAI server for deterministic answers; see README "Tests".
 * Only captures on TEST_ORIGIN are created and deleted.
 */
const BACKEND = process.env.SYNTHESIZE_E2E_BACKEND
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR

test.skip(!BACKEND, "Set SYNTHESIZE_E2E_BACKEND to run against a live backend")

const TEST_ORIGIN = "https://synthesize.test/"

type StoredCapture = { id: string; url: string; title: string; status: string; tags: string[]; siteName: string }

const TRUST_TEXT =
  "Teams trust AI search answers when every claim links back to a visible source."

async function screenshot(page: Page, name: string) {
  if (SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: false })
  }
}

test("captures sync to the backend and the chat answers with citations", async () => {
  test.setTimeout(90_000)
  const api = await request.newContext({ baseURL: BACKEND })
  const testCaptures = async (): Promise<StoredCapture[]> =>
    ((await (await api.get("/captures?limit=500")).json()).captures as StoredCapture[]).filter(
      (capture) => capture.url.startsWith(TEST_ORIGIN)
    )
  const removeTestCaptures = async () => {
    for (const capture of await testCaptures()) {
      await api.delete(`/captures/${capture.id}`)
    }
  }
  await removeTestCaptures()

  const { context, serviceWorker, extensionId, close } = await launchExtension()

  try {
    await serviceWorker.evaluate(() => chrome.storage.local.clear())

    await serveArticle(
      context,
      "trust",
      `<!doctype html><html><head><title>Why teams trust AI search</title>
        <meta property="og:site_name" content="Research Weekly"></head>
        <body><p id="quote">${TRUST_TEXT}</p><p>Unrelated footer text.</p></body></html>`
    )
    await serveArticle(
      context,
      "pricing",
      `<!doctype html><html><head><title>Pricing page teardown</title></head>
        <body><h1>Pricing</h1><p>Seat based pricing dominates collaboration tools.</p>
        <p>Usage based tiers appear in newer research products.</p></body></html>`
    )

    const sidePanel = await context.newPage()
    await sidePanel.setViewportSize({ width: 400, height: 900 })
    await sidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html`)
    await expect(sidePanel.getByText("Backend connected")).toBeVisible()

    // 1. Quick capture: highlight + shortcut auto-saves and syncs.
    const article = await context.newPage()
    await article.goto("https://synthesize.test/trust")
    await article.bringToFront()
    await article.locator("#quote").selectText()
    await sidePanel.evaluate(() => chrome.runtime.sendMessage({ type: "capture-selection" }))

    const popup = await openPopupPage(context, extensionId)
    await expect(popup.getByText("Saved to the sidebar")).toBeVisible()
    await expect(popup.getByText("Synced to your team workspace.")).toBeVisible()
    await popup.close()
    await expect(sidePanel.getByText("In workspace")).toBeVisible()

    // 2. Side panel review form: validation, then save.
    const pricing = await context.newPage()
    await pricing.goto("https://synthesize.test/pricing")
    await pricing.bringToFront()
    await sidePanel.getByRole("button", { name: "Capture page" }).click()

    const form = sidePanel.getByRole("form", { name: "Review capture" })
    await expect(form).toBeVisible()
    await expect(form.getByText("Full page")).toBeVisible()
    await expect(form.getByLabel("Excerpt")).toHaveValue(/Seat based pricing/)

    await form.getByLabel("Title").fill(" ")
    await form.getByLabel("Tags").fill("pricing, Pricing")
    await form.getByRole("button", { name: "Save to workspace" }).click()
    await expect(form.getByText("Add a title.")).toBeVisible()
    await expect(form.getByText('Duplicate tag: "pricing".')).toBeVisible()
    await screenshot(sidePanel, "sidepanel-validation")

    await form.getByLabel("Title").fill("Pricing page teardown")
    await form.getByLabel("Note").fill("Compare against our seat model")
    await form.getByLabel("Tags").fill("pricing, market")
    await form.getByRole("button", { name: "Save to workspace" }).click()
    await expect(sidePanel.getByText("Saved to your workspace.")).toBeVisible()
    await expect(sidePanel.getByText("#market", { exact: true })).toBeVisible()
    await expect(sidePanel.getByText("In workspace")).toHaveCount(2)
    await screenshot(sidePanel, "sidepanel-saved")

    // Backend has both captures, tags normalized, and indexes them.
    await expect
      .poll(async () => (await testCaptures()).map((c) => c.status).sort(), { timeout: 20_000 })
      .toEqual(["indexed", "indexed"])
    const stored = await testCaptures()
    expect(stored.find((c) => c.title === "Pricing page teardown")?.tags).toEqual(["pricing", "market"])
    expect(stored.find((c) => c.title === "Why teams trust AI search")?.siteName).toBe("Research Weekly")

    // 3. Chat: answer cites the trust capture; sources panel links to it.
    const chat = await context.newPage()
    await chat.setViewportSize({ width: 1440, height: 900 })
    await chat.goto(`chrome-extension://${extensionId}/tabs/chat.html`)
    await expect(chat.getByRole("heading", { name: "Ask across your captures" })).toBeVisible()
    await expect(chat.getByText(/^\d+ captures$/)).toBeVisible()

    // A second chat tab sees conversations from the first without reloading.
    const otherTab = await context.newPage()
    await otherTab.goto(`chrome-extension://${extensionId}/tabs/chat.html`)
    await chat.bringToFront()

    const composer = chat.getByLabel("Message Synthesize")
    await composer.fill("Why do teams trust AI search answers?")
    await composer.press("Enter")

    const answer = chat.getByRole("article", { name: "Synthesize answer" })
    await expect(answer).toContainText("visible source")
    await expect(
      otherTab.getByRole("navigation", { name: "Conversations" }).getByText("Why do teams trust AI search answers?")
    ).toBeVisible()
    const citation = answer.getByRole("button", { name: /^Source 1: Why teams trust AI search/ })
    await expect(citation).toBeVisible()
    await citation.click()
    const sourceCard = chat.getByRole("link", { name: /Why teams trust AI search/ })
    await expect(sourceCard).toHaveAttribute("href", "https://synthesize.test/trust")
    await expect(sourceCard).toContainText("Research Weekly")
    await screenshot(chat, "chat-answer")

    // Follow-up keeps the conversation; it survives a reload.
    await composer.fill("What about pricing models?")
    await composer.press("Enter")
    await expect(answer).toHaveCount(2)
    await expect(
      answer.nth(1).getByRole("button", { name: /^Source 1: Pricing page teardown/ })
    ).toBeVisible()

    await chat.reload()
    await expect(
      chat.getByRole("navigation", { name: "Conversations" }).getByText("Why do teams trust AI search answers?")
    ).toBeVisible()
    await expect(chat.getByRole("article", { name: "Synthesize answer" })).toHaveCount(2)
    await screenshot(chat, "chat-conversation")

    // 4. Removing a capture in the side panel deletes it from the workspace.
    await sidePanel.getByRole("button", { name: "Remove Pricing page teardown" }).click()
    await expect(sidePanel.getByText("In workspace")).toHaveCount(1)
    await expect.poll(async () => (await testCaptures()).length).toBe(1)
  } finally {
    await close()
    await removeTestCaptures()
    await api.dispose()
  }
})
