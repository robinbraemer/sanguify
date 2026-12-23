// Runs every top-level function of a program twice, as TypeScript and as converted Blood, on the same inputs.
// Inputs come from the parameter types: typical special values first, random ones after that.
import { Option } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import { type Fn, Unsupported, snake } from "./convert.ts"
import { EffectConverter } from "./effects.ts"
import { options, writePackage } from "./package.ts"
import { typeArgs } from "./numbers.ts"
import { type Answer, decode, encode } from "./oracle.ts"

interface Case { readonly shown: string; readonly blood: string; readonly extreme: boolean }
interface Target { readonly name: string; readonly blood: string; readonly decl: ts.VariableDeclaration | ts.FunctionDeclaration; readonly fn: ts.SignatureDeclaration; readonly info: Fn }
interface Slot { readonly t: ts.Type; readonly key: string | undefined }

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

export class Comparer extends EffectConverter {
  rand = random(1)
  private int(n: number): number { return Math.floor(this.rand() * n) }
  private pick<A>(xs: ReadonlyArray<A>): A { return xs[this.int(xs.length)]! }

  private numeric(s: Slot): boolean { return (this.wide(s.t).flags & ts.TypeFlags.NumberLike) !== 0 }
  private wide(t: ts.Type): ts.Type { return this.checker.getBaseTypeOfLiteralType(t) }
  private parts_(s: Slot): Array<{ name: string } & Slot> {
    return this.fields(s.t).map((p) => ({ name: p.name, t: this.checker.getTypeOfSymbol(p), key: this.symKey(p) }))
  }
  /** Special values of a type, derived from its shape. */
  specials(s: Slot, depth = 0): unknown[] {
    const t = this.wide(s.t), F = ts.TypeFlags
    if (this.numeric(s)) return s.key !== undefined && this.nums.isFloat(s.key) ? FLOATS : INTS
    if (t.flags & F.BooleanLike) return [false, true]
    if (t.isUnion() && t.types.every((x) => x.flags & F.StringLiteral)) return t.types.map((x) => (x as ts.StringLiteralType).value)
    if (t.flags & F.StringLike) return STRINGS
    if (t.flags & (F.Void | F.Undefined)) return [undefined]
    const one = (x: Slot) => this.specials(x, depth + 1)
    if (this.kind(t) === "Option") return [Option.none(), ...one({ t: this.optionArg(t), key: this.sub(s.key, 0) }).map(Option.some)]
    if (this.kind(t) === "Array") {
      const el = { t: typeArgs(this.checker, t)[0]!, key: this.sub(s.key, 0) }, xs = one(el)
      return [[], [xs[0]], [xs.at(-1)], xs.slice(0, 6), [xs[1] ?? xs[0], xs[1] ?? xs[0]], ...(depth === 0 ? xs.slice(0, 8).map((x) => [this.value_(el), x, this.value_(el)]) : [])]
    }
    if (this.checker.isTupleType(t)) { const xs = typeArgs(this.checker, t).map((x, i) => one({ t: x, key: this.sub(s.key, i) })); return this.rows(xs) }
    if (t.isUnion()) {
      if (t.types.some((x) => x.flags & F.Undefined)) return [undefined, ...one({ t: this.checker.getNonNullableType(t), key: s.key })]
      return t.types.flatMap((x) => one({ t: x, key: s.key }))
    }
    const fs = this.parts_({ ...s, t }), tag = t.getProperty("_tag") ? { _tag: this.tag(t) } : {}
    return this.rows(fs.map(one)).map((r) => ({ ...tag, ...Object.fromEntries(fs.map((f, i) => [f.name, r[i]])) }))
  }
  /** Every special value of every column at least once, not every combination. */
  private rows(cols: ReadonlyArray<ReadonlyArray<unknown>>): unknown[][] {
    const n = Math.max(1, ...cols.map((c) => c.length))
    return Array.from({ length: n }, (_, i) => cols.map((c, j) => c[(i + (i >= c.length ? j : 0)) % c.length]))
  }
  value_(s: Slot, depth = 0): unknown {
    const t = this.wide(s.t), F = ts.TypeFlags
    if (this.rand() < 0.15) return this.pick(this.specials(s, 1))
    if (this.numeric(s)) {
      if (s.key !== undefined && this.nums.isFloat(s.key)) return this.pick([() => this.rand() * 1000, () => (this.rand() - 0.5) * 10 ** (this.int(30) - 10), () => this.int(2000) / 4 - 100])()
      return this.pick([() => this.int(20), () => this.int(2000) - 1000, () => this.int(2 ** 31)])()
    }
    if (t.flags & F.BooleanLike) return this.rand() < 0.5
    if (t.flags & F.StringLike) return Array.from({ length: this.int(12) }, () => this.pick([..."abcxyzAB019 ,.-_äöß€😀"])).join("")
    const go = (x: Slot) => this.value_(x, depth + 1)
    if (this.kind(t) === "Option") return this.rand() < 0.3 ? Option.none() : Option.some(go({ t: this.optionArg(t), key: this.sub(s.key, 0) }))
    if (this.kind(t) === "Array") return Array.from({ length: this.int(depth > 1 ? 4 : 9) }, () => go({ t: typeArgs(this.checker, t)[0]!, key: this.sub(s.key, 0) }))
    if (this.checker.isTupleType(t)) return typeArgs(this.checker, t).map((x, i) => go({ t: x, key: this.sub(s.key, i) }))
    if (t.isUnion()) {
      if (t.types.every((x) => x.flags & F.StringLiteral)) return (this.pick(t.types) as ts.StringLiteralType).value
      if (t.types.some((x) => x.flags & F.Undefined)) return this.rand() < 0.3 ? undefined : go({ t: this.checker.getNonNullableType(t), key: s.key })
      return go({ t: this.pick(t.types), key: s.key })
    }
    if (t.flags & (F.Void | F.Undefined)) return undefined
    return { ...(t.getProperty("_tag") ? { _tag: this.tag(t) } : {}), ...Object.fromEntries(this.parts_({ ...s, t }).map((f) => [f.name, go(f)])) }
  }

  // ---- values as Blood source

  text_(s: string): string { return this.str(s) }
  private str(s: string): string {
    if (/[\u202a-\u202e\u2066-\u2069]|[\ud800-\udfff](?![\udc00-\udfff])(?<![\ud800-\udbff][\udc00-\udfff])/.test(s)) throw new NoLiteral("text without a Blood literal")
    return `"${s.replace(/[\\"]/g, "\\$&").replace(/\$/g, "$$$$").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`
  }
  /** `v` as the Blood literal of the type, or an error when the type has no room for it. */
  lit(v: unknown, s: Slot, at: ts.Node, bare = true): string {
    const t = this.wide(s.t), F = ts.TypeFlags
    if (this.numeric(s)) {
      const n = v as number
      if (s.key !== undefined && this.nums.isFloat(s.key)) {
        if (n !== n) return "std.f64.NAN"
        if (Math.abs(n) === Infinity) return n > 0 ? "std.f64.INFINITY" : "std.f64.NEG_INFINITY"
        const x = Number.isInteger(n) && Math.abs(n) < 1e21 ? `${Object.is(n, -0) ? "-0" : BigInt(n)}.0` : `${n}`.replace("e+", "e")
        return x
      }
      if (!Number.isInteger(n) || Math.abs(n) >= 2 ** 63) throw new Misfit(`${n} in a 64-bit integer`)
      return `${BigInt(n)}`
    }
    if (t.flags & F.BooleanLike) return String(v)
    if (t.flags & F.StringLike || (t.isUnion() && t.types.every((x) => x.flags & F.StringLike))) return this.str(v as string)
    if (t.flags & (F.Void | F.Undefined | F.Never)) return "()"
    if (this.kind(t) === "Option") { const o = v as Option.Option<unknown>; return Option.isNone(o) ? ".None" : `.Some(${this.lit(o.value, { t: this.optionArg(t), key: this.sub(s.key, 0) }, at)})` }
    if (this.kind(t) === "Array") return `[${(v as unknown[]).map((x) => this.lit(x, { t: typeArgs(this.checker, t)[0]!, key: this.sub(s.key, 0) }, at)).join(", ")}]`
    if (this.checker.isTupleType(t)) return `(${typeArgs(this.checker, t).map((x, i) => this.lit((v as unknown[])[i], { t: x, key: this.sub(s.key, i) }, at)).join(", ")})`
    if (t.isUnion()) {
      if (t.types.some((x) => x.flags & F.Undefined)) return v === undefined ? ".None" : `.Some(${this.lit(v, { t: this.checker.getNonNullableType(t), key: s.key }, at)})`
      const m = t.types.find((x) => this.tag(x) === (v as { _tag: string })._tag)!
      const b = this.lit(v, { t: m, key: s.key }, at, false)
      return `${this.ty(t, s.key, at)}.${this.tag(m)}${b === "{}" ? "" : ` ${b}`}`
    }
    const b = `{ ${this.parts_({ ...s, t }).map((f) => `${snake(f.name)}: ${this.lit((v as Record<string, unknown>)[f.name], f, at)}`).join(", ")} }`.replace("{  }", "{}")
    return bare ? `${this.struct(t, at)} ${b}` : b
  }

  // ---- targets

  targets(f: ts.SourceFile): { found: Target[]; skipped: Array<[string, string]>; layers: Map<string, { ts: string; blood: string }> } {
    const found: Target[] = [], skipped: Array<[string, string]> = [], layers = new Map<string, { ts: string; blood: string }>()
    for (const s of f.statements) {
      const ds: Array<ts.VariableDeclaration | ts.FunctionDeclaration> = ts.isFunctionDeclaration(s) ? [s] : ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []
      for (const d of ds) {
        const init = ts.isVariableDeclaration(d) ? d.initializer : undefined
        const fn = ts.isFunctionDeclaration(d) ? d : init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init : this.effectFn(init)
        const name = (d.name as ts.Identifier).text
        try {
          const layer = init && this.layerParts(init)
          if (layer) { layers.set(layer.tag.getText(), { ts: name, blood: this.need(d) }); continue }
          if (!fn) continue
          const blood = this.need(d)
          found.push({ name, blood, decl: d, fn, info: this.fns.get(d) as Fn })
        } catch (e) { if (!(e instanceof Unsupported)) throw e; skipped.push([name, `${e.at}: ${e.why}`]) }
      }
    }
    return { found, skipped, layers }
  }
  params(t: Target): Array<Slot & { mode: string; blood: string; name: string }> {
    return t.fn.parameters.map((p) => {
      if (this.kind(this.t(p)) === "Effect" || this.t(p).getCallSignatures().length > 0) throw new Error("takes an effect or a function")
      const s = { t: this.t(p), key: this.slot(p.name as ts.Identifier) }
      return { ...s, mode: this.mode(p), blood: this.ty(s.t, s.key, p), name: (p.name as ts.Identifier).text }
    })
  }
  outcome(t: Target): Slot & { effect: boolean; errors: ReadonlyArray<ts.Type> } {
    const wrapped = ts.isVariableDeclaration(t.decl) && this.effectFn(t.decl.initializer) ? this.t(t.decl).getCallSignatures()[0]!.getReturnType() : undefined
    const r = wrapped ?? this.checker.getSignatureFromDeclaration(t.fn)!.getReturnType(), key = wrapped ? `${this.nums.id(t.fn)}.fx` : this.ret(t.fn)
    if (this.kind(r) !== "Effect") return { t: r, key, effect: false, errors: [] }
    const [A, E] = this.effectArgs(r) as [ts.Type, ts.Type]
    return { t: A, key: `${key}.0`, effect: true, errors: E.flags & ts.TypeFlags.Never ? [] : E.isUnion() ? E.types : [E] }
  }
  errName(e: ts.Type, at: ts.Node): string { return this.errorNames(e, at)[0]! }
}
class Misfit extends Error {}
class NoLiteral extends Error {}

const show = (v: unknown): string => JSON.stringify(v, (_, x) => typeof x === "number" && (!Number.isFinite(x) || Object.is(x, -0)) ? `<${Object.is(x, -0) ? "-0" : x}>` : x === undefined ? "<undefined>" : x) ?? "undefined"

/** The program without its last step: functions and layers become exports. */
const original = (src: ts.SourceFile, names: string[], layers: string[]): string => {
  const text = src.statements.filter((s) => !ts.isExpressionStatement(s)).map((s) => s.getFullText()).join("")
  return `${text}\nexport const __fns = { ${names.join(", ")} }\nexport const __layers = [${layers.join(", ")}]\n`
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

export interface Row { readonly name: string; readonly inputs: number; readonly differ: number; readonly shortest: string | undefined; readonly beyond: number; readonly zeros: number }
export interface Report { readonly rows: ReadonlyArray<Row>; readonly skipped: ReadonlyArray<readonly [string, string]>; readonly notes: ReadonlyArray<string>; readonly error: string | undefined }

/** Compares every function of `file`; the generated test package goes to `dir`. */
export const compare = async (file: string, dir: string, { cases = 300, seed = 1, native = false } = {}): Promise<Report> => {
  const notes: string[] = [], rows: Row[] = []
  const program = ts.createProgram([file], options), src = program.getSourceFile(file)!
  const c = new Comparer(program, [src], native)
  c.rand = random(seed)
  const { found, skipped, layers } = c.targets(src)
  const name = `${snake(path.basename(file, ".ts").replace(/[^A-Za-z0-9]/g, "_"))}_compare`, out = path.join(dir, name)
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, "original.ts"), original(src, found.map((t) => t.name), [...layers.values()].map((l) => l.ts)))
  const ts_ = new Original(path.join(out, "original.ts"))

  c.render(name) // settles which functions print
  const chunks: string[] = [], tested = new Map<string, Case[]>()
  for (const t of found) {
    if (t.info.extras.has("std.sys.Stdio")) { skipped.push([t.name, "prints instead of returning"]); continue }
    try {
      const ps = c.params(t), r = c.outcome(t), list: Case[] = [], at = t.fn
      const cols = ps.map((p) => c.specials(p))
      const inputs: Array<{ args: unknown[]; extreme: boolean }> = []
      cols.forEach((col, i) => { for (const v of col) inputs.push({ args: ps.map((p, j) => j === i ? v : c.value_(p)), extreme: false }) })
      const extra = ps.length === 0 ? 1 : cases
      for (let i = 0; i < extra; i++) inputs.push({ args: ps.map((p) => c.value_(p)), extreme: false })
      ps.forEach((p, i) => { if (p.blood === "i64") for (const v of EXTREME_INTS) inputs.push({ args: ps.map((q, j) => j === i ? v : c.value_(q)), extreme: true }) })
      let blocks: string[] = [], thrown = 0, slow = 0, hidden = 0, large = 0
      const flush = () => { if (blocks.length) chunks.push(`fn check__${chunks.length}() needs { std.sys.Stdio, std.tasks.Tasks${t.info.row.needs.map((n) => `, ${n}`).join("")} } {\n${blocks.join("\n")}\n}`); blocks = [] }
      const first = chunks.length
      for (const { args, extreme } of inputs) {
        const shown = args.map(show).join(", ")
        const lets = args.map((a, i) => `    let a${i}: ${ps[i]!.blood} = ${c.lit(a, ps[i]!, at)}`)
        const call = `${t.blood}(${ps.map((p, i) => p.mode === "mut" ? `mut a${i}` : `a${i}`).join(", ")})`
        let test: string, expected: string
        try {
          const a = await ts_.call(t.name, r.effect, args)
          if (a === undefined) { slow++; continue }
          if (a.kind === "defect") { thrown++; continue }
          if (JSON.stringify(a.value).length > 20000) { large++; continue }
          const value = decode(a.value), error = a.kind === "error" ? value : undefined, after = a.args.map(decode)
          const post = ps.map((p, i) => p.mode === "mut" ? ` && a${i} == ${c.lit(after[i], p, at)}` : "").join("")
          const rt = c.ty(r.t, r.key, at)
          if (error !== undefined) {
            expected = `fail ${show(error)}`
            const e = r.errors.find((x) => (x.getProperty("_tag") && c.tag(x)) === (error as { _tag?: string })._tag) ?? r.errors[0]!
            const n = c.errName(e, at), prim = typeof error !== "object"
            const fields = prim ? ["error"] : c.fields(e).map((f) => snake(f.name))
            const lit = prim ? `${n} { error: ${typeof error === "string" ? c.text_(error) : error} }` : c.lit(error, { t: e, key: undefined }, at)
            test = `try { let _ = ${call}?\nfalse } catch { ${fields.length ? `${n} { ${fields.join(", ")} } => ${n} { ${fields.join(", ")} } == ${lit}` : `${n} { .. } => true`}${r.errors.length > 1 ? ", _ => false" : ""} }${post}`
          } else {
            expected = show(value)
            const same = rt === "f64" ? `same__(r, ${c.lit(value, r, at)}, "${t.blood} ${list.length}")` : rt === "()" ? "true" : `"\${r}" == "\${want}"`
            const want = same.includes("want") ? `let want: ${rt} = ${c.lit(value, r, at)}\n` : ""
            const body = `{ ${want}let r = ${call}${r.errors.length ? "?" : ""}\n${same} }`
            test = `${r.errors.length ? `try ${body} catch { _ => false }` : body}${post}`
          }
        } catch (e) {
          if (e instanceof Misfit) { list.push({ shown: `${shown} gives ${e.message}`, blood: "", extreme }); blocks.push(`report__("${t.blood}", ${list.length - 1}, false)`); continue }
          if (!(e instanceof NoLiteral)) throw e // a fault of this test, not of the input
          hidden++; continue
        }
        list.push({ shown: `${shown} should give ${expected}`, blood: "", extreme })
        blocks.push(`std.sys.Stdio.write_out("@ ${t.blood} ${list.length - 1}\\n") ?? ()\n{\n${lets.join("\n")}\n    let ok: bool = ${test}\n    report__("${t.blood}", ${list.length - 1}, ok)\n}`)
        if (blocks.length >= 25) flush()
      }
      flush()
      const need = [...new Set(t.info.row.needs)].map((n) => { const l = layers.get(n); if (!l) throw new Error(`no layer for ${n}`); return l.blood })
      for (let i = first; i < chunks.length; i++) chunks[i] += `\nfn run__${i}() needs { std.sys.Stdio, std.tasks.Tasks } { ${need.length ? `provide { ${need.join(", ")} } { check__${i}() }` : `check__${i}()`} }`
      tested.set(t.name, list)
      if (slow) notes.push(`${t.name}: ${slow} inputs skipped, the original takes too long`)
      if (thrown) notes.push(`${t.name}: ${thrown} inputs skipped, the original throws there`)
      if (large) notes.push(`${t.name}: ${large} inputs skipped, the result is too large to compare`)
      if (hidden) notes.push(`${t.name}: ${hidden} inputs skipped, no Blood literal for the result`)
    } catch (e) { if (e instanceof Unsupported) skipped.push([t.name, e.why]); else skipped.push([t.name, (e as Error).message]) }
  }
  ts_.close()
  const support = `fn report__(name: str, i: i64, ok: bool) needs { std.sys.Stdio } { if !ok { std.sys.Stdio.write_out("! $name $i\\n") ?? () } }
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
${chunks.map((_, i) => `        if from <= ${i} { std.sys.Stdio.write_out("# ${i}\\n") ?? ()
            run__${i}() }`).join("\n")}
    }
}`
  writePackage(out, name, [c.render(name).replace(/(@derive\([^)]*Eq)\)/g, "$1, Show)"), ...chunks, support].join("\n\n") + "\n", c.exact)
  const build = Bun.spawnSync(["blood", "build", "-o", "app"], { cwd: out })
  if (build.exitCode !== 0) return { rows, skipped, notes, error: `Blood refuses the converted program:\n${(build.stdout.toString() + build.stderr.toString()).slice(0, 1500)}` }
  const by = new Map(found.map((t) => [t.blood, t.name])), bad: Array<{ name: string; i: number }> = [], ran = new Map<string, Set<number>>(), lines: string[] = []
  // a crash ends the process, so the rest starts again behind the group that crashed
  for (let from = 0; from < chunks.length;) {
    const run = Bun.spawnSync(["./app", String(from)], { cwd: out }), part = run.stdout.toString().trim().split("\n")
    lines.push(...part)
    if (run.exitCode === 0) break
    const last = part.findLast((l) => l.startsWith("@ "))?.split(" "), at = Number(part.findLast((l) => l.startsWith("# "))?.slice(2) ?? NaN)
    if (!last || Number.isNaN(at)) return { rows, skipped, notes, error: `the compared program does not run: ${run.stderr.toString().slice(0, 300)}` }
    bad.push({ name: by.get(last[1]!)!, i: Number(last[2]) })
    notes.push(`${by.get(last[1]!)}: Blood stopped, ${run.stderr.toString().trim().split("\n")[0]!.slice(0, 120)}`)
    from = at + 1
  }
  for (const l of lines) {
    const [mark, f, i] = l.split(" ")
    if (mark !== "@" && mark !== "!") continue
    const n = by.get(f!)!
    if (mark === "!") bad.push({ name: n, i: Number(i) })
    ran.set(n, (ran.get(n) ?? new Set()).add(Number(i)))
  }
  const zeros = (n: string) => lines.filter((l) => l.startsWith("0 ") && by.get(l.split(" ")[1]!) === n).length
  for (const [n, list] of tested) {
    const mine = bad.filter((b) => b.name === n).map((b) => list[b.i]!).sort((a, b) => a.shown.length - b.shown.length)
    const real = mine.filter((x) => !x.extreme)
    rows.push({ name: n, inputs: ran.get(n)?.size ?? 0, differ: real.length, shortest: real[0]?.shown.slice(0, 300), beyond: mine.length - real.length, zeros: zeros(n) })
  }
  return { rows, skipped, notes, error: undefined }
}
export const passed = (r: Report): boolean => r.error === undefined && r.rows.every((x) => x.differ === 0 && x.inputs > 0)
