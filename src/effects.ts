// Effect programs in direct style: running an effect is a call, `?` passes its error on, R becomes `needs`.
import ts from "typescript"
import { Unsupported, snake, type Fn } from "./convert.ts"
import { Emitter } from "./emit.ts"
import { typeArgs } from "./numbers.ts"

const S = ts.SyntaxKind
const pad = (s: string): string => s.split("\n").map((l) => l && "    " + l).join("\n")
const strip = (e: ts.Expression): ts.Expression => ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) ? strip(e.expression) : e
type Self = () => string
/** Combinators that take an effect, with the arguments understood besides it. More would be options, which are refused. */
const ARITY: Record<string, number> = {
  map: 1, flatMap: 1, andThen: 1, tap: 1, as: 1, asVoid: 0, catchTag: 2, catchTags: 1, catch: 1, orElseSucceed: 1, exit: 0, option: 0,
  ensuring: 1, retry: 1, repeat: 1, provide: 1, delay: 1, match: 1, zip: 1, race: 1, raceFirst: 1
}

export class EffectConverter extends Emitter {
  // ---------------------------------------------------------------- running effects

  private parts(e: ts.Node): readonly ts.Type[] {
    const t = this.t(e)
    return this.kind(t) === "Effect" ? this.effectArgs(t) : []
  }
  private q(e: ts.Node): string { const p = this.parts(e)[1]; return p && !(p.flags & ts.TypeFlags.Never) ? "?" : "" }
  private isGen(e: ts.Expression): ts.FunctionExpression | undefined {
    const x = strip(e)
    if (!this.libCall(x, "Effect.gen")) return undefined
    const f = (x as ts.CallExpression).arguments[0]
    return f && ts.isFunctionExpression(f) ? f : undefined
  }
  private value(e: ts.Expression) { return { t: this.parts(e)[0] ?? this.t(e), key: this.sub(this.slot(e), 0) } }

  override run(e: ts.Expression): string {
    const x = strip(e)
    if (ts.isConditionalExpression(x)) return this.choose(x.condition, () => this.run(x.whenTrue), () => this.run(x.whenFalse))
    if (ts.isNewExpression(x)) return `fail ${this.error(x)}`
    const l = this.lib(x)
    if (l === "Effect.void") return "()"
    if (l) return this.no(x, l)
    if (ts.isIdentifier(x)) {
      const s = this.sym(x), inline = s && this.effects.get(s)
      if (inline) return this.run(inline)
      const b = this.bound.get(x.text)
      // closures cannot name an error type, so a failing one hands back a Result
      if (b?.startsWith("effect:")) return this.q(x) ? `(match ${b.slice(7)}() { .Ok(v) => v, .Err(e) => fail e })` : `${b.slice(7)}()`
      const d = s?.valueDeclaration
      if (d && ts.isVariableDeclaration(d) && this.inFiles(d) && ts.isSourceFile(d.parent.parent.parent)) return `${this.need(d)}()${this.q(x)}`
      return this.no(x, this.isEffect(x) ? `effect ${x.text}` : `yield* of ${this.checker.typeToString(this.t(x)).slice(0, 40)}`)
    }
    if (!ts.isCallExpression(x)) return this.no(x, "effect from an object")
    const g = this.isGen(x)
    if (g) return this.nested(() => `{\n${pad(this.stmts(g.body.statements, (r) => this.own(r, this.value(x))))}\n}`)
    const cl = this.lib(x.expression)
    if (cl === "effect.pipe" || cl === "Function.pipe") { this.steps_(x, 1); return this.runPipe(x.arguments[0]!, x.arguments.slice(1)) }
    if (cl) {
      const [mod, f] = cl.split(".") as [string, string]
      const a = [...x.arguments]
      const first = a[0] && mod === "Effect" && this.dual.has(f) && this.isEffect(a[0]) && !(["zip", "race", "raceFirst"].includes(f) && a.length < 2)
      return first ? this.combine(f, () => this.run(a[0]!), a[0]!, a.slice(1), x) : this.make(mod, f, a, x)
    }
    if (ts.isPropertyAccessExpression(x.expression)) {
      const o = x.expression.expression, m = x.expression.name.text
      if (m === "pipe") { this.steps_(x, 0); return this.runPipe(o, x.arguments) }
      const s = ts.isIdentifier(o) ? this.sym(o) : undefined
      const svc = s && this.aliases.get(s)
      const d = this.checker.getResolvedSignature(x)?.declaration as ts.SignatureDeclaration | undefined
      if (svc && d) return `${svc}.${snake(m)}(${this.args(d, x.arguments).join(", ")})${this.q(x)}`
      return this.no(x, `effect from .${m}()`)
    }
    if (ts.isIdentifier(x.expression)) {
      const d = this.callee(x)
      if (d) return `${this.need(d)}(${this.args(d, x.arguments).join(", ")})${this.q(x)}`
    }
    return this.no(x, "effect from a computed function")
  }
  /** The concrete type before and after every step of a pipe, taken from the resolved `pipe` overload. */
  private steps = new Map<ts.Expression, { before: ts.Type; after: ts.Type }>()
  private mergeable = new Set<string>()
  /** Blocks that may stand without braces when they are a whole statement. */
  private open = new Map<string, string>()
  private steps_(x: ts.CallExpression, skip: number): void {
    const ps = this.checker.getResolvedSignature(x)?.getParameters() ?? []
    x.arguments.slice(skip).forEach((f, i) => {
      const s = ps[i + skip] && this.checker.getTypeOfSymbolAtLocation(ps[i + skip]!, x).getCallSignatures()[0]
      const p = s?.getParameters()[0]
      if (s && p) this.steps.set(strip(f), { before: this.checker.getTypeOfSymbolAtLocation(p, x), after: s.getReturnType() })
    })
  }
  private runPipe(self: ts.Expression, fs: ReadonlyArray<ts.Expression>): string {
    if (fs.length === 0) return this.isEffect(self) ? this.run(self) : this.no(self, "pipe that starts with a plain value")
    const f = strip(fs[fs.length - 1]!), rest = fs.slice(0, -1)
    const l = ts.isCallExpression(f) ? this.lib(f.expression) : this.lib(f)
    if (!l) return this.no(f, "own function in a pipe")
    if (!l.startsWith("Effect.")) return this.no(f, l)
    // the type before this step: the argument of the function being applied
    const before = rest.length === 0 ? this.t(self) : this.steps.get(f)?.before ?? this.no(f, "pipe type")
    return this.combine(l.slice(7), () => this.runPipe(self, rest), { t: before, node: rest.length === 0 ? self : undefined }, ts.isCallExpression(f) ? [...f.arguments] : [], f)
  }
  private readonly dual = new Set(Object.keys(ARITY))

  private make(mod: string, f: string, a: ts.Expression[], x: ts.CallExpression): string {
    const w = this.value(x)
    if (mod === "Console" && f === "log") {
      if (a.length !== 1) return this.no(x, "Console.log with several values")
      this.use("std.sys.Stdio")
      const { lines, code } = this.compose([...this.pieces(a[0]!), { lit: "\\n" }])
      const print = `std.sys.Stdio.write_out(${code}) ?? ()` // a failed write is ignored, as in JS
      if (lines.length === 0) return print
      const r = `{\n${pad([...lines, print].join("\n"))}\n}`
      this.open.set(r, [...lines, print].join("\n"))
      return r
    }
    if (mod === "Ref") {
      const ref = () => { const r = strip(a[0]!); return ts.isIdentifier(r) && this.locals.has(snake(r.text)) ? snake(r.text) : this.no(x, "Ref that is not a local") }
      const st = () => ({ t: typeArgs(this.checker, this.t(a[0]!))[0]!, key: this.sub(this.slot(a[0]!), 0) })
      if (f === "get") { const r = ref(); return this.isCopy(w.t) ? r : `${r}.clone()` }
      if (f === "set") return `${ref()} = ${this.own(a[1]!, st())}`
      if (f === "update") return `${ref()} = ${this.inline(a[1]!, [ref()], (e) => this.own(e, st()))}`
      if (f === "updateAndGet") return `{\n    ${ref()} = ${this.inline(a[1]!, [ref()], (e) => this.own(e, st()))}\n    ${ref()}${this.isCopy(w.t) ? "" : ".clone()"}\n}`
      if (f === "getAndUpdate") return this.nested(() => { const o = this.fresh("old"); return `{\n    let ${o} = ${ref()}${this.isCopy(w.t) ? "" : ".clone()"}\n    ${ref()} = ${this.inline(a[1]!, [ref()], (e) => this.own(e, st()))}\n    ${o}\n}` })
      return this.no(x, `Ref.${f}`)
    }
    if (mod !== "Effect") return this.no(x, `${mod}.${f}`)
    switch (f) {
      case "succeed": return this.own(a[0]!, w)
      case "sync": return this.inline(a[0]!, [], (e) => this.own(e, w))
      case "suspend": return this.inline(a[0]!, [], (e) => this.run(e))
      case "fail": return `fail ${this.failure(a[0]!)}`
      case "failSync": return `fail ${this.inline(a[0]!, [], (e) => this.failure(e))}`
      case "sleep": { this.use("std.tasks.Tasks"); return `std.tasks.sleep(std.time.millis(${this.millis(a[0]!)})) ?? ()` }
      case "forEach": return this.forEach(a, x)
      case "all": {
        const xs = strip(a[0]!)
        this.only(a[1], "concurrency")
        const conc = this.concurrency(a[1])
        if (!ts.isArrayLiteralExpression(xs) || xs.elements.some(ts.isSpreadElement) || xs.elements.length < 2) return this.no(x, "Effect.all of a computed collection")
        if (conc && conc !== "0" && !(Number(conc) >= xs.elements.length)) return this.no(x, "Effect.all with fewer at a time than it has effects")
        const run = xs.elements.map((e) => this.nested(() => this.run(e)))
        if (conc) this.use("std.tasks.Tasks")
        const all = conc ? `all { ${run.join(", ")} }` : `(${run.join(", ")})`
        if (this.checker.isTupleType(w.t)) return all
        return this.nested(() => { const v = xs.elements.map((_, i) => this.fresh(`r${i}`)); return `{\n    let (${v.join(", ")}) = ${all}\n    [${v.join(", ")}]\n}` })
      }
    }
    return this.no(x, `Effect.${f}`)
  }
  private only(o: ts.Expression | undefined, ...names: string[]): void {
    const x = o && strip(o)
    if (!x) return
    if (!ts.isObjectLiteralExpression(x)) return this.no(x, "computed options")
    for (const p of x.properties) if (!p.name || !names.includes(p.name.getText()) || !ts.isPropertyAssignment(p)) return this.no(p, `option ${p.name?.getText() ?? "spread"}`)
  }
  private option_(o: ts.Expression | undefined, name: string): ts.Expression | undefined {
    const x = o && strip(o)
    if (!x) return undefined
    if (!ts.isObjectLiteralExpression(x)) return this.no(x, "computed options")
    const p = x.properties.find((q) => q.name?.getText() === name)
    return p && ts.isPropertyAssignment(p) ? p.initializer : undefined
  }
  private concurrency(o: ts.Expression | undefined): string | undefined {
    const c = this.option_(o, "concurrency")
    if (!c) return undefined
    const x = strip(c)
    if (ts.isStringLiteral(x)) return x.text === "unbounded" ? "0" : this.no(x, "inherited concurrency")
    const n = this.num(x, false)
    return n === "1" ? undefined : ts.isNumericLiteral(x) ? n : `${this.group(n)}.to_u64()`
  }
  private millis(e: ts.Expression): string {
    const x = strip(e)
    const s = ts.isStringLiteral(x) ? /^([\d.]+) (milli|second|minute|hour)s?$/.exec(x.text) : null
    if (s) return String(Math.round(Number(s[1]) * { milli: 1, second: 1000, minute: 60000, hour: 3600000 }[s[2] as "milli"]))
    return this.isNum(x) ? this.num(x, false) : this.no(e, "duration")
  }
  private forEach(a: ts.Expression[], x: ts.CallExpression): string {
    this.only(a[2], "concurrency", "discard")
    const d = this.option_(a[2], "discard"), discard = d?.kind === S.TrueKeyword
    if (d && !discard && d.kind !== S.FalseKeyword) return this.no(d, "computed discard")
    const conc = this.concurrency(a[2]), w = this.value(x)
    if (this.kind(this.t(a[0]!)) !== "Array") return this.no(x, "Effect.forEach over a non-array")
    return this.nested(() => {
      const f = strip(a[1]!), { xs, given } = this.list(a[0]!, discard && conc === undefined)
      if (ts.isArrowFunction(f) && f.parameters.length > 1) return this.no(x, "Effect.forEach with an index")
      const v = this.param(f, 0, "x"), out = this.fresh("out")
      // a forked task keeps its borrow, so it names the element by index
      const ix = conc !== undefined ? this.fresh("i") : ""
      const step = this.inline(f, [ix ? `${this.group(xs)}[${ix}]` : v], (e) => this.run(e)) + (ts.isIdentifier(f) ? this.q(x) : "")
      if (conc !== undefined) {
        this.use("std.tasks.Tasks")
        const T = discard ? "()" : this.ty(typeArgs(this.checker, w.t)[0]!, this.sub(w.key, 0), x), E = this.errs(x)
        if (E.length > 1) return this.no(x, "concurrent forEach with several error types")
        const err = E[0]
        const tasks = this.fresh("tasks")
        const join = err ? `.Err(e) => { if failed.is_none() { failed = .Some(move e) } }` : `.Err(_) => {}`
        return `{\n${pad(`${given}let ${out}: Vec<${T}> = Vec.with_capacity(${this.group(xs)}.len())\n${err ? `let failed: Option<${err}> = .None\n` : ""}scope${conc === "0" ? "" : `(max_concurrency = ${conc})`} {\n${pad(`let ${tasks} = Vec.new_linear<std.tasks.Task<${T}, ${err ?? "std.tasks.NoError"}>>()\nfor ${ix} in 0..${this.group(xs)}.len() { ${tasks}.push_linear(fork { ${step} }) }\n${tasks}.drain_with { move t => match std.tasks.Task.join(move t) { .Ok(r) => { ${out}.push(move r) }, ${join} } }`)}\n}\n${err ? "if move failed is .Some(e) { fail e }\n" : ""}${discard ? "()" : out}`)}\n}`
      }
      if (discard) {
        const loop = `for ${v} in ${xs} {\n${pad(this.isUnitText(step) || this.voidStep(f) ? step : `let _ = ${step}`)}\n}`
        return given ? `{\n${pad(given + loop)}\n}` : loop
      }
      return `{\n${pad(`${given}let ${out}: ${this.ty(w.t, w.key, x)} = Vec.with_capacity(${this.group(xs)}.len())\nfor ${v} in ${xs} { ${out}.push(${step}) }\n${out}`)}\n}`
    })
  }
  /** A list to go through. One written in place gets a name if it is read more than once or if nothing in it tells the type. */
  private list(e: ts.Expression, once: boolean): { xs: string; given: string } {
    const x = strip(e), plain = ts.isArrayLiteralExpression(x) && x.elements.every((i) => ts.isNumericLiteral(i) || ts.isPrefixUnaryExpression(i))
    const code = this.val(e)
    if (this.isPlace(e) || (once && !plain)) return { xs: code, given: "" }
    const xs = this.fresh("items")
    return { xs, given: `let ${xs}: ${this.ty(this.t(e), this.slot(e), e)} = ${code}\n` }
  }
  private voidStep(f: ts.Expression): boolean {
    const r = this.t(f).getCallSignatures()[0]?.getReturnType()
    return !!r && this.kind(r) === "Effect" && !!(this.effectArgs(r)[0]!.flags & ts.TypeFlags.Void)
  }
  private isUnitText(s: string): boolean { return s.startsWith("std.sys.Stdio.write_out(") }
  private errs(e: ts.Node): string[] { const p = this.parts(e)[1]; return p ? this.errorNames(p, e) : [] }
  protected override thunk(a: ts.Expression, p: ts.ParameterDeclaration): string {
    const want = this.effectArgs(this.t(p))[1]!, code = this.nested(() => this.run(a))
    if (want.flags & ts.TypeFlags.Never) return `{ => ${code} }`
    return this.q(a) ? `{ => try { .Ok(${code}) } catch { ${this.whole(want, a, (e) => `.Err(${e})`)} } }` : `{ => .Ok(${code}) }`
  }
  override failure(e: ts.Expression): string {
    const x = strip(e), t = this.t(x)
    if (t.flags & ts.TypeFlags.StringLike) { this.errorNames(t, x); return `Failure { error: ${this.own(x)} }` }
    if (this.isNum(x)) { if (this.isFloat(x)) return this.no(x, "fractional error code"); this.errorNames(t, x); return `FailureCode { error: ${this.num(x, false)} }` }
    if (ts.isNewExpression(x)) return this.error(x)
    this.struct(t, x)
    return this.own(x)
  }

  /** One catch arm. Only the fields the handler reads are bound. */
  private arm(err: ts.Type, f: ts.Expression | undefined, at: ts.Node, body: (e: ts.Expression) => string): string {
    return this.nested(() => {
      const name = this.errorNames(err, at)[0]!, x = f && strip(f)
      if (x && !ts.isArrowFunction(x)) return this.no(x, "handler passed by name")
      const p = x?.parameters[0]
      let pat = `${name} { .. }`
      if (x && p) {
        if (!ts.isIdentifier(p.name)) return this.no(p, "destructured handler")
        const v = p.name.text
        if (name === "Failure" || name === "FailureCode") { const n = this.fresh(v); this.bound.set(v, n); pat = `${name} { error${n === "error" ? "" : `: ${n}`} }` } else {
          const used = this.fields(err).filter((q) => x.body.getText().includes(`${v}.${q.name}`))
          const whole = this.usesWhole(x, p.name)
          const fs = whole ? this.fields(err) : used
          const names = fs.map((q) => { const n = this.fresh(q.name); this.bound.set(`${v}.${q.name}`, n); return n === snake(q.name) ? n : `${snake(q.name)}: ${n}` })
          if (whole) this.bound.set(v, `${name} { ${names.join(", ")} }`)
          pat = fs.length ? `${name} { ${names.join(", ")}${fs.length < this.fields(err).length ? ", .." : ""} }` : `${name} { .. }`
        }
      }
      return `${pat} => ${x ? this.inline(x, [this.bound.get(p && ts.isIdentifier(p.name) ? p.name.text : "") ?? ""], body) : ""}`
    })
  }
  private usesWhole(f: ts.ArrowFunction, p: ts.Identifier): boolean {
    let r = false
    const s = this.sym(p)
    const see = (n: ts.Node): void => { if (ts.isIdentifier(n) && this.sym(n) === s && !(ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n)) r = true; ts.forEachChild(n, see) }
    see(f.body)
    return r
  }

  private combine(f: string, self: Self, from: ts.Expression | { t: ts.Type; node: ts.Expression | undefined }, a: ts.Expression[], at: ts.Expression): string {
    const st = "node" in from ? (from as { t: ts.Type }).t : this.t(from as ts.Expression)
    if (!(f in ARITY)) return this.no(at, `Effect.${f}`)
    if (a.length > ARITY[f]!) return this.no(at, `Effect.${f} with options`)
    const [A, E] = this.effectArgs(st) as [ts.Type, ts.Type, ts.Type]
    if (!A || !E) return this.no(at, "effect type")
    const errors = E.flags & ts.TypeFlags.Never ? [] : E.isUnion() ? E.types : [E]
    const unit = (A.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never)) !== 0
    const keep = (v: string) => `let ${v} = ${self()}`
    const out = { t: this.parts(at)[0] ?? this.applied(at), key: undefined as string | undefined }
    out.key = this.isEffect(at) ? this.sub(this.slot(at), 0) : `${this.slot(at)}.r.0`
    const own = (e: ts.Expression) => this.own(e, out)
    const block = (...ls: string[]) => `{\n${pad(ls.filter(Boolean).join("\n"))}\n}`
    // a block that is the whole body needs no braces of its own
    const inner = (s: string) => s.startsWith("{\n") && s.endsWith("\n}") ? `\n${s.slice(2, -2)}\n` : ` ${s} `
    const attempt = (ok: string, arms: string[], rest = "") => `try {${inner(ok)}} catch {\n${pad([...arms, rest].filter(Boolean).map((s) => `${s},`).join("\n"))}\n}`
    const err = (tag: string) => errors.find((e) => e.getProperty("_tag") && this.tag(e) === tag) ?? this.no(at, `error ${tag}`)
    const bind = (g: ts.Expression, body: (e: ts.Expression) => string): string => this.nested(() => {
      const x = strip(g)
      if (ts.isArrowFunction(x) && x.parameters.length === 0) return block(unit ? self() : `let _ = ${self()}`, this.inline(x, [], body))
      const v = this.param(g, 0, "value")
      return block(keep(v), this.inline(g, [v], body))
    })
    switch (f) {
      case "map": return bind(a[0]!, own)
      case "flatMap": return bind(a[0]!, (e) => this.run(e))
      case "andThen": {
        const g = strip(a[0]!)
        if (this.isEffect(g)) return block(unit ? self() : `let _ = ${self()}`, this.nested(() => this.run(g)))
        if (!ts.isArrowFunction(g)) return this.no(g, "andThen with a plain value")
        return bind(g, (e) => this.isEffect(e) ? this.run(e) : own(e))
      }
      case "tap": return this.nested(() => {
        const g = strip(a[0]!)
        if (this.isEffect(g)) { const v = this.fresh("value"); return block(keep(v), this.run(g), v) }
        const v = this.param(g, 0, "value")
        const inner = this.inline(g, [v], (e) => this.isEffect(e) ? this.run(e) : this.no(e, "tap with a plain value"))
        return block(keep(v), this.isUnitText(inner) || inner.startsWith("{") ? inner : `let _ = ${inner}`, v)
      })
      case "as": return block(unit ? self() : `let _ = ${self()}`, own(a[0]!))
      case "asVoid": return unit ? self() : block(`let _ = ${self()}`, "()")
      case "zip": return `(${self()}, ${this.run(a[0]!)})`
      case "race": case "raceFirst": {
        const other = this.effectArgs(this.t(a[0]!))[1]
        // Effect reports the error that came first in time, Blood the one that comes first in the code
        if (f === "race" && (errors.length || !other || !(other.flags & ts.TypeFlags.Never))) return this.no(at, "Effect.race with an effect that can fail")
        this.use("std.tasks.Tasks")
        const arm = (s: string) => s.startsWith("fail ") ? `{ ${s} }` : s
        return `race { ${arm(this.nested(self))}, ${arm(this.nested(() => this.run(a[0]!)))} }`
      }
      case "ensuring": return block(`defer { ${this.nested(() => this.run(a[0]!))} }`, self())
      case "exit": return errors.length === 0 ? `.Ok(${self()})` : errors.length > 1 ? this.no(at, "exit with several error types") : attempt(`.Ok(${self()})`, [this.whole(errors[0]!, at, (e) => `.Err(${e})`)])
      case "option": return errors.length === 0 ? `.Some(${self()})` : attempt(`.Some(${self()})`, ["_ => .None"])
      case "orElseSucceed": return errors.length === 0 ? self() : attempt(self(), [`_ => ${this.inline(a[0]!, [], own)}`])
      case "catchTag": {
        const tag = strip(a[0]!)
        if (!ts.isStringLiteral(tag)) return this.no(at, "catchTag with a computed tag")
        const s = self(), arm = this.arm(err(tag.text), a[1], at, (e) => this.run(e)), last = "    _ => ?,\n}"
        // neighbouring catchTags share one catch when the earlier handler cannot fail itself
        const r = this.mergeable.has(s) ? `${s.slice(0, -last.length)}${pad(arm)},\n${errors.length > 1 ? last : "}"}` : attempt(s, [arm], errors.length > 1 ? "_ => ?" : "")
        if (errors.length > 1 && !/[?]|\bfail /.test(arm)) this.mergeable.add(r)
        return r
      }
      case "catchTags": {
        const o = strip(a[0]!)
        if (!ts.isObjectLiteralExpression(o)) return this.no(at, "catchTags with computed handlers")
        const arms = o.properties.map((p) => ts.isPropertyAssignment(p) ? this.arm(err(p.name.getText()), p.initializer, at, (e) => this.run(e)) : this.no(p, "handler"))
        return attempt(self(), arms, arms.length < errors.length ? "_ => ?" : "")
      }
      case "catch": {
        if (errors.length === 0) return self()
        const g = strip(a[0]!)
        if (ts.isArrowFunction(g) && g.parameters.length === 0) return attempt(self(), [`_ => ${this.inline(g, [], (e) => this.run(e))}`])
        return errors.length > 1 ? this.no(at, "Effect.catch over several error types") : attempt(self(), [this.arm(errors[0]!, g, at, (e) => this.run(e))])
      }
      case "match": {
        const ok = this.option_(a[0], "onSuccess"), bad = this.option_(a[0], "onFailure")
        if (!ok || !bad || errors.length !== 1) return this.no(at, `Effect.${f} here`)
        return attempt(bind(ok, own), [this.arm(errors[0]!, bad, at, own)])
      }
      case "retry": case "repeat": {
        const n = this.times(a[0]!, f === "retry")
        if (f === "repeat") return this.nested(() => { const i = this.fresh("i"), v = this.fresh("last"); return block(`${unit ? "" : `let ${v} = `}${self()}`, `for ${i} in 0..${n} { ${unit ? "" : `${v} = `}${self()} }`, unit ? "" : v) })
        if (errors.length === 0) return self()
        return this.nested(() => { const l = this.fresh("left"); return `loop (${l}: i64 = ${n}) {\n${pad(attempt(`break ${self()}`, [`${this.errorNames(E, at).map((n) => `${n} { .. }`).join(" | ")} if ${l} > 0 => { continue(${l} - 1) }`], "_ => ?"))}\n}` })
      }
      case "delay": { this.use("std.tasks.Tasks"); return block(`std.tasks.sleep(std.time.millis(${this.millis(a[0]!)})) ?? ()`, self()) }
      case "provide": {
        const ls = this.layers(a[0]!)
        for (const l of ls) this.cur.calls.add(l)
        return `provide { ${ls.join(", ")} } ${this.braced(self())}`
      }
    }
    return this.no(at, `Effect.${f}`)
  }
  private braced(s: string): string { return s.startsWith("{") ? s : `{ ${s} }` }
  private applied(at: ts.Expression): ts.Type {
    const r = this.steps.get(at)?.after ?? this.t(at).getCallSignatures()[0]?.getReturnType()
    return r && this.kind(r) === "Effect" ? typeArgs(this.checker, r)[0]! : this.no(at, "effect type")
  }
  private whole(err: ts.Type, at: ts.Node, f: (e: string) => string): string {
    const n = this.errorNames(err, at)[0]!
    const fs = n === "Failure" || n === "FailureCode" ? ["error"] : this.fields(err).map((p) => snake(p.name))
    const s = fs.length ? `${n} { ${fs.join(", ")} }` : `${n} {}`
    return `${fs.length ? s : `${n} { .. }`} => ${f(s)}`
  }
  /** Repeating with a schedule gives the schedule's output instead of the effect's, so only retry takes one. */
  private times(e: ts.Expression, schedule: boolean): string {
    const x = strip(e)
    if (schedule && this.libCall(x, "Schedule.recurs")) return this.num((x as ts.CallExpression).arguments[0]!, false)
    if (!ts.isObjectLiteralExpression(x) || x.properties.length !== 1) return this.no(x, "schedule")
    return this.num(this.option_(x, "times") ?? this.no(x, "schedule"), false)
  }

  // ---------------------------------------------------------------- services and layers

  service(d: ts.ClassDeclaration): string {
    const name = d.name!.text
    if (this.types.has(name)) return name
    const h = d.heritageClauses?.[0]?.types[0]?.expression
    let args: ts.NodeArray<ts.TypeNode> | undefined
    for (let c: ts.Expression | undefined = h; c && ts.isCallExpression(c); c = c.expression) args ??= c.typeArguments
    const make = h && ts.isCallExpression(h) ? h.expression : undefined
    const tag = !!make && !!this.libCall(make, "Context.Service") && (h as ts.CallExpression).arguments.length === 1
    if (!tag || !args?.[1]) return this.no(d, `service ${name}`)
    const shape = this.checker.getTypeFromTypeNode(args[1])
    this.types.set(name, "")
    try {
      const ops = this.checker.getPropertiesOfType(shape).map((p) => {
        const s = this.checker.getTypeOfSymbol(p).getCallSignatures()[0]
        if (!s?.declaration) return this.no(d, `service member ${p.name}`)
        return `    fn ${snake(p.name)}${this.signature(s, s.declaration, this.symKey(p))}`
      })
      if (ops.length === 0) return this.no(d, "service without methods")
      this.types.set(name, `pub service ${name} {\n${ops.join("\n")}\n}`)
    } catch (e) { this.types.delete(name); throw e }
    return name
  }
  /** `(sku: str) -> i64 fails { .. }` */
  private signature(s: ts.Signature, at: ts.Node, key: string): string {
    const ps = s.getParameters().map((p, i) => `${snake(p.name)}: ${this.ty(this.checker.getTypeOfSymbol(p), `${key}.p${i}`, at)}`)
    const r = this.result(s.getReturnType(), `${key}.r`, at)
    return `(${ps.join(", ")})${r.ret === "()" ? "" : ` -> ${r.ret}`}${r.row.fails.length ? ` fails { ${r.row.fails.join(", ")} }` : ""}`
  }
  private result(t: ts.Type, key: string, at: ts.Node) {
    if (this.kind(t) !== "Effect") return { ret: this.ty(t, key, at), row: { fails: [], needs: [] } }
    const [A, E, R] = this.effectArgs(t) as [ts.Type, ts.Type, ts.Type]
    if (A.flags & ts.TypeFlags.Never) return this.no(at, "function whose effect never succeeds")
    const rs = R.flags & ts.TypeFlags.Never ? [] : R.isUnion() ? R.types : [R]
    const needs = rs.map((r) => {
      const d = r.symbol?.valueDeclaration ?? r.symbol?.declarations?.[0]
      return d && ts.isClassDeclaration(d) && this.inFiles(d) ? this.service(d) : this.no(at, `requirement ${r.symbol?.name}`)
    })
    return { ret: this.ty(A, `${key}.0`, at), row: { fails: this.errorNames(E, at), needs: needs.sort() } }
  }
  private layers(e: ts.Expression): string[] {
    const x = strip(e), l = ts.isCallExpression(x) ? this.lib(x.expression) : undefined
    if (l === "Layer.merge" || l === "Layer.mergeAll") return (x as ts.CallExpression).arguments.flatMap((a) => this.layers(a))
    const d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
    if (d && ts.isVariableDeclaration(d) && this.inFiles(d) && d.initializer) {
      const i = strip(d.initializer)
      return this.layerParts(i) ? [this.need(d)] : this.layers(i)
    }
    return this.no(e, "computed layer")
  }

  // ---------------------------------------------------------------- functions

  /** Emits the function, constant or layer behind a declaration once and returns its Blood name. */
  override need(at: ts.Node): string {
    let d = at
    if (ts.isArrowFunction(d) || ts.isFunctionExpression(d)) { let p: ts.Node = d.parent; while (ts.isParenthesizedExpression(p) || (ts.isCallExpression(p) && this.effectFn(p) === d)) p = p.parent; d = p }
    const old = this.fns.get(d)
    if (old instanceof Unsupported) throw old
    if (old) { this.cur?.calls.add(old.name); return old.name }
    const init = ts.isVariableDeclaration(d) && d.initializer ? strip(d.initializer) : undefined
    if (!ts.isFunctionDeclaration(d) && !init) return this.no(at, "function value")
    const id = (d as ts.VariableDeclaration).name as ts.Identifier
    const layer = init && this.layerParts(init)
    const used = new Set([...this.fns.values()].map((f) => f instanceof Unsupported ? "" : f.name))
    let name = layer ? id.text : snake(id.text)
    while (used.has(name) || name === "main") name += "_"
    this.cur?.calls.add(name)
    const f: Fn = { name, head: `fn ${name}(`, ret: "()", row: { fails: [], needs: [] }, body: "", extras: new Set(), calls: new Set() }
    this.fns.set(d, f)
    this.enter(f, () => { if (layer) this.layer(f, init!, layer); else this.fn(f, ts.isFunctionDeclaration(d) ? d : this.effectFn(init) ?? init!, this.effectFn(init) && init) }, d)
    return name
  }
  /** Is `n` part of a top-level function, which is converted on its own? */
  private inFunction(n: ts.Node): boolean {
    let p = n
    while (!ts.isSourceFile(p.parent)) p = p.parent
    if (ts.isFunctionDeclaration(p)) return true
    const d = ts.isVariableStatement(p) ? p.declarationList.declarations.find((x) => n.pos >= x.pos && n.end <= x.end)?.initializer : undefined
    return !!d && (ts.isArrowFunction(d) || ts.isFunctionExpression(d) || !!this.effectFn(d))
  }
  protected enter(f: Fn, go: () => void, key: ts.Node): void {
    const unsafe = [...this.unsafe].find(([n]) => n.getSourceFile() === key.getSourceFile() && n.pos >= key.pos && n.end <= key.end && (!ts.isSourceFile(key) || !this.inFunction(n)))
    if (unsafe) { const e = this.refusal(...unsafe); this.fns.set(key, e); throw e }
    const saved = [this.cur, this.bound, this.aliases, this.locals, this.top, this.effects, this.piped] as const
    this.cur = f; this.bound = new Map(); this.aliases = new Map(); this.locals = new Set(); this.top = true; this.effects = new Map(); this.piped = undefined
    try { go() } catch (e) { if (e instanceof Unsupported) this.fns.set(key, e); throw e } finally { [this.cur, this.bound, this.aliases, this.locals, this.top, this.effects, this.piped] = saved as any }
  }
  private fn(f: Fn, n: ts.Expression | ts.FunctionDeclaration, wrapped?: ts.Expression): void {
    if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n) && !ts.isFunctionDeclaration(n)) {
      const r = this.result(this.t(n), this.slot(n) ?? "?", n)
      Object.assign(f, { ret: r.ret, row: r.row, head: `fn ${f.name}()` })
      f.body = pad(this.isEffect(n) ? this.effectBody(n) : this.own(n))
      return
    }
    if (n.typeParameters) return this.no(n, "generic function")
    if ((n.asteriskToken && !wrapped) || n.modifiers?.some((m) => m.kind === S.AsyncKeyword)) return this.no(n, "async or generator function")
    // with `Effect.fn` the effect type is on the wrapped function, not on the generator
    const w = wrapped ? { t: this.t(wrapped).getCallSignatures()[0]!.getReturnType(), key: `${this.nums.id(n)}.fx` } : { t: this.checker.getSignatureFromDeclaration(n)!.getReturnType(), key: this.ret(n) }
    const r = this.result(w.t, w.key, n)
    const ps = n.parameters.map((p) => {
      if (!ts.isIdentifier(p.name) || p.dotDotDotToken || p.initializer) return this.no(p, "parameter form")
      const v = this.fresh(p.name.text), t = this.t(p)
      if (this.kind(t) === "Effect") {
        const q = this.result(t, this.slot(p.name)!, p)
        if (q.row.needs.length) return this.no(p, "effect parameter with requirements")
        this.bound.set(p.name.text, `effect:${v}`)
        if (q.row.fails.length > 1) return this.no(p, "effect parameter with several error types")
        return `${v}: () -> ${q.row.fails.length ? `Result<${q.ret}, ${q.row.fails[0]}>` : q.ret}`
      }
      return `${this.mode(p)} ${v}: ${this.ty(t, this.slot(p.name), p)}`.trim()
    })
    Object.assign(f, { ret: r.ret, row: r.row, head: `fn ${f.name}(${ps.join(", ")})` })
    if (wrapped) f.body = pad(this.stmts((n.body as ts.Block).statements, (e) => this.own(e, { t: this.effectArgs(w.t)[0]!, key: `${w.key}.0` })))
    else if (n.body && !ts.isBlock(n.body)) f.body = pad(this.isEffect(n.body) ? this.effectBody(n.body) : this.own(n.body, w))
    else f.body = pad(this.stmts((n.body as ts.Block).statements, (e) => this.kind(w.t) === "Effect" ? this.run(e) : this.own(e, w)))
  }
  /** The outermost `Effect.gen` shares the Blood function, so `return` can leave it early. */
  protected effectBody(e: ts.Expression): string {
    const g = this.isGen(e)
    return g ? this.stmts(g.body.statements, (r) => this.own(r, this.value(e))) : this.run(e)
  }
  private layer(f: Fn, x: ts.Expression, parts: { tag: ts.Expression; impl: ts.Expression }): void {
    f.kind = "layer"
    const tag = strip(parts.tag), impl = strip(parts.impl)
    const d = this.sym(tag)?.valueDeclaration
    if (!d || !ts.isClassDeclaration(d) || !ts.isObjectLiteralExpression(impl)) return this.no(x, "layer form")
    f.head = `pub layer ${f.name}: ${this.service(d)}`
    f.body = impl.properties.map((p) => {
      const m = ts.isPropertyAssignment(p) ? strip(p.initializer) : undefined
      if (!m || !ts.isArrowFunction(m)) return this.no(p, "layer member")
      const s = this.checker.getSignatureFromDeclaration(m)!, prop = this.propTarget(impl, p.name!.getText())!
      const decl = this.checker.getTypeOfSymbol(prop).getCallSignatures()[0]!
      return this.scoped(() => {
        this.locals = new Set(s.getParameters().map((q) => snake(q.name)))
        // the declared row counts; parameter names are the implementation's
        const names = decl.getParameters().map((q, i) => `${s.getParameters()[i] ? snake(s.getParameters()[i]!.name) : `_${snake(q.name)}`}: ${this.ty(this.checker.getTypeOfSymbol(q), `${this.symKey(prop)}.p${i}`, m)}`)
        const sig = this.signature(decl, m, this.symKey(prop)).replace(/^\(.*?\)(?= ->| fails|$)/, `(${names.join(", ")})`)
        const isEff = this.kind(decl.getReturnType()) === "Effect"
        const body = ts.isBlock(m.body) ? this.stmts(m.body.statements, (e) => isEff ? this.run(e) : this.own(e)) : isEff ? this.effectBody(m.body) : this.own(m.body)
        return pad(`fn ${snake(p.name!.getText())}${sig} {\n${pad(body)}\n}`)
      })
    }).join("\n")
  }

  // ---------------------------------------------------------------- statements

  override stmts(list: ReadonlyArray<ts.Statement>, end: (e: ts.Expression) => string): string {
    const out: string[] = []
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!, last = i === list.length - 1
      if (ts.isReturnStatement(s)) { out.push(this.ret_(s, end, true)); return out.join("\n") }
      if (ts.isIfStatement(s) && this.leaves(s.thenStatement)) {
        const rest = list.slice(i + 1)
        const opt = this.optionTest(s.expression)
        if (opt && !opt.some && this.top && !s.elseStatement) {
          const body = this.scoped(() => this.stmt(s.thenStatement, end))
          const on = this.subject(opt.of), v = this.bindSome(opt.of)
          out.push(`let .Some(${v}) = ${on}${this.isCopy(this.t(opt.of)) ? "" : ".clone()"} else {\n${pad(body)}\n}`)
          continue
        }
        if (!this.top) {
          // no early return out of a nested block: the rest becomes the else branch
          const els = s.elseStatement ? [s.elseStatement, ...rest] : rest
          out.push(this.branch(s.expression, () => this.stmts(this.flat(s.thenStatement), end), () => els.length ? this.stmts(els.flatMap((x) => this.flat(x)), end) : "()"))
          return out.join("\n")
        }
      }
      if (last && ts.isSwitchStatement(s)) { out.push(this.switch_(s, end, true)); return out.join("\n") }
      if (last && ts.isIfStatement(s) && s.elseStatement && this.leaves(s.thenStatement) && this.leaves(s.elseStatement)) { out.push(this.branch(s.expression, () => this.stmts(this.flat(s.thenStatement), end), () => this.stmts(this.flat(s.elseStatement!), end))); return out.join("\n") }
      const t = this.stmt(s, end)
      if (t) out.push(t)
    }
    return out.join("\n")
  }
  private flat(s: ts.Statement): ReadonlyArray<ts.Statement> { return ts.isBlock(s) ? s.statements : [s] }
  private leaves(s: ts.Statement): boolean {
    const l = this.flat(s).at(-1)
    return !!l && (ts.isReturnStatement(l) || (ts.isIfStatement(l) && !!l.elseStatement && this.leaves(l.thenStatement) && this.leaves(l.elseStatement)))
  }
  private ret_(s: ts.ReturnStatement, end: (e: ts.Expression) => string, tail: boolean): string {
    if (!s.expression) return tail ? "()" : "return"
    const x = strip(s.expression)
    // `return yield* Effect.fail(..)`
    const code = ts.isYieldExpression(x) && x.expression && (this.parts(x.expression)[0]?.flags ?? 0) & ts.TypeFlags.Never ? this.run(x.expression) : end(s.expression)
    return tail || code.startsWith("fail ") ? code : this.top ? `return ${code}` : this.no(s, "return from a nested block")
  }
  private branch(c: ts.Expression, yes: () => string, no: () => string): string {
    const opt = this.optionTest(c)
    if (opt) {
      const on = this.subject(opt.of)
      const [v, some] = this.scoped(() => { const v = this.bindSome(opt.of); return [v, opt.some ? yes() : no()] })
      const none = this.scoped(opt.some ? no : yes)
      return `if ${on} is .Some(${some.includes(v) ? v : "_"}) {\n${pad(some)}\n} else {\n${pad(none)}\n}`
    }
    return `if ${this.bool(c)} {\n${pad(this.scoped(yes))}\n} else {\n${pad(this.scoped(no))}\n}`
  }
  private stmt(s: ts.Statement, end: (e: ts.Expression) => string): string {
    if (ts.isBlock(s)) return this.scoped(() => this.stmts2(s.statements, end))
    if (ts.isVariableStatement(s)) return s.declarationList.declarations.map((d) => this.declare(d)).filter(Boolean).join("\n")
    if (ts.isExpressionStatement(s)) return this.effectful(s.expression)
    if (ts.isReturnStatement(s)) return this.ret_(s, end, false)
    if (ts.isBreakStatement(s) && !s.label) return "break"
    if (ts.isContinueStatement(s) && !s.label) return "continue"
    if (ts.isEmptyStatement(s)) return ""
    if (ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) return ""
    if (ts.isIfStatement(s)) {
      const yes = () => this.stmt(this.asBlock(s.thenStatement), end)
      if (s.elseStatement) return this.branch(s.expression, yes, () => this.stmt(this.asBlock(s.elseStatement!), end))
      const opt = this.optionTest(s.expression)
      if (opt?.some) { const on = this.subject(opt.of); return this.scoped(() => { const v = this.bindSome(opt.of), b = yes(); return `if ${on} is .Some(${b.includes(v) ? v : "_"}) {\n${pad(b)}\n}` }) }
      return `if ${this.bool(s.expression)} {\n${pad(this.scoped(yes))}\n}`
    }
    if (ts.isForOfStatement(s) && ts.isVariableDeclarationList(s.initializer) && !s.awaitModifier) {
      const v = s.initializer.declarations[0]!.name
      if (!ts.isIdentifier(v) || this.kind(this.t(s.expression)) !== "Array") return this.no(s, "for-of form")
      const { xs, given } = this.list(s.expression, true)
      return this.scoped(() => { const n = this.fresh(v.text); this.bound.set(v.text, n); return `${given}for ${n} in ${xs} {\n${pad(this.stmt(this.asBlock(s.statement), end))}\n}` })
    }
    if (ts.isWhileStatement(s)) return `while ${this.bool(s.expression)} {\n${pad(this.stmt(this.asBlock(s.statement), end))}\n}`
    if (ts.isForStatement(s)) return this.count(s, end)
    if (ts.isSwitchStatement(s)) return this.switch_(s, end, false)
    return this.no(s, `statement ${S[s.kind]}`)
  }
  private asBlock(s: ts.Statement): ts.Statement { return s }
  private stmts2(list: ReadonlyArray<ts.Statement>, end: (e: ts.Expression) => string): string {
    return list.map((s) => this.stmt(s, end)).filter(Boolean).join("\n")
  }
  private count(s: ts.ForStatement, end: (e: ts.Expression) => string): string {
    const i = s.initializer, c = s.condition, u = s.incrementor
    if (!i || !ts.isVariableDeclarationList(i) || i.declarations.length !== 1 || !c || !u) return this.no(s, "for loop form")
    const d = i.declarations[0]!, v = d.name as ts.Identifier
    const up = (ts.isPostfixUnaryExpression(u) || ts.isPrefixUnaryExpression(u)) && u.operator === S.PlusPlusToken && u.operand.getText() === v.text
    const lt = ts.isBinaryExpression(c) && c.left.getText() === v.text && (c.operatorToken.kind === S.LessThanToken || c.operatorToken.kind === S.LessThanEqualsToken) ? c : undefined
    let written = false
    const see = (n: ts.Node): void => { if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && [S.PlusPlusToken, S.MinusMinusToken].includes(n.operator) && n.operand.getText() === v.text) written = true; if (ts.isBinaryExpression(n) && n.operatorToken.kind >= S.FirstAssignment && n.operatorToken.kind <= S.LastAssignment && n.left.getText() === v.text) written = true; ts.forEachChild(n, see) }
    see(s.statement)
    if (!up || !lt || written || this.isFloat(v)) return this.no(s, "for loop form")
    // the bound is read once, so it must not change inside the loop
    const bound = strip(lt.right)
    if (!ts.isNumericLiteral(bound) && !this.constant(bound)) return this.no(s, "for loop with a changing bound")
    const from = this.num(d.initializer!, false), to = this.num(bound, false)
    return this.scoped(() => { const n = this.fresh(v.text); this.bound.set(v.text, n); const f = /^\d+$/.test(from) && /^\d+$/.test(to) ? `${from}i64` : from; return `for ${n} in ${f}..${lt.operatorToken.kind === S.LessThanEqualsToken ? "=" : ""}${this.group(to)} {\n${pad(this.stmt(s.statement, end))}\n}` })
  }
  private constant(e: ts.Expression): boolean {
    if (ts.isIdentifier(e)) { const d = this.sym(e)?.valueDeclaration; return !!d && (ts.isParameter(d) || (ts.isVariableDeclaration(d) && !!(d.parent.flags & ts.NodeFlags.Const))) }
    if (ts.isPropertyAccessExpression(e)) return e.name.text === "length" && (this.checker.typeToString(this.t(e.expression)).startsWith("readonly") || !!(this.t(e.expression).flags & ts.TypeFlags.StringLike)) && this.constant(e.expression)
    return false
  }
  private switch_(s: ts.SwitchStatement, end: (e: ts.Expression) => string, tail: boolean): string {
    const x = strip(s.expression)
    const cases = s.caseBlock.clauses
    const body = (c: ts.CaseOrDefaultClause): string => {
      const l = c.statements.length === 1 && ts.isBlock(c.statements[0]!) ? c.statements[0].statements : c.statements
      if (tail && l.length && this.leaves(l.at(-1)!)) return this.stmts(l, end)
      if (tail || !l.length || !(ts.isBreakStatement(l.at(-1)!) || this.leaves(l.at(-1)!))) return this.no(c, "switch fallthrough")
      return this.stmts2(ts.isBreakStatement(l.at(-1)!) ? l.slice(0, -1) : l, end)
    }
    if (ts.isPropertyAccessExpression(x) && x.name.text === "_tag" && ts.isIdentifier(x.expression)) {
      const v = x.expression, t = this.t(v) as ts.UnionType
      const arms = cases.map((c) => this.scoped(() => {
        if (ts.isDefaultClause(c)) return `_ => {\n${pad(body(c))}\n}`
        const m = t.types.find((q) => this.tag(q) === (strip(c.expression) as ts.StringLiteral).text) ?? this.no(c, "case")
        const fs = this.fields(m).filter((f) => c.getText().includes(`${v.text}.${f.name}`))
        const names = fs.map((f) => { const n = this.fresh(f.name); this.bound.set(`${v.text}.${f.name}`, n); return n === snake(f.name) ? n : `${snake(f.name)}: ${n}` })
        const all = this.fields(m).length
        return `.${this.tag(m)}${all === 0 ? "" : ` { ${[...names, ...(fs.length < all ? [".."] : [])].join(", ")} }`} => {\n${pad(body(c))}\n}`
      }))
      return `match ${this.val(v)} {\n${pad(arms.join("\n"))}\n}`
    }
    if (!(this.t(x).flags & ts.TypeFlags.StringLike) && !this.isNum(x) && !this.t(x).isUnion()) return this.no(s, "switch")
    const eq = (c: ts.CaseClause) => this.equal(x, c.expression, true, c)
    const def = cases.find(ts.isDefaultClause)
    const arms = cases.filter(ts.isCaseClause).map((c) => `if ${eq(c)} {\n${pad(this.scoped(() => body(c)))}\n}`)
    if (tail && !def) return this.no(s, "switch without a default")
    return arms.join(" else ") + (def ? ` else {\n${pad(this.scoped(() => body(def)))}\n}` : "")
  }
  private declare(d: ts.VariableDeclaration): string {
    const i = d.initializer && strip(d.initializer)
    if (!ts.isIdentifier(d.name)) return this.no(d, "destructuring")
    const s = this.sym(d.name)!
    if (i && ts.isYieldExpression(i) && i.expression) {
      const tag = strip(i.expression), c = ts.isIdentifier(tag) ? this.sym(tag)?.valueDeclaration : undefined
      if (c && ts.isClassDeclaration(c)) { this.aliases.set(s, this.service(c)); return "" }
      if (this.libCall(tag, "Ref.make")) {
        const a = (tag as ts.CallExpression).arguments[0]!, w = { t: typeArgs(this.checker, this.t(d.name))[0]!, key: this.sub(this.slot(d.name), 0) }
        const v = this.own(a, w), n = this.fresh(d.name.text)
        return `let ${n}: ${this.ty(w.t, w.key, d)} = ${v}`
      }
    }
    if (i && this.isEffect(i)) {
      if (!(d.parent.flags & ts.NodeFlags.Const)) return this.no(d, "effect in a variable")
      this.effects.set(s, i)
      return ""
    }
    if (i && (ts.isArrowFunction(i) || ts.isFunctionExpression(i) || this.effectFn(i))) return "" // emitted when called, if it captures nothing
    const key = this.slot(d.name)
    const w = { t: d.type ? this.checker.getTypeFromTypeNode(d.type) : this.checker.getTypeOfSymbolAtLocation(s, d), key }
    if (!i) return this.optional(w.t) ? `let ${this.fresh(d.name.text)}: ${this.ty(w.t, key, d)} = .None` : this.no(d, "uninitialised variable")
    const v = this.own(i, w)
    const typed = /^-?[\d.]+$|^\.|^\[|^if |^match |^\{|^try /.test(v) || (this.isNum(i) && !/[a-z_]\(/.test(v))
    const n = this.fresh(d.name.text)
    return `let ${n}${typed ? `: ${this.ty(w.t, key, d)}` : ""} = ${v}`
  }
  private effectful(e: ts.Expression): string {
    const x = strip(e)
    if (ts.isBinaryExpression(x) && x.operatorToken.kind >= S.FirstAssignment && x.operatorToken.kind <= S.LastAssignment) {
      const op = x.operatorToken.kind, p = this.place(x.left), w = { t: this.checker.getTypeAtLocation(x.left), key: this.slot(x.left) }
      const s = ts.isIdentifier(x.left) ? this.sym(x.left) : undefined
      if (s) w.t = this.checker.getTypeOfSymbol(s)
      if (op === S.EqualsToken) return `${p} = ${this.own(x.right, w)}`
      if (this.isNum(x.left) && this.isNum(x.right)) return `${p} ${x.operatorToken.getText()} ${this.num(x.right, op === S.SlashEqualsToken || this.isFloat(x.left))}`
      if (op === S.PlusEqualsToken && w.t.flags & ts.TypeFlags.StringLike) return `${p}.push(${this.t(x.right).flags & ts.TypeFlags.StringLike ? this.val(x.right) : this.text(x.right)})`
      return this.no(x, "assignment")
    }
    if ((ts.isPostfixUnaryExpression(x) || ts.isPrefixUnaryExpression(x)) && [S.PlusPlusToken, S.MinusMinusToken].includes(x.operator)) return `${this.place(x.operand)} ${x.operator === S.PlusPlusToken ? "+=" : "-="} ${this.isFloat(x.operand) ? "1.0" : "1"}`
    if (ts.isYieldExpression(x) && x.expression) {
      const v = this.run(x.expression), t = this.parts(x.expression)[0]
      return !t || t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never) || /^for /.test(v) ? this.open.get(v) ?? v : `let _ = ${v}`
    }
    if (ts.isCallExpression(x)) {
      const a = this.assertion(x)
      if (a) return a
      const v = this.val(x)
      const m = ts.isPropertyAccessExpression(x.expression) ? x.expression.name.text : ""
      return m === "push" || m === "forEach" || this.t(x).flags & ts.TypeFlags.Void ? v : `let _ = ${v}`
    }
    return this.no(e, `statement ${S[x.kind]}`)
  }
  protected assertion(_: ts.CallExpression): string | undefined { return undefined }

  // ---------------------------------------------------------------- program

  main(f: ts.SourceFile): void {
    const fn: Fn = { name: "main", head: "pub fn main()", ret: "()", row: { fails: [], needs: [] }, body: "", extras: new Set(), calls: new Set() }
    const lines: string[] = []
    this.enter(fn, () => {
      for (const s of f.statements) {
        if (!ts.isExpressionStatement(s)) continue
        const x = strip(s.expression), l = this.libCall(x)
        if (!l || !["Effect.runPromise", "Effect.runSync", "Effect.runFork"].includes(l)) return this.no(s, "top-level statement")
        const a = (x as ts.CallExpression).arguments[0]!
        lines.push(this.nested(() => this.run(a)))
        fn.row = { needs: [], fails: [...new Set([...fn.row.fails, ...this.errs(a)])] }
      }
      fn.body = pad(lines.join("\n"))
    }, f)
    this.fns.set(f, fn)
    this.tasksAtRoot(fn, "std.tasks.PoolTasks")
  }
  /** A root that ends up forking brings its own thread pool. */
  protected tasksAtRoot(f: Fn, layer: string): void {
    const by = new Map([...this.fns.values()].filter((x): x is Fn => !(x instanceof Unsupported)).map((x) => [x.name, x]))
    const seen = new Set<string>()
    const uses = (x: Fn | undefined): boolean => !!x && !seen.has(x.name) && (seen.add(x.name), x.extras.has("std.tasks.Tasks") || [...x.calls].some((c) => uses(by.get(c))))
    if (uses(f)) { f.body = `    provide { ${layer} } {\n${pad(f.body)}\n    }`; f.extras.delete("std.tasks.Tasks"); f.provides = true }
  }
}
