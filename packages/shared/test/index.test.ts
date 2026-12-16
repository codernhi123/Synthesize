import assert from "node:assert/strict"
import { test } from "node:test"

import {
  CAPTURE_LIMITS,
  normalizeTags,
  parseTagInput,
  splitCitations,
  truncateText,
  validateCaptureDraft,
  type CaptureDraft
} from "../src/index.ts"

const baseDraft: CaptureDraft = {
  title: "  Research source  ",
  url: "https://example.com/article",
  excerpt: "  Useful highlighted text.  ",
  note: "  ",
  tags: ["AI", " Search "],
  captureType: "selection",
  capturedAt: "2026-12-16T10:00:00.000Z"
}

test("valid draft is trimmed and tags are normalized", () => {
  const result = validateCaptureDraft(baseDraft)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.value.title, "Research source")
  assert.equal(result.value.excerpt, "Useful highlighted text.")
  assert.equal(result.value.note, undefined)
  assert.deepEqual(result.value.tags, ["ai", "search"])
})

test("missing title, bad url and empty text are reported per field", () => {
  const result = validateCaptureDraft({
    ...baseDraft,
    title: " ",
    url: "javascript:alert(1)",
    excerpt: "",
    note: ""
  })
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.deepEqual(Object.keys(result.errors).sort(), ["excerpt", "title", "url"])
})

test("a note alone is enough content", () => {
  const result = validateCaptureDraft({ ...baseDraft, excerpt: "", note: "My summary" })
  assert.equal(result.ok, true)
})

test("duplicate tags are flagged case-insensitively", () => {
  const result = validateCaptureDraft({ ...baseDraft, tags: ["AI", "ai"] })
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.match(result.errors.tags ?? "", /Duplicate tag/)
})

test("length limits are enforced", () => {
  const result = validateCaptureDraft({
    ...baseDraft,
    title: "x".repeat(CAPTURE_LIMITS.titleMax + 1),
    excerpt: "x".repeat(CAPTURE_LIMITS.excerptMax + 1),
    note: "x".repeat(CAPTURE_LIMITS.noteMax + 1),
    tags: Array.from({ length: CAPTURE_LIMITS.tagsMax + 1 }, (_, i) => `t${i}`)
  })
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.deepEqual(Object.keys(result.errors).sort(), ["excerpt", "note", "tags", "title"])
})

test("parseTagInput splits on commas and drops blanks", () => {
  assert.deepEqual(parseTagInput(" ai, ,research ,"), ["ai", "research"])
  assert.deepEqual(normalizeTags(["A", "a ", "b"]), ["a", "b"])
})

test("splitCitations separates [n] markers from text", () => {
  assert.deepEqual(splitCitations("Trust grows [1][2]. Done"), [
    { type: "text", text: "Trust grows " },
    { type: "citation", index: 1 },
    { type: "citation", index: 2 },
    { type: "text", text: ". Done" }
  ])
  assert.deepEqual(splitCitations("No sources"), [{ type: "text", text: "No sources" }])
})

test("truncateText never splits a surrogate pair", () => {
  assert.equal(truncateText("abc", 5), "abc")
  assert.equal(truncateText("abcdef", 3), "abc")
  assert.equal(truncateText("ab😀cd", 3), "ab")
  assert.equal(truncateText("ab😀cd", 4), "ab😀")
})

test("site names from page metadata are trimmed to the limit, not rejected", () => {
  const result = validateCaptureDraft({ ...baseDraft, siteName: "x".repeat(400) })
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.value.siteName?.length, CAPTURE_LIMITS.siteNameMax)
})
