// Finds effects whose result depends on how Effect runs them at the same time: one after the other until they wait, and stopped
// as soon as they aren't needed. Blood uses threads and lets them finish.
import ts from "typescript"
import { typeArgs } from "./numbers.ts"

const S = ts.SyntaxKind
const WRITES = new Set(["push", "pop", "sort", "reverse", "splice", "shift", "unshift", "fill", "copyWithin"])
const strip = (n: ts.Expression): ts.Expression => ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) ? strip(n.expression) : n
const root = (n: ts.Expression): ts.Expression => { const x = strip(n); return ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) ? root(x.expression) : x }

/** What the check asks the converter. */
interface Reader {
  readonly checker: ts.TypeChecker
  lib(n: ts.Expression): string | undefined
  sym(n: ts.Node): ts.Symbol | undefined
  t(n: ts.Node): ts.Type
  kind(t: ts.Type): string
  inFiles(n: ts.Node | undefined): boolean
}

/** What running a piece of code can do. */
interface Facts {
  readonly prints: boolean
  readonly changes: boolean
  /** Runs code that isn't known here. */
  readonly unknown: boolean
  readonly waits: boolean
  /** Waits in every case, before it can end. */
  readonly surely: boolean
  /** May end before the code after it. */
  readonly ends: boolean
  /** Waits in a loop or a recursion that nothing limits. */
  readonly endless: boolean
  readonly recursive: boolean
}
const NONE: Facts = { prints: false, changes: false, unknown: false, waits: false, surely: false, ends: false, endless: false, recursive: false }
const ANY: Facts = { ...NONE, prints: true, changes: true, unknown: true, waits: true, ends: true, endless: true }
const then = (a: Facts, b: Facts): Facts => ({
  prints: a.prints || b.prints, changes: a.changes || b.changes, unknown: a.unknown || b.unknown, waits: a.waits || b.waits,
  surely: a.surely || (!a.ends && b.surely), ends: a.ends || b.ends, endless: a.endless || b.endless, recursive: a.recursive || b.recursive
})
const maybe = (a: Facts): Facts => ({ ...a, surely: false })

export class Concurrency {
  /** Every place that must not be converted, with the reason. */
  readonly found = new Map<ts.Node, string>()
  private known = new Map<ts.Node, Facts>()
  /** The code being looked at. What is declared inside belongs to it alone. */
  private scope!: ts.Node
  /** What a name stands for in the services of the program. */
  private members = new Map<string, ts.Node[]>()

  constructor(private readonly c: Reader, files: ReadonlyArray<ts.SourceFile>) {
    for (const f of files) this.collect(f)
    for (const f of files) this.look(f)
  }
  private collect(n: ts.Node): void {
    const v = ts.isPropertyAssignment(n) ? n.initializer : ts.isMethodDeclaration(n) || ts.isShorthandPropertyAssignment(n) ? n : undefined
    if (v) { const k = (n as ts.PropertyAssignment).name.getText(); this.members.set(k, [...this.members.get(k) ?? [], v]) }
    ts.forEachChild(n, (c) => this.collect(c))
  }

  // ---------------------------------------------------------------- where effects run at the same time

  private look(n: ts.Node): void {
    if (ts.isCallExpression(n)) {
      const l = this.c.lib(n.expression), a = n.arguments
      if ((l === "Effect.race" || l === "Effect.raceFirst") && a[0]) this.race(n, this.before(n) ?? [a[0]], a[this.before(n) ? 0 : 1])
      if (l === "Effect.forEach" && a[1] && this.concurrent(a[2])) this.group(n, [this.run(a[1])], this.fails(n) ? 2 : 0)
      if (l === "Effect.all" && a[0] && this.concurrent(a[1])) {
        const list = strip(a[0]), xs = ts.isArrayLiteralExpression(list) ? [...list.elements] : undefined
        this.group(n, (xs ?? [list]).map((x) => this.run(x)), xs ? xs.filter((x) => this.fails(x)).length : 2)
      }
    }
    ts.forEachChild(n, (c) => this.look(c))
  }
  /** The effect a step of a pipe works on. */
  private before(n: ts.CallExpression): ts.Expression[] | undefined {
    const p = n.parent
    if (!ts.isCallExpression(p) || !p.arguments.includes(n)) return undefined
    const steps = p.arguments.slice(0, p.arguments.indexOf(n))
    if (this.isPipe(p)) return [(p.expression as ts.PropertyAccessExpression).expression, ...steps]
    return this.c.lib(p.expression)?.endsWith(".pipe") ? steps : undefined
  }
  private isPipe(n: ts.CallExpression): boolean { return ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "pipe" && !this.c.lib(n.expression) }
  private concurrent(options: ts.Expression | undefined): boolean {
    const o = options && strip(options)
    if (!o) return false
    const p = ts.isObjectLiteralExpression(o) ? o.properties.find((x) => x.name?.getText() === "concurrency") : undefined
    return !!p && !(ts.isPropertyAssignment(p) && strip(p.initializer).getText() === "1")
  }
  private race(n: ts.Node, first: ReadonlyArray<ts.Expression>, second: ts.Expression | undefined): void {
    const a = first.map((x) => this.run(x)).reduce(then, NONE), b = second ? this.run(second) : NONE
    if (this.shared(n, [a, b])) return
    if (a.endless || b.endless) this.found.set(n, "race with an effect that waits in an endless loop")
    else if (!a.surely && !b.surely) this.found.set(n, "race between effects that can both finish without waiting")
  }
  private group(n: ts.Node, xs: ReadonlyArray<Facts>, failing: number): void {
    if (this.shared(n, xs) || failing === 0) return
    if (xs.some((x) => x.endless)) this.found.set(n, "effects at the same time, where one can fail and one waits in an endless loop")
    else if (failing > 1 && xs.some((x) => x.waits)) this.found.set(n, "effects at the same time that wait and can fail")
  }
  private shared(n: ts.Node, xs: ReadonlyArray<Facts>): boolean {
    const why = xs.some((x) => x.unknown) ? "effects at the same time, one of them passed in from outside"
      : xs.some((x) => x.prints) ? "effects at the same time that print"
      : xs.some((x) => x.changes) ? "effects at the same time that change something they share" : undefined
    if (why) this.found.set(n, why)
    return !!why
  }

  // ---------------------------------------------------------------- what code does

  private within(n: ts.Node, go: () => Facts): Facts {
    const old = this.scope
    this.scope = n
    try { return go() } finally { this.scope = old }
  }
  private isEffect(t: ts.Type): boolean { return this.c.kind(t) === "Effect" }
  private givesEffect(t: ts.Type): boolean { return this.isEffect(t) || t.getCallSignatures().some((s) => this.isEffect(s.getReturnType())) }
  private fails(n: ts.Node): boolean {
    return this.canFail(this.c.t(n))
  }
  private canFail(t: ts.Type): boolean {
    return !this.isEffect(t) || (t.isUnion() ? t.types : [t]).some((x) => { const e = typeArgs(this.c.checker, x)[1]; return !e || !(e.flags & ts.TypeFlags.Never) })
  }
  /** Runs an effect, or a function that returns one. */
  private run(e: ts.Expression): Facts {
    const x = strip(e)
    return this.within(x, () => ts.isArrowFunction(x) || ts.isFunctionExpression(x) ? this.body(x) : this.facts(x))
  }
  /** A `return` ends only the function it is in. */
  private body(f: ts.FunctionLikeDeclaration): Facts {
    const r = f.body ? this.facts(f.body) : ANY
    return { ...r, ends: this.returnsFailure(f) }
  }
  private returnsFailure(f: ts.FunctionLikeDeclaration): boolean {
    const g = ts.isCallExpression(f.parent) && this.c.lib(f.parent.expression)?.startsWith("Effect.") ? f.parent : undefined
    if (g) return this.fails(g)
    const r = this.c.checker.getSignatureFromDeclaration(f)?.getReturnType()
    return !!r && this.isEffect(r) && this.canFail(r)
  }
  /** The code behind a name, looked at once. */
  private named(d: ts.Node): Facts {
    const old = this.known.get(d)
    if (old) return old
    this.known.set(d, { ...NONE, recursive: true })
    const v = ts.isVariableDeclaration(d) ? d.initializer : d
    let r = !v ? ANY : this.within(d, () => ts.isFunctionLike(v) ? this.body(v as ts.FunctionLikeDeclaration) : this.facts(v))
    if (r.recursive && r.waits) r = { ...r, endless: true }
    this.known.set(d, r)
    return r
  }
  private name(n: ts.Identifier): Facts {
    if (!this.givesEffect(this.c.t(n)) && !this.c.t(n).getCallSignatures().length) return NONE
    const d = this.c.sym(n)?.valueDeclaration
    if (!d || !this.c.inFiles(d) || ts.isClassDeclaration(d)) return NONE
    if (ts.isFunctionDeclaration(d) || (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.initializer && !ts.isYieldExpression(d.initializer))) return this.called(n, this.named(d))
    return this.givesEffect(this.c.t(n)) ? ANY : NONE
  }
  /** A function that is only handed on may never run. */
  private called(n: ts.Expression, f: Facts): Facts {
    return this.isEffect(this.c.t(n)) || (ts.isCallExpression(n.parent) && n.parent.expression === n) ? f : maybe(f)
  }
  private member(n: ts.PropertyAccessExpression): Facts {
    const xs = this.members.get(n.name.text)
    if (!xs) return ANY
    const each = xs.map((x) => ts.isShorthandPropertyAssignment(x) ? this.name(x.name) : this.named(x))
    return this.called(n, { ...each.reduce(then, NONE), surely: each.every((x) => x.surely) })
  }
  private outside(target: ts.Expression): boolean {
    const x = root(target), d = ts.isIdentifier(x) ? this.c.sym(x)?.valueDeclaration : undefined
    return !d || d.getSourceFile() !== this.scope.getSourceFile() || d.pos < this.scope.pos || d.end > this.scope.end
  }
  private all(n: ts.Node): Facts {
    let r = NONE
    ts.forEachChild(n, (c) => { r = then(r, this.facts(c)) })
    return r
  }
  private write(n: ts.Node, target: ts.Expression): Facts { return { ...this.all(n), changes: this.outside(target) || this.all(n).changes } }

  private facts(n: ts.Node): Facts {
    if (ts.isTypeNode(n)) return NONE
    if (ts.isIdentifier(n)) return this.name(n)
    if (ts.isShorthandPropertyAssignment(n)) return this.name(n.name)
    if (ts.isPropertyAssignment(n)) return this.facts(n.initializer)
    // a function or an effect counts where it is used
    if (ts.isFunctionDeclaration(n)) return NONE
    if (ts.isVariableDeclaration(n)) return n.initializer && !this.givesEffect(this.c.t(n.name)) ? this.facts(n.initializer) : NONE
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const p = n.parent, l = ts.isCallExpression(p) ? this.c.lib(p.expression) ?? (ts.isCallExpression(p.expression) ? this.c.lib(p.expression.expression) : undefined) : undefined
      return ["Effect.gen", "Effect.suspend", "Effect.sync", "Effect.fn", "Effect.fnUntraced"].includes(l ?? "") ? this.body(n) : maybe(this.body(n))
    }
    if (ts.isIfStatement(n)) return [maybe(this.facts(n.thenStatement)), n.elseStatement ? maybe(this.facts(n.elseStatement)) : NONE].reduce(then, this.facts(n.expression))
    if (ts.isConditionalExpression(n)) {
      const a = this.facts(n.whenTrue), b = this.facts(n.whenFalse)
      return then(this.facts(n.condition), { ...then(a, b), surely: a.surely && b.surely })
    }
    if (ts.isSwitchStatement(n) || ts.isTryStatement(n)) return maybe(this.all(n))
    if (ts.isIterationStatement(n, false)) {
      const r = maybe(this.all(n))
      return r.waits && !ts.isForOfStatement(n) && !ts.isForInStatement(n) ? { ...r, endless: true } : r
    }
    if (ts.isReturnStatement(n) || ts.isThrowStatement(n)) return { ...this.all(n), ends: true }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === S.PlusPlusToken || n.operator === S.MinusMinusToken)) return this.write(n, n.operand)
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.kind
      if (op >= S.FirstAssignment && op <= S.LastAssignment) return this.write(n, n.left)
      if ([S.AmpersandAmpersandToken, S.BarBarToken, S.QuestionQuestionToken].includes(op)) return then(this.facts(n.left), maybe(this.facts(n.right)))
    }
    if (ts.isYieldExpression(n)) return { ...this.all(n), ends: this.all(n).ends || !!n.expression && ts.isNewExpression(strip(n.expression)) }
    if (ts.isPropertyAccessExpression(n)) return this.c.lib(n) ? NONE : this.givesEffect(this.c.t(n)) ? then(this.facts(n.expression), this.member(n)) : this.facts(n.expression)
    if (ts.isCallExpression(n)) return this.call(n)
    return this.all(n)
  }
  private call(n: ts.CallExpression): Facts {
    const l = this.c.lib(n.expression), a = n.arguments
    if (this.isPipe(n)) return [...a].map((x) => this.facts(x)).reduce(then, this.facts((n.expression as ts.PropertyAccessExpression).expression))
    const r = this.all(n)
    if (!l) {
      const o = ts.isPropertyAccessExpression(n.expression) && WRITES.has(n.expression.name.text) ? n.expression.expression : undefined
      return o && this.c.checker.isArrayType(this.c.checker.getTypeAtLocation(o)) && this.outside(o) ? { ...r, changes: true } : r
    }
    if (l.startsWith("Console.") || l.startsWith("js.console.")) return { ...r, prints: true }
    if (l === "Effect.sleep" || l === "Effect.delay") return { ...r, waits: true, surely: true }
    if (l === "Effect.fail" || l === "Effect.failSync") return { ...r, ends: true }
    if (l.startsWith("Ref.") && !["Ref.get", "Ref.make"].includes(l) && a[0] && this.outside(a[0])) return { ...r, changes: true }
    return r
  }
}
