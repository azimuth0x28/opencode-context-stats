import { describe, expect, test } from "bun:test"
import {
  MINI_BAR_WIDTH,
  computeReconcile,
  deriveUsage,
  detailExtraLayout,
  detailLabelWidth,
  fitColumn,
  formatDetailExtra,
  formatShare,
  formatTokens,
  miniBar,
  miniBarCells,
  preview,
  stackedBar,
  stackedBarWidth,
  sumPositiveTokens,
  wrapText,
} from "../src/format"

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

describe("stacked bar geometry", () => {
  test("allocates proportional cells in input order and fills the width", () => {
    const bar = stackedBar(
      [
        { id: "baseline", label: "System", tokens: 600 },
        { id: "chat", label: "Messages", tokens: 400 },
      ],
      10,
      1000,
    )

    expect(bar.width).toBe(10)
    expect(bar.segments.map((segment) => ({ key: segment.key, cells: segment.cells }))).toEqual([
      { key: "baseline", cells: 6 },
      { key: "chat", cells: 4 },
    ])
    expect(bar.filled).toBe(10)
    expect(bar.track).toBe(0)
    expect(bar.segments.reduce((sum, segment) => sum + segment.cells, 0) + bar.track).toBe(bar.width)
  })

  test("keeps unfilled track when the denominator exceeds displayed tokens", () => {
    const bar = stackedBar([{ id: "baseline", label: "System", tokens: 600 }], 10, 1000)

    expect(bar.segments[0].cells).toBe(6)
    expect(bar.filled).toBe(6)
    expect(bar.track).toBe(4)
    expect(bar.filled + bar.track).toBe(bar.width)
  })

  test("merges tiny segments into an aggregate Other segment", () => {
    const bar = stackedBar(
      [
        { id: "baseline", label: "System", tokens: 600 },
        { id: "chat", label: "Messages", tokens: 280 },
        { id: "one", label: "One", tokens: 40 },
        { id: "two", label: "Two", tokens: 40 },
        { id: "three", label: "Three", tokens: 40 },
      ],
      10,
      1000,
    )

    expect(bar.segments.map((segment) => segment.key)).toEqual(["baseline", "chat", "other"])
    expect(bar.segments[2]).toMatchObject({ key: "other", tokens: 120, cells: 1 })
    expect(bar.segments.reduce((sum, segment) => sum + segment.cells, 0)).toBe(bar.width)
  })

  test("merges tiny segments into an existing Other row and preserves row order", () => {
    const merged = stackedBar(
      [
        { id: "baseline", label: "System", tokens: 800 },
        { id: "other", label: "Other", tokens: 150 },
        { id: "tiny", label: "Tiny", tokens: 50 },
      ],
      10,
      1000,
    )
    expect(merged.segments.map((segment) => ({ key: segment.key, tokens: segment.tokens, cells: segment.cells }))).toEqual([
      { key: "baseline", tokens: 800, cells: 8 },
      { key: "other", tokens: 200, cells: 2 },
    ])

    const ordered = stackedBar(
      [
        { id: "chat", label: "Messages", tokens: 400 },
        { id: "other", label: "Other", tokens: 100 },
        { id: "baseline", label: "System", tokens: 500 },
      ],
      10,
      1000,
    )
    expect(ordered.segments.map((segment) => segment.key)).toEqual(["chat", "other", "baseline"])
    expect(ordered.segments.map((segment) => segment.cells)).toEqual([4, 1, 5])
  })

  test("ignores zero tokens and handles tiny widths", () => {
    const withZero = stackedBar(
      [
        { id: "zero", label: "Zero", tokens: 0 },
        { id: "baseline", label: "System", tokens: 600 },
      ],
      10,
      1000,
    )
    expect(withZero.segments.map((segment) => segment.key)).toEqual(["baseline"])
    expect(withZero.track).toBe(4)

    const empty = stackedBar([{ id: "zero", label: "Zero", tokens: 0 }], 10, 1000)
    expect(empty).toEqual({ segments: [], filled: 0, track: 10, width: 10 })

    const narrow = stackedBar(
      [
        { id: "a", label: "A", tokens: 250 },
        { id: "b", label: "B", tokens: 250 },
        { id: "c", label: "C", tokens: 250 },
        { id: "d", label: "D", tokens: 250 },
      ],
      2,
      1000,
    )
    expect(narrow.segments).toEqual([{ key: "other", label: "Other", tokens: 1000, cells: 2 }])
    expect(narrow.filled).toBe(2)
    expect(narrow.track).toBe(0)

    expect(stackedBar([{ id: "a", label: "A", tokens: 250 }], 0, 1000)).toEqual({
      segments: [],
      filled: 0,
      track: 0,
      width: 0,
    })
  })
})

describe("mini bars and chart widths", () => {
  test("renders 10-cell mini bars with visible positive shares and a 100% clamp", () => {
    expect(MINI_BAR_WIDTH).toBe(10)
    expect(miniBarCells(0.42)).toBe(4)
    expect(miniBar(0.42)).toBe("████░░░░░░")
    expect(miniBarCells(0.001)).toBe(1)
    expect(miniBar(0.001)).toBe("█░░░░░░░░░")
    expect(miniBarCells(1)).toBe(10)
    expect(miniBarCells(1.3)).toBe(10)
    expect(miniBar(1.3)).toBe("██████████")
    expect(miniBarCells(0)).toBe(0)
    expect(miniBarCells(-0.2)).toBe(0)
    expect(miniBar(0)).toBe("░░░░░░░░░░")
  })

  test("clamps composition bar width to the dialog content area", () => {
    expect(stackedBarWidth(200)).toBe(96)
    expect(stackedBarWidth(68)).toBe(68)
    expect(stackedBarWidth(4)).toBe(10)
    expect(stackedBarWidth(Number.NaN)).toBe(40)
  })
})

describe("chart accounting across reconciliation modes", () => {
  test("renders charts from estimated tokens when measured is zero", () => {
    const derived = deriveUsage({
      window: { measured: 0, limit: 0 },
      buckets: [
        { id: "baseline", tokens: 600, count: 1, items: [] },
        { id: "chat", tokens: 400, count: 1, items: [] },
      ],
      estimatedTotal: 1000,
      steps: [],
    })
    const bar = stackedBar(
      derived.buckets.map((bucket) => ({ id: bucket.id, label: bucket.label, tokens: bucket.tokens })),
      10,
      derived.denom,
    )

    expect(bar.segments.map((segment) => segment.cells)).toEqual([6, 4])
  })

  test("shows the unattributed Other row in the bar under the measured prompt total", () => {
    const derived = deriveUsage({
      window: { measured: 1000, limit: 4000 },
      buckets: [{ id: "baseline", tokens: 600, count: 1, items: [] }],
      estimatedTotal: 600,
      steps: [],
    })
    expect(derived.reconcile.kind).toBe("under")
    expect(derived.showOther).toBe(true)

    const items = derived.buckets.map((bucket) => ({ id: bucket.id, label: bucket.label, tokens: bucket.tokens }))
    if (derived.showOther) items.push({ id: "other", label: "Other", tokens: derived.unattributedTok })
    const bar = stackedBar(items, 10, derived.denom)

    expect(bar.segments.map((segment) => ({ key: segment.key, cells: segment.cells }))).toEqual([
      { key: "baseline", cells: 6 },
      { key: "other", cells: 4 },
    ])
  })

  test("uses scaled drift tokens but clamps mismatch filling without changing labels", () => {
    const drift = deriveUsage({
      window: { measured: 1000, limit: 4000 },
      buckets: [
        { id: "baseline", tokens: 660, count: 1, items: [] },
        { id: "chat", tokens: 440, count: 1, items: [] },
      ],
      estimatedTotal: 1100,
      steps: [],
    })
    expect(drift.reconcile.kind).toBe("drift")
    const driftBar = stackedBar(
      drift.buckets.map((bucket) => ({ id: bucket.id, label: bucket.label, tokens: bucket.tokens })),
      10,
      drift.denom,
    )
    expect(driftBar.segments.map((segment) => segment.cells)).toEqual([6, 4])

    const mismatch = deriveUsage({
      window: { measured: 1000, limit: 4000 },
      buckets: [{ id: "chat", tokens: 1300, count: 1, items: [] }],
      estimatedTotal: 1300,
      steps: [],
    })
    expect(mismatch.reconcile.kind).toBe("mismatch")
    const mismatchBar = stackedBar(
      mismatch.buckets.map((bucket) => ({ id: bucket.id, label: bucket.label, tokens: bucket.tokens })),
      10,
      mismatch.denom,
    )
    expect(mismatchBar.filled).toBe(10)
    expect(mismatchBar.track).toBe(0)
    expect(mismatchBar.segments[0].tokens).toBe(1300)
    expect(formatShare(mismatch.buckets[0].tokens, mismatch.denom)).toBe("130.0%")
  })

  test("builds category charts from the sum of positive item tokens", () => {
    const items = [
      { label: "First", tokens: 700 },
      { label: "Second", tokens: 300 },
      { label: "Zero", tokens: 0 },
      { label: "Negative", tokens: -10 },
    ]
    const total = sumPositiveTokens(items)
    expect(total).toBe(1000)

    const bar = stackedBar(
      items.map((item, index) => ({ id: String(index), label: item.label, tokens: item.tokens })),
      10,
      total,
    )
    expect(bar.segments.map((segment) => segment.cells)).toEqual([7, 3])
    expect(bar.filled).toBe(10)

    const single = stackedBar([{ id: "0", label: "Catalog", tokens: 900 }], 10, sumPositiveTokens([{ tokens: 900 }]))
    expect(single.filled).toBe(10)
    expect(single.segments[0].cells).toBe(10)
  })
})

describe("table column layout", () => {
  test("fits labels and values to exact column widths", () => {
    expect(fitColumn("hello", 8)).toBe("hello   ")
    expect(fitColumn("  execute\n  (search)  ", 16)).toBe("execute (search)")
    expect(fitColumn("abcdefghijklmnopqrstuvwxyz", 10)).toBe("abcdefghi…")
    expect(fitColumn("abcdef", 1)).toBe("…")
    expect(fitColumn("abcdef", 0)).toBe("")
    expect(fitColumn("1.5k", 8, "right")).toBe("    1.5k")
    expect(fitColumn("too-long-value", 6, "right")).toBe("too-l…")
  })

  test("normalizes item extra columns to a shared width", () => {
    const items = [
      { inTok: 17, outTok: 3500 },
      { inTok: 56_000, outTok: 414 },
      { tokens: 100 },
    ]
    const layout = detailExtraLayout(items)
    expect(layout).toEqual({ inWidth: 3, outWidth: 4, width: 19 })
    const first = formatDetailExtra(items[0], layout)
    const second = formatDetailExtra(items[1], layout)
    expect(first).toBe("  in  17 / out 3.5k")
    expect(second).toBe("  in 56k / out  414")
    expect(first).toHaveLength(19)
    expect(second).toHaveLength(19)
    expect(formatDetailExtra(items[2], layout)).toBe("")
    expect(detailExtraLayout([{ tokens: 100 }])).toEqual({ inWidth: 0, outWidth: 0, width: 0 })
  })

  test("derives a bounded label column that keeps rows within available width", () => {
    expect(detailLabelWidth(96, 19, true)).toBe(46)
    expect(detailLabelWidth(68, 19, true)).toBe(18)
    expect(detailLabelWidth(96, 0, true)).toBe(50)
    expect(detailLabelWidth(96, 19, false)).toBe(50)
    expect(detailLabelWidth(68, 19, false)).toBe(37)
    expect(detailLabelWidth(24, 19, true)).toBe(8)
  })

  test("keeps chart and plain category rows within the available width", () => {
    const available = detailLabelWidth(96, 19, true)
    const label = fitColumn("execute (context7.resolve-library-id)", available)
    const tokens = fitColumn(formatTokens(488), 8, "right")
    const extra = formatDetailExtra({ inTok: 56_000, outTok: 414 }, detailExtraLayout([{ inTok: 17, outTok: 3500 }, { inTok: 56_000, outTok: 414 }]))
    const row = "  " + label + "  " + tokens + "  " + "█".repeat(10) + " " + "2.5%".padStart(6) + extra
    expect(row).toHaveLength(96)
    expect(row.slice(0, 2)).toBe("  ")
    expect(row.slice(2 + available + 2, 2 + available + 2 + 8)).toBe(tokens)
    expect(row.slice(2 + available + 2 + 8 + 2, 2 + available + 2 + 8 + 2 + 10)).toBe("█".repeat(10))
  })
})
