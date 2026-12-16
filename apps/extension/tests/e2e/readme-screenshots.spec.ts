/// <reference types="node" />

import path from "node:path"

import { expect, test, type BrowserContext } from "@playwright/test"

import { launchExtension } from "./helpers"

/**
 * Regenerates the README screenshots in docs/images from the real extension UI,
 * with the backend mocked and demo data seeded. Run:
 *   UPDATE_README_SCREENSHOTS=1 pnpm --filter @synthesize/extension test:e2e readme
 * Sources are fictional and use reserved example.* domains.
 */
test.skip(!process.env.UPDATE_README_SCREENSHOTS, "Set UPDATE_README_SCREENSHOTS=1")

const OUT = path.resolve("../../docs/images")
const API = "http://localhost:8000"
const ARTICLE_URL = "https://notes.example.com/remote-onboarding"
const now = Date.now()
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

const sources = [
  {
    index: 1,
    captureId: "8d0f4a52-1c1e-4c43-9a55-0b8a8e0e0a01",
    title: "What a 90-day ramp actually looks like",
    url: "https://notes.example.com/90-day-ramp",
    siteName: "Field Notes",
    snippet:
      "Teams that shared a written 30-60-90 plan on day one reported fewer stalled weeks in the first quarter, mostly because new hires knew what “done” meant."
  },
  {
    index: 2,
    captureId: "8d0f4a52-1c1e-4c43-9a55-0b8a8e0e0a02",
    title: "Pairing in the first week",
    url: "https://review.example.org/pairing-first-week",
    siteName: "Engineering Practice Review",
    snippet:
      "New hires who paired daily during their first week shipped their first change in a median of 4 days, against 9 days for those who started alone."
  },
  {
    index: 3,
    captureId: "8d0f4a52-1c1e-4c43-9a55-0b8a8e0e0a03",
    title: "Documentation debt survey",
    url: "https://lab.example.net/documentation-debt",
    siteName: "Team Health Lab",
    snippet:
      "Out-of-date setup guides were the most common blocker named by new engineers, ahead of access requests and unclear ownership."
  }
]

const answer = `Three practices show up consistently across your captures:

- **Pairing in week one.** New hires who paired daily shipped their first change in about half the time of those who started alone [2].
- **A written 30-60-90 plan.** Sharing an explicit plan on day one meant fewer stalled weeks in the first quarter [1].
- **Current setup docs.** Outdated setup guides were the blocker new engineers named most often [3].

The pairing result is the strongest evidence here; the other two come from self-reported surveys [1][3].`

const conversations = [
  {
    id: "c1",
    title: "What speeds up onboarding for remote engineers?",
    createdAt: minutesAgo(6),
    updatedAt: minutesAgo(5),
    messages: [
      {
        id: "m1",
        role: "user",
        content: "What speeds up onboarding for remote engineers?",
        createdAt: minutesAgo(6)
      },
      { id: "m2", role: "assistant", content: answer, sources, createdAt: minutesAgo(5) }
    ]
  },
  ...[
    ["Which teams report the longest ramp times?", 60 * 26],
    ["Compare async and live onboarding sessions", 60 * 50],
    ["Summarize the documentation debt survey", 60 * 75]
  ].map(([title, age], i) => ({
    id: `c${i + 2}`,
    title,
    createdAt: minutesAgo(age as number),
    updatedAt: minutesAgo(age as number),
    messages: []
  }))
]

const captures = sources.map((source, i) => ({
  id: source.captureId,
  workspaceId: "00000000-0000-0000-0000-000000000001",
  title: source.title,
  url: source.url,
  excerpt: source.snippet,
  note: null,
  tags: [],
  siteName: source.siteName,
  captureType: "selection",
  capturedAt: minutesAgo(30 + i * 90),
  createdAt: minutesAgo(30 + i * 90),
  status: "indexed"
}))

const savedCaptures = sources.map((source, i) => ({
  id: `local-${i}`,
  title: source.title,
  url: source.url,
  text: source.snippet,
  characterCount: source.snippet.length,
  capturedAt: minutesAgo(30 + i * 90),
  savedAt: minutesAgo(30 + i * 90),
  siteName: source.siteName,
  captureType: "selection",
  tags: [["onboarding", "planning"], ["onboarding", "pairing"], ["docs"]][i],
  syncStatus: "synced",
  remoteId: source.captureId
}))

async function mockBackend(context: BrowserContext) {
  await context.route(`${API}/health`, (route) =>
    route.fulfill({ json: { ok: true, service: "synthesize-backend", database: true } })
  )
  await context.route(`${API}/captures?**`, (route) => route.fulfill({ json: { captures } }))
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`README screenshots (${colorScheme})`, async () => {
    const { context, serviceWorker, extensionId, close } = await launchExtension({
      colorScheme,
      deviceScaleFactor: 2
    })

    try {
      await mockBackend(context)
      await serviceWorker.evaluate(
        ([conversations, savedCaptures]) =>
          chrome.storage.local.clear().then(() =>
            chrome.storage.local.set({ conversations, savedCaptures })
          ),
        [conversations, savedCaptures] as const
      )

      const chat = await context.newPage()
      await chat.setViewportSize({ width: 1360, height: 820 })
      await chat.goto(`chrome-extension://${extensionId}/tabs/chat.html`)
      const answerArticle = chat.getByRole("article", { name: "Synthesize answer" })
      await expect(answerArticle).toBeVisible()
      await answerArticle.getByRole("button", { name: /^Source 2:/ }).click()
      await expect(chat.getByText("3 captures")).toBeVisible()
      await chat.mouse.move(0, 0)
      await chat.screenshot({ path: path.join(OUT, `chat-${colorScheme}.png`) })

      await context.route(ARTICLE_URL, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html><head><title>Remote onboarding, one year in</title>
          <meta property="og:site_name" content="Field Notes"></head><body><article>
          <h1>Remote onboarding, one year in</h1>
          <p id="quote">The biggest change was giving every new hire a named onboarding buddy
          for their first month. Questions that used to sit in private messages for a day
          got answered within the hour.</p></article></body></html>`
        })
      )
      const panel = await context.newPage()
      await panel.setViewportSize({ width: 380, height: 820 })
      await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`)
      await expect(panel.getByText("Backend connected")).toBeVisible()

      // The capture reads the active tab, so the article must be in front.
      const article = await context.newPage()
      await article.goto(ARTICLE_URL)
      await article.bringToFront()
      await article.locator("#quote").selectText()
      await panel.getByRole("button", { name: "Capture page" }).click()
      const form = panel.getByRole("form", { name: "Review capture" })
      await form.getByLabel("Note").fill("Buddy system: cheap to try next quarter")
      await form.getByLabel("Tags").fill("onboarding, buddies")
      await panel.mouse.move(0, 0)
      await panel.screenshot({ path: path.join(OUT, `sidepanel-${colorScheme}.png`) })

      await serviceWorker.evaluate(() => chrome.storage.local.set({ lastCaptureId: "local-1" }))
      const popup = await context.newPage()
      await popup.setViewportSize({ width: 340, height: 400 })
      await popup.goto(`chrome-extension://${extensionId}/popup.html`)
      await expect(popup.getByText("Synced to your team workspace.")).toBeVisible()
      await popup.locator("main").screenshot({ path: path.join(OUT, `popup-${colorScheme}.png`) })
    } finally {
      await close()
    }
  })
}
