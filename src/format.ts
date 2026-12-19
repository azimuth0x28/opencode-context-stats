// Pure helpers for the context stats TUI plugin: formatting, label previews,
// category names, token reconciliation ported from OpenCode Desktop's analyze.js.

export type ReconcileKind = "no_request" | "under" | "tolerance" | "drift" | "mismatch"

export interface Reconcile {
  kind: ReconcileKind
  scale: number
  unattributedTok: number
  overPct?: number
  residualTok?: number
  residualPct?: number
}

/** Port of computeReconcile from packages/desktop/plugins/context/analyze.js. */
export function computeReconcile(measured: number, estTotal: number): Reconcile {
  if (measured <= 0) return { kind: "no_request", scale: 1, unattributedTok: 0 }
  if (estTotal <= measured) {
    const residualTok = measured - estTotal
    return {
      kind: "under",
      scale: 1,
      unattributedTok: residualTok,
      residualTok,
      residualPct: Math.round((residualTok / measured) * 100),
    }
  }
  const over = (estTotal - measured) / measured
  const overPct = Math.max(1, Math.round(over * 100))
  if (over <= 0.05) return { kind: "tolerance", scale: measured / estTotal, unattributedTok: 0, overPct }
  if (over <= 0.15) return { kind: "drift", scale: measured / estTotal, unattributedTok: 0, overPct }
  return { kind: "mismatch", scale: 0, unattributedTok: 0, overPct }
}

/** Desktop fmtTok-like compact token formatting. */
export function formatTokens(value: number): string {
  const abs = Math.abs(value || 0)
  const sign = value < 0 ? "-" : ""
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000
    return `${sign}${Math.round(v * 10) / 10}M`
  }
  if (abs >= 10_000) return `${sign}${Math.round(abs / 1000)}k`
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`
  return `${sign}${Math.round(abs)}`
}

export function formatBytes(bytes: number): string {
  const b = Math.max(0, Number(bytes) || 0)
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`
  if (b >= 1024) return `${Math.round(b / 1024)} KB`
  return `${Math.round(b)} B`
}

export function formatShare(tokens: number, denom: number): string {
  if (!denom || denom <= 0) return "0%"
  return `${((tokens / denom) * 100).toFixed(1)}%`
}

function singleLine(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim()
}

/** First `max` characters of a single-line label, with an ellipsis when cut. */
export function preview(value: string, max = 50): string {
  const single = singleLine(value)
  if (single.length <= max) return single
  return single.slice(0, max) + "…"
}

export type ColumnAlign = "left" | "right"

/**
 * Fits a single-line value into an exact column width. Long labels are clipped
 * with an ellipsis and short values are padded on the requested side.
 */
export function fitColumn(value: unknown, width: number, align: ColumnAlign = "left"): string {
  const max = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  if (max === 0) return ""
  let text = singleLine(value)
  if (text.length > max) {
    text = max === 1 ? "…" : text.slice(0, max - 1) + "…"
  }
  return align === "right" ? text.padStart(max) : text.padEnd(max)
}

const LABELS: Record<string, string> = {
  baseline: "System",
  agents_local: "AGENTS.md (project)",
  agents_global: "AGENTS.md (global)",
  mcp: "MCP instructions",
  skills: "Skills",
  cm_catalog: "Tool catalog",
  codemode: "Code Mode",
  files: "Files",
  shell: "Shell",
  agents: "Subagents",
  chat: "Messages",
  reasoning: "Thinking",
  media: "Images / Media",
  compaction: "Checkpoint",
  notices: "Notices",
}

export function categoryLabel(id: string): string {
  return LABELS[id] ?? id
}

export interface DerivedBucket {
  id: string
  label: string
  tokens: number
  estTokens: number
  share: number
  count: number
  items: any[]
  inTok?: number
  outTok?: number
}

export interface DerivedUsage {
  measured: number
  estimatedTotal: number
  denom: number
  reconcile: Reconcile
  buckets: DerivedBucket[]
  unattributedTok: number
  showOther: boolean
  limit: number
  compactionTrigger?: number
  usagePct: number | null
  overflow: boolean
  lastInput: number
  lastCacheRead: number
  lastCacheWrite: number
  cachePct: number | null
  cacheSteps: number
  warning?: string
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0)

/** Derives display buckets, shares and window/cache summary from SessionContextUsage.Info. */
export function deriveUsage(usage: any): DerivedUsage {
  const win = usage?.window ?? {}
  const measured = num(win.measured)
  const source = Array.isArray(usage?.buckets) ? usage.buckets : []
  const bucketSum = source.reduce((sum: number, b: any) => sum + Math.max(0, num(b?.tokens)), 0)
  const estimatedTotal = Math.max(bucketSum, num(usage?.estimatedTotal))
  const reconcile = computeReconcile(measured, estimatedTotal)
  const denom = measured > 0 ? measured : Math.max(1, estimatedTotal)
  const useDisplay = measured > 0 && reconcile.kind !== "mismatch"

  const buckets: DerivedBucket[] = []
  for (const b of source) {
    if (!b || typeof b !== "object") continue
    const estTokens = Math.max(0, num(b.tokens))
    if (estTokens <= 0) continue
    const display = reconcile.kind === "mismatch" ? 0 : measured > 0 ? Math.round(estTokens * reconcile.scale) : estTokens
    const tokens = useDisplay ? display : estTokens
    const items = Array.isArray(b.items) ? b.items : []
    buckets.push({
      id: String(b.id ?? ""),
      label: categoryLabel(String(b.id ?? "")),
      tokens,
      estTokens,
      share: tokens / denom,
      count: Math.max(num(b.count), items.length),
      items,
      ...(b.inTok != null || b.outTok != null ? { inTok: num(b.inTok), outTok: num(b.outTok) } : {}),
    })
  }
  buckets.sort((a, b) => b.tokens - a.tokens)

  const unattributedTok = reconcile.unattributedTok
  const showOther = reconcile.kind === "under" && unattributedTok >= Math.max(400, measured * 0.015)

  const limit = num(win.limit)
  const triggerRaw = win.compactionTrigger
  const compactionTrigger = triggerRaw != null && num(triggerRaw) > 0 ? num(triggerRaw) : undefined
  const usagePct = limit > 0 && measured > 0 ? Math.round((measured / limit) * 100) : null
  const overflow = limit > 0 && measured > limit

  const cache = usage?.cache ?? {}
  const last = cache.last ?? {}
  const lastInput = num(last.input)
  const lastCacheRead = num(last.cacheRead)
  const lastCacheWrite = num(last.cacheWrite)
  const lastDenom = lastInput + lastCacheRead + lastCacheWrite
  const cachePct = lastDenom > 0 ? Math.round((lastCacheRead / lastDenom) * 100) : null
  const cacheSteps = Array.isArray(usage?.steps) ? usage.steps.length : 0

  let warning: string | undefined
  if (reconcile.kind === "drift") {
    warning = `Breakdown scaled down ${reconcile.overPct ?? 0}% to match provider prompt total (cross-model tokenizer drift).`
  } else if (reconcile.kind === "mismatch") {
    warning = `Estimates exceed prompt total by ${reconcile.overPct ?? 0}%. Showing unscaled counts.`
  }

  return {
    measured,
    estimatedTotal,
    denom,
    reconcile,
    buckets,
    unattributedTok,
    showOther,
    limit,
    ...(compactionTrigger !== undefined ? { compactionTrigger } : {}),
    usagePct,
    overflow,
    lastInput,
    lastCacheRead,
    lastCacheWrite,
    cachePct,
    cacheSteps,
    ...(warning ? { warning } : {}),
  }
}

/** Wraps text into lines of at most `width` characters, preserving explicit line breaks. */
export function wrapText(text: string, width: number): string[] {
  const limit = Math.max(8, Math.floor(width))
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "  ")
  const out: string[] = []
  for (const rawLine of normalized.split("\n")) {
    if (rawLine.length <= limit) {
      out.push(rawLine)
      continue
    }
    let rest = rawLine
    while (rest.length > limit) {
      out.push(rest.slice(0, limit))
      rest = rest.slice(limit)
    }
    out.push(rest)
  }
  return out.length > 0 ? out : [""]
}

export interface BarInput {
  id: string
  label: string
  tokens: number
}

export interface BarSegment {
  key: string
  label: string
  tokens: number
  cells: number
}

export interface StackedBarGeometry {
  segments: BarSegment[]
  filled: number
  track: number
  width: number
}

export const MINI_BAR_WIDTH = 10

const DETAIL_MARKER_WIDTH = 2
const DETAIL_GAP_WIDTH = 2
const DETAIL_TOKENS_WIDTH = 8
const DETAIL_SHARE_WIDTH = 6
const DETAIL_IN_PREFIX_WIDTH = 5
const DETAIL_OUT_SEPARATOR_WIDTH = 7
const DETAIL_MIN_LABEL_WIDTH = 8
const DETAIL_MAX_LABEL_WIDTH = 50

export interface DetailExtraLayout {
  inWidth: number
  outWidth: number
  width: number
}

/** Computes fixed widths for the optional `in X / out Y` annotation column. */
export function detailExtraLayout(
  items: ReadonlyArray<{ inTok?: unknown; outTok?: unknown }> | null | undefined,
): DetailExtraLayout {
  let inWidth = 0
  let outWidth = 0
  let hasExtra = false
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item?.inTok == null && item?.outTok == null) continue
      hasExtra = true
      inWidth = Math.max(inWidth, formatTokens(Number(item.inTok) || 0).length)
      outWidth = Math.max(outWidth, formatTokens(Number(item.outTok) || 0).length)
    }
  }
  if (!hasExtra) return { inWidth: 0, outWidth: 0, width: 0 }
  return {
    inWidth,
    outWidth,
    width: DETAIL_IN_PREFIX_WIDTH + inWidth + DETAIL_OUT_SEPARATOR_WIDTH + outWidth,
  }
}

/** Formats an item's `in X / out Y` annotation using shared column widths. */
export function formatDetailExtra(
  item: { inTok?: unknown; outTok?: unknown } | null | undefined,
  layout: DetailExtraLayout,
): string {
  if (!item || (item.inTok == null && item.outTok == null)) return ""
  const inText = formatTokens(Number(item.inTok) || 0).padStart(layout.inWidth)
  const outText = formatTokens(Number(item.outTok) || 0).padStart(layout.outWidth)
  return `  in ${inText} / out ${outText}`
}

/** Computes the label column width that keeps category rows inside the dialog width. */
export function detailLabelWidth(availableWidth: number, extraWidth: number, withCharts = true): number {
  const available = Number.isFinite(availableWidth) && availableWidth > 0 ? Math.floor(availableWidth) : 0
  const extra = Number.isFinite(extraWidth) && extraWidth > 0 ? Math.floor(extraWidth) : 0
  const chartColumns = withCharts
    ? DETAIL_GAP_WIDTH + MINI_BAR_WIDTH + 1 + DETAIL_SHARE_WIDTH
    : 0
  const fixed = DETAIL_MARKER_WIDTH + DETAIL_GAP_WIDTH + DETAIL_TOKENS_WIDTH + chartColumns + extra
  return Math.max(
    DETAIL_MIN_LABEL_WIDTH,
    Math.min(DETAIL_MAX_LABEL_WIDTH, available - fixed),
  )
}

/** Sums positive token values from category items, ignoring zero and invalid entries. */
export function sumPositiveTokens(items: ReadonlyArray<{ tokens?: unknown }> | null | undefined): number {
  if (!Array.isArray(items)) return 0
  let total = 0
  for (const item of items) {
    const value = Number((item as any)?.tokens)
    if (Number.isFinite(value) && value > 0) total += value
  }
  return total
}

/**
 * Builds proportional cells for one-line composition bars. Tiny segments and
 * segments that would receive less than one cell merge into an aggregate Other
 * segment. Cells are allocated with the largest remainder method.
 */
export function stackedBar(items: BarInput[], width: number, denom = 0): StackedBarGeometry {
  const w = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  const source = Array.isArray(items) ? items : []
  const positive = source
    .map((item) => {
      const rawTokens = Number(item?.tokens)
      const tokens = Number.isFinite(rawTokens) && rawTokens > 0 ? rawTokens : 0
      const id = String(item?.id ?? "")
      const label = String(item?.label ?? id)
      return { id, label, tokens, other: id === "other" || label === "Other" }
    })
    .filter((item) => item.tokens > 0)

  if (w <= 0 || positive.length === 0) {
    return { segments: [], filled: 0, track: w, width: w }
  }

  const total = positive.reduce((sum, item) => sum + item.tokens, 0)
  const requestedDenom = Number.isFinite(denom) && denom > 0 ? denom : 0
  const effectiveDenom = Math.max(requestedDenom, total)

  let otherTokens = 0
  const kept = new Set<{ id: string; label: string; tokens: number; other: boolean }>()
  for (const item of positive) {
    if (item.other) {
      otherTokens += item.tokens
      continue
    }
    const rawCells = (item.tokens / effectiveDenom) * w
    if (rawCells < 1) {
      otherTokens += item.tokens
    } else {
      kept.add(item)
    }
  }

  const ordered: Array<{ id: string; label: string; tokens: number }> = []
  let otherAdded = false
  for (const item of positive) {
    if (item.other) {
      if (!otherAdded) {
        ordered.push({ id: item.id || "other", label: item.label || "Other", tokens: otherTokens })
        otherAdded = true
      }
      continue
    }
    if (kept.has(item)) {
      ordered.push({ id: item.id, label: item.label, tokens: item.tokens })
    }
  }
  if (!otherAdded && otherTokens > 0) {
    ordered.push({ id: "other", label: "Other", tokens: otherTokens })
  }

  const displayedTokens = ordered.reduce((sum, item) => sum + item.tokens, 0)
  const trackTokens = Math.max(0, effectiveDenom - displayedTokens)
  const quotas = ordered.map((item) => ({
    quota: (item.tokens / effectiveDenom) * w,
    cells: 0,
    remainder: 0,
  }))
  const trackQuota = {
    quota: (trackTokens / effectiveDenom) * w,
    cells: 0,
    remainder: 0,
  }
  const groups = [...quotas, trackQuota]

  let used = 0
  for (const group of groups) {
    const floored = Math.floor(group.quota + 1e-9)
    group.cells = floored
    group.remainder = group.quota - floored
    used += floored
  }

  let remaining = Math.max(0, w - used)
  const order = groups.map((_, index) => index).sort((a, b) => {
    const diff = groups[b].remainder - groups[a].remainder
    return diff !== 0 ? diff : a - b
  })
  for (let i = 0; remaining > 0; i++) {
    groups[order[i % order.length]].cells += 1
    remaining -= 1
  }

  const segments = ordered.map((item, index) => ({
    key: item.id,
    label: item.label,
    tokens: item.tokens,
    cells: quotas[index].cells,
  }))
  const filled = segments.reduce((sum, segment) => sum + segment.cells, 0)

  return {
    segments,
    filled,
    track: Math.max(0, w - filled),
    width: w,
  }
}

/** Returns the filled cell count for a fixed-width share mini-bar. */
export function miniBarCells(share: number, width = MINI_BAR_WIDTH): number {
  const w = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  if (w <= 0) return 0
  const value = Number.isFinite(share) ? share : 0
  if (value <= 0) return 0
  if (value >= 1) return w
  return Math.max(1, Math.min(w, Math.round(value * w)))
}

/** Returns a mini-bar string such as `████░░░░░░` for a 42% share. */
export function miniBar(share: number, width = MINI_BAR_WIDTH): string {
  const w = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  const cells = miniBarCells(share, w)
  return "█".repeat(cells) + "░".repeat(Math.max(0, w - cells))
}

/** Clamps composition bar width to the dialog content width, capped at 96 cells. */
export function stackedBarWidth(available: number): number {
  const value = Number.isFinite(available) && available > 0 ? Math.floor(available) : 40
  return Math.max(10, Math.min(96, value))
}
