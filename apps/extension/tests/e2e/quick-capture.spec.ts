import { expect, test } from "@playwright/test"

import { launchExtension, openPopupPage, serveArticle } from "./helpers"

const FIRST_SELECTION = "This selection should be reverted before it is saved."
const SECOND_SELECTION = "This selection should automatically appear in the sidebar."

test("captures highlighted text, supports revert, and auto-saves to the sidebar", async () => {
  const { context, serviceWorker, extensionId, close } = await launchExtension()

  try {
    await serviceWorker.evaluate(() => chrome.storage.local.clear())
    const commands = await serviceWorker.evaluate(() => chrome.commands.getAll())
    const captureCommand = commands.find(
      (command) => command.name === "capture-selection"
    )
    expect(captureCommand?.shortcut).toBeTruthy()
    const manifest = await serviceWorker.evaluate(() => chrome.runtime.getManifest())
    expect(manifest.action?.default_popup).toBe("popup.html")

    const sidePanel = await context.newPage()
    await sidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html`)

    const articlePage = await context.newPage()
    await serveArticle(
      context,
      "article",
      `<!doctype html>
          <html>
            <head><title>Playwright research source</title></head>
            <body>
              <main>
                <p id="revert-selection">${FIRST_SELECTION}</p>
                <p id="save-selection">${SECOND_SELECTION}</p>
              </main>
            </body>
          </html>`
    )
    await articlePage.goto("https://synthesize.test/article")

    await articlePage.bringToFront()
    await articlePage.locator("#revert-selection").selectText()
    const firstCaptureResponse = await sidePanel.evaluate(() =>
      chrome.runtime.sendMessage({ type: "capture-selection" })
    )
    expect(firstCaptureResponse).toEqual({ ok: true })
    const firstPopup = await openPopupPage(context, extensionId)

    await expect(firstPopup.getByText(FIRST_SELECTION)).toBeVisible()
    await firstPopup.getByRole("button", { name: "Revert capture" }).click()
    await expect(firstPopup.getByText("Capture discarded")).toBeVisible()

    await articlePage.waitForTimeout(1_700)
    const stateAfterRevert = await serviceWorker.evaluate(() =>
      chrome.storage.local.get(["pendingCapture", "savedCaptures"])
    )
    expect(stateAfterRevert.pendingCapture).toBeUndefined()
    expect(stateAfterRevert.savedCaptures ?? []).toHaveLength(0)
    await firstPopup.close()

    await articlePage.bringToFront()
    await articlePage.locator("#save-selection").selectText()
    const secondCaptureResponse = await sidePanel.evaluate(() =>
      chrome.runtime.sendMessage({ type: "capture-selection" })
    )
    expect(secondCaptureResponse).toEqual({ ok: true })
    const secondPopup = await openPopupPage(context, extensionId)

    await expect(secondPopup.getByText(SECOND_SELECTION)).toBeVisible()
    await expect(secondPopup.getByText("Saved to the sidebar")).toBeVisible({
      timeout: 5_000
    })

    await expect(sidePanel.getByText(SECOND_SELECTION)).toBeVisible()
    await expect(sidePanel.getByText(FIRST_SELECTION)).toHaveCount(0)

    // With or without a backend running, the sync settles; removing the capture
    // also deletes it from any backend it reached, so no test data is left.
    await expect(sidePanel.getByText(/In workspace|Not synced/)).toBeVisible({ timeout: 10_000 })
    await sidePanel.getByRole("button", { name: "Remove Playwright research source" }).click()
    await expect(sidePanel.getByText(SECOND_SELECTION)).toHaveCount(0)
  } finally {
    await close()
  }
})
