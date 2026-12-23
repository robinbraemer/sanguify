// Reads plain TypeScript: expressions and statements.
import ts from "typescript"
import type { Arm, Expr, Given, Kind, MathOp, Op, Param, Pattern, Type } from "./model.ts"
import { Types } from "./types.ts"

const S = ts.SyntaxKind, F = ts.TypeFlags
export type Lambda = ts.ArrowFunction | ts.FunctionExpression
export const isLambda = (e: ts.Node): e is Lambda => ts.isArrowFunction(e) || ts.isFunctionExpression(e)
/** Reads the expression a function gives back. */
export type End = (e: ts.Expression) => Expr
/** A value or an effect in the middle of a pipe: how to get or run it, and its type so far. */
export interface Ready { readonly make: () => Expr; readonly type: ts.Type }
/** A question that also says what a value is: `Option.isSome(x)`, `x !== undefined`, `x._tag === "A"`. */
interface Test { readonly of: ts.Expression; readonly yes: boolean; readonly tag?: string }

const OPS: { readonly [k: number]: Op } = {
  [S.PlusToken]: "Add", [S.MinusToken]: "Subtract", [S.AsteriskToken]: "Multiply", [S.SlashToken]: "Divide", [S.PercentToken]: "Remainder",
  [S.LessThanToken]: "Less", [S.LessThanEqualsToken]: "LessEqual", [S.GreaterThanToken]: "Greater", [S.GreaterThanEqualsToken]: "GreaterEqual",
  [S.PlusEqualsToken]: "Add", [S.MinusEqualsToken]: "Subtract", [S.AsteriskEqualsToken]: "Multiply", [S.SlashEqualsToken]: "Divide", [S.PercentEqualsToken]: "Remainder"
}
const MATH: Record<string, MathOp> = {
  "js.Math.floor": "Floor", "js.Math.ceil": "Ceil", "js.Math.trunc": "Trunc", "js.Math.round": "Round", "js.Math.sqrt": "Sqrt", "js.Math.abs": "Abs",
  "js.Math.max": "Max", "js.Math.min": "Min", "js.Number.isInteger": "IsInteger", "js.Number.isFinite": "IsFinite"
}
/** A type without its number slots, to compare two. */
const plain = (t: Type): string => JSON.stringify(t, (k, v) => k === "slot" ? 0 : v)
/** The declared type of an option that is there, for the arms of a match. */
const inner = (t: Type): Type => typeof t === "object" && "Option" in t ? t.Option.of : "Unit"

/** The declaration a name in a pattern belongs to. */
const root = (d: ts.Declaration | undefined): ts.Declaration | undefined => d && ts.isBindingElement(d) ? root(d.parent.parent) : d

export abstract class Code extends Types {
  /** What a variable stands for. */
  protected vars = new Map<ts.Symbol, () => Expr>()
  /** Values known from a check before: the place and what holds it. */
  protected known = new Map<string, () => Expr>()
  protected symbols = new Map<ts.Symbol, number>()
  private places = 0
  /** May `return` leave the function here? */
  protected top = true

  /** Runs an effect. */
  protected abstract run(e: ts.Expression): Expr
  /** An effect as an argument. */
  protected abstract need(d: ts.Node, at: ts.Node): string
  protected abstract effectful(e: ts.Expression): Expr | undefined
  protected abstract declare(d: ts.VariableDeclaration): Expr | undefined
  protected abstract library(l: string, x: ts.CallExpression, want: ts.Type): Expr
  /** Converts a call with an entry of the library. */
  protected abstract entry(key: string, args: ReadonlyArray<ts.Expression | Ready>, to: ts.Type, at: ts.Expression): Expr
  protected abstract effectArg(a: ts.Expression, p: ts.Type, at: ts.Node): Expr
  /** A function as an argument. */
  protected abstract lambda(a: ts.Expression, p: ts.Type, at: ts.Node): Expr
  protected abstract generic(d: ts.Node, x: ts.CallExpression): Expr

  // ---------------------------------------------------------------- building

  protected node(at: ts.Node, ty: Type, kind: Kind): Expr { return { id: this.next(), line: this.line(at), ty, kind } }
  /** `self` and `as` are no names in Blood. */
  protected param(name: string, ty: Type): Param {
    const list = typeof ty === "object" && "List" in ty, option = typeof ty === "object" && "Option" in ty
    return { id: this.next(), name: name !== "self" && name !== "as" ? name : list ? "items" : option ? "option" : "value", ty }
  }
  protected use(at: ts.Node, p: Param): Expr { return this.node(at, p.ty, { Var: { id: p.id } }) }
  protected block(at: ts.Node, steps: ReadonlyArray<Expr>): Expr {
    if (steps.length === 1 && !(typeof steps[0]!.kind === "object" && "Let" in steps[0]!.kind)) return steps[0]!
    return this.node(at, steps.some((s) => s.ty === "Never") ? "Never" : steps.at(-1)?.ty ?? "Unit", { Block: { steps } })
  }
  protected let(at: ts.Node, bind: Param, value: Expr): Expr { return this.node(at, "Unit", { Let: { bind, value } }) }
  protected unit(at: ts.Node): Expr { return this.node(at, "Unit", "Unit") }
  protected bool(at: ts.Node, value: boolean): Expr { return this.node(at, "Bool", { Bool: { value } }) }
  protected number(at: ts.Node, v: number): Expr {
    const text = Number.isInteger(v) && Math.abs(v) < 1e21 ? BigInt(v).toString() : String(v).replace("e+", "e")
    return this.node(at, this.type(this.checker.getNumberType(), at), { Number: { text } })
  }
  protected string(at: ts.Node, value: string): Expr {
    if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(value)) return this.no(at, "half a character in a string")
    return this.node(at, "Text", { Text: { value } })
  }
  /** Runs `f` and forgets the names it brings. */
  protected scoped<A>(f: () => A): A {
    const vars = this.vars, known = this.known, top = this.top
    this.vars = new Map(vars); this.known = new Map(known)
    try { return f() } finally {
      // what a branch has overwritten is unknown behind it as well
      for (const k of known.keys()) if (!this.known.has(k)) known.delete(k)
      this.vars = vars; this.known = known; this.top = top
    }
  }
  protected nested<A>(f: () => A): A { return this.scoped(() => { this.top = false; return f() }) }
  protected bind(name: ts.Node, p: Param): void { const s = this.sym(name); if (s) this.vars.set(s, () => this.use(name, p)) }
  /** From here on `s` is another place than before. */
  protected another(s: ts.Symbol): void { this.symbols.set(s, this.places++) }
  /** The same text for the same place, whatever function it is mentioned in. */
  protected placed(e: ts.Expression): string {
    const x = this.strip(e), s = ts.isIdentifier(x) ? this.sym(x) : undefined
    if (s) { if (!this.symbols.has(s)) this.another(s); return `#${this.symbols.get(s)}` }
    if (ts.isPropertyAccessExpression(x)) return `${this.placed(x.expression)}.${x.name.text}`
    return ts.isElementAccessExpression(x) ? `${this.placed(x.expression)}[${this.placed(x.argumentExpression)}]` : x.getText()
  }
  /** After `place = ..` nothing is known about it any more. */
  private forget(place: ts.Expression): void {
    const text = this.placed(place)
    for (const k of [...this.known.keys()]) if (k === text || k.startsWith(`${text}.`) || k.startsWith(`${text}[`)) this.known.delete(k)
  }
  /** A loop starts again with what its body has overwritten. */
  private forgetIn(body: ts.Node): void {
    if (ts.isBinaryExpression(body) && body.operatorToken.kind >= S.FirstAssignment && body.operatorToken.kind <= S.LastAssignment) this.forget(body.left)
    if ((ts.isPrefixUnaryExpression(body) || ts.isPostfixUnaryExpression(body)) && [S.PlusPlusToken, S.MinusMinusToken].includes(body.operator)) this.forget(body.operand)
    ts.forEachChild(body, (c) => this.forgetIn(c))
  }

  // ---------------------------------------------------------------- values

  private isRegex(e: ts.Expression): boolean { return this.t(e).symbol?.name === "RegExp" }
  isEffect(e: ts.Node): boolean { return this.kind(this.t(e)) === "Effect" }
  protected isPlace(e: ts.Expression): boolean { const x = this.strip(e); return ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) }
  protected context(e: ts.Expression): ts.Type {
    const c = this.checker.getContextualType(e)
    return c && !(c.flags & (F.TypeParameter | F.Any | F.Unknown)) ? c : this.t(e)
  }

  /** `e` for a place of the type `want`. */
  value(e: ts.Expression, to: ts.Type): Expr {
    const x = this.strip(e), want = this.actual(to)
    this.cast(e)
    if (this.optional(want)) {
      const of = this.checker.getNonNullableType(want)
      if (this.missing(x, want)) return this.node(x, this.type(want, x), "None")
      const own = this.known.has(this.placed(x)) ? false : this.optional(this.declared(x))
      if (!own && !(ts.isConditionalExpression(x))) { const v = this.value(e, of); return this.node(x, { Option: { of: v.ty } }, { Some: { value: v } }) }
    }
    return this.fits(this.plain(x, want), want, x)
  }
  /** The type a place was declared with, whatever has been checked since. */
  private declared(x: ts.Expression): ts.Type {
    const s = ts.isIdentifier(x) ? this.sym(x) : ts.isPropertyAccessExpression(x) ? this.checker.getSymbolAtLocation(x.name) : undefined
    const t = s && this.wide(this.checker.getTypeOfSymbol(s))
    return t && this.optional(t) ? t : this.t(x)
  }
  private cast(e: ts.Expression): void {
    if (ts.isParenthesizedExpression(e)) return this.cast(e.expression)
    // what Effect asserts about its own types still has to fit in the end
    if (ts.isAsExpression(e) && !this.shared(e.getSourceFile()) && !this.checker.isTypeAssignableTo(this.checker.getTypeAtLocation(e.expression), this.checker.getTypeAtLocation(e))) return this.no(e, "type assertion that the checker can't confirm")
    if (ts.isNonNullExpression(e) && this.optional(this.t(e.expression)) && !this.known.has(this.placed(e))) return this.no(e, "`!` on a value that may be missing")
  }
  /** Two types with the same fields are one in TypeScript, but not in Blood. */
  private fits(e: Expr, to: ts.Type, at: ts.Node): Expr {
    const want = this.actual(to)
    if (e.ty === "Never" || want.flags & (F.TypeParameter | F.Any | F.Unknown | F.Void)) return e
    const name = (t: Type): string => {
      if (typeof t === "string") return t
      if ("Named" in t) return t.Named.name.split(".")[0]!
      if ("Option" in t) return `Option<${name(t.Option.of)}>`
      if ("List" in t) return `Array<${name(t.List.of)}>`
      if ("Tuple" in t) return `[${t.Tuple.items.map(name).join(", ")}]`
      return "Number" in t ? "Number" : "Result" in t ? "Exit" : "Effect"
    }
    const a = name(e.ty), b = name(this.type(want, at))
    return a === b || a.includes("Never") || b.includes("Never") ? e : this.no(at, `${a} used as ${b}`)
  }

  protected plain(x: ts.Expression, want: ts.Type): Expr {
    const there = this.known.size > 0 && this.isPlace(x) ? this.known.get(this.placed(x)) : undefined
    if (there) return there()
    if (ts.isNumericLiteral(x)) return this.number(x, Number(x.text))
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return this.string(x, x.text)
    if (ts.isTemplateExpression(x)) return this.text(x)
    if (x.kind === S.TrueKeyword || x.kind === S.FalseKeyword) return this.bool(x, x.kind === S.TrueKeyword)
    if (this.lib(x) === "undefined") return this.unit(x)
    if (x.kind === S.NullKeyword) return this.no(x, "null")
    if (this.isRegex(x)) return this.no(x, "regular expression")
    if (ts.isIdentifier(x)) return this.name(x)
    if (ts.isYieldExpression(x) && x.expression) return this.run(x.expression)
    if (ts.isConditionalExpression(x)) {
      const sure = this.certain(x.condition)
      if (sure !== undefined) return this.value(sure ? x.whenTrue : x.whenFalse, want)
      return this.choose(x, x.condition, () => this.value(x.whenTrue, want), () => this.value(x.whenFalse, want))
    }
    if (ts.isPrefixUnaryExpression(x) && x.operator === S.ExclamationToken) return this.node(x, "Bool", { Not: { of: this.cond(x.operand) } })
    if (ts.isPrefixUnaryExpression(x) && x.operator === S.MinusToken) { const of = this.num(x.operand); return this.node(x, this.type(this.checker.getNumberType(), x), { Negate: { of } }) }
    if (ts.isPrefixUnaryExpression(x) || ts.isPostfixUnaryExpression(x)) return this.step(x)
    if (ts.isBinaryExpression(x)) return this.binary(x, want)
    if (ts.isArrayLiteralExpression(x)) return this.list(x, want)
    if (ts.isObjectLiteralExpression(x)) return this.object(x, want)
    if (ts.isPropertyAccessExpression(x)) return this.property(x)
    if (ts.isElementAccessExpression(x)) return this.element(x)
    if (ts.isNewExpression(x)) return this.error(x)
    if (ts.isCallExpression(x)) return this.call(x, want)
    if (this.isEffect(x)) return this.no(x, "effect stored as a value")
    return this.no(x, `expression ${S[x.kind]}`)
  }
  /** What a comparison with a written argument gives: `separator === ""` in `s.split(" ")`. */
  private certain(e: ts.Expression): boolean | undefined {
    const x = this.strip(e)
    // whatever has the type of a list is one
    if (this.libCall(x) === "js.Array.isArray" && this.kind(this.t((x as ts.CallExpression).arguments[0]!)) === "Array") return true
    if (this.stands.size === 0 && this.bound.size === 0 || !ts.isBinaryExpression(x) || ![S.EqualsEqualsEqualsToken, S.ExclamationEqualsEqualsToken].includes(x.operatorToken.kind)) return undefined
    const a = this.strip(x.left), b = this.strip(x.right), same = x.operatorToken.kind === S.EqualsEqualsEqualsToken
    const nothing = this.nothing(b), t = this.t(a)
    if (nothing && !(t.isUnion() ? t.types : [t]).some((x) => x.flags & nothing)) return !same
    return ts.isStringLiteralLike(a) && ts.isStringLiteralLike(b) ? (a.text === b.text) === same : undefined
  }
  protected num(e: ts.Expression): Expr { return this.isNumber(this.t(e)) ? this.value(e, this.checker.getNumberType()) : this.no(e, "arithmetic on something else than numbers") }
  protected cond(e: ts.Expression): Expr {
    // in `p || p && q` nothing is left of the type of the second `p`
    const s = this.strip(e), t = this.t(s).flags & F.Never && ts.isIdentifier(s) ? this.checker.getTypeOfSymbol(this.checker.getSymbolAtLocation(s)!) : this.t(e)
    if (!this.isBool(t)) return this.no(e, "truthiness of a non-boolean")
    return this.value(e, this.checker.getBooleanType())
  }
  /** Text from numbers, text and booleans. */
  protected text(e: ts.Expression): Expr {
    const x = this.strip(e)
    if (ts.isTemplateExpression(x)) return this.node(x, "Text", { Join: { parts: [this.string(x.head, x.head.text), ...x.templateSpans.flatMap((s) => [this.text(s.expression), this.string(s.literal, s.literal.text)])] } })
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === S.PlusToken && this.isText(this.t(x))) return this.node(x, "Text", { Join: { parts: [this.text(x.left), this.text(x.right)] } })
    const t = this.t(x)
    if (this.isNumber(t) || this.isText(t) || this.isBool(t)) return this.value(x, t)
    return this.no(e, `text of ${this.show(t)}`)
  }

  protected name(x: ts.Identifier | ts.PropertyAccessExpression): Expr {
    const s = this.meant(x), v = s && this.vars.get(s), d = s?.valueDeclaration
    if (v) {
      const e = v()
      if (typeof e.ty === "object" && "Option" in e.ty && this.kind(this.t(x)) !== "Option" && !this.optional(this.t(x)) && !(this.t(x).flags & F.TypeParameter)) return this.no(x, `${x.getText()} without a check right before it`)
      return e
    }
    if (d && ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent) && ts.isSourceFile(d.parent.parent.parent) && this.isReadable(d)) {
      if (!(d.parent.flags & ts.NodeFlags.Const)) return this.no(x, "mutable global")
      const name = this.need(d, x)
      return this.node(x, this.type(this.checker.getTypeOfSymbol(s!), x), { Call: { name, args: [] } })
    }
    if (s && !this.inFiles(d) && ts.isIdentifier(x) && (x.text === "NaN" || x.text === "Infinity")) return this.number(x, Number(x.text))
    return this.no(x, `name ${x.getText()}`)
  }
  protected property(x: ts.PropertyAccessExpression): Expr {
    const o = x.expression, t = this.t(o), n = x.name.text, l = this.lib(x), number = () => this.type(this.checker.getNumberType(), x)
    if (l === "Option.none") return this.node(x, this.type(this.t(x), x), "None")
    if (l === "js.Number.MAX_SAFE_INTEGER") return this.number(x, Number.MAX_SAFE_INTEGER)
    if (l === "js.Number.NaN" || l === "js.Number.POSITIVE_INFINITY") return this.number(x, l === "js.Number.NaN" ? NaN : Infinity)
    if (l === "js.Math.PI") return this.number(x, Math.PI)
    if (l) return this.no(x, l)
    if (this.meant(x)) return this.name(x)
    if (ts.isOptionalChain(x)) return this.optionalField(x, o, t, n)
    if (n === "length") {
      // the length of a text that is written down is known
      const known = this.origin(o)
      if (ts.isStringLiteral(known)) return this.number(x, known.text.length)
      if (this.isTuple(t)) { const size = this.checker.getTypeAtLocation(x); return size.isNumberLiteral() && this.isPlace(o) ? this.number(x, size.value) : this.no(x, "length of this tuple") }
      if (this.isText(t)) return this.node(x, number(), { TextLength: { of: this.value(o, t) } })
      if (this.kind(t) === "Array") return this.node(x, number(), { Length: { of: this.value(o, t) } })
    }
    if (["Option", "Exit"].includes(this.kind(t))) return this.no(x, `.${n} without a check right before it`)
    const of = this.known.get(this.placed(o))
    if (t.isUnion() && !of) return this.no(x, "field of an unmatched union")
    if (n === "_tag") return this.no(x, "_tag outside of a match")
    return this.field(x, o, n)
  }
  private field(x: ts.Expression, o: ts.Expression, n: string): Expr {
    const t = this.t(o), of = this.known.get(this.placed(o)), is = of?.().ty
    if (typeof is === "object" && "Named" in is && this.decls.get(is.Named.name)?.union) return this.no(x, "field of an unmatched union")
    const p = this.fields(t).find((f) => f.name === n)
    if (!p) return this.no(x, `property .${n}`)
    return this.node(x, this.type(this.checker.getTypeOfSymbol(p), x), { Field: { of: of ? of() : this.value(o, t), name: n } })
  }
  /** `o?.name` */
  private optionalField(x: ts.PropertyAccessExpression, o: ts.Expression, t: ts.Type, n: string): Expr {
    const of = this.checker.getNonNullableType(t), ty = this.type(this.t(x), x)
    if (x.questionDotToken && this.optional(t) && n === "length" && (this.isText(of) || this.kind(of) === "Array")) {
      const on = this.value(o, t), bind = this.param("some", inner(on.ty)), use = this.use(x, bind)
      const size = this.node(x, this.type(this.checker.getNumberType(), x), this.isText(of) ? { TextLength: { of: use } } : { Length: { of: use } })
      return this.node(x, ty, { Match: { of: on, arms: [{ pattern: { Some: { bind } }, body: this.node(x, ty, { Some: { value: size } }) }, { pattern: "None", body: this.node(x, ty, "None") }] } })
    }
    const p = this.kind(of) === "" && !of.isUnion() ? this.fields(of).find((f) => f.name === n) : undefined
    if (!x.questionDotToken || !this.optional(t) || !p) return this.no(x, `property ?.${n}`)
    const on = this.value(o, t), type = this.checker.getTypeOfSymbol(p), bind = this.param("some", inner(on.ty))
    const field = this.node(x, this.type(type, x), { Field: { of: this.use(x, bind), name: n } })
    const body = this.optional(type) ? field : this.node(x, ty, { Some: { value: field } })
    return this.node(x, ty, { Match: { of: on, arms: [{ pattern: { Some: { bind } }, body }, { pattern: "None", body: this.node(x, ty, "None") }] } })
  }
  private element(x: ts.ElementAccessExpression): Expr {
    const o = x.expression, t = this.t(o), at = this.strip(x.argumentExpression), ty = () => this.type(this.t(x), x)
    if (this.isTuple(t)) return ts.isNumericLiteral(at) ? this.node(x, ty(), { Part: { of: this.value(o, t), at: Number(at.text) } }) : this.no(x, "computed tuple index")
    if (ts.isStringLiteralLike(at) && this.kind(t) === "" && !t.isUnion()) return this.field(x, o, at.text)
    if (this.kind(t) !== "Array") return this.no(x, "index into something else than an array")
    return this.node(x, ty(), { Index: { of: this.value(o, t), at: this.num(at) } })
  }
  /** The initializer behind a `const` name, or the expression itself. */
  protected origin(e: ts.Expression): ts.Expression {
    const x = this.strip(e), d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
    return d && ts.isVariableDeclaration(d) && d.initializer && d.parent.flags & ts.NodeFlags.Const ? this.origin(d.initializer) : x
  }

  private binary(x: ts.BinaryExpression, want: ts.Type): Expr {
    const k = x.operatorToken.kind, sign = x.operatorToken.getText()
    if (k >= S.FirstAssignment && k <= S.LastAssignment) return this.no(x, "assignment used as a value")
    if (k === S.AmpersandAmpersandToken || k === S.BarBarToken) {
      const and = k === S.AmpersandAmpersandToken, test = this.test(x.left)
      // what the left side checks is known on the right
      if (test && test.yes === and) return and ? this.match(x, test, "Bool", () => this.cond(x.right), () => this.bool(x, false)) : this.match(x, test, "Bool", () => this.bool(x, true), () => this.cond(x.right))
      const left = this.cond(x.left), right = this.cond(x.right)
      return this.node(x, "Bool", { Binary: { op: and ? "And" : "Or", left, right } })
    }
    if (k === S.QuestionQuestionToken) {
      const t = this.declared(this.strip(x.left))
      if (!this.optional(t)) {
        const left = this.strip(x.left)
        if (ts.isElementAccessExpression(left) && this.kind(this.t(left.expression)) === "Array" && !this.optional(want)) return this.atOr(left, x.right, want)
        // the argument of an inlined function can be there although its parameter may be missing
        if (this.stands.size > 0) return this.value(x.left, want)
        return this.no(x, "`??` on a value that is always there")
      }
      const of = this.value(x.left, t), other = this.value(x.right, want)
      return this.node(x, this.optional(want) ? this.no(x, "`??` that may give nothing") : this.type(want, x), { Default: { of, other } })
    }
    if (k === S.EqualsEqualsToken || k === S.ExclamationEqualsToken) {
      const test = this.test(x)
      if (test) return this.match(x, test, "Bool", () => this.bool(x, true), () => this.bool(x, false))
      return this.nothing(this.strip(x.right)) && this.isPlace(x.left) ? this.bool(x, k !== S.EqualsEqualsToken) : this.no(x, `operator ${sign}`)
    }
    if (k === S.EqualsEqualsEqualsToken || k === S.ExclamationEqualsEqualsToken) return this.equal(x.left, x.right, k === S.EqualsEqualsEqualsToken, x)
    const op = OPS[k], order = op === "Less" || op === "LessEqual" || op === "Greater" || op === "GreaterEqual"
    if (this.isNumber(this.t(x.left)) && this.isNumber(this.t(x.right)) && op) {
      const left = this.num(x.left), right = this.num(x.right)
      return this.node(x, order ? "Bool" : this.type(this.checker.getNumberType(), x), { Binary: { op, left, right } })
    }
    if (k === S.PlusToken && this.isText(this.t(x))) return this.text(x)
    if (this.isText(this.t(x.left)) && this.isText(this.t(x.right))) return this.no(x, "string ordering")
    return this.no(x, `operator ${sign}`)
  }
  /** `xs[i] ?? other`, which TypeScript may take for a value that is always there. */
  private atOr(x: ts.ElementAccessExpression, other: ts.Expression, want: ts.Type): Expr {
    const steps: Expr[] = [], number = this.checker.getNumberType()
    const once = (e: ts.Expression, name: string, t: ts.Type): () => Expr => {
      if (this.isPlace(e) || ts.isNumericLiteral(this.strip(e))) return () => this.value(e, t)
      const v = this.param(name, this.type(t, e))
      steps.push(this.let(e, v, this.value(e, t)))
      return () => this.use(e, v)
    }
    const t = this.t(x.expression), list = once(x.expression, "list", t), at = once(x.argumentExpression, "at", number), zero = ts.isNumericLiteral(this.strip(x.argumentExpression))
    const below = this.node(x, "Bool", { Binary: { op: "Less", left: at(), right: this.node(x, this.type(number, x), { Length: { of: list() } }) } })
    const cond = zero ? below : this.node(x, "Bool", { Binary: { op: "And", left: this.node(x, "Bool", { Binary: { op: "GreaterEqual", left: at(), right: this.number(x, 0) } }), right: below } })
    // nothing is at a fraction
    const whole = this.node(x, "Bool", { Binary: { op: "And", left: this.node(x, "Bool", { Math: { op: "IsInteger", args: [at()] } }), right: cond } })
    const yes = this.node(x, this.type(this.args(t)[0]!, x), { Index: { of: list(), at: at() } })
    return this.block(x, [...steps, this.node(x, this.type(want, x), { If: { cond: zero ? cond : whole, yes, no: this.value(other, want) } })])
  }
  protected equal(a: ts.Expression, b: ts.Expression, yes: boolean, at: ts.Node): Expr {
    const ta = this.t(a), tb = this.t(b), test = this.test(ts.isBinaryExpression(at) ? at : a)
    if (test && ts.isBinaryExpression(at)) return this.match(at, test, "Bool", () => this.bool(at, true), () => this.bool(at, false))
    const same = (is: (t: ts.Type) => boolean) => is(ta) && is(tb)
    // `s.at(i) === "("`: what is missing is equal to no text
    const [open, there] = this.optional(ta) ? [ta, tb] : [tb, ta], some = this.optional(open) ? this.checker.getNonNullableType(open) : undefined
    if (some && !this.optional(there) && (this.isText(some) && this.isText(there) || this.isBool(some) && this.isBool(there))) return this.node(at, "Bool", { Binary: { op: yes ? "Equal" : "NotEqual", left: this.value(a, open), right: this.value(b, open) } })
    if (!same((t) => this.isNumber(t)) && !same((t) => this.isText(t)) && !same((t) => this.isBool(t))) return this.no(at, "identity of objects")
    const left = this.value(a, ta), right = this.value(b, tb)
    return this.node(at, "Bool", { Binary: { op: yes ? "Equal" : "NotEqual", left, right } })
  }

  // ---------------------------------------------------------------- checks that say what a value is

  protected test(e: ts.Expression): Test | undefined {
    const x = this.strip(e)
    if (ts.isPrefixUnaryExpression(x) && x.operator === S.ExclamationToken) { const r = this.test(x.operand); return r && { ...r, yes: !r.yes } }
    const l = this.libCall(x)
    if (l === "Option.isSome" || l === "Option.isNone") return { of: (x as ts.CallExpression).arguments[0]!, yes: l === "Option.isSome" }
    if (!ts.isBinaryExpression(x)) return undefined
    const k = x.operatorToken.kind, loose = k === S.EqualsEqualsToken || k === S.ExclamationEqualsToken, same = k === S.EqualsEqualsEqualsToken || k === S.EqualsEqualsToken
    if (!loose && !same && k !== S.ExclamationEqualsEqualsToken) return undefined
    const left = this.strip(x.left), right = this.strip(x.right)
    if (this.missing(right, this.t(left))) return { of: left, yes: !same }
    // `x == null` asks for both ways to be missing
    if (loose) return this.nothing(right) && this.optional(this.t(left)) ? { of: left, yes: !same } : undefined
    if (ts.isPropertyAccessExpression(left) && left.name.text === "_tag" && ts.isStringLiteral(right) && this.isTagged(this.t(left.expression))) return { of: left.expression, yes: same, tag: right.text }
    return undefined
  }
  private nothing(e: ts.Expression): number { return this.lib(e) === "undefined" ? F.Undefined : e.kind === S.NullKeyword ? F.Null : 0 }
  /** Is `e` the one way a value of the type `t` can be missing? */
  private missing(e: ts.Expression, t: ts.Type): boolean {
    const kind = this.nothing(e), all = t.isUnion() ? t.types.map((x) => x.flags & (F.Undefined | F.Null)).filter(Boolean) : []
    return all.length === 1 && all[0] === kind
  }
  private isTagged(t: ts.Type): t is ts.UnionType { return t.isUnion() && t.types.every((m) => this.tag(m) !== "") && this.kind(t) === "" }
  /** One case of a union by its tag. */
  protected caseOf(of: ts.Expression, tag: string, at: ts.Node): { pattern: Pattern; learn: () => void } {
    const t = this.t(of)
    if (!this.isTagged(t) || !t.types.some((m) => this.tag(m) === tag)) return this.no(at, `case ${tag}`)
    const ty = this.type(t, of), x = this.strip(of), name = (ty as { Named: { name: string } }).Named.name
    const bind = this.param(ts.isIdentifier(x) ? x.text : ts.isPropertyAccessExpression(x) ? x.name.text : "value", { Named: { name: `${name}.${tag}` } })
    return { pattern: { Case: { name: tag, bind } }, learn: () => { if (this.isPlace(x)) this.known.set(this.placed(x), () => this.use(x, bind)) } }
  }
  /** The only other case of a union. */
  private leftOver(of: ts.Expression, tag: string): string | undefined {
    const t = this.wide(this.checker.getTypeAtLocation(of)), others = this.isTagged(t) ? t.types.map((m) => this.tag(m)).filter((x) => x !== tag) : []
    return others.length === 1 ? others[0] : undefined
  }
  /** Asks and goes on with `yes` or `no`. With `keep`, what `yes` learns stays known. */
  protected match(at: ts.Node, test: Test, ty: Type, yes: () => Expr, no: () => Expr, keep = false): Expr {
    const x = this.strip(test.of), on = this.value(x, test.tag === undefined ? this.declared(x) : this.t(x))
    let pattern: Pattern, learn: () => void
    if (test.tag !== undefined) ({ pattern, learn } = this.caseOf(x, test.tag, at))
    else {
      const bind = this.param(ts.isIdentifier(x) && x.text !== "self" ? `${x.text}Value` : ts.isPropertyAccessExpression(x) ? x.name.text : "some", inner(on.ty))
      pattern = { Some: { bind } }
      learn = () => { if (this.isPlace(x)) this.known.set(this.kind(this.t(x)) === "Option" ? `${this.placed(x)}.value` : this.placed(x), () => this.use(x, bind)) }
    }
    const [there, gone] = test.yes ? [yes, no] : [no, yes]
    const first = (keep ? <A>(f: () => A) => f() : <A>(f: () => A) => this.scoped(f))(() => { learn(); return there() })
    // where a union has two cases, the one that is left has a name as well
    const left = test.tag === undefined ? undefined : this.leftOver(x, test.tag)
    let used = false
    const second = this.scoped(() => {
      const other = left === undefined ? undefined : this.caseOf(x, left, at)
      other?.learn()
      const there = this.known.get(this.placed(x))
      if (other && there) this.known.set(this.placed(x), () => { used = true; return there() })
      return { body: gone(), pattern: other?.pattern }
    })
    // `else if` with the next case of the same union belongs to the same match
    const only = (e: Expr): Expr => { const b = (e.kind as { Block?: { steps: ReadonlyArray<Expr> } }).Block; return b?.steps.length === 1 ? only(b.steps[0]!) : e }
    const body = only(second.body), place = test.tag !== undefined && this.isPlace(x) ? this.placed(x) : undefined, same = place !== undefined && this.matches.get(body.kind) === place
    const arms: ReadonlyArray<Arm> = [{ pattern, body: first }, ...same ? (body.kind as { Match: { arms: ReadonlyArray<Arm> } }).Match.arms : [{ pattern: used ? second.pattern! : test.tag !== undefined ? "Any" as const : "None" as const, body: second.body }]]
    const e = this.node(at, ty === "Never" ? ty : arms.every((a) => a.body.ty === "Never") ? "Never" : ty, { Match: { of: on, arms } })
    if (place !== undefined) this.matches.set(e.kind, place)
    if (same) this.open.delete(body.kind)
    if (test.tag !== undefined && arms.at(-1)!.pattern !== "Any" && this.isTagged(this.t(x)) && arms.length < (this.t(x) as ts.UnionType).types.length) this.open.set(e.kind, at)
    return e
  }
  /** What a match over the cases of a union looks at. */
  private readonly matches = new Map<Kind, string>()
  /** Matches without the cases that were ruled out before them. */
  protected open = new Map<Kind, ts.Node>()
  /** A condition for a branch. What it checks is known afterwards. */
  private branchCond(e: ts.Expression): Expr {
    const x = this.strip(e), test = this.test(x)
    if (test?.yes) return this.match(x, test, "Bool", () => this.bool(x, true), () => this.bool(x, false), true)
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === S.AmpersandAmpersandToken) {
      const left = this.test(x.left)
      if (left?.yes) return this.match(x, left, "Bool", () => this.branchCond(x.right), () => this.bool(x, false), true)
      const a = this.branchCond(x.left), b = this.branchCond(x.right)
      return this.node(x, "Bool", { Binary: { op: "And", left: a, right: b } })
    }
    return this.cond(x)
  }
  /** `if`, with or without a value. */
  protected choose(at: ts.Node, c: ts.Expression, yes: () => Expr, no?: () => Expr): Expr {
    const test = this.test(c)
    if (test) return this.join(at, this.match(at, test, "Unit", yes, no ?? (() => this.unit(at))))
    return this.scoped(() => {
      const [cond, on] = this.scoped(() => [this.branchCond(c), yes()] as const), off = no && this.scoped(no)
      return this.join(at, this.node(at, "Unit", { If: { cond, yes: on, no: off ?? null } }))
    })
  }
  /** Gives a branching expression the type of its branches. */
  private join(at: ts.Node, e: Expr): Expr {
    const k = e.kind as { If?: { yes: Expr; no: Expr | null }; Match?: { arms: ReadonlyArray<Arm> } }
    const parts = k.If ? [k.If.yes, ...(k.If.no ? [k.If.no] : [])] : k.Match!.arms.map((a) => a.body)
    const t = parts.map((p) => p.ty).find((t) => t !== "Never")
    if (k.If && !k.If.no) return e
    return { ...e, ty: t === undefined ? "Never" : this.renewed(t) }
  }
  /** The same type with number slots of its own. */
  protected renewed(t: Type): Type {
    return JSON.parse(JSON.stringify(t), (k, v) => k === "slot" ? this.next() : v) as Type
  }

  // ---------------------------------------------------------------- objects and lists

  private list(x: ts.ArrayLiteralExpression, want: ts.Type): Expr {
    const to = this.checker.getNonNullableType(want), t = this.kind(to) === "Array" || this.isTuple(to) ? to : this.t(x)
    if (this.isTuple(t)) {
      if (x.elements.some(ts.isSpreadElement)) return this.no(x, "spread in a tuple")
      const types = this.args(t), items = x.elements.map((e, i) => this.value(e, types[i] ?? this.t(e)))
      return this.node(x, this.type(t, x), { Tuple: { items } })
    }
    const of = this.args(t)[0]!
    const items = x.elements.map((e) => ts.isSpreadElement(e) ? { spread: true, value: this.value(e.expression, this.t(e.expression)) } : { spread: false, value: this.value(e, of) })
    return this.node(x, this.type(t, x), { List: { items } })
  }
  /** The declared type an object literal fills; a tagged union is narrowed by the literal's `_tag`. */
  private object(x: ts.ObjectLiteralExpression, wanted: ts.Type): Expr {
    const want = this.actual(wanted)
    const to = this.checker.getNonNullableType(want), tagged = x.properties.find((p) => this.key(p.name) === "_tag")
    const tag = tagged && ts.isPropertyAssignment(tagged) && ts.isStringLiteral(this.strip(tagged.initializer)) ? (this.strip(tagged.initializer) as ts.StringLiteral).text : undefined
    const union = this.isTagged(to), usable = to.getProperties().length > 0 && !(to.flags & (F.TypeParameter | F.Any | F.Unknown))
    const t = union ? to.types.find((m) => this.tag(m) === tag) ?? this.no(x, "case of a union") : usable ? to : this.t(x)
    const ty = this.type(union ? to : t, x)
    if (typeof ty !== "object" || !("Named" in ty)) return this.no(x, "object literal")
    let base: Expr | null = null
    const fields: Given[] = []
    for (const p of x.properties) {
      if (p === tagged) continue
      if (ts.isSpreadAssignment(p)) {
        if (union || base || fields.length > 0) return this.no(p, "spread behind other fields")
        const from = this.value(p.expression, this.t(p.expression))
        if (JSON.stringify(from.ty) === JSON.stringify(ty)) { base = from; continue }
        // another type with the same fields: name them one by one
        const has = this.fields(this.t(p.expression)), later = x.properties.slice(1).map((q) => this.key(q.name))
        if (typeof from.kind !== "object" || !("Var" in from.kind || "Field" in from.kind) || has.some((q) => !this.fields(t).some((g) => g.name === q.name))) return this.no(p, "spread of another type")
        for (const f of this.fields(t)) {
          const own = has.find((q) => q.name === f.name)
          if (!own || later.includes(f.name)) continue
          const type = this.type(this.checker.getTypeOfSymbol(own), p)
          if (plain(type) !== plain(this.type(this.checker.getTypeOfSymbol(f), p))) return this.no(p, "spread of another type")
          fields.push({ name: f.name, value: this.node(p, type, { Field: { of: this.value(p.expression, this.t(p.expression)), name: f.name } }) })
        }
        continue
      }
      const f = p.name && this.fields(t).find((q) => q.name === this.key(p.name))
      if (!f) return this.no(p, "extra property")
      const type = this.checker.getTypeOfSymbol(f)
      if (ts.isPropertyAssignment(p)) fields.push({ name: f.name, value: this.value(p.initializer, type) })
      else if (ts.isShorthandPropertyAssignment(p)) fields.push({ name: f.name, value: this.value(p.name, type) })
      else return this.no(p, "method in an object")
    }
    if (!base) for (const f of this.fields(t)) if (!fields.some((g) => g.name === f.name)) {
      const type = this.checker.getTypeOfSymbol(f)
      if (!this.optional(type)) return this.no(x, `missing field ${f.name}`)
      fields.push({ name: f.name, value: this.node(x, this.type(type, x), "None") })
    }
    return this.node(x, ty, union ? { Case: { name: tag!, fields } } : { Record: { name: ty.Named.name, fields, base } })
  }
  protected error(x: ts.NewExpression): Expr {
    const t = this.t(x), a = x.arguments?.[0], name = this.record(t, x), all = this.fields(t)
    const given = a === undefined ? [] : ts.isObjectLiteralExpression(a) ? a.properties : this.no(x, "constructor argument")
    const fields = given.map((p): Given => {
      const f = p.name && all.find((q) => q.name === this.key(p.name))
      if (!f || !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))) return this.no(p, "constructor argument")
      return { name: f.name, value: this.value(ts.isPropertyAssignment(p) ? p.initializer : p.name, this.checker.getTypeOfSymbol(f)) }
    })
    for (const f of all) if (!fields.some((g) => g.name === f.name)) {
      const type = this.checker.getTypeOfSymbol(f)
      if (!this.optional(type)) return this.no(x, `missing field ${f.name}`)
      fields.push({ name: f.name, value: this.node(x, this.type(type, x), "None") })
    }
    return this.node(x, { Named: { name } }, { Record: { name, fields, base: null } })
  }

  // ---------------------------------------------------------------- calls

  /** The body of an inline function, its parameters bound to `args`. */
  protected inline(f: ts.Expression, args: ReadonlyArray<Param | (() => Expr)>, body: End): Expr {
    const x = this.strip(f)
    if (!isLambda(x)) {
      const d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
      if (!d || !this.isReadable(d)) return this.no(f, "function passed by name")
      const g = this.shared(d.getSourceFile()) ? this.lambdaOf(d) : undefined
      return g && isLambda(g) ? this.inline(g, args, body) : this.named(d, x, args)
    }
    if (x.asteriskToken || x.modifiers?.some((m) => m.kind === S.AsyncKeyword)) return this.no(x, "async or generator function")
    return this.nested(() => {
      const steps: Expr[] = []
      x.parameters.forEach((p, i) => {
        if (p.dotDotDotToken || p.initializer) return this.no(p, "parameter form")
        const a = args[i] ?? this.no(p, "extra parameter"), s = this.sym(p.name)
        if (!ts.isIdentifier(p.name)) steps.push(...this.parts(p.name, typeof a === "function" ? a : () => this.use(p, a), this.t(p)))
        else if (typeof a === "function") { if (s) this.vars.set(s, a) } else this.bind(p.name, a)
      })
      const e = ts.isBlock(x.body) ? this.statements(x.body, x.body.statements, body) : body(x.body)
      return steps.length > 0 ? this.block(x, [...steps, e]) : e
    })
  }
  /** Gives the names in `{ a, b: [c] }` to the parts of a value that can be read any number of times. */
  protected parts(names: ts.BindingPattern, of: () => Expr, t: ts.Type): ReadonlyArray<Expr> {
    if (t.isUnion()) return this.no(names, `destructuring of ${this.show(t)}`)
    return names.elements.flatMap((e, i): ReadonlyArray<Expr> => {
      if (ts.isOmittedExpression(e)) return []
      if (e.dotDotDotToken) return this.no(e, "rest of a destructured value")
      let type: ts.Type, make: () => Expr
      if (ts.isObjectBindingPattern(names)) {
        const key = this.key(e.propertyName) ?? this.key(e.name as ts.Identifier), f = this.kind(t) === "" && !this.isTuple(t) ? this.fields(t).find((q) => q.name === key) : undefined
        if (!f) return this.no(e, `destructuring of .${key}`)
        type = this.checker.getTypeOfSymbol(f)
        make = () => this.node(e, this.type(type, e), { Field: { of: of(), name: f.name } })
      } else {
        const tuple = this.isTuple(t)
        type = this.args(t)[tuple ? i : 0] ?? this.no(e, "destructuring")
        if (!tuple && this.kind(t) !== "Array") return this.no(e, "destructuring")
        make = () => this.node(e, this.type(type, e), tuple ? { Part: { of: of(), at: i } } : { Index: { of: of(), at: this.number(e, i) } })
      }
      if (e.initializer && this.optional(type)) {
        // a default stands for undefined, not for null
        if (type.isUnion() && type.types.some((x) => x.flags & F.Null)) return this.no(e, "default for a value that may be null")
        const some = this.checker.getNonNullableType(type), read = make, other = e.initializer
        type = some
        make = () => this.node(e, this.type(some, e), { Default: { of: read(), other: this.value(other, some) } })
      }
      if (ts.isIdentifier(e.name)) {
        const v = this.param(e.name.text, this.type(type, e)), step = this.let(e, v, make())
        this.bind(e.name, v)
        return [step]
      }
      if (!e.initializer) return this.parts(e.name, make, type)
      const v = this.param("part", this.type(type, e))
      return [this.let(e, v, make()), ...this.parts(e.name, () => this.use(e, v), type)]
    })
  }
  /** The function behind a declaration. `dual` only sorts the arguments, whether the function comes first or last. */
  protected lambdaOf(d: ts.Node): Lambda | ts.FunctionDeclaration | undefined {
    if (ts.isFunctionDeclaration(d)) return d.body ? d : undefined
    const x = ts.isVariableDeclaration(d) && d.initializer ? this.strip(d.initializer) : undefined
    if (!x || isLambda(x)) return x
    const f = ts.isCallExpression(x) && this.lib(x.expression) === "Function.dual" && x.arguments[1] ? this.strip(x.arguments[1]) : undefined
    return f && isLambda(f) ? f : undefined
  }
  /** A function of the program that is handed on by its name. */
  protected named(d: ts.Node, x: ts.Expression, args: ReadonlyArray<Param | (() => Expr)>): Expr {
    const s = this.t(x).getCallSignatures()[0]!, r = s.getReturnType()
    const ty = this.kind(r) === "Effect" ? this.effectArgs(r, x)[0] : r
    return this.node(x, this.type(ty, x), { Call: { name: this.need(d, x), args: args.slice(0, s.getParameters().length).map((p) => typeof p === "function" ? p() : this.use(x, p)) } })
  }
  /** A parameter of an inline function, for a value of the type `ty`. */
  protected given(f: ts.Expression, i: number, base: string, ty: Type): Param {
    const x = this.strip(f), p = isLambda(x) ? x.parameters[i]?.name : undefined
    return this.param(p && ts.isIdentifier(p) ? p.text : base, ty)
  }
  protected arguments(s: ts.Signature, xs: ReadonlyArray<ts.Expression>, at: ts.Node): Expr[] {
    const ps = this.parameters(s, at)
    if (xs.some(ts.isSpreadElement) || xs.length > ps.length) return this.no(at, "arguments")
    const own = s.declaration?.parameters as ReadonlyArray<ts.ParameterDeclaration> | undefined
    return ps.map(({ type }, i) => this.argument(xs[i], type, own?.length === ps.length ? own[i]!.initializer : undefined, at))
  }
  /** One argument for a parameter of the type `t`, or what stands for it if it is left out. */
  protected argument(a: ts.Expression | undefined, t: ts.Type, initial: ts.Expression | undefined, at: ts.Node): Expr {
    const e = a ?? initial
    if (!e) return this.optional(t) ? this.node(at, this.type(t, at), "None") : this.no(at, "omitted argument")
    return this.kind(t) === "Effect" ? this.effectArg(e, t, e) : this.isFunction(t) ? this.lambda(e, t, e) : this.value(e, t)
  }
  /** Runs `f(a)`, where `f` is a parameter: the code of the argument, or a call of what was passed. */
  protected apply(x: ts.CallExpression, to: ts.Type, body: End): Expr | undefined {
    if (!ts.isIdentifier(x.expression) && !(this.stands.size > 0 && ts.isPropertyAccessExpression(x.expression))) return undefined
    const f = this.strip(x.expression), s = ts.isIdentifier(f) ? this.sym(f) : undefined, held = s && this.vars.get(s)?.()
    if (held && typeof held.ty === "object" && "Code" in held.ty) {
      const types = this.t(f).getCallSignatures()[0]?.getParameters().map((p) => this.checker.getTypeOfSymbol(p)) ?? this.no(x, "call of an effect")
      return this.node(x, this.renewed(held.ty.Code.value), { Run: { id: (held.kind as { Var: { id: number } }).Var.id, args: x.arguments.map((a, i) => this.value(a, types[i] ?? this.no(a, "extra argument"))) } })
    }
    if (f === x.expression) return undefined
    const steps: Expr[] = []
    const args = x.arguments.map((a, i) => {
      const p = isLambda(f) ? f.parameters[i] : undefined, t = p ? this.t(p) : this.t(a), value = this.value(a, t)
      if (typeof value.kind === "object" && "Var" in value.kind) return () => value
      const v = this.given(f, i, "value", this.type(t, a))
      steps.push(this.let(x, v, value))
      return v
    })
    const r = this.inline(f, isLambda(f) ? args.slice(0, f.parameters.length) : args, body)
    return steps.length > 0 ? this.block(x, [...steps, r]) : { ...r, ty: r.ty === "Never" ? "Never" : this.isUnit(to) ? "Unit" : r.ty }
  }
  /** The schema of a function that comes from `Schema.decode..`. */
  protected abstract decoder(n: ts.Expression | undefined): ts.Expression | undefined
  protected typeParameters(d: ts.Node): ReadonlyArray<ts.TypeParameterDeclaration> {
    const f = this.lambdaOf(d) ?? d
    return (ts.isFunctionLike(f) ? (f as ts.SignatureDeclaration).typeParameters : undefined) ?? []
  }
  /** What a call runs: the function in these files, seen through `Effect.fn`. */
  callee(n: ts.CallExpression): ts.Node | undefined {
    const v = this.meant(n.expression)?.valueDeclaration
    return v && this.isReadable(v) && (this.lambdaOf(v) || ts.isVariableDeclaration(v) && this.inFiles(v) && this.decoder(v.initializer) || ts.isFunctionDeclaration(v) || ts.isVariableDeclaration(v) && this.effectFn(v.initializer)) ? v : undefined
  }
  private call(x: ts.CallExpression, want: ts.Type): Expr {
    if ([x.expression, ...x.arguments].some((e) => this.isRegex(ts.isPropertyAccessExpression(e) ? e.expression : e))) return this.no(x, "regular expression")
    const own = this.apply(x, want, (e) => this.value(e, want))
    if (own) return own
    const l = this.lib(x.expression), a = x.arguments
    if (l && MATH[l]) {
      const op = MATH[l]
      if (a.length !== 1 && op !== "Max" && op !== "Min" || a.length === 0 || a.some(ts.isSpreadElement)) return this.no(x, `${l.slice(3)} with these arguments`)
      return this.node(x, op === "IsInteger" || op === "IsFinite" ? "Bool" : this.type(this.checker.getNumberType(), x), { Math: { op, args: a.map((e) => this.num(e)) } })
    }
    if (l) return this.library(l, x, want)
    const d = this.callee(x)
    if (d) {
      if (this.isEffect(x)) return this.no(x, "effect stored as a value")
      if (this.typeParameters(d).length > 0) return this.generic(d, x)
      const s = this.checker.getResolvedSignature(x)!, args = this.arguments(s, a, x)
      return this.node(x, this.type(s.getReturnType(), x), { Call: { name: this.need(d, x), args } })
    }
    if (ts.isIdentifier(x.expression)) {
      const g = this.sym(x.expression)?.declarations?.[0]
      return g && !this.inFiles(g) ? this.entry(`js/global/${x.expression.text}`, a, this.t(x), x) : this.no(x, `call of ${x.expression.text}`)
    }
    if (!ts.isPropertyAccessExpression(x.expression)) return this.no(x, "computed call")
    const o = x.expression.expression, m = x.expression.name.text, t = this.t(o)
    if (m === "pipe") return this.library("pipe", x, want)
    if (this.kind(t) === "Array") return this.arrayMethod(x, o, t, m)
    if (this.isText(t)) return this.entry(`js/String/${m}`, [o, ...a], this.t(x), x)
    if (this.isNumber(t)) return this.entry(`js/Number/${m}`, [o, ...a], this.t(x), x)
    return this.no(x, `method .${m}`)
  }
  /** How many arguments does it look at? */
  private takes(f: ts.Expression): number {
    const x = this.strip(f)
    return isLambda(x) ? x.parameters.length : this.t(x).getCallSignatures()[0]?.getParameters().length ?? 0
  }
  private arrayMethod(x: ts.CallExpression, o: ts.Expression, t: ts.Type, m: string): Expr {
    const a = x.arguments, el = this.args(t)[0]!, f = a[0], ty = (r: ts.Type) => this.type(r, x)
    const count = m === "reduce" ? 2 : 1
    if (["map", "filter", "reduce", "some", "every", "forEach"].includes(m) && f && a.length === count && this.takes(f) > count) return this.entry(`js/Array/${m}`, [o, ...a], this.t(x), x)
    if (["map", "filter", "reduce", "some", "every", "forEach"].includes(m)) {
      if (!f || a.length !== count) return this.no(x, m === "reduce" && a.length < 2 ? "reduce without a start value" : `.${m} with these arguments`)
      const of = this.value(o, t), bind = this.given(f, count - 1, "x", ty(el))
      const cond = () => this.inline(f, [bind], (e) => this.cond(e))
      switch (m) {
        case "map": { const r = this.t(x), to = this.args(r)[0]!; return this.node(x, ty(r), { Map: { of, bind, body: this.inline(f, [bind], (e) => this.value(e, to)) } }) }
        case "filter": return this.node(x, ty(this.t(x)), { Filter: { of, bind, body: cond() } })
        case "some": return this.node(x, "Bool", { AnyOf: { of, bind, body: cond() } })
        case "every": return this.node(x, "Bool", { AllOf: { of, bind, body: cond() } })
        case "forEach": return this.node(x, "Unit", { Each: { bind, of, body: this.inline(f, [bind], (e) => this.effect(e)) } })
        case "reduce": {
          const to = this.t(x), start = this.value(a[1]!, to), total = this.given(f, 0, "total", ty(to))
          return this.node(x, ty(to), { Fold: { of, start, total, bind, body: this.inline(f, [total, bind], (e) => this.value(e, to)) } })
        }
      }
    }
    if (m === "includes" && a.length === 1) return this.node(x, "Bool", { Contains: { of: this.value(o, t), value: this.value(a[0]!, el) } })
    if (m === "slice" && a.length === 0) return this.node(x, ty(t), { List: { items: [{ spread: true, value: this.value(o, t) }] } })
    return this.entry(`js/Array/${m}`, [o, ...a], this.t(x), x)
  }

  // ---------------------------------------------------------------- statements

  /** `++x` and `x++` as values. */
  private step(x: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression): Expr {
    if (x.operator !== S.PlusPlusToken && x.operator !== S.MinusMinusToken) return this.no(x, `operator ${ts.tokenToString(x.operator) ?? ""}`)
    if (ts.isPrefixUnaryExpression(x)) { const set = this.change(x)!; return this.block(x, [set, this.place(x.operand)]) }
    const now = this.place(x.operand), old = this.param("before", now.ty)
    return this.block(x, [this.let(x, old, now), this.change(x)!, this.use(x, old)])
  }
  protected place(e: ts.Expression): Expr {
    const x = this.strip(e)
    if (!this.isPlace(x)) return this.no(e, "assignment target")
    const d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
    if (d && ts.isParameter(d)) return this.no(e, "assignment to a parameter")
    this.forget(x)
    if (ts.isIdentifier(x)) { const v = this.vars.get(this.sym(x)!); return v ? v() : this.no(x, `name ${x.text}`) }
    return this.plain(x, this.t(x))
  }
  /** Assignments, or nothing if it is something else. */
  private change(e: ts.Expression): Expr | undefined {
    const x = this.strip(e)
    if ((ts.isPostfixUnaryExpression(x) || ts.isPrefixUnaryExpression(x)) && (x.operator === S.PlusPlusToken || x.operator === S.MinusMinusToken)) {
      if (!this.isNumber(this.t(x.operand))) return this.no(x, "arithmetic on something else than numbers")
      return this.node(x, "Unit", { Set: { place: this.place(x.operand), op: x.operator === S.PlusPlusToken ? "Add" : "Subtract", value: this.number(x, 1) } })
    }
    if (!ts.isBinaryExpression(x) || x.operatorToken.kind < S.FirstAssignment || x.operatorToken.kind > S.LastAssignment) return undefined
    const s = ts.isIdentifier(this.strip(x.left)) ? this.sym(this.strip(x.left)) : undefined
    const to = this.wide(s ? this.checker.getTypeOfSymbol(s) : this.checker.getTypeAtLocation(x.left)), op = OPS[x.operatorToken.kind]
    if (x.operatorToken.kind === S.EqualsToken) { const value = this.value(x.right, to); return this.node(x, "Unit", { Set: { place: this.place(x.left), op: null, value } }) }
    if (op && this.isNumber(to) && this.isNumber(this.t(x.right))) { const value = this.num(x.right); return this.node(x, "Unit", { Set: { place: this.place(x.left), op, value } }) }
    if (op === "Add" && this.isText(to)) { const value = this.text(x.right); return this.node(x, "Unit", { Set: { place: this.place(x.left), op, value } }) }
    return this.no(x, "assignment")
  }
  /** An expression that stands for what it does. */
  protected effect(e: ts.Expression): Expr {
    const x = this.strip(e), set = this.change(x) ?? this.effectful(x)
    if (set) return set
    if (ts.isCallExpression(x)) {
      if (ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "push" && this.kind(this.t(x.expression.expression)) === "Array") {
        const o = x.expression.expression, t = this.t(o), el = this.args(t)[0]!
        if (x.arguments.some(ts.isSpreadElement)) return this.no(x, "push with spread")
        return this.block(x, x.arguments.map((a) => { const value = this.value(a, el); return this.node(x, "Unit", { Append: { list: this.value(o, t), value } }) }))
      }
      return this.value(x, this.t(x))
    }
    return this.no(e, `statement ${S[x.kind]}`)
  }

  private flat(s: ts.Statement): ReadonlyArray<ts.Statement> { return ts.isBlock(s) ? s.statements : [s] }
  /** Does this statement end with a `return`, or leave the loop? */
  private leaves(s: ts.Statement, loops: boolean): boolean {
    const l = this.flat(s).at(-1)
    if (!l) return false
    return ts.isReturnStatement(l) || (loops && (ts.isBreakStatement(l) || ts.isContinueStatement(l))) || (ts.isIfStatement(l) && !!l.elseStatement && this.leaves(l.thenStatement, loops) && this.leaves(l.elseStatement, loops))
  }
  /** Statements in a row. `end` reads what they return. */
  protected statements(at: ts.Node, list: ReadonlyArray<ts.Statement>, end: End): Expr {
    const out: Expr[] = [], done = () => this.block(at, out.length > 0 ? out : [this.unit(at)])
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!, rest = list.slice(i + 1)
      if (ts.isReturnStatement(s)) { out.push(this.back(s, end)); return done() }
      if (ts.isIfStatement(s) && this.leaves(s.thenStatement, true)) {
        const test = this.test(s.expression)
        // behind the check its opposite is known, and without a way out of here the rest is the other branch
        if (rest.length > 0 && test && (!test.yes || test.tag !== undefined && this.leftOver(test.of, test.tag) !== undefined) || !this.top && this.leaves(s.thenStatement, false)) {
          const els = s.elseStatement ? [s.elseStatement, ...rest] : rest
          out.push(this.choose(s, s.expression, () => this.statements(s, this.flat(s.thenStatement), end), () => this.statements(s, els.flatMap((x) => this.flat(x)), end)))
          return done()
        }
      }
      const e = this.statement(s, end, i === list.length - 1)
      if (e) out.push(e)
    }
    // without a `return` at the end there is no value
    const z = list.at(-1), valued = !this.top && !!z && ts.isSwitchStatement(z) && this.returns(z)
    if (!valued && out.length > 0 && out.at(-1)!.ty !== "Unit" && out.at(-1)!.ty !== "Never") out.push(this.unit(at))
    return done()
  }
  private back(s: ts.ReturnStatement, end: End): Expr {
    const value = s.expression ? end(s.expression) : this.unit(s)
    return this.top ? this.node(s, "Never", { Return: { value } }) : value
  }
  private statement(s: ts.Statement, end: End, last: boolean): Expr | undefined {
    const body = (b: ts.Statement) => this.scoped(() => this.statements(b, this.flat(b), end))
    if (ts.isBlock(s)) return body(s)
    if (ts.isVariableStatement(s)) {
      const all = s.declarationList.declarations.flatMap((d) => this.declare(d) ?? [])
      return all.length === 0 ? undefined : all.length === 1 ? all[0] : this.node(s, "Unit", { Block: { steps: all } })
    }
    if (ts.isExpressionStatement(s)) return this.effect(s.expression)
    if (ts.isReturnStatement(s)) return this.top ? this.back(s, end) : this.no(s, "return from a nested block")
    if (ts.isBreakStatement(s) && !s.label) return this.node(s, "Never", "Break")
    if (ts.isContinueStatement(s) && !s.label) return this.node(s, "Never", "Continue")
    if (ts.isEmptyStatement(s) || ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isFunctionDeclaration(s)) return undefined
    if (ts.isIfStatement(s)) {
      if (!this.top && !(last && s.elseStatement && this.leaves(s, false)) && this.returns(s)) return this.no(s, "return from a nested block")
      const e = this.choose(s, s.expression, () => body(s.thenStatement), s.elseStatement && (() => body(s.elseStatement!)))
      return e
    }
    const loop = (b: ts.Statement) => { if (!this.top && this.returns(b)) return this.no(s, "return from a nested block"); return body(b) }
    if (ts.isForOfStatement(s) && ts.isVariableDeclarationList(s.initializer) && !s.awaitModifier) {
      const v = s.initializer.declarations[0]!.name, t = this.t(s.expression)
      if (this.kind(t) !== "Array") return this.no(s, `loop over ${this.show(t)}`)
      const el = this.args(t)[0]!, of = this.value(s.expression, t), bind = this.param(ts.isIdentifier(v) ? v.text : "item", this.type(el, v))
      return this.scoped(() => {
        this.forgetIn(s.statement)
        if (!ts.isIdentifier(v)) { const steps = this.parts(v, () => this.use(v, bind), el); return this.node(s, "Unit", { Each: { bind, of, body: this.block(s, [...steps, loop(s.statement)]) } }) }
        this.bind(v, bind); return this.node(s, "Unit", { Each: { bind, of, body: loop(s.statement) } }) })
    }
    if (ts.isWhileStatement(s)) return this.scoped(() => { this.forgetIn(s); const cond = this.branchCond(s.expression); return this.node(s, "Unit", { While: { cond, body: loop(s.statement) } }) })
    if (ts.isForStatement(s)) return this.count(s, loop)
    if (ts.isSwitchStatement(s)) return this.choices(s, end, last)
    return this.no(s, `statement ${S[s.kind]}`)
  }
  private returns(n: ts.Node): boolean {
    if (ts.isReturnStatement(n)) return true
    if (ts.isFunctionLike(n)) return false
    return ts.forEachChild(n, (c) => this.returns(c) || undefined) ?? false
  }
  private count(s: ts.ForStatement, loop: (b: ts.Statement) => Expr): Expr {
    const i = s.initializer, c = s.condition, u = s.incrementor
    if (!i || !ts.isVariableDeclarationList(i) || i.declarations.length !== 1 || !c || !u) return this.whileFor(s, loop)
    const d = i.declarations[0]!, v = d.name
    if (!ts.isIdentifier(v) || !d.initializer || !this.isNumber(this.t(d.initializer))) return this.whileFor(s, loop)
    const up = (ts.isPostfixUnaryExpression(u) || ts.isPrefixUnaryExpression(u)) && u.operator === S.PlusPlusToken && u.operand.getText() === v.text
    const to = ts.isBinaryExpression(c) && c.left.getText() === v.text && (c.operatorToken.kind === S.LessThanToken || c.operatorToken.kind === S.LessThanEqualsToken) ? c : undefined
    if (!up || !to || this.writes(s.statement, this.sym(v))) return this.whileFor(s, loop)
    // the bound is read once, so it must not change inside the loop
    const bound = this.strip(to.right)
    if (!ts.isNumericLiteral(bound) && !this.constant(bound) && !this.lasts(bound, s.statement)) return this.whileFor(s, loop)
    const from = this.num(d.initializer), end = this.num(bound), bind = this.param(v.text, this.type(this.checker.getNumberType(), v))
    return this.scoped(() => { this.forgetIn(s.statement); this.bind(v, bind); return this.node(s, "Unit", { Count: { bind, from, to: end, last: to.operatorToken.kind === S.LessThanEqualsToken, body: loop(s.statement) } }) })
  }
  /** Any other `for`: a `while` with its step at the end. */
  private whileFor(s: ts.ForStatement, loop: (b: ts.Statement) => Expr): Expr {
    const { initializer: i, condition: c, incrementor: u } = s
    if (!i || !ts.isVariableDeclarationList(i) || !c || !u) return this.no(s, "for loop without all of its three parts")
    if (this.continues(s.statement)) return this.no(s, "`continue` in a for loop that doesn't count up to a fixed end")
    return this.scoped(() => {
      const first = i.declarations.flatMap((d) => this.declare(d) ?? [])
      this.forgetIn(s)
      const cond = this.cond(c), body = loop(s.statement)
      return this.node(s, "Unit", { Block: { steps: [...first, this.node(s, "Unit", { While: { cond, body: this.block(s, [body, this.effect(u)]) } })] } })
    })
  }
  private continues(n: ts.Node): boolean {
    if (ts.isContinueStatement(n)) return true
    return !ts.isFunctionLike(n) && !ts.isIterationStatement(n, false) && (ts.forEachChild(n, (c) => this.continues(c) || undefined) ?? false)
  }
  private writes(n: ts.Node, s: ts.Symbol | undefined): boolean {
    const hit = (e: ts.Expression) => ts.isIdentifier(this.strip(e)) && this.sym(this.strip(e)) === s
    if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && [S.PlusPlusToken, S.MinusMinusToken].includes(n.operator) && hit(n.operand)) return true
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= S.FirstAssignment && n.operatorToken.kind <= S.LastAssignment && hit(n.left)) return true
    return ts.forEachChild(n, (c) => this.writes(c, s) || undefined) ?? false
  }
  /** Is this the length of a list that `body` only reads? */
  private lasts(e: ts.Expression, body: ts.Node): boolean {
    if (!ts.isPropertyAccessExpression(e) || e.name.text !== "length" || this.kind(this.t(e.expression)) !== "Array" || !ts.isIdentifier(e.expression) || !this.constant(e.expression)) return false
    const s = this.sym(e.expression), read = (n: ts.Identifier): boolean => {
      const p = n.parent, q = p.parent
      if (ts.isPropertyAccessExpression(p)) return p.name.text === "length" && !(ts.isBinaryExpression(q) && q.left === p)
      return ts.isElementAccessExpression(p) && p.expression === n && !(ts.isBinaryExpression(q) && q.left === p && q.operatorToken.kind >= S.FirstAssignment && q.operatorToken.kind <= S.LastAssignment)
    }
    const only = (n: ts.Node): boolean => ts.isIdentifier(n) && this.sym(n) === s ? read(n) : !ts.forEachChild(n, (c) => !only(c) || undefined)
    return only(body)
  }
  protected constant(e: ts.Expression): boolean {
    if (ts.isIdentifier(e)) { const d = root(this.sym(e)?.valueDeclaration); return !!d && (ts.isParameter(d) || (ts.isVariableDeclaration(d) && !!(d.parent.flags & ts.NodeFlags.Const))) }
    if (ts.isPropertyAccessExpression(e)) { const t = this.t(e.expression); return e.name.text === "length" && (this.isText(t) || this.checker.typeToString(t).startsWith("readonly")) && this.constant(e.expression) }
    return false
  }
  private choices(s: ts.SwitchStatement, end: End, last: boolean): Expr {
    const x = this.strip(s.expression), clauses = s.caseBlock.clauses
    const tail = last && clauses.some((c) => c.statements.length > 0 && this.leaves(c.statements.at(-1)!, false))
    const body = (c: ts.CaseOrDefaultClause): Expr => {
      const only = c.statements.length === 1 ? c.statements[0]! : undefined, l = only && ts.isBlock(only) ? only.statements : c.statements, z = l.at(-1)
      if (!z || !(ts.isBreakStatement(z) || this.leaves(z, false))) return this.no(c, "switch fallthrough")
      return this.scoped(() => this.statements(c, ts.isBreakStatement(z) ? l.slice(0, -1) : l, end))
    }
    const finish = (e: Expr) => this.join(s, e)
    if (ts.isPropertyAccessExpression(x) && x.name.text === "_tag") {
      const of = x.expression, t = this.t(of), on = this.value(of, t)
      if (!this.isTagged(t)) return this.no(s, "switch")
      const arms = clauses.map((c): Arm => this.scoped(() => {
        if (ts.isDefaultClause(c)) return { pattern: "Any", body: body(c) }
        const tag = this.strip(c.expression)
        const { pattern, learn } = this.caseOf(of, ts.isStringLiteral(tag) ? tag.text : this.no(c, "case"), c)
        learn()
        return { pattern, body: body(c) }
      }))
      const missing = t.types.filter((m) => !clauses.some((c) => ts.isDefaultClause(c) || (ts.isStringLiteral(this.strip(c.expression)) && (this.strip(c.expression) as ts.StringLiteral).text === this.tag(m))))
      if (missing.length > 0) { if (tail) return this.no(s, "switch without a default"); arms.push({ pattern: "Any", body: this.unit(s) }) }
      return finish(this.node(s, "Unit", { Match: { of: on, arms } }))
    }
    if (!this.isText(this.t(x)) && !this.isNumber(this.t(x)) || !this.isPlace(x)) return this.no(s, "switch")
    const def = clauses.find(ts.isDefaultClause)
    if (tail && !def) return this.no(s, "switch without a default")
    if (def && clauses.at(-1) !== def) return this.no(s, "switch with the default in between")
    return clauses.filter(ts.isCaseClause).reduceRight<Expr | undefined>((no, c) => finish(this.node(c, "Unit", { If: { cond: this.equal(x, c.expression, true, c), yes: body(c), no: no ?? null } })), def && body(def)) ?? this.unit(s)
  }
}
