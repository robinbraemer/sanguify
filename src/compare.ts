// Runs every top-level function of a program twice, as TypeScript and as converted Blood, on the same inputs.
// Inputs come from the parameter types: typical special values first, random ones after that.
import { Option } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import type { Signature, Type, TypeDecl } from "./model.ts"
import { convert, packageName, type Result, writePackage } from "./package.ts"
import { functionsOf } from "./gaps.ts"
import { type Answer, decode, encode } from "./oracle.ts"

interface Case { readonly shown: string; readonly extreme: boolean }

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const INTS = [0, 1, -1, 2, 3, 10, 99, 100, -100, 2147483647, -2147483648]
const EXTREME_INTS = [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]
const FLOATS = [0, -0, 0.49999999999999994, -0.49999999999999994, -0.5, 1, -1, 0.1, 0.5, 1.5, 2.5, -2.5, 0.30000000000000004, 1e-7, 1e21, 1.5e300, Number.MAX_VALUE, 5e-324, Infinity, -Infinity, NaN]
const STRINGS = ["", "a", "abc", " ", "ä", "ß", "😀", "e\u0301", "a\nb", "$x ${y}", "\"\\", "0", "a,b,,c", "x".repeat(24)]

/** A type in both languages: the original says which values there are, the converted one how they are written. */
interface Slot { readonly t: ts.Type; readonly ty: Type }
interface Column extends Slot { readonly changes: boolean }
interface Target { readonly name: string; readonly at: ts.Node & { readonly name?: ts.Node }; /** Not a function in the original. */ readonly value: boolean; readonly blood: string; readonly params: ReadonlyArray<Column>; readonly result: Slot; readonly effect: boolean; readonly errors: ReadonlyArray<{ readonly name: string; readonly type: ts.Type }>; readonly signature: Signature }

/** Makes inputs for the functions of a program and writes them as Blood. */
class Inputs {
  rand = random(1)
  private readonly decls: ReadonlyMap<string, TypeDecl>
  private readonly names: ReadonlyMap<string, string>
  constructor(private readonly r: Result) {
    this.decls = new Map(r.converted.types.map((d) => [d.name, d]))
    this.names = new Map(r.converted.fields.map((f) => [f.name, f.blood]))
  }
  /** What a field is called in Blood. */
  blood(field: string): string { return this.names.get(field) ?? field }
  fieldsOf(type: string): string[] { return this.decls.get(type)!.cases[0]!.fields.map((f) => this.blood(f.name)) }
  private get types() { return this.r.reader }
  private int(n: number): number { return Math.floor(this.rand() * n) }
  private pick<A>(xs: ReadonlyArray<A>): A { return xs[this.int(xs.length)]! }
  private of(t: ts.Symbol): ts.Type { return this.types.checker.getTypeOfSymbol(t) }

  /** The parts a value is made of. */
  private fields(s: Slot, tag?: string): Array<{ readonly name: string } & Slot> {
    const d = this.decls.get((s.ty as { Named: { name: string } }).Named.name)!, c = d.cases.find((x) => x.name === tag) ?? d.cases[0]!
    return this.types.fields(s.t).map((p) => ({ name: p.name, t: this.of(p), ty: c.fields.find((m) => m.name === p.name)!.ty }))
  }
  private inside(s: Slot): Slot {
    const ty = s.ty as { Option?: { of: Type }; List?: { of: Type } }
    if (ty.List) return { t: this.types.args(this.types.wide(s.t))[0]!, ty: ty.List.of }
    return { t: this.types.optional(s.t) ? this.types.checker.getNonNullableType(s.t) : this.types.optionArg(s.t), ty: ty.Option!.of }
  }
  private items(s: Slot): Slot[] { const xs = (s.ty as { Tuple: { items: Type[] } }).Tuple.items; return this.types.args(s.t).map((t, i) => ({ t, ty: xs[i]! })) }
  private tagged(t: ts.Type) { const tag = this.types.tag(t); return tag ? { _tag: tag } : {} }

  /** Special values of a type, derived from its shape. */
  specials(s: Slot, depth = 0): unknown[] {
    const one = (x: Slot) => this.specials(x, depth + 1), t = this.types.wide(s.t)
    if (s.ty === "Bool") return [false, true]
    if (s.ty === "Text") return t.isUnion() || s.t.isUnion() && s.t.types.every((x) => x.isStringLiteral()) ? (s.t as ts.UnionType).types.map((x) => (x as ts.StringLiteralType).value) : s.t.isStringLiteral() ? [s.t.value] : STRINGS
    if (s.ty === "Unit" || s.ty === "Never") return [undefined]
    if (typeof s.ty !== "object") return []
    if ("Number" in s.ty) return s.ty.Number.slot === 1 ? FLOATS : INTS
    if ("Option" in s.ty) return this.types.optional(s.t) ? [undefined, ...one(this.inside(s))] : [Option.none(), ...one(this.inside(s)).map(Option.some)]
    if ("List" in s.ty) {
      const el = this.inside(s), xs = one(el)
      return [[], [xs[0]], [xs.at(-1)], xs.slice(0, 6), [xs[1] ?? xs[0], xs[1] ?? xs[0]], ...(depth === 0 ? xs.slice(0, 8).map((x) => [this.value(el), x, this.value(el)]) : [])]
    }
    if ("Tuple" in s.ty) return this.rows(this.items(s).map(one))
    if (t.isUnion()) return t.types.flatMap((x) => one({ t: x, ty: s.ty }))
    const fs = this.fields({ t, ty: s.ty }, this.types.tag(t))
    return this.rows(fs.map(one)).map((r) => ({ ...this.tagged(t), ...Object.fromEntries(fs.map((f, i) => [f.name, r[i]])) }))
  }
  /** Every special value of every column at least once, not every combination. */
  private rows(cols: ReadonlyArray<ReadonlyArray<unknown>>): unknown[][] {
    const n = Math.max(1, ...cols.map((c) => c.length))
    return Array.from({ length: n }, (_, i) => cols.map((c, j) => c[(i + (i >= c.length ? j : 0)) % c.length]))
  }
  value(s: Slot, depth = 0): unknown {
    const go = (x: Slot) => this.value(x, depth + 1), t = this.types.wide(s.t)
    if (this.rand() < 0.15) return this.pick(this.specials(s, 1))
    if (s.ty === "Bool") return this.rand() < 0.5
    if (s.ty === "Text") return s.t.isUnion() || s.t.isStringLiteral() ? this.pick(this.specials(s, 1)) : Array.from({ length: this.int(12) }, () => this.pick([..."abcxyzAB019 ,.-_äöß€😀"])).join("")
    if (typeof s.ty !== "object") return undefined
    if ("Number" in s.ty) return s.ty.Number.slot === 1
      ? this.pick([() => this.rand() * 1000, () => (this.rand() - 0.5) * 10 ** (this.int(30) - 10), () => this.int(2000) / 4 - 100])()
      : this.pick([() => this.int(20), () => this.int(2000) - 1000, () => this.int(2 ** 31)])()
    if ("Option" in s.ty) { const none = this.rand() < 0.3; return this.types.optional(s.t) ? none ? undefined : go(this.inside(s)) : none ? Option.none() : Option.some(go(this.inside(s))) }
    if ("List" in s.ty) return Array.from({ length: this.int(depth > 1 ? 4 : 9) }, () => go(this.inside(s)))
    if ("Tuple" in s.ty) return this.items(s).map(go)
    if (t.isUnion()) return go({ t: this.pick(t.types), ty: s.ty })
    return { ...this.tagged(t), ...Object.fromEntries(this.fields({ t, ty: s.ty }, this.types.tag(t)).map((f) => [f.name, go(f)])) }
  }

  // ---- values as Blood source

  text(s: string): string {
    if (/[\u202a-\u202e\u2066-\u2069]|[\ud800-\udfff](?![\udc00-\udfff])(?<![\ud800-\udbff][\udc00-\udfff])/.test(s)) throw new NoLiteral("text without a Blood literal")
    return `"${s.replace(/[\\"]/g, "\\$&").replace(/\$/g, "$$$$").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`
  }
  /** `v` as the Blood literal of the type, or an error when the type has no room for it. */
  literal(v: unknown, s: Slot): string {
    const { ty } = s
    if (ty === "Bool") return String(v)
    if (ty === "Text") return this.text(v as string)
    if (typeof ty !== "object") return "()"
    if ("Number" in ty) {
      const n = v as number
      if (ty.Number.slot === 1) {
        if (n !== n) return "std.f64.NAN"
        if (Math.abs(n) === Infinity) return n > 0 ? "std.f64.INFINITY" : "std.f64.NEG_INFINITY"
        return Number.isInteger(n) && Math.abs(n) < 1e21 ? `${Object.is(n, -0) ? "-0" : BigInt(n)}.0` : `${n}`.replace("e+", "e")
      }
      if (!Number.isInteger(n) || Math.abs(n) >= 2 ** 63) throw new Misfit(`${n} in a 64-bit integer`)
      return `${BigInt(n)}`
    }
    if ("Option" in ty) {
      const o = v as Option.Option<unknown> | undefined, plain = this.types.optional(s.t)
      return (plain ? o === undefined : Option.isNone(o!)) ? ".None" : `.Some(${this.literal(plain ? o : (o as Option.Some<unknown>).value, this.inside(s))})`
    }
    if ("List" in ty) return `[${(v as unknown[]).map((x) => this.literal(x, this.inside(s))).join(", ")}]`
    if ("Tuple" in ty) return `(${this.items(s).map((x, i) => this.literal((v as unknown[])[i], x)).join(", ")})`
    if (!("Named" in ty)) throw new NoLiteral("value without a Blood literal")
    const { name } = ty.Named, union = this.decls.get(name)!.union, tag = (v as { _tag?: string })._tag
    const t = this.types.wide(s.t), m = t.isUnion() ? t.types.find((x) => this.types.tag(x) === tag)! : t
    const fs = this.fields({ t: m, ty }, tag).map((f) => `${this.blood(f.name)}: ${this.literal((v as Record<string, unknown>)[f.name], f)}`)
    return `${name}${union ? `.${tag}` : ""}${fs.length > 0 ? ` { ${fs.join(", ")} }` : union ? "" : " {}"}`
  }

  isTagged(t: ts.Type, v: unknown): boolean { return this.types.tag(t) !== "" && this.types.tag(t) === (v as { _tag?: string })._tag }

  // ---- targets

  /** With the functions somebody wrote in Blood, by their names there. */
  targets(byHand: ReadonlySet<string>): Target[] {
    return this.r.converted.functions.flatMap((signature): Target[] => {
      const name = signature.name, d = this.r.reader.nodes.get(name)!, top = d && (ts.isFunctionDeclaration(d) ? d.parent : d.parent.parent.parent)
      if (!top || !ts.isSourceFile(top) || !this.r.files.includes(top)) return [] // generic, from a package, or a function inside another one
      const t = this.types.checker.getTypeAtLocation(d.name!), s = t.getCallSignatures()[0]
      if (s?.typeParameters || !s && this.types.kind(t) !== "Effect" && !byHand.has(signature.blood)) return [] // a plain value
      const r = s?.getReturnType() ?? t, effect = this.types.kind(r) === "Effect", [A, E] = effect ? this.types.effectArgs(r, d) : [r, undefined]
      const params = (s ? this.types.parameters(s, d) : []).map((p, i) => ({ t: p.type, ...signature.params[i]! }))
      return [{ name, at: d, value: !s, blood: signature.blood, params, result: { t: A, ty: signature.result }, effect, errors: E ? this.types.errors(E, d) : [], signature }]
    })
  }
}
class Misfit extends Error {}
class NoLiteral extends Error {}
class NoLayer extends Error {}
const noLayer = (service: string): never => { throw new NoLayer(`no layer for ${service}`) }

/** A settled type as Blood writes it. */
const written = (t: Type): string => {
  if (typeof t === "string") return { Unit: "()", Never: "()", Bool: "bool", Text: "str" }[t]
  if ("Number" in t) return t.Number.slot === 1 ? "f64" : "i64"
  if ("Option" in t) return `Option<${written(t.Option.of)}>`
  if ("List" in t) return `Vec<${written(t.List.of)}>`
  if ("Tuple" in t) return `(${t.Tuple.items.map(written).join(", ")})`
  if ("Result" in t) return `Result<${written(t.Result.value)}, ${t.Result.error === "Never" ? "std.tasks.NoError" : written(t.Result.error)}>`
  return "Named" in t ? t.Named.name : "()"
}

/** Does the original count beyond what a float holds exactly? An integer goes on exactly there. */
const beyond = (v: unknown): boolean => typeof v === "number" ? Number.isInteger(v) && Math.abs(v) > Number.MAX_SAFE_INTEGER : typeof v === "object" && v !== null && Object.values(v).some(beyond)

const show = (v: unknown): string => JSON.stringify(v, (_, x) => typeof x === "number" && (!Number.isFinite(x) || Object.is(x, -0)) ? `<${Object.is(x, -0) ? "-0" : x}>` : x === undefined ? "<undefined>" : x) ?? "undefined"

/** A file of the program without its last step. Functions and layers become exports, under their names in Blood's program. */
const original = (src: ts.SourceFile, fns: ReadonlyMap<string, string>, layers: ReadonlyArray<string>, entry: ts.Node | undefined): string => {
  // an entry stands for the library's own function, which its proof has to call
  const own = (s: ts.Statement) => entry?.getSourceFile() === src && (s === entry.parent.parent || ts.isImportDeclaration(s) && (s.moduleSpecifier as ts.StringLiteral).text === "transfuse")
  const text = src.statements.filter((s) => !ts.isExpressionStatement(s) && !own(s)).map((s) => s.getFullText()).join("")
  return `${text}\nexport const __fns = { ${[...fns].map(([as, name]) => `${JSON.stringify(as)}: ${name}`).join(", ")} }\nexport const __layers = [${layers.join(", ")}]\n`
}

/** The TypeScript side. A call that takes too long is given up and the process replaced. */
class Original {
  private child: ReturnType<typeof Bun.spawn> | undefined
  private answer: (a: unknown) => void = () => {}
  constructor(private readonly file: string, private readonly limit = 150) {}
  private wait(ms: number): Promise<unknown> {
    return new Promise((done) => { const t = setTimeout(() => done(undefined), ms); this.answer = (a) => { clearTimeout(t); done(a) } })
  }
  async call(name: string, effect: boolean, args: unknown[]): Promise<Answer | undefined> {
    if (!this.child) {
      const ready = this.wait(10000)
      this.child = Bun.spawn(["bun", path.join(import.meta.dir, "oracle.ts"), this.file], { stdio: ["ignore", "ignore", "inherit"], ipc: (m) => this.answer(m) })
      if ((await ready) !== "ready") throw new Error("the original does not start")
    }
    const a = this.wait(this.limit)
    this.child.send({ name, effect, args: args.map(encode) })
    const r = await a as Answer | undefined
    if (r === undefined) this.close()
    return r
  }
  close(): void { this.child?.kill("SIGKILL"); this.child = undefined }
}

export interface Row { readonly name: string; readonly takes: number; /** Does it take integers? */ readonly numbers: boolean; readonly inputs: number; readonly differ: number; readonly shortest: string | undefined; readonly beyond: number; readonly zeros: number }
/** `used` names the entries of the library that took part, `blood` is what was compared. */
export interface Report { readonly used: ReadonlySet<string>; readonly blood: string; readonly rows: ReadonlyArray<Row>; readonly skipped: ReadonlyArray<readonly [string, string]>; readonly notes: ReadonlyArray<string>; readonly error: string | undefined }

/** How many groups of checks go into one program. */
const PART = 400

/** Compares every function of `file`; the generated test package goes to `dir`. */
export const compare = async (file: string, dir: string, { cases = 300, seed = 1, native = false, floats = false, library = undefined as string | undefined, gaps = undefined as { readonly file: string; readonly name: string } | undefined } = {}): Promise<Report> => {
  const notes: string[] = [], rows: Row[] = []
  const name = gaps?.name ?? `${packageName(path.basename(file, ".ts"))}_${floats ? "floats" : "compare"}`, out = path.join(dir, name), r = await convert(file, name, { native, all: true, floats, ...(library ? { library } : {}), ...(gaps ? { written: fs.readFileSync(gaps.file, "utf8") } : {}) }), used = r.reader.used, blood = r.converted.text + r.library
  const byHand = new Set(gaps ? functionsOf(fs.readFileSync(gaps.file, "utf8")).map((w) => w.name) : [])
  const inputs = new Inputs(r), found = inputs.targets(byHand), skipped = r.refused.map((x): [string, string] => [x.within || path.basename(file), `${x.file}:${x.line}: ${x.why}`])
  inputs.rand = random(seed)
  fs.mkdirSync(out, { recursive: true })
  // the original runs where it is, with these texts instead of the files
  const texts = Object.fromEntries(r.files.flatMap((f) => {
    const fns = new Map(found.filter((t) => t.at.getSourceFile() === f).map((t) => [t.name, `${t.value ? "() => " : ""}${t.at.name!.getText()}`])), layers = f === r.source ? [...r.layers.values()] : []
    return f === r.source || fns.size + layers.length > 0 ? [[f.fileName, original(f, fns, layers, r.entry)]] : []
  }))
  fs.writeFileSync(path.join(out, "original.json"), JSON.stringify(texts))
  const ts_ = new Original(path.join(out, "original.json"))
  const chunks: string[] = [], tested = new Map<string, Case[]>()
  for (const t of found) {
    if (r.waiting.has(t.name)) continue
    if (t.signature.prints) { skipped.push([t.name, "prints instead of returning"]); continue }
    if (t.params.some((p) => typeof p.ty === "object" && "Code" in p.ty)) { skipped.push([t.name, "takes a function or an effect"]); continue }
    try {
      const ps = t.params, list: Case[] = [], cols = ps.map((p) => inputs.specials(p)), all: Array<{ args: unknown[]; extreme: boolean }> = []
      const add = (i: number, v: unknown, extreme: boolean) => all.push({ args: ps.map((p, j) => j === i ? v : inputs.value(p)), extreme })
      cols.forEach((col, i) => { for (const v of col) add(i, v, false) })
      for (let i = 0; i < (ps.length === 0 ? 1 : cases); i++) add(-1, undefined, false)
      ps.forEach((p, i) => { if (typeof p.ty === "object" && "Number" in p.ty && p.ty.Number.slot === 0) for (const v of EXTREME_INTS) add(i, v, true) })
      let blocks: string[] = [], thrown = 0, slow = 0, hidden = 0, large = 0
      const flush = () => { if (blocks.length) chunks.push(`fn check__${chunks.length}() needs { std.sys.Stdio, std.tasks.Tasks${t.signature.needs.map((n) => `, ${n}`).join("")} } {\n${blocks.join("\n")}\n}`); blocks = [] }
      const first = chunks.length
      for (const { args, extreme } of all) {
        const shown = args.map(show).join(", ")
        const lets = args.map((a, i) => `    let a${i}: ${written(ps[i]!.ty)} = ${inputs.literal(a, ps[i]!)}`)
        const call = `${t.blood}(${ps.map((p, i) => p.changes ? `mut a${i}` : `a${i}`).join(", ")})`
        let test: string, expected: string, far = extreme
        try {
          const a = await ts_.call(t.name, t.effect, args)
          if (a === undefined) { slow++; continue }
          if (a.kind === "defect") { thrown++; continue }
          if (JSON.stringify(a.value).length > 20000) { large++; continue }
          const value = decode(a.value), changed = byHand.has(t.blood) ? ps.findIndex((p, i) => !p.changes && JSON.stringify(a.args[i]) !== JSON.stringify(encode(args[i]))) : -1
          if (changed >= 0) throw new Misfit(`a change to its argument ${changed + 1}, which has to be \`mut\``)
          far ||= beyond(value)
          const error = a.kind === "error" ? value : undefined, after = a.args.map(decode)
          const post = ps.map((p, i) => p.changes ? ` && a${i} == ${inputs.literal(after[i], p)}` : "").join("")
          const rt = written(t.result.ty)
          if (error !== undefined) {
            expected = `fail ${show(error)}`
            const e = t.errors.find((x) => inputs.isTagged(x.type, error)) ?? t.errors[0]!, n = e.name, prim = typeof error !== "object", fields = inputs.fieldsOf(n)
            const lit = prim ? `${n} { error: ${typeof error === "string" ? inputs.text(error) : error} }` : inputs.literal(error, { t: e.type, ty: { Named: { name: n } } })
            test = `try { let _ = ${call}?\nfalse } catch { ${fields.length ? `${n} { ${fields.join(", ")} } => ${n} { ${fields.join(", ")} } == ${lit}` : `${n} { .. } => true`}${t.errors.length > 1 ? ", _ => false" : ""} }${post}`
          } else {
            expected = show(value)
            const same = rt === "f64" ? `same__(r, ${inputs.literal(value, t.result)}, "${t.blood} ${list.length}")` : rt === "()" ? "true" : `"\${r}" == "\${want}"`
            const want = same.includes("want") ? `let want: ${rt} = ${inputs.literal(value, t.result)}\n` : ""
            const body = `{ ${want}let r = ${call}${t.errors.length ? "?" : ""}\n${same} }`
            test = `${t.errors.length ? `try ${body} catch { _ => false }` : body}${post}`
          }
        } catch (e) {
          if (e instanceof Misfit) { list.push({ shown: `${shown} gives ${e.message}`, extreme: far }); blocks.push(`report__("${t.blood}", ${list.length - 1}, false)`); continue }
          if (!(e instanceof NoLiteral)) throw e // a fault of this test, not of the input
          hidden++; continue
        }
        list.push({ shown: `${shown} should give ${expected}`, extreme: far })
        blocks.push(`std.sys.Stdio.write_out("@ ${t.blood} ${list.length - 1}\\n") ?? ()\n{\n${lets.join("\n")}\n    let ok: bool = ${test}\n    report__("${t.blood}", ${list.length - 1}, ok)\n}`)
        if (blocks.length >= 25) flush()
      }
      flush()
      const need = [...new Set(t.signature.needs)].map((n) => r.layers.get(n) ?? noLayer(n))
      for (let i = first; i < chunks.length; i++) chunks[i] += `\nfn run__${i}() needs { std.sys.Stdio, std.tasks.Tasks } { ${need.length ? `provide { ${need.join(", ")} } { check__${i}() }` : `check__${i}()`} }`
      tested.set(t.name, list)
      if (slow) notes.push(`${t.name}: ${slow} inputs skipped, the original takes too long`)
      if (thrown) notes.push(`${t.name}: ${thrown} inputs skipped, the original throws there`)
      if (large) notes.push(`${t.name}: ${large} inputs skipped, the result is too large to compare`)
      if (hidden) notes.push(`${t.name}: ${hidden} inputs skipped, no Blood literal for the result`)
    } catch (e) { if (!(e instanceof NoLayer)) throw e; skipped.push([t.name, e.message]) }
  }
  ts_.close()
  const support = (from: number, to: number) => `fn report__(name: str, i: i64, ok: bool) needs { std.sys.Stdio } { if !ok { std.sys.Stdio.write_out("! $name $i\\n") ?? () } }
/// Bit for bit, NaN equals itself. A result that differs only as -0 and 0 is counted on its own.
fn same__(a: f64, b: f64, id: str) -> bool needs { std.sys.Stdio } {
    if a == 0.0 && b == 0.0 && a.to_bits() != b.to_bits() {
        std.sys.Stdio.write_out("0 $id\\n") ?? ()
        return true
    }
    a.to_bits() == b.to_bits() || (a != a && b != b)
}
pub fn main() needs { std.sys.Stdio, std.sys.Env } {
    let from = std.num.parse_u64(std.os.args().get_cloned(0) ?? "0") ?? 0
    provide { std.tasks.PoolTasks } {
${chunks.slice(from, to).map((_, n) => from + n).map((i) => `        if from <= ${i} { std.sys.Stdio.write_out("# ${i}\\n") ?? ()
            run__${i}() }`).join("\n")}
    }
}`
  // Blood can't build a package with much more than a thousand functions, so many checks are several programs
  const parts = Array.from({ length: Math.max(1, Math.ceil(chunks.length / PART)) }, (_, i) => ({ from: i * PART, to: Math.min(chunks.length, (i + 1) * PART), dir: i === 0 ? out : `${out}_${i + 1}` }))
  const builds = await Promise.all(parts.map(async ({ from, to, dir }) => {
    fs.mkdirSync(dir, { recursive: true })
    if (gaps) fs.copyFileSync(gaps.file, path.join(dir, "gaps.blood"))
    writePackage(dir, name, [r.converted.text.replace(/(@derive\([^)]*Eq)\)/g, "$1, Show)"), ...chunks.slice(from, to), support(from, to)].join("\n\n") + "\n", true, r.converted.exact, r.library)
    const build = Bun.spawn(["blood", "build", "-o", "app"], { cwd: dir, stdout: "pipe", stderr: "pipe" })
    const said = await new Response(build.stdout).text() + await new Response(build.stderr).text()
    return await build.exited === 0 ? undefined : said
  }))
  const refused = builds.find((b) => b !== undefined)
  if (refused !== undefined) return { used, blood, rows, skipped, notes, error: `Blood refuses the converted program:\n${refused.slice(0, 1500)}` }
  const by = new Map(found.map((t) => [t.blood, t.name])), bad: Array<{ name: string; i: number }> = [], ran = new Map<string, Set<number>>(), halves = new Map<string, number>(), lines: string[] = []
  // a crash ends the process, so the rest starts again behind the group that crashed
  for (const p of parts) for (let from = p.from; from < p.to;) {
    const run = Bun.spawnSync(["./app", String(from)], { cwd: p.dir }), part = run.stdout.toString().trim().split("\n")
    lines.push(...part)
    if (run.exitCode === 0) break
    const last = part.findLast((l) => l.startsWith("@ "))?.split(" "), at = Number(part.findLast((l) => l.startsWith("# "))?.slice(2) ?? NaN)
    if (!last || Number.isNaN(at)) return { used, blood, rows, skipped, notes, error: `the compared program does not run: ${run.stderr.toString().slice(0, 300)}` }
    const fn = by.get(last[1]!)!, i = Number(last[2]), why = run.stderr.toString().trim().split("\n")[0]!.slice(0, 120)
    // half an emoji is text in JavaScript, Blood stops there instead of going on with something else
    if (why.includes("utf8_boundary") && /[\ud800-\udfff]/.test(tested.get(fn)![i]!.shown)) halves.set(fn, (halves.get(fn) ?? 0) + 1)
    else { bad.push({ name: fn, i }); notes.push(`${fn}: Blood stopped, ${why}`) }
    from = at + 1
  }
  for (const l of lines) {
    const [mark, f, i] = l.split(" ")
    if (mark !== "@" && mark !== "!") continue
    const n = by.get(f!)!
    if (mark === "!") bad.push({ name: n, i: Number(i) })
    ran.set(n, (ran.get(n) ?? new Set()).add(Number(i)))
  }
  for (const [n, count] of halves) notes.push(`${n}: ${count} inputs cut an emoji in half, Blood stops there`)
  const zeros = (n: string) => lines.filter((l) => l.startsWith("0 ") && by.get(l.split(" ")[1]!) === n).length
  for (const [n, list] of tested) {
    const mine = bad.filter((b) => b.name === n).map((b) => list[b.i]!).sort((a, b) => a.shown.length - b.shown.length)
    const real = mine.filter((x) => !x.extreme)
    rows.push({ name: n, takes: found.find((t) => t.name === n)!.params.length, numbers: JSON.stringify(found.find((t) => t.name === n)!.params.map((p) => p.ty)).includes('"slot":0'), inputs: ran.get(n)?.size ?? 0, differ: real.length, shortest: real[0]?.shown.slice(0, 300), beyond: mine.length - real.length, zeros: zeros(n) })
  }
  return { used, blood, rows, skipped, notes, error: undefined }
}
export const passed = (r: Report): boolean => r.error === undefined && r.rows.every((x) => x.differ === 0 && x.inputs > 0)
