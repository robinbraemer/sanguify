// Questions about the model as a whole, whatever language it was read from.
import type { Expr, Function, Program, Type } from "./model.ts"

/** The body of a function that somebody else writes. */
export const elsewhere = (id: number, line: number, ty: Type): Expr => ({ id, line, ty, kind: { Elsewhere: { changes: [], needs: [] } } })

/** The lines on which a piece of the model calls a function. */
export const callsOf = (v: unknown, name: string, line = 0): ReadonlyArray<number> => {
  if (typeof v !== "object" || v === null) return []
  const x = v as { line?: number; Call?: { name: string } }, at = typeof x.line === "number" ? x.line : line
  return [...(x.Call?.name === name ? [at] : []), ...Object.values(v).flatMap((y) => callsOf(y, name, at))]
}

/** What a piece of the model mentions. */
const mentions = (v: unknown, see: (kind: "call" | "layer" | "type" | "service" | "reader", name: string) => void): void => {
  if (Array.isArray(v)) return v.forEach((x) => mentions(x, see))
  if (typeof v !== "object" || v === null) return
  for (const [k, x] of Object.entries(v)) {
    const y = x as { name?: string; service?: string; layers?: string[]; reader?: string; error?: string }
    if (k === "Read") see("reader", y.reader!)
    if (k === "Decode") see("type", y.error!)
    if (k === "Call") see("call", y.name!)
    if (k === "Named") see("type", y.name!.split(".")[0]!)
    if (k === "Operation") see("service", y.service!)
    if (k === "Provide") y.layers!.forEach((l) => see("layer", l))
    if ((k === "fails" || k === "errors") && Array.isArray(x)) x.forEach((e: string) => see("type", e))
    if (k === "needs" && Array.isArray(x)) x.forEach((e: string) => see("service", e))
    mentions(x, see)
  }
}
/** The functions and layers that sooner or later run one of `from`, those included. */
export const leadingTo = (p: Program, from: ReadonlySet<string>): ReadonlySet<string> => {
  const found = new Set(from), services = new Set<string>()
  for (let size = -1; size !== found.size;) {
    size = found.size
    const leads = (x: unknown) => { let yes = false; mentions(x, (k, n) => { if ((k === "call" || k === "layer") && found.has(n) || k === "service" && services.has(n)) yes = true }); return yes }
    for (const l of p.layers) if (leads(l.operations.map((o) => o.body))) { found.add(l.name); services.add(l.service) }
    for (const f of p.functions) if (leads([f.body, f.needs.map((n) => ({ needs: [n] }))])) found.add(f.name)
  }
  return found
}
/**
 * The program without functions that use something that isn't there, and without types nobody uses.
 * `leave` may keep such a function without its code.
 */
export const complete = (p: Program, leave: (f: Function, missing: string) => Function | undefined = () => undefined): Program => {
  let functions = p.functions, layers = p.layers
  for (;;) {
    const names = new Set(functions.map((f) => f.name)), given = new Set(layers.map((l) => l.name))
    const missing = (x: unknown) => { let what: string | undefined; mentions(x, (k, n) => { if (k === "call" && !names.has(n) || k === "layer" && !given.has(n)) what ??= n }); return what }
    const f = functions.flatMap((x) => { const n = missing(x); return n === undefined ? [x] : leave(x, n) ?? [] }), l = layers.filter((x) => missing(x) === undefined)
    if (f.length === functions.length && f.every((x, i) => x === functions[i]) && l.length === layers.length) break
    functions = f; layers = l
  }
  const types = new Set<string>(), readers = new Set<string>(), services = new Set<string>(layers.map((l) => l.service)), see = (v: unknown): void => mentions(v, (k, n) => {
    if (k === "service") services.add(n)
    if (k === "reader" && !readers.has(n)) { readers.add(n); see(p.readers.find((r) => r.name === n)) }
    if (k !== "type" || types.has(n)) return
    types.add(n)
    see(p.types.find((t) => t.name === n))
  })
  see(functions); see(layers)
  for (const s of p.services) if (services.has(s.name)) see(s)
  return { ...p, functions, layers, readers: p.readers.filter((r) => readers.has(r.name)), types: p.types.filter((t) => types.has(t.name)), services: p.services.filter((s) => services.has(s.name)) }
}
