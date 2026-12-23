// Child process of compare.ts: runs the original on one input at a time, so an endless case can be killed.
import { Cause, Effect, Exit, Layer, Option } from "effect"

/** Values as JSON, including what JSON has no words for. */
export const encode = (v: unknown): unknown => {
  if (v === undefined) return { $: "undefined" }
  if (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0))) return { $: "number", v: Object.is(v, -0) ? "-0" : String(v) }
  if (Option.isOption(v)) return Option.isNone(v) ? { $: "none" } : { $: "some", v: encode(v.value) }
  if (Array.isArray(v)) return v.map(encode)
  if (typeof v === "object" && v !== null) {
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

export type Answer = { readonly kind: "value" | "error"; readonly value: unknown; readonly args: unknown[] } | { readonly kind: "defect" }

if (import.meta.main) {
  const mod = await import(process.argv[2]!) as { __fns: Record<string, (...a: unknown[]) => unknown>; __layers: Layer.Layer<never>[] }
  const layer = Layer.mergeAll(...mod.__layers as [Layer.Layer<never>])
  process.on("message", (m: { name: string; effect: boolean; args: unknown[] }) => {
    const args = m.args.map(decode)
    const send = (a: Answer) => { process.send!(a) }
    const done = (kind: "value" | "error", value: unknown) => send({ kind, value: encode(value), args: args.map(encode) })
    try {
      const raw = mod.__fns[m.name]!(...args)
      if (!m.effect) return done("value", raw) // an Option counts as an effect too, so the type decides
      void Effect.runPromiseExit((raw as Effect.Effect<unknown, unknown>).pipe(Effect.provide(layer))).then((exit) => {
        if (Exit.isSuccess(exit)) return done("value", exit.value)
        const f = Cause.findErrorOption(exit.cause)
        return Option.isSome(f) ? done("error", f.value) : send({ kind: "defect" })
      })
    } catch { send({ kind: "defect" }) }
  })
  process.send!("ready")
}
