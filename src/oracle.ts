// Child process of compare.ts: runs the original on one input at a time, so an endless case can be killed.
import { Cause, Effect, Exit, Layer, Option } from "effect"

/** Values as JSON, including what JSON has no words for. */
export const encode = (v: unknown): unknown => {
  if (v === undefined) return { $: "undefined" }
  if (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0))) return { $: "number", v: Object.is(v, -0) ? "-0" : String(v) }
  if (Option.isOption(v)) return Option.isNone(v) ? { $: "none" } : { $: "some", v: encode(v.value) }
  if (Array.isArray(v)) return v.map(encode)
  if (typeof v === "object" && v !== null) {
    // how decoding failed is a tree of its own, and only its message has a counterpart
    if ("_tag" in v && v._tag === "SchemaError" && "issue" in v) return { _tag: v._tag, message: (v as unknown as Error).message }
    const o: Record<string, unknown> = {}
    for (const k of Object.keys(v)) o[k] = encode((v as Record<string, unknown>)[k])
    if ("_tag" in v) o["_tag"] = v._tag
    return o
  }
  return v
}
export const decode = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(decode)
  if (typeof v !== "object" || v === null) return v
  const o = v as Record<string, unknown>
  switch (o["$"]) {
    case "undefined": return undefined
    case "number": return Number(o["v"])
    case "none": return Option.none()
    case "some": return Option.some(decode(o["v"]))
  }
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]))
}

/** What kind of result it is. */
const outcome = (v: unknown): string => typeof v === "boolean" || v === undefined ? String(v) : Option.isOption(v) ? v._tag : Array.isArray(v) ? `list ${Math.min(v.length, 3)}` : typeof v === "object" && v !== null ? `${(v as { _tag?: string })._tag}` : v === "" ? "empty" : typeof v

/** `fresh` are the branches that nobody has come by before in the same `round` with this kind of result, or all of them without a round. */
export type Answer = { readonly fresh: ReadonlyArray<number> } & ({ readonly kind: "value" | "error"; readonly value: unknown; readonly args: unknown[] } | { readonly kind: "defect" })
export interface Question { readonly name: string; readonly round: string | undefined; readonly effect: boolean; readonly args: unknown[] }

if (import.meta.main) {
  const texts = JSON.parse(await Bun.file(process.argv[2]!).text()) as Record<string, string>
  Bun.plugin({ name: "original", setup: (b) => { b.onLoad({ filter: /\.[cm]?tsx?$/ }, async (a) => ({ contents: texts[a.path] ?? await Bun.file(a.path).text(), loader: a.path.endsWith("x") ? "tsx" : "ts" })) } })
  // the marks in the text of the original, see branches.ts
  const rounds = new Map<string, Set<number>>()
  let came = new Set<number>()
  const at = (k: number): void => { came.add(k) }
  const fresh = (round: string | undefined, kind: string): number[] => {
    if (round === undefined) return [...came]
    const key = `${round} ${kind}`, seen = rounds.get(key) ?? new Set(), more = [...came].filter((k) => !seen.has(k))
    more.forEach((k) => seen.add(k))
    rounds.set(key, seen)
    return more
  }
  let about: string | undefined, before = ""
  /** A word that a question said yes to is as good as a branch, if there aren't too many. */
  const words = new Map<string, number>(), many = new Map<string, number>()
  const note = (of: string, key: string): void => {
    const n = many.get(of) ?? 0
    if (!words.has(key)) { if (n >= 300) return; words.set(key, -1 - words.size); many.set(of, n + 1) }
    at(words.get(key)!)
  }
  const met = (k: number, word: string): void => {
    if (word.length > 40) return
    const key = `${k} ${word}`
    note(`${k}`, key)
    // `git push` is another case than `git log`
    note(`${k} pairs`, `${before}, ${key}`)
    before = key
  }
  Object.assign(globalThis, {
    __at: at,
    __of: (word: string): string => { about = word; return word },
    __got: (k: number, v: unknown): unknown => { at(k); if (v !== undefined && about !== undefined) met(k, about); about = undefined; return v },
    __is: (k: number, v: boolean): boolean => { at(v ? k : k + 1); if (v && about !== undefined) met(k, about); about = undefined; return v },
    __in: (k: number, table: object, word: string): string => { at(k); if (Object.hasOwn(table, word)) met(k, word); return word }
  })
  const mods: Array<{ __fns: Record<string, (...a: unknown[]) => unknown>; __layers: Layer.Layer<never>[] }> = []
  for (const f of Object.keys(texts)) mods.push(await import(f))
  const fns = Object.assign({}, ...mods.map((m) => m.__fns)) as Record<string, (...a: unknown[]) => unknown>
  const layer = Layer.mergeAll(...mods.flatMap((m) => m.__layers) as [Layer.Layer<never>])
  process.on("message", (m: Question) => {
    came = new Set(); before = ""
    const args = m.args.map(decode)
    const send = (a: Answer) => { process.send!(a) }
    const done = (kind: "value" | "error", value: unknown) => send({ kind, fresh: fresh(m.round, outcome(value)), value: encode(value), args: args.map(encode) })
    try {
      const raw = fns[m.name]!(...args)
      if (!m.effect) return done("value", raw) // an Option counts as an effect too, so the type decides
      void Effect.runPromiseExit((raw as Effect.Effect<unknown, unknown>).pipe(Effect.provide(layer))).then((exit) => {
        if (Exit.isSuccess(exit)) return done("value", exit.value)
        const f = Cause.findErrorOption(exit.cause)
        return Option.isSome(f) ? done("error", f.value) : send({ kind: "defect", fresh: [] })
      })
    } catch { send({ kind: "defect", fresh: [] }) }
  })
  process.send!("ready")
}
