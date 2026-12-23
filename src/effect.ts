// Reads what an Effect program means: running an effect is a direct call, its requirements are services.
import ts from "typescript"
import { isLambda, type Lambda, type Ready } from "./code.ts"
import type { Expr, Function, Handler, Layer, Operation, Param, Program, Refusal, Service, Type } from "./model.ts"
import { elsewhere } from "./program.ts"
import { Decoding } from "./schema.ts"
import { Unsupported } from "./types.ts"

const S = ts.SyntaxKind, F = ts.TypeFlags
/** Combinators that take an effect, with the arguments understood besides it. More would be options, which are refused. */
const ARITY: Record<string, number> = {
  map: 1, flatMap: 1, andThen: 1, tap: 1, as: 1, asVoid: 0, catchTag: 2, catchTags: 1, catch: 1, orElseSucceed: 1, exit: 0, option: 0,
  ensuring: 1, retry: 1, repeat: 1, provide: 1, delay: 1, match: 1, zip: 1, race: 1, raceFirst: 1
}
const isReady = (a: ts.Expression | Ready): a is Ready => "make" in a
/** `.trim` or `library.slice(str, i64, i64) -> str`: methods, functions beside an entry, and what can't reach the system. */
const NATIVE = /^(\.[a-z_0-9]+|library\.[a-z_0-9]+|std\.(?!sys|os|net|ffi|mem|tasks)[a-z_0-9]+(?:\.[A-Za-z_0-9]+)+)(?:\((.*)\) -> (.+))?$/
/** A type as Blood writes it. */
const spelled = (s: string): Type | undefined => {
  const plain = ({ str: "Text", bool: "Bool", i64: { Number: { slot: 0 } }, f64: { Number: { slot: 1 } } } as const)[s], m = /^(Option|Vec)<(.+)>$/.exec(s), of = m && spelled(m[2]!)
  // numbers inside a list have no kind of their own
  return plain ?? (of && !JSON.stringify(of).includes("Number") ? m[1] === "Vec" ? { List: { of } } : { Option: { of } } : undefined)
}
/** `effect/Effect/mapError` for `Effect.mapError`, nothing for other packages. */
const keyOf = (l: string): string | undefined => l.startsWith("js.") ? l.replaceAll(".", "/") : /^[A-Z]\w*\.\w+$/.test(l) ? `effect/${l.replace(".", "/")}` : undefined

/** A name for a value of this type, if it has a name. */
const lower = (s: string | undefined): string | undefined => s && /^[A-Z]\w*$/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : undefined

/** A call of another function, with these arguments behind the first ones. */
interface Partial_ { readonly key: string; readonly more: ReadonlyArray<ts.Expression> }
const isPartial = (x: object): x is Partial_ => "more" in x

export class Reader extends Decoding {
  private functions = new Map<ts.Node, Function | Unsupported | string>()
  private layers = new Map<ts.Node, Layer | string>()
  private services = new Map<string, Service>()
  private names = new Set<string>(["main"])
  /** `const x = Effect..` is written out where it runs. */
  private effects = new Map<ts.Symbol, ts.Expression | Ready>()
  /** Generic functions and those of the library, once for every use. */
  private copies: Array<{ readonly d: ts.Node; readonly f: Function }> = []
  private copied = new Map<string, string>()
  private reading: Array<{ readonly text: string; readonly name: string }> = []
  private depth = 0
  /** Functions that are called although their code can't be converted, with the reason. */
  readonly left = new Map<string, Refusal>()
  private keeps = false
  /** Is this a file for others to use, not a program? */
  private offers = false
  /** The entries of the library the program needs. */
  readonly used = new Set<string>()
  /** The functions of Blood beside those entries. */
  readonly natives = new Set<string>()

  constructor(program: ts.Program, files: ReadonlyArray<ts.SourceFile>, private readonly entries: ReadonlyMap<string, ts.VariableDeclaration> = new Map()) { super(program, files); this.brought = new Set([...entries.values()].map((d) => d.getSourceFile())) }
  private readonly brought: ReadonlySet<ts.SourceFile>
  protected override shared(f: ts.SourceFile): boolean { return this.brought.has(f) && f !== this.files[0] || super.shared(f) }
  override nameOf(f: ts.SourceFile): string {
    const key = this.brought.has(f) && f !== this.files[0] && [...this.entries].find(([, d]) => d.getSourceFile() === f)?.[0]
    return key ? `${key} of the library` : super.nameOf(f)
  }
  /** `const stock = yield* Stock` */
  private aliases = new Map<ts.Symbol, string>()

  // ---------------------------------------------------------------- running effects

  private args3(t: ts.Type, at: ts.Node) { return this.kind(t) === "Effect" ? this.effectArgs(t, at) : this.no(at, "effect type") }
  private success(e: ts.Expression): ts.Type { return this.args3(this.t(e), e)[0] }
  private generator(e: ts.Expression): ts.FunctionExpression | undefined {
    const x = this.strip(e), f = this.libCall(x) === "Effect.gen" ? (x as ts.CallExpression).arguments[0] : undefined
    return f && ts.isFunctionExpression(f) && (x as ts.CallExpression).arguments.length === 1 ? f : undefined
  }

  protected override run(e: ts.Expression): Expr {
    const x = this.strip(e)
    if (ts.isConditionalExpression(x)) return this.choose(x, x.condition, () => this.run(x.whenTrue), () => this.run(x.whenFalse))
    if (ts.isNewExpression(x)) return this.fail(x, x)
    const l = this.lib(x)
    if (l === "Effect.void") return this.unit(x)
    if (l) return this.no(x, l)
    if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) && this.meant(x)) return this.runName(x)
    if (!ts.isCallExpression(x)) return this.no(x, "effect from an object")
    const own = this.apply(x, this.t(x), (e) => this.run(e))
    if (own) return own
    const g = this.generator(x)
    if (g) { const to = this.success(x); return this.nested(() => this.statements(g.body, g.body.statements, (r) => this.value(r, to))) }
    const cl = this.lib(x.expression)
    if (cl === "effect.pipe" || cl === "Function.pipe") return this.pipeline(x, x.arguments[0]!, x.arguments.slice(1), 1)
    if (cl) {
      const [mod, f] = cl.split(".") as [string, string], a = x.arguments, first = a[0]
      if (mod === "Effect" && f in ARITY && first && this.isEffect(first) && !(["zip", "race", "raceFirst"].includes(f) && a.length < 2)) return this.combine(f, { make: () => this.run(first), type: this.t(first) }, a.slice(1), this.success(x), x)
      return this.make(mod, f, [...a], x)
    }
    const ty = () => this.type(this.success(x), x)
    const d = this.callee(x)
    if (!d && ts.isPropertyAccessExpression(x.expression)) {
      const o = x.expression.expression, m = x.expression.name.text
      if (m === "pipe") return this.pipeline(x, o, x.arguments, 0)
      const s = ts.isIdentifier(o) ? this.sym(o) : undefined, service = s && this.aliases.get(s)
      if (service) return this.node(x, ty(), { Operation: { service, name: m, args: this.arguments(this.checker.getResolvedSignature(x)!, x.arguments, x) } })
      return this.no(x, `effect from .${m}()`)
    }
    if (d && this.isGeneric(d)) return this.generic(d, x)
    if (d && ts.isVariableDeclaration(d) && this.decoder(d.initializer)) return this.decode(x, this.need(d, x))
    if (d) { const args = this.arguments(this.checker.getResolvedSignature(x)!, x.arguments, x); return this.node(x, ty(), { Call: { name: this.need(d, x), args } }) }
    if (this.decoder(x.expression)) return this.decode(x, this.needDecoder(this.strip(x.expression) as ts.CallExpression))
    return this.no(x, "effect from a computed function")
  }
  /** `decode(text)` */
  private decode(x: ts.CallExpression, name: string): Expr {
    const [text, ...more] = x.arguments
    if (!text || more.length > 0) return this.no(x, "decoding with options")
    if (!this.isText(this.t(text))) return this.no(text, "decoding of a value that isn't text")
    return this.node(x, this.type(this.success(x), x), { Call: { name, args: [this.value(text, this.t(text))] } })
  }
  /** The function for a decoder that stands where it is used. */
  private needDecoder(n: ts.CallExpression): string {
    const old = this.decoders.get(n)
    if (old !== undefined) return old
    const base = `decode${this.typeName(this.type(this.effectArgs(this.t(n).getCallSignatures()[0]!.getReturnType(), n)[0], n))}`
    let name = base
    for (let i = 2; this.names.has(name); i++) name = `${base}${i}`
    this.names.add(name)
    this.copies.push({ d: n, f: this.fresh(() => this.decoding(n, { name, file: this.nameOf(n.getSourceFile()), line: this.line(n), generic: null, public: false })) })
    this.decoders.set(n, name)
    return name
  }
  private decoders = new Map<ts.Node, string>()
  private typeName(t: Type): string { return typeof t !== "object" ? t : "Named" in t ? t.Named.name : "List" in t ? `${this.typeName(t.List.of)}List` : Object.keys(t)[0]! }
  private runName(x: ts.Identifier | ts.PropertyAccessExpression): Expr {
    const s = this.meant(x), written = s && this.effects.get(s)
    if (written) return isReady(written) ? written.make() : this.run(written)
    const v = s && this.vars.get(s)
    if (v) { const e = v(); if (typeof e.ty === "object" && "Code" in e.ty && e.ty.Code.takes.length === 0) return this.node(x, this.renewed(e.ty.Code.value), { Run: { id: (e.kind as { Var: { id: number } }).Var.id, args: [] } }) }
    const d = s?.valueDeclaration
    if (d && ts.isVariableDeclaration(d) && this.inFiles(d) && ts.isSourceFile(d.parent.parent.parent)) return this.node(x, this.type(this.success(x), x), { Call: { name: this.need(d, x), args: [] } })
    return this.no(x, this.isEffect(x) ? `effect ${x.getText()}` : `yield* of ${this.show(this.t(x)).slice(0, 40)}`)
  }
  private fail(e: ts.Expression, at: ts.Node): Expr { return this.node(at, "Never", { Fail: { error: this.failure(e) } }) }
  /** Text and numbers get a record around them, Blood wants a name for every error. */
  private failure(e: ts.Expression): Expr {
    const x = this.strip(e), t = this.t(x), text = this.isText(t)
    if (!text && !this.isNumber(t)) return this.value(x, t)
    const name = this.errors(t, x)[0]!.name
    return this.node(x, { Named: { name } }, { Record: { name, fields: [{ name: "error", value: this.value(x, t) }], base: null } })
  }

  /** `a.pipe(f, g(x))` is g(f(a), x): both library styles end in `combine`. The types come from the resolved `pipe`. */
  private pipeline(x: ts.CallExpression, self: ts.Expression, fs: ReadonlyArray<ts.Expression>, skip: number): Expr {
    if (!this.isEffect(self)) return this.no(self, "pipe that starts with a plain value")
    const ps = this.checker.getResolvedSignature(x)?.getParameters() ?? []
    let at: Ready = { make: () => this.run(self), type: this.t(self) }
    fs.forEach((e, i) => {
      const f = this.strip(e), before = at, p = ps[i + skip]
      const l = ts.isCallExpression(f) ? this.lib(f.expression) : this.lib(f)
      if (!l) return this.no(f, "own function in a pipe")
      if (!l.startsWith("Effect.")) return this.no(f, l)
      const s = p && this.checker.getTypeOfSymbolAtLocation(p, x).getCallSignatures()[0], q = s?.getParameters()[0]
      const type = s?.getReturnType() ?? this.no(f, "pipe type"), from = i === 0 || !q ? before.type : this.checker.getTypeOfSymbolAtLocation(q, x)
      const known = this.args3(type, f)[0], name = l.slice(7), now = { make: before.make, type: from }, args = ts.isCallExpression(f) ? [...f.arguments] : []
      at = { make: () => name in ARITY ? this.combine(name, now, args, known, f) : this.entry(`effect/Effect/${name}`, [now, ...args], type, f), type }
    })
    return at.make()
  }

  private make(mod: string, f: string, a: ts.Expression[], x: ts.CallExpression): Expr {
    const first = a[0], to = () => this.success(x), ty = () => this.type(to(), x)
    if (mod === "Console" && f === "log") {
      if (a.length !== 1) return this.no(x, "Console.log with several values")
      return this.node(x, "Unit", { Print: { text: this.text(first!) } })
    }
    if (mod === "Ref") return this.ref(f, a, x)
    const other = () => { const key = keyOf(`${mod}.${f}`); return key ? this.entry(key, a, this.t(x), x) : this.no(x, `${mod}.${f}`) }
    if (mod !== "Effect") return other()
    if (!first && f !== "gen") return this.no(x, `Effect.${f} without arguments`)
    switch (f) {
      case "succeed": return this.value(first!, to())
      case "sync": return this.inline(first!, [], (e) => { const t = to(); return this.isUnit(t) ? this.effect(e) : this.value(e, t) })
      case "suspend": return this.inline(first!, [], (e) => this.run(e))
      case "fail": return this.fail(first!, x)
      case "failSync": return this.node(x, "Never", { Fail: { error: this.inline(first!, [], (e) => this.failure(e)) } })
      case "sleep": return this.sleep(first!, x)
      case "forEach": return this.forEach(a, x)
      case "all": {
        const xs = this.strip(first!), limit = this.together(a[1], ["concurrency"]), t = to()
        if (!ts.isArrayLiteralExpression(xs) || xs.elements.some(ts.isSpreadElement) || xs.elements.length < 2) return this.no(x, "Effect.all of a computed collection")
        if (limit && limit !== "unbounded" && !(ts.isNumericLiteral(limit) && Number(limit.text) >= xs.elements.length)) return this.no(x, "Effect.all with fewer at a time than it has effects")
        const parts = xs.elements.map((e) => this.nested(() => this.run(e)))
        if (limit) return this.node(x, ty(), { Together: { parts } })
        return this.node(x, ty(), this.isTuple(t) ? { Tuple: { items: parts } } : { List: { items: parts.map((value) => ({ spread: false, value })) } })
      }
    }
    return other()
  }
  private sleep(e: ts.Expression, at: ts.Node): Expr { return this.node(at, "Unit", { Sleep: { milliseconds: this.millis(e) } }) }
  private millis(e: ts.Expression): Expr {
    const x = this.strip(e), s = ts.isStringLiteral(x) ? /^([\d.]+) (milli|second|minute|hour)s?$/.exec(x.text) : null
    if (s) return this.number(x, Math.round(Number(s[1]) * { milli: 1, second: 1000, minute: 60000, hour: 3600000 }[s[2] as "milli"]))
    return this.isNumber(this.t(x)) ? this.num(x) : this.no(e, "duration")
  }

  /** A `Ref` is a variable of its own. */
  private ref(f: string, a: ts.Expression[], x: ts.CallExpression): Expr {
    const r = this.strip(a[0] ?? x), v = ts.isIdentifier(r) ? this.vars.get(this.sym(r)!) : undefined
    if (!v || !ts.isIdentifier(r)) return this.no(x, "Ref that is not a local")
    const of = this.args(this.t(r))[0]!, set = (value: Expr) => this.node(x, "Unit", { Set: { place: v(), op: null, value } })
    const next = () => this.inline(a[1]!, [v], (e) => this.value(e, of))
    switch (f) {
      case "get": return v()
      case "set": return set(this.value(a[1]!, of))
      case "update": return set(next())
      case "updateAndGet": return this.block(x, [set(next()), v()])
      case "getAndUpdate": { const old = this.param("old", v().ty); return this.block(x, [this.let(x, old, v()), set(next()), this.use(x, old)]) }
    }
    return this.no(x, `Ref.${f}`)
  }

  private option(o: ts.Expression | undefined, name: string, known: ReadonlyArray<string>): ts.Expression | undefined {
    const x = o && this.strip(o)
    if (!x) return undefined
    if (!ts.isObjectLiteralExpression(x)) return this.no(x, "computed options")
    for (const p of x.properties) if (!p.name || !known.includes(this.key(p.name)) || !ts.isPropertyAssignment(p)) return this.no(p, `option ${p.name?.getText() ?? "spread"}`)
    const p = x.properties.find((q) => this.key(q.name) === name)
    return p && ts.isPropertyAssignment(p) ? this.strip(p.initializer) : undefined
  }
  /** How many effects run at the same time, or nothing if it is one after the other. */
  private together(o: ts.Expression | undefined, known: ReadonlyArray<string>): ts.Expression | "unbounded" | undefined {
    const c = this.option(o, "concurrency", known)
    if (!c) return undefined
    if (ts.isStringLiteral(c)) return c.text === "unbounded" ? "unbounded" : this.no(c, "inherited concurrency")
    return ts.isNumericLiteral(c) && c.text === "1" ? undefined : c
  }
  private forEach(a: ts.Expression[], x: ts.CallExpression): Expr {
    const [xs, f, options] = a, known = ["concurrency", "discard"], d = this.option(options, "discard", known), discard = d?.kind === S.TrueKeyword
    if (!xs || !f || a.length > 3) return this.no(x, "Effect.forEach with these arguments")
    if (d && !discard && d.kind !== S.FalseKeyword) return this.no(d, "computed discard")
    const limit = this.together(options, known), t = this.t(xs), step = this.strip(f)
    if (this.kind(t) !== "Array") return this.no(x, "Effect.forEach over a non-array")
    if (isLambda(step) && step.parameters.length > 1) return this.no(x, "Effect.forEach with an index")
    const of = this.value(xs, t), bind = this.given(f, 0, "x", this.type(this.args(t)[0]!, x)), body = this.inline(f, [bind], (e) => this.run(e))
    const ty: Type = discard ? "Unit" : this.type(this.success(x), x)
    if (limit) return this.node(x, ty, { EachTogether: { of, bind, body, limit: limit === "unbounded" ? null : this.num(limit) } })
    return this.node(x, ty, discard ? { Each: { bind, of, body } } : { Map: { of, bind, body } })
  }

  private combine(f: string, self: Ready, a: ts.Expression[], to: ts.Type, at: ts.Expression): Expr {
    const arity = ARITY[f]!
    if (a.length > arity) return this.no(at, `Effect.${f} with options`)
    if (a.length < arity) return this.no(at, `Effect.${f} without arguments`)
    const [A, E] = this.args3(self.type, at), errors = this.errors(E, at), first = a[0]!, ty = () => this.type(to, at)
    const unit = this.isUnit(A) || (A.flags & F.Never) !== 0, value = (e: ts.Expression) => this.value(e, to)
    const attempt = (body: Expr, handlers: ReadonlyArray<Handler>, cover?: Expr) => this.node(at, ty(), { Attempt: { body, handlers, rest: cover ? { Cover: { value: cover } } : "Pass" } })
    /** `let v = self` and what follows from it. */
    const then = (g: ts.Expression, body: (e: ts.Expression) => Expr): Expr => this.nested(() => {
      const x = this.strip(g)
      if (unit || (isLambda(x) && x.parameters.length === 0)) {
        if (isLambda(x) && x.parameters.length > 0) return this.no(x, "parameter without a value")
        return this.block(at, [self.make(), this.inline(g, [], body)])
      }
      const v = this.given(g, 0, "value", this.type(A, at)), now = self.make()
      return this.block(at, [this.let(at, v, now), this.inline(g, [v], body)])
    })
    switch (f) {
      case "map": return then(first, value)
      case "flatMap": return then(first, (e) => this.run(e))
      case "andThen": {
        const g = this.strip(first)
        if (this.isEffect(g)) return this.block(at, [self.make(), this.nested(() => this.run(g))])
        if (!isLambda(g)) return this.no(g, "andThen with a plain value")
        return then(g, (e) => this.isEffect(e) ? this.run(e) : value(e))
      }
      case "tap": return this.nested(() => {
        const g = this.strip(first), run = (e: ts.Expression) => this.isEffect(e) ? this.run(e) : this.no(e, "tap with a plain value")
        if (unit) return this.block(at, [self.make(), this.isEffect(g) ? this.run(g) : this.inline(g, [], run), this.unit(at)])
        const v = this.given(g, 0, "value", this.type(A, at)), now = self.make()
        return this.block(at, [this.let(at, v, now), this.isEffect(g) ? this.run(g) : this.inline(g, [v], run), this.use(at, v)])
      })
      case "as": { const now = self.make(); return this.block(at, [now, value(first)]) }
      case "asVoid": return this.block(at, [self.make(), this.unit(at)])
      case "zip": { const left = self.make(); return this.node(at, ty(), { Tuple: { items: [left, this.run(first)] } }) }
      case "race": case "raceFirst": {
        // Effect reports the error that came first in time, Blood the one that comes first in the code
        if (f === "race" && (errors.length > 0 || this.errors(this.args3(this.t(first), first)[1], at).length > 0)) return this.no(at, "Effect.race with an effect that can fail")
        const one = this.nested(self.make)
        return this.node(at, ty(), { Race: { first: one, second: this.nested(() => this.run(first)) } })
      }
      case "ensuring": { const body = self.make(); return this.node(at, body.ty, { Finally: { action: this.nested(() => this.run(first)), body } }) }
      case "exit": {
        if (errors.length > 1) return this.no(at, "exit with several error types")
        const ok = this.node(at, ty(), { Ok: { value: self.make() } })
        return errors.length === 0 ? ok : attempt(ok, errors.map(({ name }) => { const bind = this.param("error", { Named: { name } }); return { error: name, bind, body: this.node(at, ty(), { Err: { value: this.use(at, bind) } }) } }))
      }
      case "option": { const some = this.node(at, ty(), { Some: { value: self.make() } }); return errors.length === 0 ? some : attempt(some, [], this.node(at, ty(), "None")) }
      case "orElseSucceed": { const now = self.make(); return errors.length === 0 ? now : attempt(now, [], this.inline(first, [], value)) }
      case "catchTag": {
        const tag = this.strip(first)
        if (!ts.isStringLiteral(tag)) return this.no(at, "catchTag with a computed tag")
        return attempt(self.make(), [this.handler(errors, tag.text, a[1]!, at, (e) => this.run(e))])
      }
      case "catchTags": {
        const o = this.strip(first)
        if (!ts.isObjectLiteralExpression(o)) return this.no(at, "catchTags with computed handlers")
        const now = self.make()
        return attempt(now, o.properties.map((p) => ts.isPropertyAssignment(p) ? this.handler(errors, this.key(p.name), p.initializer, at, (e) => this.run(e)) : this.no(p, "handler")))
      }
      case "catch": {
        const now = self.make(), g = this.strip(first)
        if (errors.length === 0) return now
        if (isLambda(g) && g.parameters.length === 0) return attempt(now, [], this.inline(g, [], (e) => this.run(e)))
        return errors.length > 1 ? this.no(at, "Effect.catch over several error types") : attempt(now, [this.handler(errors, undefined, g, at, (e) => this.run(e))])
      }
      case "match": {
        const known = ["onSuccess", "onFailure"], ok = this.option(first, "onSuccess", known), bad = this.option(first, "onFailure", known)
        if (!ok || !bad || errors.length !== 1) return this.no(at, `Effect.${f} here`)
        const body = then(ok, value)
        return attempt(body, [this.handler(errors, undefined, bad, at, value)])
      }
      case "retry": { const times = this.times(first, true); return this.node(at, ty(), { Retry: { times, body: self.make() } }) }
      case "repeat": return this.nested(() => {
        const to = this.times(first, false), n = () => this.type(this.checker.getNumberType(), at), i = this.param("i", n()), zero = this.number(at, 0)
        const count = (body: Expr) => this.node(at, "Unit", { Count: { bind: i, from: zero, to, last: false, body } })
        if (unit) { const now = self.make(); return this.block(at, [now, count(self.make()), this.unit(at)]) }
        const last = this.param("last", this.type(A, at)), now = self.make()
        return this.block(at, [this.let(at, last, now), count(this.node(at, "Unit", { Set: { place: this.use(at, last), op: null, value: self.make() } })), this.use(at, last)])
      })
      case "delay": { const wait = this.sleep(first, at); return this.block(at, [wait, self.make()]) }
      case "provide": { const layers = this.layerNames(first), body = self.make(); return this.node(at, body.ty, { Provide: { layers, body } }) }
    }
    return this.no(at, `Effect.${f}`)
  }
  private handler(errors: ReadonlyArray<{ readonly name: string; readonly type: ts.Type }>, tag: string | undefined, f: ts.Expression, at: ts.Node, body: (e: ts.Expression) => Expr): Handler {
    const e = errors.find((x) => tag === undefined || this.tag(x.type) === tag) ?? this.no(at, `error ${tag}`)
    const bind = this.given(f, 0, "error", { Named: { name: e.name } }), x = this.strip(f)
    if (!this.isText(e.type) && !this.isNumber(e.type)) return { error: e.name, bind, body: this.inline(f, isLambda(x) && x.parameters.length === 0 ? [] : [bind], body) }
    // plain text or a number sits in the record around it
    if (!isLambda(x)) return this.no(x, "handler passed by name")
    const plain = () => this.node(at, this.type(e.type, at), { Field: { of: this.use(at, bind), name: "error" } })
    return { error: e.name, bind, body: this.inline(x, x.parameters.length === 0 ? [] : [plain], body) }
  }
  /** Repeating with a schedule gives the schedule's output instead of the effect's, so only retry takes one. */
  private times(e: ts.Expression, schedule: boolean): Expr {
    const x = this.strip(e)
    if (schedule && this.libCall(x) === "Schedule.recurs") return this.num((x as ts.CallExpression).arguments[0]!)
    if (!ts.isObjectLiteralExpression(x) || x.properties.length !== 1 || x.properties[0]!.name?.getText() !== "times") return this.no(x, "schedule")
    return this.num(this.option(x, "times", ["times"])!)
  }
  protected override effectArg(a: ts.Expression, p: ts.Type, at: ts.Node): Expr {
    return this.node(at, this.code(p, at), { Lambda: { params: [], body: this.nested(() => this.run(a)) } })
  }
  protected override lambda(a: ts.Expression, p: ts.Type, at: ts.Node): Expr {
    const x = this.strip(a), ty = this.code(p, at), s = this.actual(p).getCallSignatures()[0]!, r = s.getReturnType()
    if (ts.isIdentifier(x) && this.vars.has(this.sym(x)!)) return this.vars.get(this.sym(x)!)!()
    const params = s.getParameters().map((q, i) => this.given(x, i, q.name, this.type(this.checker.getTypeOfSymbol(q), at)))
    const body = this.nested(() => this.inline(x, params, (e) => this.kind(r) === "Effect" ? this.run(e) : this.isUnit(r) ? this.effect(e) : this.value(e, r)))
    return this.node(at, ty, { Lambda: { params, body } })
  }

  // ---------------------------------------------------------------- library functions on values

  protected override library(l: string, x: ts.CallExpression, want: ts.Type): Expr {
    const a = x.arguments
    if (l === "transfuse.blood" && this.inLibrary(x)) return this.native(x, this.t(x))
    if (l === "pipe") return this.optionPipe((x.expression as ts.PropertyAccessExpression).expression, a, x, 0)
    if (l === "Function.pipe" || l === "effect.pipe") return this.optionPipe(a[0]!, a.slice(1), x, 1)
    if (l.startsWith("Option.")) {
      const f = l.slice(7), t = this.t(x)
      if (f === "none" && a.length === 0) return this.node(x, this.type(t, x), "None")
      if (f === "some" && a.length === 1) {
        const of = this.kind(want) === "Option" ? this.optionArg(want) : undefined
        const value = this.value(a[0]!, of && !(of.flags & (F.Never | F.TypeParameter)) ? of : this.optionArg(t))
        return this.node(x, { Option: { of: this.renewed(value.ty) } }, { Some: { value } })
      }
      const self = a[0], done = self && this.onOption(f, { make: () => this.value(self, this.t(self)), type: this.t(self) }, a.slice(1), t, x)
      if (done) return done
    }
    if ((l === "Exit.succeed" || l === "Exit.fail") && a.length === 1) {
      const t = this.kind(want) === "Exit" ? want : this.t(x), ty = this.type(t, x)
      return this.node(x, ty, l === "Exit.succeed" ? { Ok: { value: this.value(a[0]!, this.args(t)[0]!) } } : { Err: { value: this.failure(a[0]!) } })
    }
    if ((l === "Exit.isSuccess" || l === "Exit.isFailure") && a.length === 1) {
      const of = this.value(a[0]!, this.t(a[0]!)), r = of.ty as { Result: { value: Type; error: Type } }, yes = l === "Exit.isSuccess"
      return this.node(x, "Bool", { Match: { of, arms: [{ pattern: { Ok: { bind: this.param("value", r.Result.value) } }, body: this.bool(x, yes) }, { pattern: { Err: { bind: this.param("error", r.Result.error) } }, body: this.bool(x, !yes) }] } })
    }
    const key = keyOf(l)
    return key ? this.entry(key, a, this.t(x), x) : this.no(x, l)
  }
  /** A pipe of plain values. */
  private optionPipe(self: ts.Expression, fs: ReadonlyArray<ts.Expression>, x: ts.CallExpression, skip: number): Expr {
    const ps = this.checker.getResolvedSignature(x)?.getParameters() ?? []
    let at: Ready = { make: () => this.value(self, this.t(self)), type: this.t(self) }
    fs.forEach((e, i) => {
      const f = this.strip(e), before = at, p = ps[i + skip], l = ts.isCallExpression(f) ? this.lib(f.expression) : this.lib(f)
      if (!l) return this.no(f, "own function in a pipe")
      const key = keyOf(l) ?? this.no(f, l), args = ts.isCallExpression(f) ? f.arguments : []
      const s = p && this.checker.getTypeOfSymbolAtLocation(p, x).getCallSignatures()[0], type = s?.getReturnType() ?? this.no(f, "pipe type")
      at = { make: () => (l.startsWith("Option.") ? this.onOption(l.slice(7), before, args, type, f) : undefined) ?? this.entry(key, [before, ...args], type, f), type }
    })
    return at.make()
  }
  /** What the core has words for, or nothing. */
  private onOption(f: string, self: Ready, a: ReadonlyArray<ts.Expression>, to: ts.Type, at: ts.Expression): Expr | undefined {
    if (this.kind(self.type) !== "Option" || !["isSome", "isNone", "getOrElse", "map", "flatMap", "match"].includes(f)) return undefined
    const of = self.make(), some = () => (of.ty as { Option: { of: Type } }).Option.of, first = a[0]
    const match = (ty: Type, bind: Param, there: Expr, gone: Expr) => this.node(at, ty, { Match: { of, arms: [{ pattern: { Some: { bind } }, body: there }, { pattern: "None", body: gone }] } })
    if (f === "isSome" || f === "isNone") return match("Bool", this.param("value", some()), this.bool(at, f === "isSome"), this.bool(at, f !== "isSome"))
    if (f === "getOrElse" && first && a.length === 1) return this.node(at, this.type(to, at), { Default: { of, other: this.inline(first, [], (e) => this.value(e, to)) } })
    if ((f === "map" || f === "flatMap") && first && a.length === 1) {
      const bind = this.given(first, 0, "x", some()), ty = this.type(to, at)
      const body = this.inline(first, [bind], (e) => this.value(e, f === "map" ? this.optionArg(to) : to))
      return match(ty, bind, f === "map" ? this.node(at, ty, { Some: { value: body } }) : body, this.node(at, ty, "None"))
    }
    if (f === "match" && first) {
      const known = ["onSome", "onNone"], there = this.option(first, "onSome", known), gone = this.option(first, "onNone", known)
      if (!there || !gone) return this.no(at, "Option.match")
      const bind = this.given(there, 0, "x", some()), body = this.inline(there, [bind], (e) => this.value(e, to))
      return match(this.type(to, at), bind, body, this.inline(gone, [], (e) => this.value(e, to)))
    }
    return this.no(at, `Option.${f}`)
  }

  /**
   * Converts a call with an entry: a function that says the same in TypeScript the converter knows. Effects
   * and short functions are read in place, with the arguments where the parameters are. The rest is called.
   */
  protected override entry(key: string, args: ReadonlyArray<ts.Expression | Ready>, to: ts.Type, at: ts.Expression): Expr {
    const short = key.startsWith("js/global/") ? key.slice(10) : key.split("/").slice(1).join("."), d = this.entries.get(key) ?? this.source(key)
    if (!d) return this.unknown(key, short, args, to, at)
    if (isPartial(d)) return this.entry(d.key, [...args, ...d.more], to, at)
    const f = this.lambdaOf(d) as Lambda, types = new Map<ts.Type, ts.Type>(), raw = (n: ts.Node) => this.checker.getTypeAtLocation(n)
    if (args.length > f.parameters.length || args.some((a) => !isReady(a) && ts.isSpreadElement(a))) return this.no(at, `${short} with these arguments`)
    args.forEach((a, i) => this.learn(raw(f.parameters[i]!), isReady(a) ? a.type : this.t(a), types))
    const back = this.checker.getSignatureFromDeclaration(f)!.getReturnType()
    this.learn(back, to, types)
    // `B extends A` in the type of a check: A says enough
    for (const p of this.typeParameters(d)) { const as = p.constraint && types.get(raw(p.constraint)); if (as && !types.has(raw(p))) types.set(raw(p), as) }
    if (this.entries.has(key)) this.used.add(key)
    if (this.kind(back) === "Effect" || this.isShort(f, args)) return this.inPlace(f, args, types, to, at, short)
    // a default may use the arguments before it, as in `end = xs.length`
    const early: Expr[] = [], old = this.stands, stands = new Map(old), defaults = f.parameters.slice(args.length).flatMap((p) => p.initializer ?? [])
    const mentions = (n: ts.Node, s: ts.Symbol): boolean => ts.isIdentifier(n) && this.sym(n) === s || (ts.forEachChild(n, (c) => mentions(c, s) || undefined) ?? false)
    return this.nested(() => {
      const call = this.copy(d, f, types, (p, i, t) => {
        const a = args[i], s = this.sym(p.name)!
        if (!a) { this.stands = stands; try { return this.argument(undefined, t, p.initializer, at) } finally { this.stands = old } }
        const value = isReady(a) ? a.make() : this.argument(a, t, undefined, at)
        stands.delete(s)
        if (!defaults.some((e) => mentions(e, s))) return value
        if (!isReady(a) && this.isSimple(a)) { stands.set(s, a); return value }
        const v = this.param((p.name as ts.Identifier).text, this.type(t, p))
        early.push(this.let(at, v, value))
        this.vars.set(s, () => this.use(at, v))
        return this.use(at, v)
      }, to, at)
      return early.length > 0 ? this.block(at, [...early, call]) : call
    })
  }
  /** The function Effect's own source has under this name, or the one it hands most arguments to: `head = get(0)`. */
  private source(key: string): ts.FunctionDeclaration | ts.VariableDeclaration | Partial_ | undefined {
    const [, m, name] = /^effect\/(\w+)\/(\w+)$/.exec(key) ?? [], f = m && this.program.getSourceFiles().find((s) => s.fileName.endsWith(`/node_modules/effect/src/${m}.ts`))
    const s = f && this.checker.getSymbolAtLocation(f)?.exports?.get(name as ts.__String)
    return s && m !== "Effect" ? this.follow(s) : undefined
  }
  private follow(s0: ts.Symbol): ts.FunctionDeclaration | ts.VariableDeclaration | Partial_ | undefined {
    const s = s0.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(s0) : s0
    const d = s.declarations?.find((x): x is ts.FunctionDeclaration | ts.VariableDeclaration => ts.isVariableDeclaration(x) || ts.isFunctionDeclaration(x) && !!x.body)
    if (!d || this.lambdaOf(d)) return d
    const x = this.strip((d as ts.VariableDeclaration).initializer!)
    if (ts.isCallExpression(x)) { const key = keyOf(this.lib(x.expression) ?? ""); return key ? { key, more: [...x.arguments] } : undefined }
    const to = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? this.meant(x) : undefined
    return to && this.follow(to)
  }
  /** Nothing in the library for this call. An entry only helps if its types can be converted. */
  private unknown(key: string, short: string, args: ReadonlyArray<ts.Expression | Ready>, to: ts.Type, at: ts.Expression): never {
    try {
      for (const t of [to, ...args.map((a) => isReady(a) ? a.type : this.t(a))]) if (this.kind(t) === "Effect" || this.isFunction(t)) this.code(t, at); else this.type(t, at)
    } catch (e) { if (e instanceof Unsupported) return this.no(at, `${short}: ${e.why}`); throw e }
    const f = at.getSourceFile()
    throw new Unsupported(f, f.getLineAndCharacterOfPosition(at.getStart()).line + 1, `${short} has no entry in the library`, key)
  }
  private inLibrary(n: ts.Node): boolean { return this.brought.has(n.getSourceFile()) }
  /** `blood(".trim", s)`: a function of Blood itself. */
  private native(x: ts.CallExpression, to: ts.Type): Expr {
    const [name, ...args] = x.arguments, m = (name && ts.isStringLiteral(name) ? NATIVE.exec(name.text) : null) ?? this.no(x, "this function of Blood"), path = m[1]!
    if (path.startsWith(".") && args.length === 0) return this.no(x, "a method without a value")
    const given = args.map((a) => this.value(a, this.t(a))), ty = this.type(to, x), known = (s: string) => spelled(s.trim()) ?? this.no(x, `type ${s.trim()} of a function of Blood`)
    const takes = m[3] === undefined ? given.map((e) => e.ty) : m[2] ? m[2].split(",").map(known) : [], gives = m[3] === undefined ? ty : known(m[3])
    if (takes.length !== given.length) return this.no(x, "number of arguments for a function of Blood")
    if (m[3] === undefined && JSON.stringify([gives, takes]).includes('"Number"')) return this.no(x, "a number for a function of Blood, which has several kinds: write its types, as in `library.slice(str, i64, i64) -> str`")
    if (path.startsWith("library.")) this.natives.add(path.slice(8))
    return this.node(x, ty, { Native: { path, takes, gives, args: given } })
  }
  /** May the arguments stand where the parameters are, without running twice or in another order? */
  private isShort(f: Lambda, args: ReadonlyArray<ts.Expression | Ready>): boolean {
    if (ts.isBlock(f.body)) return false
    const names = f.parameters.map((p) => this.sym(p.name)), costly = args.flatMap((a, i) => !isReady(a) && this.isSimple(a) ? [] : [names[i]])
    const seen: Array<ts.Symbol | undefined> = []
    const visit = (n: ts.Node, sure: boolean): void => {
      const s = ts.isIdentifier(n) ? this.sym(n) : undefined
      if (s && costly.includes(s)) seen.push(sure ? s : undefined)
      ts.forEachChild(n, (c) => visit(c, sure && !isLambda(n) && !(ts.isConditionalExpression(n) && c !== n.condition) && !(ts.isBinaryExpression(n) && c === n.right && [S.AmpersandAmpersandToken, S.BarBarToken, S.QuestionQuestionToken].includes(n.operatorToken.kind))))
    }
    visit(f.body, true)
    return costly.length === seen.length && costly.every((s, i) => seen[i] === s)
  }
  /** Can this be written down any number of times? */
  private isSimple(e: ts.Expression): boolean {
    const x = this.strip(e)
    return isLambda(x) || ts.isLiteralExpression(x) || x.kind === S.TrueKeyword || x.kind === S.FalseKeyword || this.isEffect(x) || this.isFunction(this.t(x)) || this.constant(x)
      || ts.isObjectLiteralExpression(x) && x.properties.every((p) => ts.isPropertyAssignment(p) && this.isSimple(p.initializer))
  }
  private inPlace(f: Lambda, args: ReadonlyArray<ts.Expression | Ready>, types: ReadonlyMap<ts.Type, ts.Type>, to: ts.Type, at: ts.Expression, short: string): Expr {
    if (this.depth > 40) return this.no(at, `${short}: entry that needs itself`)
    const old = [this.stands, this.effects, this.bound, this.shapes, this.site, this.symbols] as const, effect = this.kind(to) === "Effect", brief = !effect && this.isShort(f, args)
    const steps: Expr[] = [], stands = new Map(this.stands), effects = new Map(this.effects)
    this.depth++
    this.symbols = new Map(this.symbols)
    try {
      return this.nested(() => {
        this.bound = new Map([...this.bound, ...types]); this.shapes = new Map(); this.site ??= at
        f.parameters.forEach((p, i) => {
          const a = args[i], s = this.sym(p.name) ?? this.no(p, "destructured parameter")
          // this parameter means something else already if the call is an argument of the same function
          stands.delete(s); effects.delete(s); this.another(s)
          if (!a) {
            if (p.initializer) stands.set(s, p.initializer)
            else if (p.questionToken) this.vars.set(s, () => this.node(p, this.type(this.t(p), p), "None"))
            else return this.no(at, `${short} without all arguments`)
          } else if (isReady(a) && this.kind(a.type) === "Effect") effects.set(s, a)
          else if (!isReady(a) && this.isSimple(a)) stands.set(s, a)
          else {
            const t = this.t(p), make = () => isReady(a) ? a.make() : this.value(a, t)
            if (brief) { this.vars.set(s, make); return }
            const v = this.param((p.name as ts.Identifier).text, this.type(t, p))
            steps.push(this.let(at, v, make()))
            this.vars.set(s, () => this.use(p, v))
          }
        })
        this.stands = stands; this.effects = effects
        const end = (e: ts.Expression) => effect ? this.run(e) : this.value(e, to)
        const e = ts.isBlock(f.body) ? this.statements(f.body, f.body.statements, end) : end(f.body)
        return steps.length > 0 ? this.block(at, [...steps, e]) : e
      })
    } catch (e) {
      // a problem inside the entry is one of this call
      if (e instanceof Unsupported && e.at === f.getSourceFile() && e.at !== at.getSourceFile()) { this.site = old[4]; return this.again(at, `${short}: ${e.why}`, e.missing) }
      throw e
    } finally { [this.stands, this.effects, this.bound, this.shapes, this.site, this.symbols] = old; this.depth-- }
  }
  private again(at: ts.Node, why: string, missing: string | undefined): never {
    const f = at.getSourceFile()
    throw new Unsupported(f, f.getLineAndCharacterOfPosition(at.getStart()).line + 1, why, missing)
  }

  private isGeneric(d: ts.Node): boolean { return this.typeParameters(d).length > 0 || this.shared(d.getSourceFile()) }
  /** A call of a generic function of the program: Blood gets one function for the types it is called with. */
  protected override generic(d: ts.Node, x: ts.CallExpression): Expr {
    const f = this.lambdaOf(d) as Lambda, s = this.checker.getResolvedSignature(x)!, types = new Map<ts.Type, ts.Type>(), own = this.checker.getSignatureFromDeclaration(f)!
    if (!isLambda(f) && !ts.isFunctionDeclaration(f)) return this.no(x, "generic function")
    const ps = s.getParameters()
    if (x.arguments.some(ts.isSpreadElement) || x.arguments.length > ps.length) return this.no(x, "arguments")
    ps.forEach((p, i) => this.learn(this.checker.getTypeAtLocation(f.parameters[i]!), this.checker.getTypeOfSymbolAtLocation(p, x), types))
    this.learn(own.getReturnType(), s.getReturnType(), types)
    return this.copy(d, f, types, (p, i, t) => this.argument(x.arguments[i], t, p.initializer, x), this.t(x), x)
  }
  /** Reads a function with these types and calls it. The core writes equal copies once. */
  private copy(d: ts.Node, f: Lambda, types: ReadonlyMap<ts.Type, ts.Type>, give: (p: ts.ParameterDeclaration, i: number, t: ts.Type) => Expr, to: ts.Type, at: ts.Expression): Expr {
    const old = [this.bound, this.shapes] as const
    this.bound = new Map([...this.bound, ...types]); this.shapes = new Map()
    try {
      const missing = this.typeParameters(d).find((p) => !this.bound.has(this.checker.getTypeAtLocation(p)))
      if (missing) return this.no(at, `type ${missing.name.text} of this call`)
      const args = f.parameters.map((p, i) => give(p, i, this.t(p))), [A] = this.kind(to) === "Effect" ? this.args3(to, at) : [to]
      const base = (d as ts.VariableDeclaration).name.getText()
      const text = `${this.nameOf(d.getSourceFile())}:${d.pos}:${JSON.stringify([...types.values()].map((t) => this.isFunction(t) ? this.code(t, at) : this.type(t, at)), (k, v) => k === "slot" ? 0 : v as unknown)}`
      const name = this.reading.find((r) => r.text === text)?.name ?? this.copied.get(text) ?? this.makeCopy(d as ts.VariableDeclaration, base, text, at)
      return this.node(at, this.type(A, at), { Call: { name, args } })
    } finally { [this.bound, this.shapes] = old }
  }
  private makeCopy(d: ts.VariableDeclaration, base: string, text: string, at: ts.Node): string {
    if (this.reading.length > 40) return this.no(at, "generic function that needs itself with ever new types")
    const name = `${base}.${this.copies.length + this.reading.length + 1}`
    this.reading.push({ text, name })
    try {
      const bound = this.bound, f = this.fresh(() => { this.bound = bound; return this.functionOf(d, name) })
      this.copies.push({ d, f: { ...f, generic: text } })
      // a number may be an integer for one caller and a float for the next
      if (!JSON.stringify([f.params, f.result]).includes('"Number"')) this.copied.set(text, name)
      return name
    } finally { this.reading.pop() }
  }

  // ---------------------------------------------------------------- services and layers

  private service(d: ts.ClassDeclaration): string {
    const name = d.name!.text
    if (this.services.has(name)) return name
    const h = d.heritageClauses?.[0]?.types[0]?.expression
    let args: ts.NodeArray<ts.TypeNode> | undefined
    for (let c: ts.Expression | undefined = h; c && ts.isCallExpression(c); c = c.expression) args ??= c.typeArguments
    if (!h || !ts.isCallExpression(h) || this.libCall(h.expression) !== "Context.Service" || h.arguments.length !== 1 || !args?.[1]) return this.no(d, `service ${name}`)
    const operations = this.checker.getPropertiesOfType(this.checker.getTypeFromTypeNode(args[1])).map((p): Operation => {
      const s = this.checker.getTypeOfSymbol(p).getCallSignatures()[0]
      if (!s?.declaration) return this.no(d, `service member ${p.name}`)
      const { needs: _, ...row } = this.row(s.getReturnType(), s.declaration)
      return { name: p.name, params: s.getParameters().map((q) => ({ name: q.name, ty: this.type(this.checker.getTypeOfSymbol(q), s.declaration!) })), ...row }
    })
    if (operations.length === 0) return this.no(d, "service without methods")
    this.services.set(name, { name, operations })
    return name
  }
  /** What a function gives, how it fails and what it needs. */
  private row(t: ts.Type, at: ts.Node): { result: Type; fails: string[]; needs: string[] } {
    if (this.kind(t) !== "Effect") return { result: this.type(t, at), fails: [], needs: [] }
    const [A, E, R] = this.effectArgs(t, at)
    if (A.flags & F.Never) return this.no(at, "function whose effect never succeeds")
    const needs = (R.flags & F.Never ? [] : R.isUnion() ? R.types : [R]).map((r) => {
      const d = r.symbol?.valueDeclaration ?? r.symbol?.declarations?.[0]
      return d && ts.isClassDeclaration(d) && this.inFiles(d) ? this.service(d) : this.no(at, `requirement ${r.symbol?.name}`)
    })
    return { result: this.type(A, at), fails: this.errors(E, at).map((e) => e.name), needs: needs.sort() }
  }
  /** `Layer.succeed(Tag, impl)`, `Layer.succeed(Tag)(impl)`, either with `Tag.of(impl)`. */
  private layerParts(n: ts.Expression): { tag: ts.Expression; impl: ts.Expression } | undefined {
    if (!ts.isCallExpression(n)) return undefined
    const args = this.libCall(n) === "Layer.succeed" ? n.arguments : this.libCall(n.expression) === "Layer.succeed" ? [...(n.expression as ts.CallExpression).arguments, ...n.arguments] : []
    const [tag, impl] = args
    if (args.length !== 2 || !tag || !impl) return undefined
    const of = ts.isCallExpression(impl) && ts.isPropertyAccessExpression(impl.expression) && impl.expression.name.text === "of" && impl.expression.expression.getText() === tag.getText()
    return { tag, impl: of ? (impl as ts.CallExpression).arguments[0]! : impl }
  }
  private layerNames(e: ts.Expression): string[] {
    const x = this.strip(e), l = this.libCall(x)
    if (l === "Layer.merge" || l === "Layer.mergeAll") return (x as ts.CallExpression).arguments.flatMap((a) => this.layerNames(a))
    const d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
    if (d && ts.isVariableDeclaration(d) && this.inFiles(d) && d.initializer) {
      const i = this.strip(d.initializer), parts = this.layerParts(i)
      return parts ? [this.layer(d, i, parts)] : this.layerNames(i)
    }
    return this.no(e, "computed layer")
  }
  private layer(d: ts.VariableDeclaration, x: ts.Expression, parts: { tag: ts.Expression; impl: ts.Expression }): string {
    const old = this.layers.get(d), name = (d.name as ts.Identifier).text
    if (old) return typeof old === "string" ? old : old.name
    this.layers.set(d, name)
    try {
      const tag = this.strip(parts.tag), impl = this.strip(parts.impl), c = this.sym(tag)?.valueDeclaration
      if (!c || !ts.isClassDeclaration(c) || !ts.isObjectLiteralExpression(impl)) return this.no(x, "layer form")
      const service = this.service(c), declared = this.services.get(service)!, shape = this.checker.getContextualType(impl) ?? this.no(x, "layer form")
      if (impl.properties.length !== declared.operations.length) return this.no(impl, "layer with other members than its service")
      const operations = impl.properties.map((p): Function => {
        const f = ts.isPropertyAssignment(p) ? this.strip(p.initializer) : undefined, at = declared.operations.find((o) => o.name === this.key(p.name))
        if (!f || !isLambda(f) || !at) return this.no(p, "layer member")
        const s = this.checker.getTypeOfSymbol(this.checker.getPropertyOfType(shape, at.name)!).getCallSignatures()[0]!, r = s.getReturnType()
        return this.fresh(() => {
          // the declared row counts; parameter names are the implementation's
          const params = at.params.map((q, i) => { const own = f.parameters[i]?.name; const v = this.param(own && ts.isIdentifier(own) ? own.text : `_${q.name}`, q.ty); if (own) this.bind(own, v); return v })
          return { name: at.name, file: this.nameOf(p.getSourceFile()), line: this.line(p), params, result: at.result, fails: at.fails, needs: [], constant: false, public: false, generic: null, body: this.body(f, r) }
        })
      })
      this.layers.set(d, { name, service, operations })
      return name
    } catch (e) { this.layers.delete(d); throw e }
  }

  // ---------------------------------------------------------------- functions

  /** Reads with nothing known from the outside. */
  private fresh<A>(f: () => A): A {
    const old = [this.vars, this.known, this.top, this.effects, this.aliases, this.stands, this.bound, this.site, this.open] as const
    this.open = new Map(); this.vars = new Map(); this.known = new Map(); this.top = true; this.effects = new Map(); this.aliases = new Map(); this.stands = new Map(); this.bound = new Map(); this.site = undefined
    try {
      const r = f(), [at] = this.open.values()
      return at ? this.no(at, "the last case of a union whose other cases are ruled out somewhere else: ask for all of them in one place") : r
    } finally { [this.vars, this.known, this.top, this.effects, this.aliases, this.stands, this.bound, this.site, this.open] = old }
  }
  /** The code of a function whose return type is `r`. */
  private body(n: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration, r: ts.Type): Expr {
    const effect = this.kind(r) === "Effect", b = n.body ?? this.no(n, "function without a body")
    if (n.asteriskToken) { const to = this.effectArgs(r, n)[0]; return this.statements(b, (b as ts.Block).statements, (e) => this.value(e, to)) }
    if (ts.isBlock(b)) return this.statements(b, b.statements, (e) => effect ? this.whole(e) : this.value(e, r))
    if (effect) return this.whole(b)
    return this.isUnit(r) ? this.effect(b) : this.value(b, r)
  }
  /** The outermost `Effect.gen` shares the Blood function, so `return` can leave it early. */
  private whole(e: ts.Expression): Expr {
    const g = this.generator(e)
    if (!g || !this.top) return this.run(e)
    const to = this.success(e)
    return this.statements(g.body, g.body.statements, (r) => this.value(r, to))
  }
  /** Reads the function or constant behind a declaration once and gives its name. */
  protected override need(d: ts.Node, at: ts.Node): string {
    const old = this.functions.get(d)
    if (old instanceof Unsupported) throw old
    if (old) return typeof old === "string" ? old : old.name
    if (!ts.isFunctionDeclaration(d) && !(ts.isVariableDeclaration(d) && d.initializer)) return this.no(at, "function value")
    if (!d.name || !ts.isIdentifier(d.name)) return this.no(at, "destructuring")
    let name = d.name.text
    for (let i = 2; this.names.has(name); i++) name = `${d.name.text}${i}`
    this.names.add(name)
    this.functions.set(d, name)
    try {
      const f = this.fresh(() => this.functionOf(d, name))
      this.functions.set(d, f)
      return name
    } catch (e) { if (e instanceof Unsupported) this.functions.set(d, e); throw e }
  }
  private functionOf(d: ts.FunctionDeclaration | ts.VariableDeclaration, name: string): Function {
    const init = ts.isVariableDeclaration(d) ? this.strip(d.initializer!) : undefined, wrapped = this.effectFn(init)
    if (init && this.decoder(init)) return this.decoding(init as ts.CallExpression, { name, file: this.nameOf(d.getSourceFile()), line: this.line(d), generic: null, public: this.offers && d.getSourceFile() === this.files[0] && (ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Export) !== 0 })
    const n = this.lambdaOf(d) ?? (ts.isFunctionDeclaration(d) ? d : wrapped ?? init!), at = { name, file: this.nameOf(d.getSourceFile()), line: this.line(d), generic: null, public: this.offers && d.getSourceFile() === this.files[0] && (ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Export) !== 0 }
    if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n) && !ts.isFunctionDeclaration(n)) {
      const t = this.t(d.name!), effect = this.isEffect(n), row = this.row(t, n)
      return { ...at, params: [], ...row, constant: !effect, body: this.orLeft(name, d, row.result, () => effect ? this.whole(n) : this.value(n, t)) }
    }
    if (n.typeParameters && this.bound.size === 0) return this.no(n, "generic function")
    if ((n.asteriskToken && !wrapped) || n.modifiers?.some((m) => m.kind === S.AsyncKeyword)) return this.no(n, "async or generator function")
    // with `Effect.fn` the effect type is on the wrapped function, not on the generator
    const r = wrapped ? this.t(init!).getCallSignatures()[0]!.getReturnType() : this.checker.getSignatureFromDeclaration(n)!.getReturnType(), row = this.row(r, n)
    const steps: Expr[] = []
    const params = n.parameters.map((p) => {
      if (!ts.isIdentifier(p.name)) {
        if (p.dotDotDotToken || p.initializer) return this.no(p, "parameter form")
        const t = this.t(p), v = this.param(lower((t.aliasSymbol ?? t.symbol)?.name) ?? "given", this.type(t, p))
        steps.push(...this.parts(p.name, () => this.use(p, v), t))
        return v
      }
      if (p.dotDotDotToken || p.initializer && !ts.isLiteralExpression(p.initializer) && !this.inLibrary(p)) return this.no(p, "parameter form")
      const t = this.t(p), v = this.param(p.name.text, this.kind(t) === "Effect" || this.isFunction(t) ? this.code(t, p) : this.type(t, p))
      this.bind(p.name, v)
      return v
    })
    return { ...at, params, ...row, constant: false, body: this.orLeft(name, d, row.result, () => { const e = this.body(n, r); return steps.length > 0 ? this.block(n, [...steps, e]) : e }) }
  }
  /** The code of a function, or its place if somebody else has to write it. */
  private orLeft(name: string, d: ts.Node, ty: Type, read: () => Expr): Expr {
    if (!this.keeps || this.bound.size > 0) return read()
    try { return read() } catch (e) {
      if (!(e instanceof Unsupported)) throw e
      this.left.set(name, this.refusal(e, name))
      return elsewhere(this.next(), this.line(d), ty)
    }
  }
  private refusal({ at, line, why, missing }: Unsupported, within: string): Refusal { return { file: this.nameOf(at), line, why, within, ...(missing ? { missing } : {}) } }
  /** The type of a parameter that is an effect or a function. */
  private code(t0: ts.Type, p: ts.Node): Type {
    const t = this.actual(t0), s = t.getCallSignatures()
    if (s.length > 1 || s[0]?.typeParameters) return this.no(p, "overloaded or generic function as a value")
    const q = this.row(s[0]?.getReturnType() ?? t, p), what = s[0] ? "function" : "effect"
    if (q.needs.length > 0) return this.no(p, `${what} parameter with requirements`)
    if (q.fails.length > 1) return this.no(p, `${what} parameter with several error types`)
    return { Code: { takes: (s[0]?.getParameters() ?? []).map((x) => this.type(this.checker.getTypeOfSymbol(x), p)), value: q.result, errors: q.fails } }
  }

  protected override effectful(e: ts.Expression): Expr | undefined {
    if (!ts.isYieldExpression(e) || !e.expression) return undefined
    return this.run(e.expression)
  }
  protected override declare(d: ts.VariableDeclaration): Expr | undefined {
    const i = d.initializer && this.strip(d.initializer)
    if (!ts.isIdentifier(d.name)) {
      const x = d.initializer ?? this.no(d, "destructuring"), t = this.t(x)
      if (this.isPlace(x) && this.constant(this.strip(x))) return this.block(d, this.parts(d.name, () => this.value(x, t), t))
      const v = this.param("parts", this.type(t, x))
      return this.block(d, [this.let(d, v, this.value(x, t)), ...this.parts(d.name, () => this.use(d, v), t)])
    }
    const s = this.sym(d.name)!, name = d.name.text
    if (i && ts.isYieldExpression(i) && i.expression) {
      const x = this.strip(i.expression), c = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
      if (c && ts.isClassDeclaration(c)) { this.aliases.set(s, this.service(c)); return undefined }
      if (this.libCall(x) === "Ref.make") {
        const of = this.args(this.t(d.name))[0]!, value = this.value((x as ts.CallExpression).arguments[0]!, of), v = this.param(name, this.type(of, d))
        this.bind(d.name, v)
        return this.let(d, v, value)
      }
    }
    const constant = (d.parent.flags & ts.NodeFlags.Const) !== 0
    if (i && this.isEffect(i)) {
      if (!constant) return this.no(d, "effect in a variable")
      this.effects.set(s, i)
      return undefined
    }
    // read when it is called, if it uses nothing from around it
    if (i && (isLambda(i) || this.effectFn(i))) return undefined
    const t = d.type ? this.checker.getTypeFromTypeNode(d.type) : this.checker.getTypeOfSymbolAtLocation(s, d)
    if (!i) {
      if (!this.optional(t)) return this.no(d, "uninitialised variable")
      const v = this.param(name, this.type(t, d))
      this.bind(d.name, v)
      return this.let(d, v, this.node(d, this.renewed(v.ty), "None"))
    }
    const value = this.value(i, this.wide(t)), v = this.param(name, this.type(t, d))
    this.bind(d.name, v)
    return this.let(d, v, value)
  }

  // ---------------------------------------------------------------- the program

  /**
   * Everything the last step of `file` reaches, and with `all` every function that stands on its own.
   * What can't be read is refused by itself, together with whatever calls it. With `leaves` only the code
   * of a function is missing then, and its callers go on.
   */
  read(file: ts.SourceFile, name: string, native: boolean, all: boolean, leaves = false): { program: Program; refused: Refusal[]; layerOf: Map<string, string> } {
    this.keeps = leaves
    const refused = new Map<string, Refusal>(), layerOf = new Map<string, string>()
    const guard = <A>(within: string, f: () => A): A | undefined => {
      try { return f() } catch (e) {
        if (!(e instanceof Unsupported)) throw e
        const r = this.refusal(e, within)
        refused.set(`${r.file}:${r.line}:${r.why}:${all ? within : ""}`, r)
        return undefined
      }
    }
    const last = file.statements.filter((s) => ts.isExpressionStatement(s))
    this.offers = last.length === 0 && !all
    // importing a file runs what it does by itself
    if (!all) for (const f of this.files) for (const s of f === file || this.shared(f) ? [] : f.statements) if (ts.isExpressionStatement(s)) guard("main", () => this.no(s, "top-level statement in an imported file"))
    const main = last.length > 0 && !all ? guard("main", () => this.main(file, last)) : undefined
    // reading stops at the first problem of a function, the other functions may have more
    const more = refused.size > 0 ? this.reached(file, last) : new Set<ts.Node>()
    for (const s of file.statements) for (const d of ts.isFunctionDeclaration(s) ? [s] : ts.isVariableStatement(s) ? s.declarationList.declarations : []) {
      if (!all && (last.length > 0 && !more.has(d) || this.typeParameters(d).length > 0) || !d.name || !ts.isIdentifier(d.name)) continue
      // the file of an entry is converted for its proof
      if ([...this.entries.values()].includes(d as ts.VariableDeclaration)) continue
      const id = d.name.text, init = ts.isVariableDeclaration(d) && d.initializer ? this.strip(d.initializer) : undefined, parts = init && this.layerParts(init)
      if (parts) guard(id, () => { this.layer(d as ts.VariableDeclaration, init, parts); layerOf.set((this.layers.get(d) as Layer).service, id) })
      else if (ts.isFunctionDeclaration(d) || init && (isLambda(init) || this.effectFn(init) || this.decoder(init))) guard(id, () => this.need(d, d))
    }
    // whoever writes a function gets what its original uses
    const others = [...this.functions].flatMap(([d, f]) => f instanceof Unsupported && !this.shared(d.getSourceFile()) ? [d] : [])
    for (const n of [...[...this.left.keys()].map((n) => this.nodes.get(n)!), ...leaves ? others : []]) for (const d of this.reached(undefined, [n])) if (this.isFunctionOf(d)) {
      // a value that can't be converted only matters to this function
      if (ts.isVariableDeclaration(d) && !isLambda(this.strip(d.initializer!)) && !this.effectFn(d.initializer) && !this.decoder(d.initializer)) try { this.need(d, d) } catch (e) { if (!(e instanceof Unsupported)) throw e }
      else guard(d.name!.getText(), () => this.need(d, d))
    }
    const place = (d: ts.Node) => this.shared(d.getSourceFile()) ? this.files.length : this.files.indexOf(d.getSourceFile())
    const order = [...[...this.functions].flatMap(([d, f]) => typeof f === "object" && !(f instanceof Unsupported) ? [{ d, f }] : []), ...this.copies].sort((a, b) => place(a.d) - place(b.d) || a.d.pos - b.d.pos).map((x) => x.f)
    const program: Program = {
      name, native, types: [...this.decls.values()], services: [...this.services.values()], layers: [...this.layers.values()].flatMap((l) => typeof l === "string" ? [] : [l]),
      functions: main ? [...order, main] : order, readers: [...this.readers.values()], written: [], next: this.next()
    }
    return { program, refused: [...refused.values()], layerOf }
  }
  /** The functions of the program that were read, by their names in the model. */
  get nodes(): ReadonlyMap<string, ts.FunctionDeclaration | ts.VariableDeclaration> {
    return new Map([...this.functions].flatMap(([d, f]) => typeof f === "object" && !(f instanceof Unsupported) ? [[f.name, d as ts.FunctionDeclaration | ts.VariableDeclaration] as const] : []))
  }
  private isFunctionOf(d: ts.Node): d is ts.FunctionDeclaration | ts.VariableDeclaration {
    if (this.shared(d.getSourceFile()) || !(ts.isFunctionDeclaration(d) || ts.isVariableDeclaration(d) && !!d.initializer && ts.isIdentifier(d.name) && ts.isVariableStatement(d.parent.parent))) return false
    const init = ts.isVariableDeclaration(d) ? this.strip(d.initializer!) : undefined
    return ts.isSourceFile(init ? d.parent.parent.parent : d.parent) && this.typeParameters(d).length === 0 && (!init || !this.layerParts(init))
  }
  /** The declarations of `file`, or of the whole program, that something in `from` leads to. */
  private reached(file: ts.SourceFile | undefined, from: ReadonlyArray<ts.Node>): Set<ts.Node> {
    const found = new Set<ts.Node>()
    const visit = (n: ts.Node): void => {
      const d = ts.isIdentifier(n) ? this.sym(n)?.valueDeclaration : undefined
      if (d && (file ? d.getSourceFile() === file : this.inFiles(d)) && !found.has(d)) { found.add(d); visit(d) }
      ts.forEachChild(n, visit)
    }
    from.forEach(visit)
    return found
  }
  private main(file: ts.SourceFile, last: ReadonlyArray<ts.ExpressionStatement>): Function {
    return this.fresh(() => {
      this.top = false
      const fails = new Set<string>()
      const steps = last.map((s) => {
        const x = this.strip(s.expression), l = this.libCall(x)
        if (!l || !["Effect.runPromise", "Effect.runSync", "Effect.runFork"].includes(l)) return this.no(s, "top-level statement")
        const a = (x as ts.CallExpression).arguments[0]!
        for (const e of this.errors(this.args3(this.t(a), a)[1], a)) fails.add(e.name)
        return this.run(a)
      })
      return { name: "main", file: this.nameOf(file), line: this.line(last[0]!), params: [], result: "Unit", fails: [...fails].sort(), needs: [], constant: false, public: true, generic: null, body: this.block(file, [...steps, this.unit(last[0]!)]) }
    })
  }
}
