import { describe, expect, test } from "bun:test"
import { computeReconcile, deriveUsage, formatShare, formatTokens, preview, wrapText } from "../src/format"

describe("computeReconcile", () => {
  test("handles no measured request", () => {
    expect(computeReconcile(0, 1200)).toEqual({ kind: "no_request", scale: 1, unattributedTok: 0 })
  })

  test("keeps estimates when the prompt total covers them", () => {
    expect(computeReconcile(1000, 800)).toEqual({
      kind: "under",
      scale: 1,
      unattributedTok: 200,
      residualTok: 200,
      residualPct: 20,
    })
  })

  test("scales small and moderate overestimates", () => {
    const tolerance = computeReconcile(1000, 1030)
    expect(tolerance.kind).toBe("tolerance")
    expect(tolerance.overPct).toBe(3)
    expect(tolerance.scale).toBeCloseTo(1000 / 1030)

    const drift = computeReconcile(1000, 1100)
    expect(drift.kind).toBe("drift")
    expect(drift.overPct).toBe(10)
    expect(drift.scale).toBeCloseTo(1000 / 1100)
  })

  test("does not scale large mismatches", () => {
    expect(computeReconcile(1000, 1300)).toEqual({
      kind: "mismatch",
      scale: 0,
      unattributedTok: 0,
      overPct: 30,
    })
  })
})

describe("deriveUsage", () => {
  test("computes shares, cache ratio and usage against the limit", () => {
    const derived = deriveUsage({
      window: { measured: 1000, limit: 4000, compactionTrigger: 3000 },
      buckets: [
        { id: "baseline", tokens: 600, count: 1, items: [{ id: "system", label: "System", tokens: 600 }] },
        { id: "chat", tokens: 400, count: 2, items: [] },
      ],
      estimatedTotal: 1000,
      cache: { last: { input: 100, cacheRead: 700, cacheWrite: 200 } },
      steps: [{}, {}],
    })

    expect(derived.denom).toBe(1000)
    expect(derived.buckets.map((b) => b.id)).toEqual(["baseline", "chat"])
    expect(derived.buckets[0].share).toBeCloseTo(0.6)
    expect(derived.usagePct).toBe(25)
    expect(derived.compactionTrigger).toBe(3000)
    expect(derived.cachePct).toBe(70)
    expect(derived.cacheSteps).toBe(2)
    expect(derived.overflow).toBe(false)
  })

  test("shows unscaled estimates and a warning on mismatch", () => {
    const derived = deriveUsage({
      window: { measured: 1000, limit: 4000 },
      buckets: [{ id: "chat", tokens: 1300, count: 1, items: [] }],
      estimatedTotal: 1300,
      steps: [],
    })

    expect(derived.reconcile.kind).toBe("mismatch")
    expect(derived.buckets[0].tokens).toBe(1300)
    expect(derived.buckets[0].share).toBeCloseTo(1.3)
    expect(derived.warning).toContain("unscaled")
    expect(derived.usagePct).toBe(25)
  })

  test("uses estimated tokens when no provider step exists", () => {
    const derived = deriveUsage({
      window: { measured: 0, limit: 0 },
      buckets: [{ id: "media", tokens: 1500, count: 1, items: [] }],
      estimatedTotal: 1500,
      steps: [],
    })

    expect(derived.denom).toBe(1500)
    expect(derived.usagePct).toBeNull()
    expect(derived.buckets[0].tokens).toBe(1500)
  })
})

describe("formatting helpers", () => {
  test("formats token counts and shares", () => {
    expect(formatTokens(999)).toBe("999")
    expect(formatTokens(1250)).toBe("1.3k")
    expect(formatTokens(12_400)).toBe("12k")
    expect(formatTokens(1_250_000)).toBe("1.3M")
    expect(formatTokens(-1500)).toBe("-1.5k")
    expect(formatShare(1, 4)).toBe("25.0%")
    expect(formatShare(1, 0)).toBe("0%")
  })

  test("collapses whitespace and clips previews at 50 characters by default", () => {
    const long = "a".repeat(60)
    expect(preview("  hello\n  world  ")).toBe("hello world")
    expect(preview(long)).toBe("a".repeat(50) + "…")
    expect(preview(long, 10)).toBe("a".repeat(10) + "…")
  })

  test("wraps lines while preserving explicit line breaks", () => {
    expect(wrapText("abcdefghij", 8)).toEqual(["abcdefgh", "ij"])
    expect(wrapText("one\n\ntwo", 10)).toEqual(["one", "", "two"])
    expect(wrapText("", 10)).toEqual([""])
  })
})
