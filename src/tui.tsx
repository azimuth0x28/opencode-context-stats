/** @jsxImportSource @opentui/solid */
// Context stats TUI plugin: `/context-stats` opens a context window breakdown whose categories,
// token accounting and reconciliation mirror OpenCode Desktop. Selecting a category
// lists its items (fixed-width label preview + tokens); selecting an item opens its full text.
import { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import {
  categoryLabel,
  deriveUsage,
  detailExtraLayout,
  detailLabelWidth,
  fitColumn,
  formatBytes,
  formatDetailExtra,
  formatShare,
  formatTokens,
  MINI_BAR_WIDTH,
  miniBarCells,
  preview,
  stackedBar,
  stackedBarWidth,
  sumPositiveTokens,
  wrapText,
} from "./format"

const COLOR_STEPS = [400, 300, 500, 200, 600, 100, 700, 50, 800, 900, 950] as const
const DOUBLE_CLICK_MS = 350

function createClickTracker() {
  let lastKey: string | null = null
  let lastAt = 0
  return {
    click(key: string, now: number): boolean {
      const isDouble = lastKey === key && now >= lastAt && now - lastAt <= DOUBLE_CLICK_MS
      if (isDouble) {
        lastKey = null
        lastAt = 0
      } else {
        lastKey = key
        lastAt = now
      }
      return isDouble
    },
  }
}

const clickTrackers = new WeakMap<object, Record<string, ReturnType<typeof createClickTracker>>>()

function clickTrackerFor(owner: any, name: string) {
  if (!owner || typeof owner !== "object") return createClickTracker()
  let trackers = clickTrackers.get(owner)
  if (!trackers) {
    trackers = {}
    clickTrackers.set(owner, trackers)
  }
  if (!trackers[name]) trackers[name] = createClickTracker()
  return trackers[name]
}

function baseThemeColor(theme: any): any {
  return theme?.text?.base ?? theme?.text?.muted
}

function mutedThemeColor(theme: any): any {
  return theme?.text?.muted ?? theme?.text?.base
}

/** Resolves a categorical row/segment color, falling back to the active theme's text colors. */
function categoricalThemeColor(theme: any, index: number): any {
  const fallback = baseThemeColor(theme)
  const palette = Array.isArray(theme?.categorical) ? theme.categorical : []
  if (palette.length === 0) return fallback
  const safeIndex = Number.isFinite(index) ? Math.abs(Math.floor(index)) : 0
  const entry = palette[safeIndex % palette.length]
  if (entry == null) return fallback
  if (typeof entry === "string" || typeof entry === "number") return entry
  if (typeof entry === "object") {
    for (const step of COLOR_STEPS) {
      const color = entry[step]
      if (color != null) return color
    }
    if (typeof entry.equals === "function" || ("r" in entry && "g" in entry && "b" in entry)) return entry
    const values = Object.values(entry).filter((value) => value != null)
    if (values.length > 0) return values[0]
  }
  return fallback
}

function isOtherLabel(value: any): boolean {
  return value?.id === "other" || value?.label === "Other"
}

type BucketItem = {
  id: string
  label: string
  tokens: number
  chars?: number
  ref?: any
  inTok?: number
  outTok?: number
}

type View =
  | { kind: "stats"; sel: number; offset: number }
  | { kind: "category"; catId: string; sel: number; offset: number }
  | {
      kind: "message"
      catId: string
      sel: number
      offset: number
      item: BucketItem
      title: string
      tokens: number
      text?: string
      error?: string
      loading: boolean
      scroll: number
      req: number
    }

const safeJson = (value: unknown): string => {
  try {
    return JSON.stringify(value, null, 2) ?? ""
  } catch {
    return String(value)
  }
}

const prettyJson = (value: string): string => {
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

const describeFailure = (error: any): string => {
  const message = String(error?.message ?? error ?? "")
  const status = Number(error?.status ?? error?.data?.status ?? 0)
  const code = message.match(/\b(404|501)\b/)
  if (status === 404 || status === 501 || code || /not found|not implemented|unsupported/i.test(message)) {
    return "Context usage is unavailable on this server."
  }
  return "Failed to load context usage: " + message
}

function toolContentText(content: any): string {
  if (!Array.isArray(content)) return ""
  return content
    .map((c) => {
      if (!c) return ""
      if (c.type === "text") return String(c.text ?? "")
      return `[file ${c.name || c.mime || "attachment"}]`
    })
    .filter(Boolean)
    .join("\n")
}

function formatToolPart(part: any): string {
  const state = part?.state ?? {}
  const lines = [`tool: ${part?.name ?? "tool"} [${state.status ?? "unknown"}]`]
  if (state.input !== undefined) lines.push("input: " + (typeof state.input === "string" ? state.input : safeJson(state.input)))
  if (state.status === "error" && state.error) {
    lines.push("error: " + String(state.error.message ?? safeJson(state.error)))
  }
  const body = toolContentText(state.content)
  if (body) lines.push((state.status === "error" ? "content:\n" : "output:\n") + body)
  return lines.join("\n")
}

function formatPart(part: any): string {
  if (!part) return ""
  if (part.type === "text") return String(part.text ?? "")
  if (part.type === "reasoning") return String(part.text ?? "") || "(encrypted reasoning)"
  if (part.type === "tool") return formatToolPart(part)
  return safeJson(part)
}

function extractPartText(message: any, ref: any): string | undefined {
  if (message?.type === "user") {
    if (ref?.name) {
      const skill = (message.skills ?? []).find((s: any) => s && s.name === ref.name)
      if (skill) return skill.text ? `Skill: ${skill.name}\n\n${skill.text}` : `Skill: ${skill.name}`
      const file = (message.files ?? []).find((f: any) => f && f.name === ref.name)
      if (file) return `Attachment: ${ref.name} (${file.mime || "file"})`
    }
    return undefined
  }
  if (message?.type === "assistant") {
    const content = Array.isArray(message.content) ? message.content : []
    if (ref?.partID || ref?.toolName) {
      const tool = content.find(
        (p: any) => p && p.type === "tool" && (ref.partID ? p.id === ref.partID : p.name === ref.toolName),
      )
      if (tool) return formatToolPart(tool)
    }
    if (typeof ref?.index === "number" && ref.index >= 0 && ref.index < content.length) {
      return formatPart(content[ref.index])
    }
  }
  return undefined
}

function messageFullText(message: any): string {
  if (!message) return "(message not found)"
  switch (message.type) {
    case "user":
      return String(message.text ?? "")
    case "assistant": {
      const content = Array.isArray(message.content) ? message.content : []
      const body = content.map(formatPart).filter(Boolean).join("\n\n")
      return body || "(empty assistant message)"
    }
    case "compaction":
      return String(message.summary ?? "")
    case "skill":
      return String(message.text ?? "")
    case "shell": {
      const out = message.output?.output ? "\n\n" + String(message.output.output) : ""
      return String(message.command ?? "") + out
    }
    case "synthetic":
    case "system":
      return String(message.text ?? "")
    case "model-switched": {
      const model = message.model ? `${message.model.providerID}/${message.model.id}` : "unknown"
      return `Model switched: ${model}`
    }
    case "agent-switched":
      return `Agent switched: ${String(message.agent ?? "unknown")}`
    case "location-switched":
      return `Location switched: ${String(message.location?.directory ?? "")}`
    default:
      return safeJson(message)
  }
}

function extractFromMessage(message: any, ref: any): string {
  if (ref?.kind === "part" || ref?.partID || ref?.toolName || typeof ref?.index === "number" || ref?.name) {
    const part = extractPartText(message, ref)
    if (part !== undefined) return part
  }
  if (message?.type === "user" && ref?.name) {
    const part = extractPartText(message, ref)
    if (part !== undefined) return part
  }
  return messageFullText(message)
}

export default Plugin.define({
  id: "context-stats",
  setup(context: any) {
    const [view, setView] = createSignal<View>({ kind: "stats", sel: 0, offset: 0 })
    const [usage, setUsage] = createSignal<any | null>(null)
    const [raw, setRaw] = createSignal<any | null>(null)
    const [loading, setLoading] = createSignal(false)
    const [failure, setFailure] = createSignal<string | null>(null)
    const [open, setOpen] = createSignal(false)

    let sessionID = ""
    let history: View[] = []
    let closingByUs = false
    let loadSeq = 0
    let messageSeq = 0

    const derived = () => {
      const u = usage()
      return u ? deriveUsage(u) : null
    }

    const termHeight = (): number => {
      try {
        const h = Number(context.renderer?.height)
        return Number.isFinite(h) && h > 0 ? h : 32
      } catch {
        return 32
      }
    }

    const textWidth = (): number => {
      try {
        const w = Number(context.renderer?.width)
        const base = Number.isFinite(w) && w > 0 ? w : 100
        return Math.max(24, Math.min(96, base - 12))
      } catch {
        return 80
      }
    }

    const pageSize = (): number => Math.max(4, Math.floor(termHeight() * 0.55) - 5)

    const bucketOf = (catId: string) => {
      const d = derived()
      return d?.buckets.find((b: any) => b.id === catId)
    }

    const statRows = (): Array<
      | { kind: "bucket"; id: string; label: string; tokens: number; share: string; shareValue: number; count: number }
      | { kind: "other"; label: string; tokens: number; share: string; shareValue: number; count: number }
    > => {
      const d = derived()
      if (!d) return []
      const rows: any[] = d.buckets.map((b: any) => ({
        kind: "bucket",
        id: b.id,
        label: b.label,
        tokens: b.tokens,
        share: formatShare(b.tokens, d.denom),
        shareValue: d.denom > 0 ? b.tokens / d.denom : 0,
        count: b.count,
      }))
      if (d.showOther) {
        rows.push({
          kind: "other",
          label: "Other",
          tokens: d.unattributedTok,
          share: formatShare(d.unattributedTok, d.denom),
          shareValue: d.denom > 0 ? d.unattributedTok / d.denom : 0,
          count: 0,
        })
      }
      return rows
    }

    const listLength = (v: View): number => {
      if (v.kind === "stats") return statRows().length
      if (v.kind === "category") return bucketOf(v.catId)?.items?.length ?? 0
      return 0
    }

    function showHost() {
      closingByUs = false
      context.ui.dialog.show(
        () => <StatsDialog context={context} ctrl={ctrl} />,
        () => onHostClose(),
      )
      context.ui.dialog.set({ size: "xlarge", centered: true })
    }

    function resetState() {
      history = []
      setOpen(false)
      setView({ kind: "stats", sel: 0, offset: 0 })
      setUsage(null)
      setRaw(null)
      setFailure(null)
      setLoading(false)
    }

    function onHostClose() {
      if (closingByUs) {
        closingByUs = false
        return
      }
      if (!open()) return
      const prev = history.pop()
      if (prev) {
        setView(prev)
        queueMicrotask(() => {
          if (open()) showHost()
        })
        return
      }
      resetState()
    }

    function closeRoot() {
      closingByUs = true
      context.ui.dialog.clear()
      resetState()
    }

    function goBack() {
      const prev = history.pop()
      if (prev) {
        setView(prev)
        return
      }
      closeRoot()
    }

    function pushView(next: View, parent?: View) {
      const current = parent ?? view()
      history.push(current)
      setView(next)
    }

    function openCategory(catId: string) {
      const v = view()
      if (v.kind !== "stats") return
      pushView({ kind: "category", catId, sel: 0, offset: 0 }, v)
    }

    async function openItem(catId: string, index: number) {
      const v = view()
      if (v.kind !== "category") return
      const bucket = bucketOf(catId)
      const item = bucket?.items?.[index]
      if (!item) return
      const parent = { ...v, sel: index }
      const req = ++messageSeq
      const base: View = {
        kind: "message",
        catId,
        sel: index,
        offset: 0,
        item,
        title: item.label || item.id || categoryLabel(catId),
        tokens: Number(item.tokens) || 0,
        loading: true,
        scroll: 0,
        req,
      }
      pushView(base, parent)
      try {
        const text = await resolveText(item)
        const cur = view()
        if (cur.kind === "message" && cur.req === req) setView({ ...cur, text, loading: false })
      } catch (error: any) {
        const cur = view()
        if (cur.kind === "message" && cur.req === req) {
          setView({ ...cur, loading: false, error: String(error?.message ?? error ?? "Unknown error") })
        }
      }
    }

    const promptText = (item: BucketItem): string | undefined => {
      const u = usage()
      const prompt = u?.prompt
      if (!prompt) return undefined
      const ref = item.ref ?? {}
      const system = Array.isArray(prompt.system) ? prompt.system : []
      const tools = Array.isArray(prompt.tools) ? prompt.tools : []
      const withText = (entries: any[]) => entries.filter((e) => e && typeof e.text === "string" && e.text.length > 0)

      if (ref.kind === "tools") {
        if (ref.name) {
          const hit = withText(tools).find((e) => e.label === ref.name || e.source === `tool/${ref.name}`)
          if (hit) return prettyJson(hit.text)
        }
        const texts = withText(tools).map((e) => prettyJson(e.text))
        if (texts.length > 0) {
          return `Tool definitions (${texts.length})\n\n` + texts.join("\n\n")
        }
        return undefined
      }

      if (ref.kind === "system") {
        let hits = withText(system)
        if (ref.source) {
          const bySource = hits.filter((e) => e.source === ref.source)
          if (bySource.length > 0) hits = bySource
        }
        if (ref.name) {
          const byName = hits.filter((e) => e.label === ref.name || e.source === ref.name)
          if (byName.length > 0) hits = byName
        }
        if (hits.length === 0) hits = withText(system).filter((e) => e.label === item.label)
        return hits[0]?.text
      }

      if (ref.kind === "instruction") {
        let hits = withText(system)
        if (ref.source) {
          const bySource = hits.filter((e) => e.source === ref.source)
          if (bySource.length > 0) hits = bySource
        }
        if (hits.length > 1 && ref.name) {
          const byName = hits.filter((e) => e.label === ref.name)
          if (byName.length > 0) hits = byName
        }
        if (hits.length > 1) {
          const byLabel = hits.filter((e) => e.label === item.label)
          if (byLabel.length > 0) hits = byLabel
        }
        if (hits.length === 0) hits = withText(system).filter((e) => e.label === item.label)
        return hits[0]?.text
      }
      return undefined
    }

    const rawText = (item: BucketItem): string | undefined => {
      const r = raw()
      const parts = Array.isArray(r?.parts) ? r.parts : []
      const ref = item.ref ?? {}
      const matches = parts.filter((p: any) => {
        if (!p || typeof p.text !== "string" || p.text.length === 0) return false
        const pr = p.ref ?? {}
        if (ref.kind === "tools") return p.slot === "tools" || pr.kind === "tools"
        if (ref.kind === "system" || ref.kind === "instruction") {
          if (p.slot !== "system" && pr.kind !== "system" && pr.kind !== "instruction") return false
          if (ref.source && pr.source && pr.source !== ref.source) return false
          if (ref.name && pr.name !== ref.name && p.title !== ref.name) return false
          if (!ref.name && item.label && p.title !== item.label && pr.name !== item.label) return false
          return true
        }
        if (ref.messageID && pr.messageID !== ref.messageID) return false
        if (ref.partID && pr.partID !== ref.partID) return false
        if (ref.toolName && pr.toolName !== ref.toolName) return false
        if (typeof ref.index === "number" && pr.index !== ref.index) return false
        return !!ref.messageID || !!ref.partID
      })
      if (matches.length === 0) return undefined
      return matches.map((p: any) => p.text).join("\n\n")
    }

    async function resolveText(item: BucketItem): Promise<string> {
      const ref = item.ref ?? {}
      const fromPrompt = promptText(item)
      if (fromPrompt !== undefined) return fromPrompt
      if (ref.messageID) {
        const res = await context.client.session.message.get({ sessionID, messageID: ref.messageID })
        const message = res?.data ?? res
        if (!message) throw new Error("Message not found")
        return extractFromMessage(message, ref)
      }
      const fromRaw = rawText(item)
      if (fromRaw !== undefined) return fromRaw
      return item.label || "(no text available)"
    }

    async function loadUsage() {
      if (!sessionID) return
      const seq = ++loadSeq
      const sid = sessionID
      if (!usage()) setLoading(true)
      setFailure(null)
      const [usageResult, rawResult] = await Promise.allSettled([
        context.client.experimental.session.contextUsage({ sessionID: sid, topItems: 50, includeText: true }),
        context.client.experimental.session.contextRaw({ sessionID: sid, includePrompt: true }),
      ])
      if (seq !== loadSeq || !open()) return
      if (usageResult.status === "fulfilled") {
        const value = usageResult.value?.data ?? usageResult.value
        if (value && Array.isArray(value.buckets)) {
          setUsage(value)
          setView((current) => clampView(current, value))
        } else {
          setFailure("Context usage response is invalid.")
        }
      } else {
        setFailure(describeFailure(usageResult.reason))
      }
      setLoading(false)
      if (rawResult.status === "fulfilled") setRaw(rawResult.value?.data ?? rawResult.value)
    }

    function clampView(current: View, u: any): View {
      const d = deriveUsage(u)
      if (current.kind === "stats") {
        const len = d.buckets.length + (d.showOther ? 1 : 0)
        const sel = Math.max(0, Math.min(Math.max(0, len - 1), current.sel))
        const page = pageSize()
        const offset = Math.max(0, Math.min(Math.max(0, len - page), current.offset || 0))
        return { ...current, sel, offset }
      }
      if (current.kind === "category") {
        const bucket = d.buckets.find((b: any) => b.id === current.catId)
        const len = bucket?.items?.length ?? 0
        const sel = Math.max(0, Math.min(Math.max(0, len - 1), current.sel))
        const page = pageSize()
        const offset = Math.max(0, Math.min(Math.max(0, len - page), Math.min(current.offset || 0, sel)))
        return { ...current, sel, offset }
      }
      return current
    }

    function openStats() {
      if (open()) return
      const current = context.ui.router.current()
      if (!current || current.type !== "session") {
        context.ui.toast.show({ message: "No active session", variant: "info" })
        return
      }
      sessionID = String(current.sessionID)
      history = []
      closingByUs = false
      setUsage(null)
      setRaw(null)
      setFailure(null)
      setLoading(true)
      setView({ kind: "stats", sel: 0, offset: 0 })
      setOpen(true)
      showHost()
      void loadUsage()
    }

    function refresh() {
      if (!open()) return
      void loadUsage()
    }

    function move(delta: number) {
      const v = view()
      if (v.kind === "message") {
        scrollMessage(delta)
        return
      }
      const len = listLength(v)
      if (len <= 0) return
      const page = pageSize()
      const sel = Math.max(0, Math.min(len - 1, v.sel + delta))
      let offset = v.offset || 0
      if (sel < offset) offset = sel
      if (sel >= offset + page) offset = sel - page + 1
      offset = Math.max(0, Math.min(Math.max(0, len - page), offset))
      setView({ ...v, sel, offset })
    }

    function selectIndex(index: number) {
      const v = view()
      if (v.kind !== "stats" && v.kind !== "category") return
      const len = listLength(v)
      if (len <= 0 || !Number.isFinite(index)) return
      const sel = Math.floor(index)
      if (sel < 0 || sel >= len) return
      const page = pageSize()
      let offset = v.offset || 0
      if (sel < offset) offset = sel
      if (sel >= offset + page) offset = sel - page + 1
      offset = Math.max(0, Math.min(Math.max(0, len - page), offset))
      setView({ ...v, sel, offset })
    }

    function scrollMessage(delta: number) {
      const v = view()
      if (v.kind !== "message") return
      const lines = wrapText(v.text ?? v.error ?? "", textWidth())
      const max = Math.max(0, lines.length - pageSize())
      const scroll = Math.max(0, Math.min(max, (v.scroll || 0) + delta))
      setView({ ...v, scroll })
    }

    function jump(edge: "start" | "end") {
      const v = view()
      if (v.kind === "message") {
        const lines = wrapText(v.text ?? v.error ?? "", textWidth())
        const max = Math.max(0, lines.length - pageSize())
        setView({ ...v, scroll: edge === "start" ? 0 : max })
        return
      }
      const len = listLength(v)
      if (len <= 0) return
      const page = pageSize()
      const sel = edge === "start" ? 0 : len - 1
      const offset = edge === "start" ? 0 : Math.max(0, len - page)
      setView({ ...v, sel, offset })
    }

    function activate() {
      const v = view()
      if (v.kind === "stats") {
        const rows = statRows()
        const row = rows[v.sel]
        if (row && row.kind === "bucket") openCategory(row.id)
        return
      }
      if (v.kind === "category") {
        const bucket = bucketOf(v.catId)
        if (bucket?.items?.[v.sel]) void openItem(v.catId, v.sel)
      }
    }

    const ctrl = {
      view,
      usage,
      loading,
      failure,
      open,
      derived,
      statRows,
      bucketOf,
      pageSize,
      textWidth,
      termHeight,
      openCategory,
      openItem,
      selectIndex,
      refresh,
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "context-stats.open",
          title: "Context stats",
          group: "Session",
          palette: true,
          slash: { name: "context-stats" },
          run: () => openStats(),
        },
      ],
    }))

    context.keymap.layer(() => ({
      mode: "modal",
      priority: 1,
      commands: [
        {
          id: "context-stats.up",
          title: "Up",
          group: "Context",
          bind: "up",
          enabled: () => open(),
          run: () => move(-1),
        },
        {
          id: "context-stats.k",
          title: "Up",
          group: "Context",
          bind: "k",
          enabled: () => open(),
          run: () => move(-1),
        },
        {
          id: "context-stats.down",
          title: "Down",
          group: "Context",
          bind: "down",
          enabled: () => open(),
          run: () => move(1),
        },
        {
          id: "context-stats.j",
          title: "Down",
          group: "Context",
          bind: "j",
          enabled: () => open(),
          run: () => move(1),
        },
        {
          id: "context-stats.pageup",
          title: "Page up",
          group: "Context",
          bind: "pageup",
          enabled: () => open(),
          run: () => move(-pageSize()),
        },
        {
          id: "context-stats.pagedown",
          title: "Page down",
          group: "Context",
          bind: "pagedown",
          enabled: () => open(),
          run: () => move(pageSize()),
        },
        {
          id: "context-stats.home",
          title: "Top",
          group: "Context",
          bind: "home",
          enabled: () => open(),
          run: () => jump("start"),
        },
        {
          id: "context-stats.end",
          title: "Bottom",
          group: "Context",
          bind: "end",
          enabled: () => open(),
          run: () => jump("end"),
        },
        {
          id: "context-stats.activate",
          title: "Open",
          group: "Context",
          bind: "return",
          enabled: () => open(),
          run: () => activate(),
        },
        {
          id: "context-stats.refresh",
          title: "Refresh",
          group: "Context",
          bind: "r",
          enabled: () => open(),
          run: () => refresh(),
        },
        {
          id: "context-stats.back",
          title: "Back",
          group: "Context",
          bind: "escape",
          enabled: () => open(),
          run: () => goBack(),
        },
      ],
    }))
  },
})

function StatsDialog(props: { context: any; ctrl: any }) {
  const theme = () => props.context.theme
  const view = () => props.ctrl.view()
  return (
    <box flexDirection="column">
      <Show when={view().kind === "stats"}>
        <StatsView context={props.context} ctrl={props.ctrl} theme={theme()} />
      </Show>
      <Show when={view().kind === "category"}>
        <CategoryView context={props.context} ctrl={props.ctrl} theme={theme()} />
      </Show>
      <Show when={view().kind === "message"}>
        <MessageView context={props.context} ctrl={props.ctrl} theme={theme()} />
      </Show>
    </box>
  )
}

function StatsView(props: { context: any; ctrl: any; theme: any }) {
  const theme = () => props.theme
  const d = () => props.ctrl.derived()
  const v = () => props.ctrl.view()
  const rows = () => props.ctrl.statRows()
  const page = () => props.ctrl.pageSize()
  const visible = () => {
    const list = rows()
    const cur = v()
    const start = Math.max(0, Math.min(cur.offset || 0, Math.max(0, list.length - page())))
    return list.slice(start, start + page()).map((row: any, i: number) => ({ row, index: start + i }))
  }
  const muted = () => mutedThemeColor(theme())
  const rowColor = (index: number, row: any) => {
    if (row?.kind === "other" || isOtherLabel(row)) return muted()
    return categoricalThemeColor(theme(), index)
  }
  const segmentColor = (segment: any) => {
    if (segment?.key === "other" || segment?.label === "Other") return muted()
    const index = rows().findIndex((row: any) => row.kind === "bucket" && row.id === segment?.key)
    return categoricalThemeColor(theme(), index >= 0 ? index : 0)
  }
  const chartsVisible = () => {
    return (
      !!d() &&
      !props.ctrl.loading() &&
      !props.ctrl.failure() &&
      rows().some((row: any) => Number(row.tokens) > 0)
    )
  }
  const statsBar = () => {
    const data = d()
    const inputs = rows().map((row: any) => ({
      id: row.kind === "bucket" ? row.id : "other",
      label: row.label,
      tokens: Number(row.tokens) || 0,
    }))
    return stackedBar(inputs, stackedBarWidth(props.ctrl.textWidth()), data?.denom ?? 0)
  }
  const onClickRow = (index: number, row: any) => {
    if (row.kind !== "bucket") return
    props.ctrl.openCategory(row.id)
  }
  const clickTracker = clickTrackerFor(props.ctrl, "stats")
  const segmentRowIndex = (segment: any) => {
    if (segment?.key === "other" || segment?.label === "Other") {
      return rows().findIndex((row: any) => row.kind === "other")
    }
    return rows().findIndex((row: any) => row.kind === "bucket" && row.id === segment?.key)
  }
  const onSegmentClick = (segment: any, event?: any) => {
    if (event?.button != null && event.button !== 0) return
    const index = segmentRowIndex(segment)
    if (index >= 0) props.ctrl.selectIndex(index)
    const key = `stats:${segment?.key ?? ""}:${Number(segment?.tokens) || 0}`
    if (!clickTracker.click(key, Date.now())) return
    const row = rows()[index]
    if (row && row.kind === "bucket") props.ctrl.openCategory(row.id)
  }
  const selectedHint = () => {
    const row = rows()[v().sel]
    if (!row || row.kind !== "bucket") return ""
    const bucket = props.ctrl.bucketOf(row.id)
    if (!bucket) return ""
    if (bucket.id === "codemode" && ((bucket.inTok || 0) > 0 || (bucket.outTok || 0) > 0)) {
      return `codemode in ${formatTokens(bucket.inTok || 0)} · out ${formatTokens(bucket.outTok || 0)}`
    }
    if (bucket.id === "media") {
      const media = props.ctrl.usage()?.media
      if (media && Number(media.count) > 0) {
        return `media ${media.count} item${Number(media.count) === 1 ? "" : "s"} · ${formatBytes(Number(media.bytes) || 0)}`
      }
    }
    return ""
  }
  const cacheText = () => {
    const data = d()
    if (!data || data.measured <= 0) return ""
    const total = data.lastInput + data.lastCacheRead + data.lastCacheWrite
    if (total <= 0) return data.cacheSteps > 1 ? `${data.cacheSteps} steps` : ""
    const parts = [
      `Cache: ${data.cachePct ?? 0}% read (${formatTokens(data.lastCacheRead)} of ${formatTokens(total)})`,
      data.cacheSteps > 1 ? `${data.cacheSteps} steps` : null,
      props.ctrl.loading() ? "refreshing…" : null,
    ]
    return parts.filter(Boolean).join(" · ")
  }
  return (
    <box flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}>Context usage</text>
        <text fg={theme().text.muted}>esc Close · r Refresh</text>
      </box>
      <Show
        when={d()}
        fallback={
          <box flexDirection="column">
            <text fg={props.ctrl.failure() ? theme().text.feedback.error.base : theme().text.muted}>
              {props.ctrl.failure() || "Loading context usage…"}
            </text>
          </box>
        }
      >
        {(data: any) => (
          <box flexDirection="column">
            <text fg={theme().text.muted}>
              {[
                `Measured: ${formatTokens(data().measured)} tokens`,
                data().limit > 0 ? `Limit: ${formatTokens(data().limit)}` : null,
                data().usagePct != null ? `${data().usagePct}% used` : null,
                data().compactionTrigger ? `auto-compact at ${formatTokens(data().compactionTrigger)}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </text>
            <Show when={cacheText()}>
              <text fg={theme().text.muted}>{cacheText()}</text>
            </Show>
            <Show when={data().measured <= 0}>
              <text fg={theme().text.muted}>No measured provider step yet - shares are estimated from text size.</text>
            </Show>
            <Show when={props.ctrl.failure()}>
              <text fg={theme().text.feedback.error.base}>{props.ctrl.failure()}</text>
            </Show>
            <Show when={data().warning}>
              <text fg={theme().text.feedback.warning?.base ?? theme().text.muted}>{data().warning}</text>
            </Show>
            <Show when={data().overflow}>
              <text fg={theme().text.feedback.error.base}>Over the model context limit.</text>
            </Show>
            <Show when={chartsVisible()}>
              <box flexDirection="row">
                <text>{"  "}</text>
                {statsBar().segments.map((segment: any) =>
                  segment.cells > 0 ? (
                    <box
                      width={segment.cells}
                      onMouseUp={(event: any) => onSegmentClick(segment, event)}
                    >
                      <text fg={segmentColor(segment)}>{"█".repeat(segment.cells)}</text>
                    </box>
                  ) : null,
                )}
                {statsBar().track > 0 ? (
                  <text fg={muted()}>{"░".repeat(statsBar().track)}</text>
                ) : null}
              </box>
            </Show>
            <text fg={theme().text.muted}>{" "}</text>
            <box flexDirection="row">
              <text fg={theme().text.muted}>{"  " + "Category".padEnd(30) + " " + "Tokens".padStart(8) + " " + "Share".padStart(18) + "  Items"}</text>
            </box>
            <For each={visible()}>
              {(entry: any) => {
                const selected = () => v().sel === entry.index
                const label = fitColumn(entry.row.label, 30)
                const tokens = fitColumn(formatTokens(entry.row.tokens), 8, "right")
                const share = fitColumn(entry.row.share, 7, "right")
                const count = entry.row.kind === "bucket" ? String(entry.row.count) : ""
                const cells = () => miniBarCells(Number(entry.row.shareValue) || 0)
                const fill = () => "█".repeat(cells())
                const track = () => "░".repeat(Math.max(0, MINI_BAR_WIDTH - cells()))
                const rowFg = () => (selected() ? theme().text.base : theme().text.muted)
                const plain = () => (selected() ? "› " : "  ") + label + " " + tokens + " " + share + "  " + count
                return (
                  <box onMouseUp={() => onClickRow(entry.index, entry.row)}>
                    <Show when={chartsVisible()} fallback={<text fg={rowFg()}>{plain()}</text>}>
                      <text fg={rowFg()}>
                        {(selected() ? "› " : "  ") + label + " " + tokens + " "}
                        <span style={{ fg: rowColor(entry.index, entry.row) }}>{fill()}</span>
                        <span style={{ fg: muted() }}>{track()}</span>
                        {" " + share + "  " + count}
                      </text>
                    </Show>
                  </box>
                )
              }}
            </For>
            <Show when={rows().length === 0}>
              <text fg={theme().text.muted}>No context buckets reported.</text>
            </Show>
            <Show when={selectedHint()}>
              <text fg={theme().text.muted}>{selectedHint()}</text>
            </Show>
            <text fg={theme().text.muted}>{" "}</text>
            <text fg={theme().text.muted}>↑/↓ select · enter open category · esc close · r refresh</text>
          </box>
        )}
      </Show>
    </box>
  )
}

function CategoryView(props: { context: any; ctrl: any; theme: any }) {
  const theme = () => props.theme
  const v = () => props.ctrl.view()
  const bucket = () => props.ctrl.bucketOf(v().catId)
  const d = () => props.ctrl.derived()
  const page = () => props.ctrl.pageSize()
  const visible = () => {
    const items = bucket()?.items ?? []
    const cur = v()
    const start = Math.max(0, Math.min(cur.offset || 0, Math.max(0, items.length - page())))
    return items.slice(start, start + page()).map((item: any, i: number) => ({ item, index: start + i }))
  }
  const meta = () => {
    const b = bucket()
    const data = d()
    if (!b) return ""
    const parts = [`${formatTokens(b.tokens)} tokens`, formatShare(b.tokens, data?.denom ?? 1), `${b.count} items`]
    if (b.id === "codemode" && ((b.inTok || 0) > 0 || (b.outTok || 0) > 0)) {
      parts.push(`in ${formatTokens(b.inTok || 0)} / out ${formatTokens(b.outTok || 0)}`)
    }
    return parts.join(" · ")
  }
  const truncated = () => {
    const b = bucket()
    return b && b.items && b.items.length > 0 && b.count > b.items.length
      ? `Showing top ${b.items.length} of ${b.count} items.`
      : null
  }
  const items = (): BucketItem[] => (Array.isArray(bucket()?.items) ? bucket().items : []) as BucketItem[]
  const muted = () => mutedThemeColor(theme())
  const itemDenom = () => sumPositiveTokens(items())
  const chartsVisible = () => {
    return !!bucket() && !props.ctrl.loading() && !props.ctrl.failure() && itemDenom() > 0
  }
  const availableWidth = () => stackedBarWidth(props.ctrl.textWidth())
  const extraLayout = () => detailExtraLayout(items())
  const labelWidth = () => detailLabelWidth(availableWidth(), extraLayout().width, chartsVisible())
  const itemColor = (index: number, item: any) => {
    if (isOtherLabel(item)) return muted()
    return categoricalThemeColor(theme(), index)
  }
  const segmentColor = (segment: any) => {
    if (segment?.key === "other" || segment?.label === "Other") return muted()
    const match = /^item-(\d+)$/.exec(String(segment?.key ?? ""))
    if (!match) return baseThemeColor(theme())
    const index = Number(match[1])
    const item = items()[index]
    return item ? itemColor(index, item) : baseThemeColor(theme())
  }
  const categoryBar = () => {
    const inputs = items().map((item, index) => ({
      id: isOtherLabel(item) ? "other" : `item-${index}`,
      label: String(item.label ?? item.id ?? "item"),
      tokens: Number(item.tokens) || 0,
    }))
    return stackedBar(inputs, stackedBarWidth(props.ctrl.textWidth()), itemDenom())
  }
  const clickTracker = clickTrackerFor(props.ctrl, "category")
  const isOtherSegment = (segment: any) => segment?.key === "other" || segment?.label === "Other"
  const itemIndexForSegment = (segment: any) => {
    if (isOtherSegment(segment)) return items().findIndex((item) => isOtherLabel(item))
    const match = /^item-(\d+)$/.exec(String(segment?.key ?? ""))
    if (!match) return -1
    const index = Number(match[1])
    return Number.isInteger(index) && index >= 0 && index < items().length ? index : -1
  }
  const onSegmentClick = (segment: any, event?: any) => {
    if (event?.button != null && event.button !== 0) return
    const index = itemIndexForSegment(segment)
    if (index >= 0) props.ctrl.selectIndex(index)
    const key = `category:${v().catId}:${segment?.key ?? ""}:${Number(segment?.tokens) || 0}`
    if (!clickTracker.click(key, Date.now())) return
    if (isOtherSegment(segment)) return
    if (index >= 0) void props.ctrl.openItem(v().catId, index)
  }
  return (
    <box flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}>{categoryLabel(v().catId)}</text>
        <text fg={theme().text.muted}>esc Back</text>
      </box>
      <text fg={theme().text.muted}>{meta()}</text>
      <Show when={truncated()}>
        <text fg={theme().text.muted}>{truncated()}</text>
      </Show>
      <Show when={chartsVisible()}>
        <box flexDirection="row">
          <text>{"  "}</text>
          {categoryBar().segments.map((segment: any) =>
            segment.cells > 0 ? (
              <box
                width={segment.cells}
                onMouseUp={(event: any) => onSegmentClick(segment, event)}
              >
                <text fg={segmentColor(segment)}>{"█".repeat(segment.cells)}</text>
              </box>
            ) : null,
          )}
          {categoryBar().track > 0 ? (
            <text fg={muted()}>{"░".repeat(categoryBar().track)}</text>
          ) : null}
        </box>
      </Show>
      <text fg={theme().text.muted}>{" "}</text>
      <Show when={bucket()} fallback={<text fg={theme().text.muted}>Category is not present in the current context. Esc to go back.</text>}>
        <box flexDirection="column">
          <For each={visible()}>
            {(entry: any) => {
              const selected = () => v().sel === entry.index
              const label = () =>
                fitColumn(entry.item.label || entry.item.id || "item", labelWidth())
              const tokens = () => fitColumn(formatTokens(entry.item.tokens || 0), 8, "right")
              const extra = () => formatDetailExtra(entry.item, extraLayout())
              const itemTokens = () => Math.max(0, Number(entry.item.tokens) || 0)
              const cells = () => miniBarCells(itemDenom() > 0 ? itemTokens() / itemDenom() : 0)
              const fill = () => "█".repeat(cells())
              const track = () => "░".repeat(Math.max(0, MINI_BAR_WIDTH - cells()))
              const pct = () => fitColumn(formatShare(itemTokens(), itemDenom()), 6, "right")
              const rowFg = () => (selected() ? theme().text.base : theme().text.muted)
              const plain = () => (selected() ? "› " : "  ") + label() + "  " + tokens() + extra()
              return (
                <box onMouseUp={() => props.ctrl.openItem(v().catId, entry.index)}>
                  <Show when={chartsVisible()} fallback={<text fg={rowFg()}>{plain()}</text>}>
                    <text fg={rowFg()}>
                      {(selected() ? "› " : "  ") + label() + "  " + tokens() + "  "}
                      <span style={{ fg: itemColor(entry.index, entry.item) }}>{fill()}</span>
                      <span style={{ fg: muted() }}>{track()}</span>
                      {" " + pct() + extra()}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
          <Show when={(bucket()?.items?.length ?? 0) === 0}>
            <text fg={theme().text.muted}>No items reported for this category.</text>
          </Show>
        </box>
      </Show>
      <text fg={theme().text.muted}>{" "}</text>
      <text fg={theme().text.muted}>↑/↓ select · enter open message · esc back</text>
    </box>
  )
}

function MessageView(props: { context: any; ctrl: any; theme: any }) {
  const theme = () => props.theme
  const v = () => props.ctrl.view() as any
  const lines = () => wrapText(v().text ?? v().error ?? "", props.ctrl.textWidth())
  const page = () => props.ctrl.pageSize()
  const offset = () => Math.max(0, Math.min(v().scroll || 0, Math.max(0, lines().length - page())))
  const visible = () => lines().slice(offset(), offset() + page())
  const rangeText = () => {
    const total = lines().length
    if (total <= 0) return ""
    const from = offset() + 1
    const to = Math.min(total, offset() + page())
    return `${from}–${to} of ${total} lines`
  }
  return (
    <box flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}>{preview(v().title || "Message", 60)}</text>
        <text fg={theme().text.muted}>esc Back</text>
      </box>
      <text fg={theme().text.muted}>
        {`${categoryLabel(v().catId)} · ${formatTokens(v().tokens || 0)} tokens`}
      </text>
      <text fg={theme().text.muted}>{" "}</text>
      <Show when={v().loading}>
        <text fg={theme().text.muted}>Loading message text…</text>
      </Show>
      <Show when={!v().loading && v().error}>
        <text fg={theme().text.feedback.error.base}>{"Could not load text: " + v().error}</text>
      </Show>
      <Show when={!v().loading && !v().error}>
        <box flexDirection="column">
          <For each={visible()}>
            {(line: string) => (
              <text fg={theme().text.base} wrapMode="none">
                {line.length > 0 ? line : " "}
              </text>
            )}
          </For>
        </box>
      </Show>
      <text fg={theme().text.muted}>{" "}</text>
      <text fg={theme().text.muted}>
        {`${rangeText()}${rangeText() ? " · " : ""}↑/↓ scroll · PgUp/PgDn · esc back`}
      </text>
    </box>
  )
}
