// Reads what an Effect program means: running an effect is a direct call, its requirements are services.
import * as path from "node:path"
import ts from "typescript"
import { Code, isLambda } from "./code.ts"
import type { Expr, Function, Handler, Layer, Operation, Param, Program, Refusal, Service, Type } from "./model.ts"
import { strip, Unsupported } from "./types.ts"

const S = ts.SyntaxKind, F = ts.TypeFlags
/** Combinators that take an effect, with the arguments understood besides it. More would be options, which are refused. */
const ARITY: Record<string, number> = {
  map: 1, flatMap: 1, andThen: 1, tap: 1, as: 1, asVoid: 0, catchTag: 2, catchTags: 1, catch: 1, orElseSucceed: 1, exit: 0, option: 0,
  ensuring: 1, retry: 1, repeat: 1, provide: 1, delay: 1, match: 1, zip: 1, race: 1, raceFirst: 1
}
/** An effect in the middle of a pipe: how to run it and its type so far. */
interface Self { readonly run: () => Expr; readonly type: ts.Type }

export class Reader extends Code {
  private functions = new Map<ts.Node, Function | Unsupported | string>()
  private layers = new Map<ts.Node, Layer | string>()
  private services = new Map<string, Service>()
  private names = new Set<string>(["main"])
  /** `const x = Effect..` is written out where it runs. */
  private effects = new Map<ts.Symbol, ts.Expression>()
  /** `const stock = yield* Stock` */
  private aliases = new Map<ts.Symbol, string>()

  // ---------------------------------------------------------------- running effects

  private args3(t: ts.Type, at: ts.Node) { return this.kind(t) === "Effect" ? this.effectArgs(t, at) : this.no(at, "effect type") }
  private success(e: ts.Expression): ts.Type { return this.args3(this.t(e), e)[0] }
  private generator(e: ts.Expression): ts.FunctionExpression | undefined {
    const x = strip(e), f = this.libCall(x) === "Effect.gen" ? (x as ts.CallExpression).arguments[0] : undefined
    return f && ts.isFunctionExpression(f) && (x as ts.CallExpression).arguments.length === 1 ? f : undefined
  }

  protected override run(e: ts.Expression): Expr {
    const x = strip(e)
    if (ts.isConditionalExpression(x)) return this.choose(x, x.condition, () => this.run(x.whenTrue), () => this.run(x.whenFalse))
    if (ts.isNewExpression(x)) return this.fail(x, x)
    const l = this.lib(x)
    if (l === "Effect.void") return this.unit(x)
    if (l) return this.no(x, l)
    if (ts.isIdentifier(x)) return this.runName(x)
    if (!ts.isCallExpression(x)) return this.no(x, "effect from an object")
    const g = this.generator(x)
    if (g) { const to = this.success(x); return this.nested(() => this.statements(g.body, g.body.statements, (r) => this.value(r, to))) }
    const cl = this.lib(x.expression)
    if (cl === "effect.pipe" || cl === "Function.pipe") return this.pipeline(x, x.arguments[0]!, x.arguments.slice(1), 1)
    if (cl) {
      const [mod, f] = cl.split(".") as [string, string], a = x.arguments, first = a[0]
      if (mod === "Effect" && f in ARITY && first && this.isEffect(first) && !(["zip", "race", "raceFirst"].includes(f) && a.length < 2)) return this.combine(f, { run: () => this.run(first), type: this.t(first) }, a.slice(1), this.success(x), x)
      return this.make(mod, f, [...a], x)
    }
    const ty = () => this.type(this.success(x), x)
    if (ts.isPropertyAccessExpression(x.expression)) {
      const o = x.expression.expression, m = x.expression.name.text
      if (m === "pipe") return this.pipeline(x, o, x.arguments, 0)
      const s = ts.isIdentifier(o) ? this.sym(o) : undefined, service = s && this.aliases.get(s)
      if (service) return this.node(x, ty(), { Operation: { service, name: m, args: this.arguments(this.checker.getResolvedSignature(x)!, x.arguments, x) } })
      return this.no(x, `effect from .${m}()`)
    }
    const d = this.callee(x)
    if (d) { const args = this.arguments(this.checker.getResolvedSignature(x)!, x.arguments, x); return this.node(x, ty(), { Call: { name: this.need(d, x), args } }) }
    return this.no(x, "effect from a computed function")
  }
  private runName(x: ts.Identifier): Expr {
    const s = this.sym(x), written = s && this.effects.get(s)
    if (written) return this.run(written)
    const v = s && this.vars.get(s)
    if (v) { const e = v(); if (typeof e.ty === "object" && "Action" in e.ty) return this.node(x, this.renewed(e.ty.Action.value), { Run: { id: (e.kind as { Var: { id: number } }).Var.id } }) }
    const d = s?.valueDeclaration
    if (d && ts.isVariableDeclaration(d) && this.inFiles(d) && ts.isSourceFile(d.parent.parent.parent)) return this.node(x, this.type(this.success(x), x), { Call: { name: this.need(d, x), args: [] } })
    return this.no(x, this.isEffect(x) ? `effect ${x.text}` : `yield* of ${this.show(this.t(x)).slice(0, 40)}`)
  }
  private fail(e: ts.Expression, at: ts.Node): Expr { return this.node(at, "Never", { Fail: { error: this.failure(e) } }) }
  /** Text and numbers get a record around them, Blood wants a name for every error. */
  private failure(e: ts.Expression): Expr {
    const x = strip(e), t = this.t(x), text = this.isText(t)
    if (!text && !this.isNumber(t)) return this.value(x, t)
    const name = this.errors(t, x)[0]!.name
    return this.node(x, { Named: { name } }, { Record: { name, fields: [{ name: "error", value: this.value(x, t) }], base: null } })
  }

  /** `a.pipe(f, g(x))` is g(f(a), x): both library styles end in `combine`. The types come from the resolved `pipe`. */
  private pipeline(x: ts.CallExpression, self: ts.Expression, fs: ReadonlyArray<ts.Expression>, skip: number): Expr {
    if (!this.isEffect(self)) return this.no(self, "pipe that starts with a plain value")
    const ps = this.checker.getResolvedSignature(x)?.getParameters() ?? []
    let at: Self = { run: () => this.run(self), type: this.t(self) }
    fs.forEach((e, i) => {
      const f = strip(e), before = at, p = ps[i + skip]
      const l = ts.isCallExpression(f) ? this.lib(f.expression) : this.lib(f)
      if (!l) return this.no(f, "own function in a pipe")
      if (!l.startsWith("Effect.")) return this.no(f, l)
      const s = p && this.checker.getTypeOfSymbolAtLocation(p, x).getCallSignatures()[0], q = s?.getParameters()[0]
      const type = s?.getReturnType() ?? this.no(f, "pipe type"), from = i === 0 || !q ? before.type : this.checker.getTypeOfSymbolAtLocation(q, x)
      const known = this.args3(type, f)[0]
      at = { run: () => this.combine(l.slice(7), { run: before.run, type: from }, ts.isCallExpression(f) ? [...f.arguments] : [], known, f), type }
    })
    return at.run()
  }

  private make(mod: string, f: string, a: ts.Expression[], x: ts.CallExpression): Expr {
    const first = a[0], to = () => this.success(x), ty = () => this.type(to(), x)
    if (mod === "Console" && f === "log") {
      if (a.length !== 1) return this.no(x, "Console.log with several values")
      return this.node(x, "Unit", { Print: { text: this.text(first!) } })
    }
    if (mod === "Ref") return this.ref(f, a, x)
    if (mod !== "Effect") return this.no(x, `${mod}.${f}`)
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
        const xs = strip(first!), limit = this.together(a[1], ["concurrency"]), t = to()
        if (!ts.isArrayLiteralExpression(xs) || xs.elements.some(ts.isSpreadElement) || xs.elements.length < 2) return this.no(x, "Effect.all of a computed collection")
        if (limit && limit !== "unbounded" && !(ts.isNumericLiteral(limit) && Number(limit.text) >= xs.elements.length)) return this.no(x, "Effect.all with fewer at a time than it has effects")
        const parts = xs.elements.map((e) => this.nested(() => this.run(e)))
        if (limit) return this.node(x, ty(), { Together: { parts } })
        return this.node(x, ty(), this.checker.isTupleType(t) ? { Tuple: { items: parts } } : { List: { items: parts.map((value) => ({ spread: false, value })) } })
      }
    }
    return this.no(x, `Effect.${f}`)
  }
  private sleep(e: ts.Expression, at: ts.Node): Expr { return this.node(at, "Unit", { Sleep: { milliseconds: this.millis(e) } }) }
  private millis(e: ts.Expression): Expr {
    const x = strip(e), s = ts.isStringLiteral(x) ? /^([\d.]+) (milli|second|minute|hour)s?$/.exec(x.text) : null
    if (s) return this.number(x, Math.round(Number(s[1]) * { milli: 1, second: 1000, minute: 60000, hour: 3600000 }[s[2] as "milli"]))
    return this.isNumber(this.t(x)) ? this.num(x) : this.no(e, "duration")
  }

  /** A `Ref` is a variable of its own. */
  private ref(f: string, a: ts.Expression[], x: ts.CallExpression): Expr {
    const r = strip(a[0] ?? x), v = ts.isIdentifier(r) ? this.vars.get(this.sym(r)!) : undefined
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
    const x = o && strip(o)
    if (!x) return undefined
    if (!ts.isObjectLiteralExpression(x)) return this.no(x, "computed options")
    for (const p of x.properties) if (!p.name || !known.includes(p.name.getText()) || !ts.isPropertyAssignment(p)) return this.no(p, `option ${p.name?.getText() ?? "spread"}`)
    const p = x.properties.find((q) => q.name?.getText() === name)
    return p && ts.isPropertyAssignment(p) ? strip(p.initializer) : undefined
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
    const limit = this.together(options, known), t = this.t(xs), step = strip(f)
    if (this.kind(t) !== "Array") return this.no(x, "Effect.forEach over a non-array")
    if (isLambda(step) && step.parameters.length > 1) return this.no(x, "Effect.forEach with an index")
    const of = this.value(xs, t), bind = this.given(f, 0, "x", this.type(this.args(t)[0]!, x)), body = this.inline(f, [bind], (e) => this.run(e))
    const ty: Type = discard ? "Unit" : this.type(this.success(x), x)
    if (limit) return this.node(x, ty, { EachTogether: { of, bind, body, limit: limit === "unbounded" ? null : this.num(limit) } })
    return this.node(x, ty, discard ? { Each: { bind, of, body } } : { Map: { of, bind, body } })
  }

  private combine(f: string, self: Self, a: ts.Expression[], to: ts.Type, at: ts.Expression): Expr {
    const arity = ARITY[f]
    if (arity === undefined) return this.no(at, `Effect.${f}`)
    if (a.length > arity) return this.no(at, `Effect.${f} with options`)
    if (a.length < arity) return this.no(at, `Effect.${f} without arguments`)
    const [A, E] = this.args3(self.type, at), errors = this.errors(E, at), first = a[0]!, ty = () => this.type(to, at)
    const unit = this.isUnit(A) || (A.flags & F.Never) !== 0, value = (e: ts.Expression) => this.value(e, to)
    const attempt = (body: Expr, handlers: ReadonlyArray<Handler>, cover?: Expr) => this.node(at, ty(), { Attempt: { body, handlers, rest: cover ? { Cover: { value: cover } } : "Pass" } })
    /** `let v = self` and what follows from it. */
    const then = (g: ts.Expression, body: (e: ts.Expression) => Expr): Expr => this.nested(() => {
      const x = strip(g)
      if (unit || (isLambda(x) && x.parameters.length === 0)) {
        if (isLambda(x) && x.parameters.length > 0) return this.no(x, "parameter without a value")
        return this.block(at, [self.run(), this.inline(g, [], body)])
      }
      const v = this.given(g, 0, "value", this.type(A, at)), now = self.run()
      return this.block(at, [this.let(at, v, now), this.inline(g, [v], body)])
    })
    switch (f) {
      case "map": return then(first, value)
      case "flatMap": return then(first, (e) => this.run(e))
      case "andThen": {
        const g = strip(first)
        if (this.isEffect(g)) return this.block(at, [self.run(), this.nested(() => this.run(g))])
        if (!isLambda(g)) return this.no(g, "andThen with a plain value")
        return then(g, (e) => this.isEffect(e) ? this.run(e) : value(e))
      }
      case "tap": return this.nested(() => {
        const g = strip(first), run = (e: ts.Expression) => this.isEffect(e) ? this.run(e) : this.no(e, "tap with a plain value")
        if (unit) return this.block(at, [self.run(), this.isEffect(g) ? this.run(g) : this.inline(g, [], run), this.unit(at)])
        const v = this.given(g, 0, "value", this.type(A, at)), now = self.run()
        return this.block(at, [this.let(at, v, now), this.isEffect(g) ? this.run(g) : this.inline(g, [v], run), this.use(at, v)])
      })
      case "as": { const now = self.run(); return this.block(at, [now, value(first)]) }
      case "asVoid": return this.block(at, [self.run(), this.unit(at)])
      case "zip": { const left = self.run(); return this.node(at, ty(), { Tuple: { items: [left, this.run(first)] } }) }
      case "race": case "raceFirst": {
        // Effect reports the error that came first in time, Blood the one that comes first in the code
        if (f === "race" && (errors.length > 0 || this.errors(this.args3(this.t(first), first)[1], at).length > 0)) return this.no(at, "Effect.race with an effect that can fail")
        const one = this.nested(self.run)
        return this.node(at, ty(), { Race: { first: one, second: this.nested(() => this.run(first)) } })
      }
      case "ensuring": { const body = self.run(); return this.node(at, body.ty, { Finally: { action: this.nested(() => this.run(first)), body } }) }
      case "exit": {
        if (errors.length > 1) return this.no(at, "exit with several error types")
        const ok = this.node(at, ty(), { Ok: { value: self.run() } })
        return errors.length === 0 ? ok : attempt(ok, errors.map(({ name }) => { const bind = this.param("error", { Named: { name } }); return { error: name, bind, body: this.node(at, ty(), { Err: { value: this.use(at, bind) } }) } }))
      }
      case "option": { const some = this.node(at, ty(), { Some: { value: self.run() } }); return errors.length === 0 ? some : attempt(some, [], this.node(at, ty(), "None")) }
      case "orElseSucceed": { const now = self.run(); return errors.length === 0 ? now : attempt(now, [], this.inline(first, [], value)) }
      case "catchTag": {
        const tag = strip(first)
        if (!ts.isStringLiteral(tag)) return this.no(at, "catchTag with a computed tag")
        return attempt(self.run(), [this.handler(errors, tag.text, a[1]!, at, (e) => this.run(e))])
      }
      case "catchTags": {
        const o = strip(first)
        if (!ts.isObjectLiteralExpression(o)) return this.no(at, "catchTags with computed handlers")
        const now = self.run()
        return attempt(now, o.properties.map((p) => ts.isPropertyAssignment(p) ? this.handler(errors, p.name.getText(), p.initializer, at, (e) => this.run(e)) : this.no(p, "handler")))
      }
      case "catch": {
        const now = self.run(), g = strip(first)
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
      case "retry": { const times = this.times(first, true); return this.node(at, ty(), { Retry: { times, body: self.run() } }) }
      case "repeat": return this.nested(() => {
        const to = this.times(first, false), n = () => this.type(this.checker.getNumberType(), at), i = this.param("i", n()), zero = this.number(at, 0)
        const count = (body: Expr) => this.node(at, "Unit", { Count: { bind: i, from: zero, to, last: false, body } })
        if (unit) { const now = self.run(); return this.block(at, [now, count(self.run()), this.unit(at)]) }
        const last = this.param("last", this.type(A, at)), now = self.run()
        return this.block(at, [this.let(at, last, now), count(this.node(at, "Unit", { Set: { place: this.use(at, last), op: null, value: self.run() } })), this.use(at, last)])
      })
      case "delay": { const wait = this.sleep(first, at); return this.block(at, [wait, self.run()]) }
      case "provide": { const layers = this.layerNames(first), body = self.run(); return this.node(at, body.ty, { Provide: { layers, body } }) }
    }
    return this.no(at, `Effect.${f}`)
  }
  private handler(errors: ReadonlyArray<{ readonly name: string; readonly type: ts.Type }>, tag: string | undefined, f: ts.Expression, at: ts.Node, body: (e: ts.Expression) => Expr): Handler {
    const e = errors.find((x) => tag === undefined || this.tag(x.type) === tag) ?? this.no(at, `error ${tag}`)
    const bind = this.given(f, 0, "error", { Named: { name: e.name } }), x = strip(f)
    if (!this.isText(e.type) && !this.isNumber(e.type)) return { error: e.name, bind, body: this.inline(f, isLambda(x) && x.parameters.length === 0 ? [] : [bind], body) }
    // plain text or a number sits in the record around it
    if (!isLambda(x)) return this.no(x, "handler passed by name")
    const plain = () => this.node(at, this.type(e.type, at), { Field: { of: this.use(at, bind), name: "error" } })
    return { error: e.name, bind, body: this.inline(x, x.parameters.length === 0 ? [] : [plain], body) }
  }
  /** Repeating with a schedule gives the schedule's output instead of the effect's, so only retry takes one. */
  private times(e: ts.Expression, schedule: boolean): Expr {
    const x = strip(e)
    if (schedule && this.libCall(x) === "Schedule.recurs") return this.num((x as ts.CallExpression).arguments[0]!)
    if (!ts.isObjectLiteralExpression(x) || x.properties.length !== 1 || x.properties[0]!.name?.getText() !== "times") return this.no(x, "schedule")
    return this.num(this.option(x, "times", ["times"])!)
  }
  protected override effectArg(a: ts.Expression, p: ts.Type, at: ts.Node): Expr {
    const body = this.nested(() => this.run(a))
    if (this.errors(this.effectArgs(p, at)[1], at).length > 1) return this.no(at, "effect parameter with several error types")
    return body
  }

  // ---------------------------------------------------------------- library functions on values

  protected override library(l: string, x: ts.CallExpression, want: ts.Type): Expr {
    const a = x.arguments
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
      if (!a[0]) return this.no(x, l)
      const self = a[0]
      return this.onOption(f, { value: () => this.value(self, this.t(self)), type: this.t(self) }, a.slice(1), t, x)
    }
    if ((l === "Exit.succeed" || l === "Exit.fail") && a.length === 1) {
      const t = this.kind(want) === "Exit" ? want : this.t(x), ty = this.type(t, x)
      return this.node(x, ty, l === "Exit.succeed" ? { Ok: { value: this.value(a[0]!, this.args(t)[0]!) } } : { Err: { value: this.failure(a[0]!) } })
    }
    if ((l === "Exit.isSuccess" || l === "Exit.isFailure") && a.length === 1) {
      const of = this.value(a[0]!, this.t(a[0]!)), r = of.ty as { Result: { value: Type; error: Type } }, yes = l === "Exit.isSuccess"
      return this.node(x, "Bool", { Match: { of, arms: [{ pattern: { Ok: { bind: this.param("value", r.Result.value) } }, body: this.bool(x, yes) }, { pattern: { Err: { bind: this.param("error", r.Result.error) } }, body: this.bool(x, !yes) }] } })
    }
    return this.no(x, l)
  }
  private optionPipe(self: ts.Expression, fs: ReadonlyArray<ts.Expression>, x: ts.CallExpression, skip: number): Expr {
    const ps = this.checker.getResolvedSignature(x)?.getParameters() ?? []
    let at = { value: () => this.value(self, this.t(self)), type: this.t(self) }
    fs.forEach((e, i) => {
      const f = strip(e), before = at, p = ps[i + skip], l = ts.isCallExpression(f) ? this.lib(f.expression) : this.lib(f)
      if (!l) return this.no(f, "own function in a pipe")
      if (!l.startsWith("Option.")) return this.no(f, l)
      const s = p && this.checker.getTypeOfSymbolAtLocation(p, x).getCallSignatures()[0], type = s?.getReturnType() ?? this.no(f, "pipe type")
      at = { value: () => this.onOption(l.slice(7), before, ts.isCallExpression(f) ? f.arguments : [], type, f), type }
    })
    return at.value()
  }
  private onOption(f: string, self: { value: () => Expr; type: ts.Type }, a: ReadonlyArray<ts.Expression>, to: ts.Type, at: ts.Expression): Expr {
    if (this.kind(self.type) !== "Option") return this.no(at, `Option.${f} here`)
    const of = self.value(), some = () => (of.ty as { Option: { of: Type } }).Option.of, first = a[0]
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
    const x = strip(e), l = this.libCall(x)
    if (l === "Layer.merge" || l === "Layer.mergeAll") return (x as ts.CallExpression).arguments.flatMap((a) => this.layerNames(a))
    const d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
    if (d && ts.isVariableDeclaration(d) && this.inFiles(d) && d.initializer) {
      const i = strip(d.initializer), parts = this.layerParts(i)
      return parts ? [this.layer(d, i, parts)] : this.layerNames(i)
    }
    return this.no(e, "computed layer")
  }
  private layer(d: ts.VariableDeclaration, x: ts.Expression, parts: { tag: ts.Expression; impl: ts.Expression }): string {
    const old = this.layers.get(d), name = (d.name as ts.Identifier).text
    if (old) return typeof old === "string" ? old : old.name
    this.layers.set(d, name)
    try {
      const tag = strip(parts.tag), impl = strip(parts.impl), c = this.sym(tag)?.valueDeclaration
      if (!c || !ts.isClassDeclaration(c) || !ts.isObjectLiteralExpression(impl)) return this.no(x, "layer form")
      const service = this.service(c), declared = this.services.get(service)!, shape = this.checker.getContextualType(impl) ?? this.no(x, "layer form")
      if (impl.properties.length !== declared.operations.length) return this.no(impl, "layer with other members than its service")
      const operations = impl.properties.map((p): Function => {
        const f = ts.isPropertyAssignment(p) ? strip(p.initializer) : undefined, at = declared.operations.find((o) => o.name === p.name?.getText())
        if (!f || !isLambda(f) || !at) return this.no(p, "layer member")
        const s = this.checker.getTypeOfSymbol(this.checker.getPropertyOfType(shape, at.name)!).getCallSignatures()[0]!, r = s.getReturnType()
        return this.fresh(() => {
          // the declared row counts; parameter names are the implementation's
          const params = at.params.map((q, i) => { const own = f.parameters[i]?.name; const v = this.param(own && ts.isIdentifier(own) ? own.text : `_${q.name}`, q.ty); if (own) this.bind(own, v); return v })
          return { name: at.name, file: path.basename(p.getSourceFile().fileName), line: this.line(p), params, result: at.result, fails: at.fails, needs: [], constant: false, body: this.body(f, r) }
        })
      })
      this.layers.set(d, { name, service, operations })
      return name
    } catch (e) { this.layers.delete(d); throw e }
  }

  // ---------------------------------------------------------------- functions

  /** Reads with nothing known from the outside. */
  private fresh<A>(f: () => A): A {
    const old = [this.vars, this.known, this.top, this.effects, this.aliases] as const
    this.vars = new Map(); this.known = new Map(); this.top = true; this.effects = new Map(); this.aliases = new Map()
    try { return f() } finally { [this.vars, this.known, this.top, this.effects, this.aliases] = old }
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
    const init = ts.isVariableDeclaration(d) ? strip(d.initializer!) : undefined, wrapped = this.effectFn(init)
    const n = ts.isFunctionDeclaration(d) ? d : wrapped ?? init!, at = { name, file: path.basename(d.getSourceFile().fileName), line: this.line(d) }
    if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n) && !ts.isFunctionDeclaration(n)) {
      const t = this.t(d.name!), effect = this.isEffect(n), row = this.row(t, n)
      return { ...at, params: [], ...row, constant: !effect, body: effect ? this.whole(n) : this.value(n, t) }
    }
    if (n.typeParameters) return this.no(n, "generic function")
    if ((n.asteriskToken && !wrapped) || n.modifiers?.some((m) => m.kind === S.AsyncKeyword)) return this.no(n, "async or generator function")
    // with `Effect.fn` the effect type is on the wrapped function, not on the generator
    const r = wrapped ? this.t(init!).getCallSignatures()[0]!.getReturnType() : this.checker.getSignatureFromDeclaration(n)!.getReturnType(), row = this.row(r, n)
    const params = n.parameters.map((p) => {
      if (!ts.isIdentifier(p.name) || p.dotDotDotToken || p.initializer) return this.no(p, "parameter form")
      const t = this.t(p), v = this.param(p.name.text, this.kind(t) === "Effect" ? this.action(t, p) : this.type(t, p))
      this.bind(p.name, v)
      return v
    })
    return { ...at, params, ...row, constant: false, body: this.body(n, r) }
  }
  private action(t: ts.Type, p: ts.Node): Type {
    const q = this.row(t, p)
    if (q.needs.length > 0) return this.no(p, "effect parameter with requirements")
    if (q.fails.length > 1) return this.no(p, "effect parameter with several error types")
    return { Action: { value: q.result, errors: q.fails } }
  }

  protected override effectful(e: ts.Expression): Expr | undefined {
    if (!ts.isYieldExpression(e) || !e.expression) return undefined
    return this.run(e.expression)
  }
  protected override declare(d: ts.VariableDeclaration): Expr | undefined {
    const i = d.initializer && strip(d.initializer)
    if (!ts.isIdentifier(d.name)) return this.no(d, "destructuring")
    const s = this.sym(d.name)!, name = d.name.text
    if (i && ts.isYieldExpression(i) && i.expression) {
      const x = strip(i.expression), c = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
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
   * What can't be read is refused by itself, together with whatever calls it.
   */
  read(file: ts.SourceFile, name: string, native: boolean, all: boolean): { program: Program; refused: Refusal[]; layerOf: Map<string, string> } {
    const refused = new Map<string, Refusal>(), layerOf = new Map<string, string>()
    const guard = <A>(within: string, f: () => A): A | undefined => {
      try { return f() } catch (e) {
        if (!(e instanceof Unsupported)) throw e
        refused.set(`${e.file}:${e.line}:${e.why}:${all ? within : ""}`, { file: e.file, line: e.line, why: e.why, within })
        return undefined
      }
    }
    const last = file.statements.filter((s) => ts.isExpressionStatement(s))
    const main = last.length > 0 && !all ? guard("main", () => this.main(file, last)) : undefined
    // reading stops at the first problem of a function, the other functions may have more
    const more = refused.size > 0 ? this.reached(file, last) : new Set<ts.Node>()
    for (const s of file.statements) for (const d of ts.isFunctionDeclaration(s) ? [s] : ts.isVariableStatement(s) ? s.declarationList.declarations : []) {
      if (!all && last.length > 0 && !more.has(d) || !d.name || !ts.isIdentifier(d.name)) continue
      const id = d.name.text, init = ts.isVariableDeclaration(d) && d.initializer ? strip(d.initializer) : undefined, parts = init && this.layerParts(init)
      if (parts) guard(id, () => { this.layer(d as ts.VariableDeclaration, init, parts); layerOf.set((this.layers.get(d) as Layer).service, id) })
      else if (ts.isFunctionDeclaration(d) || init && (isLambda(init) || this.effectFn(init))) guard(id, () => this.need(d, d))
    }
    const order = [...this.functions].flatMap(([d, f]) => typeof f === "object" && !(f instanceof Unsupported) ? [{ d, f }] : []).sort((a, b) => a.d.pos - b.d.pos).map((x) => x.f)
    const program: Program = {
      name, native, types: [...this.decls.values()], services: [...this.services.values()], layers: [...this.layers.values()].flatMap((l) => typeof l === "string" ? [] : [l]),
      functions: main ? [...order, main] : order, next: this.next()
    }
    return { program: complete(program), refused: [...refused.values()], layerOf }
  }
  /** The declarations of `file` that something in `from` leads to. */
  private reached(file: ts.SourceFile, from: ReadonlyArray<ts.Node>): Set<ts.Node> {
    const found = new Set<ts.Node>()
    const visit = (n: ts.Node): void => {
      const d = ts.isIdentifier(n) ? this.sym(n)?.valueDeclaration : undefined
      if (d && d.getSourceFile() === file && !found.has(d)) { found.add(d); visit(d) }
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
        const x = strip(s.expression), l = this.libCall(x)
        if (!l || !["Effect.runPromise", "Effect.runSync", "Effect.runFork"].includes(l)) return this.no(s, "top-level statement")
        const a = (x as ts.CallExpression).arguments[0]!
        for (const e of this.errors(this.args3(this.t(a), a)[1], a)) fails.add(e.name)
        return this.run(a)
      })
      return { name: "main", file: path.basename(file.fileName), line: this.line(last[0]!), params: [], result: "Unit", fails: [...fails].sort(), needs: [], constant: false, body: this.block(file, [...steps, this.unit(last[0]!)]) }
    })
  }
}

/** What a piece of the model mentions. */
const mentions = (v: unknown, see: (kind: "call" | "layer" | "type" | "service", name: string) => void): void => {
  if (Array.isArray(v)) return v.forEach((x) => mentions(x, see))
  if (typeof v !== "object" || v === null) return
  for (const [k, x] of Object.entries(v)) {
    const y = x as { name?: string; service?: string; layers?: string[] }
    if (k === "Call") see("call", y.name!)
    if (k === "Named") see("type", y.name!.split(".")[0]!)
    if (k === "Operation") see("service", y.service!)
    if (k === "Provide") y.layers!.forEach((l) => see("layer", l))
    if ((k === "fails" || k === "errors") && Array.isArray(x)) x.forEach((e: string) => see("type", e))
    if (k === "needs" && Array.isArray(x)) x.forEach((e: string) => see("service", e))
    mentions(x, see)
  }
}
/** The program without functions that call something that isn't there, and without types nobody uses. */
export const complete = (p: Program): Program => {
  let functions = p.functions, layers = p.layers
  for (;;) {
    const names = new Set(functions.map((f) => f.name)), given = new Set(layers.map((l) => l.name))
    const whole = (x: unknown) => { let ok = true; mentions(x, (k, n) => { if (k === "call" && !names.has(n) || k === "layer" && !given.has(n)) ok = false }); return ok }
    const f = functions.filter(whole), l = layers.filter(whole)
    if (f.length === functions.length && l.length === layers.length) break
    functions = f; layers = l
  }
  const types = new Set<string>(), services = new Set<string>(layers.map((l) => l.service)), see = (v: unknown): void => mentions(v, (k, n) => {
    if (k === "service") services.add(n)
    if (k !== "type" || types.has(n)) return
    types.add(n)
    see(p.types.find((t) => t.name === n))
  })
  see(functions); see(layers)
  for (const s of p.services) if (services.has(s.name)) see(s)
  return { ...p, functions, layers, types: p.types.filter((t) => types.has(t.name)), services: p.services.filter((s) => services.has(s.name)) }
}
