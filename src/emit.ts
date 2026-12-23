// Expressions, statements and the Effect vocabulary.
import ts from "typescript"
import { Converter, Unsupported, snake } from "./convert.ts"
import { typeArgs } from "./numbers.ts"

const S = ts.SyntaxKind
const INDENT = "    "
const pad = (s: string): string => s.split("\n").map((l) => l && INDENT + l).join("\n")
const strip = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) ? strip(e.expression) : e
type Piece = { readonly lit: string } | { readonly val: string } | { readonly float: string }
type Lambda = ts.ArrowFunction | ts.FunctionExpression
const isLambda = (e: ts.Node): e is Lambda => ts.isArrowFunction(e) || ts.isFunctionExpression(e)

export class Emitter extends Converter {
  protected n = 0
  protected effects = new Map<ts.Symbol, ts.Expression>() // const x = Effect..: inlined where it runs
  protected fresh(base: string): string {
    let s = snake(base)
    while (this.locals.has(s)) s = `${snake(base)}${++this.n}`
    this.locals.add(s)
    return s
  }
  /** Runs `f` with extra names in scope and restores the old ones. */
  protected scoped<A>(f: () => A): A {
    const b = this.bound, l = this.locals, t = this.top
    this.bound = new Map(b); this.locals = new Set(l)
    try { return f() } finally { this.bound = b; this.locals = l; this.top = t }
  }
  protected nested<A>(f: () => A): A { return this.scoped(() => { this.top = false; return f() }) }
  protected use(x: string): void { this.cur.extras.add(x) }

  // ---------------------------------------------------------------- values

  isEffect(e: ts.Node): boolean { return this.kind(this.t(e)) === "Effect" }
  protected isPlace(e: ts.Expression): boolean {
    const x = strip(e)
    return ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)
  }
  /** A value the receiver may keep: borrowed places are moved on their last use and cloned otherwise. */
  own(e: ts.Expression, want?: { t: ts.Type; key: string | undefined }): string {
    const v = this.val(e, want), x = strip(e)
    if (this.isCopy(this.t(e)) || !this.isPlace(x) || x.kind === S.UndefinedKeyword || v.startsWith(".")) return v
    if (ts.isIdentifier(x) && this.lastUse(x)) return v
    return `${v}.clone()`
  }
  protected lastUse(x: ts.Identifier): boolean {
    const s = this.sym(x), d = s?.valueDeclaration
    if (!s || !d || !ts.isVariableDeclaration(d) || !this.inFiles(d) || this.bound.has(x.text)) return false
    const list = d.parent.parent
    if (ts.isForOfStatement(list)) return false
    const home = this.fnOf(d)
    if (this.fnOf(x) !== home || this.loopOf(x, home) !== this.loopOf(d, home)) return false
    let last = x.pos
    const see = (n: ts.Node): void => { if (ts.isIdentifier(n) && n.text === x.text && this.sym(n) === s) last = Math.max(last, n.pos); ts.forEachChild(n, see) }
    see(home)
    return last === x.pos
  }
  protected fnOf(n: ts.Node): ts.Node { let p = n.parent; while (p && !ts.isFunctionLike(p) && !ts.isSourceFile(p)) p = p.parent; return p }
  protected loopOf(n: ts.Node, stop: ts.Node): ts.Node | undefined { let p = n.parent; while (p && p !== stop) { if (ts.isIterationStatement(p, false)) return p; p = p.parent } return undefined }

  /** A number in the representation the receiver needs. */
  protected num(e: ts.Expression, float: boolean): string {
    const x = strip(e)
    if (ts.isNumericLiteral(x)) { const v = Number(x.text); return Number.isSafeInteger(v) && float ? `${v}.0` : `${v}`.replace("e+", "e") }
    if (ts.isPrefixUnaryExpression(x) && x.operator === S.MinusToken && ts.isNumericLiteral(x.operand)) return `-${this.num(x.operand, float)}`
    const mine = this.isFloat(x)
    // convert the operands, not the result: integers have no -0, and a float result may show it
    if (float && !mine && ts.isBinaryExpression(x) && this.isNum(x.left) && this.isNum(x.right) && [S.PlusToken, S.MinusToken, S.AsteriskToken, S.PercentToken].includes(x.operatorToken.kind)) {
      const op = x.operatorToken.kind, r = this.operand(x.right, true, op, true)
      return `(${this.typed(this.operand(x.left, true, op), true, [r])} ${x.operatorToken.getText()} ${r})`
    }
    if (float && !mine && ts.isConditionalExpression(x)) return this.pickNum(x, true)
    if (float && !mine && this.libCall(x, "js.Math.round")) return this.round(x as ts.CallExpression, true)
    if (float && !mine && /^js\.Math\.(floor|ceil|trunc)$/.test(this.libCall(x) ?? "")) return this.float1(this.libCall(x)!.slice(8), x as ts.CallExpression)
    if (float && !mine && ts.isPrefixUnaryExpression(x) && x.operator === S.MinusToken) return `-${this.group(this.num(x.operand, true))}`
    const v = this.val(e)
    return mine === float ? v : float ? `${this.group(v)}.to_f64()` : `${v}.to_i64()`
  }
  /** A bare number has no type of its own in Blood; `beside` typed operands it needs no suffix. */
  protected typed(v: string, float: boolean, beside: ReadonlyArray<string> = []): string {
    const bare = (x: string) => /^[-(]*\d+(\.\d+)?(e-?\d+)?\)*$/.test(x)
    return bare(v) && beside.every(bare) ? v.replace(/(\)*)$/, `${float ? "f64" : "i64"}$1`) : v
  }
  protected isNum(e: ts.Expression): boolean { return (this.t(e).flags & ts.TypeFlags.NumberLike) !== 0 }
  /** Text is a run of literal pieces, plain values and floats. */
  protected pieces(e: ts.Expression): Piece[] {
    const x = strip(e), t = this.t(x), str = (n: ts.Expression) => (this.t(n).flags & ts.TypeFlags.StringLike) !== 0
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return [{ lit: this.quote(x.text) }]
    if (ts.isTemplateExpression(x)) return [{ lit: this.quote(x.head.text) }, ...x.templateSpans.flatMap((s): Piece[] => [...this.pieces(s.expression), { lit: this.quote(s.literal.text) }])]
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === S.PlusToken && str(x)) return [...this.pieces(x.left), ...this.pieces(x.right)]
    if (this.isNum(x)) {
      const known = this.origin(x)
      if (ts.isNumericLiteral(known)) return [{ lit: String(Number(known.text)) }]
      if (!this.isFloat(x)) { const v = this.val(x); return [/^-?\d+$/.test(v) ? { lit: v } : { val: v }] }
      if (this.native) return [{ float: this.val(x) }]
      this.exact = true
      return [{ val: `exact.number(${this.val(x)})` }]
    }
    if (str(x) || t.flags & ts.TypeFlags.BooleanLike) return [{ val: this.val(x) }]
    return this.no(e, `text of ${this.checker.typeToString(t)}`)
  }
  /** The lines that build the text and the expression that holds it. Blood prints 5.0 for a float, so floats are appended in their compact form. */
  protected compose(ps: ReadonlyArray<Piece>): { lines: string[]; code: string } {
    const plain = (xs: ReadonlyArray<Piece>) => `"${xs.map((p) => "lit" in p ? p.lit : "val" in p ? `\${${p.val}}` : "").join("")}"`
    if (!ps.some((p) => "float" in p)) return { lines: [], code: plain(ps) }
    const v = this.fresh("text"), lines: string[] = []
    let run: Piece[] = []
    const flush = () => { if (lines.length === 0) lines.push(`let ${v}: str = ${plain(run)}`); else if (plain(run) !== '""') lines.push(`${v}.push(${plain(run)})`); run = [] }
    for (const p of ps) if ("float" in p) { flush(); lines.push(`${v}.push_f64_shortest_compact(${p.float})`) } else run.push(p)
    flush()
    return { lines, code: v }
  }
  protected text(e: ts.Expression): string {
    const { lines, code } = this.compose(this.pieces(e))
    return lines.length ? `{\n${pad([...lines, code].join("\n"))}\n}` : code
  }
  /** The initializer behind a `const` name, or the expression itself. */
  protected origin(e: ts.Expression): ts.Expression {
    const x = strip(e), d = ts.isIdentifier(x) ? this.sym(x)?.valueDeclaration : undefined
    return d && ts.isVariableDeclaration(d) && d.initializer && d.parent.flags & ts.NodeFlags.Const ? this.origin(d.initializer) : x
  }
  protected quote(s: string): string {
    if (/[^\x20-\x7e\n\t\r\u00a1-\u1fff]/.test(s)) throw new Unsupported("string", "unusual characters in a string")
    return s.replace(/[\\"]/g, "\\$&").replace(/\$/g, "$$$$").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")
  }

  val(e: ts.Expression, want?: { t: ts.Type; key: string | undefined }): string {
    const x = strip(e)
    if (want && want.t.flags & ts.TypeFlags.NumberLike) return this.num(e, want.key !== undefined && this.nums.isFloat(want.key))
    if (want && this.optional(want.t) && !this.optional(this.t(e))) return this.lib(x) === "undefined" ? ".None" : `.Some(${this.own(e, { t: this.checker.getNonNullableType(want.t), key: want.key })})`
    if (ts.isNumericLiteral(x)) return this.num(x, this.isFloat(x))
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return `"${this.quote(x.text)}"`
    if (ts.isTemplateExpression(x)) return this.text(x)
    if (x.kind === S.TrueKeyword) return "true"
    if (x.kind === S.FalseKeyword) return "false"
    if (this.lib(x) === "undefined") return this.optional(want?.t ?? this.t(e)) ? ".None" : "()"
    if (ts.isIdentifier(x)) return this.name(x)
    if (ts.isYieldExpression(x) && x.expression) return this.run(x.expression)
    if (ts.isConditionalExpression(x) && this.isNum(x)) return this.pickNum(x, this.isFloat(x))
    if (ts.isConditionalExpression(x)) return this.choose(x.condition, () => this.own(x.whenTrue, want ?? this.wants(x)), () => this.own(x.whenFalse, want ?? this.wants(x)))
    if (ts.isPrefixUnaryExpression(x)) {
      if (x.operator === S.ExclamationToken) return `!${this.group(this.bool(x.operand))}`
      if (x.operator === S.MinusToken) return this.isFloat(x) ? `-${this.group(this.num(x.operand, true))}` : `-${this.group(this.val(x.operand))}`
      if (x.operator === S.PlusPlusToken || x.operator === S.MinusMinusToken) { const p = this.place(x.operand); return `{ ${p} ${x.operator === S.PlusPlusToken ? "+=" : "-="} 1\n${p} }` }
    }
    if (ts.isPostfixUnaryExpression(x)) { const p = this.place(x.operand); return `{ ${p} ${x.operator === S.PlusPlusToken ? "+=" : "-="} 1\n${p} ${x.operator === S.PlusPlusToken ? "-" : "+"} 1 }` }
    if (ts.isBinaryExpression(x)) return this.binary(x)
    if (ts.isArrayLiteralExpression(x)) return this.array(x, want)
    if (ts.isObjectLiteralExpression(x)) return this.record(x)
    if (ts.isPropertyAccessExpression(x)) return this.prop(x)
    if (ts.isElementAccessExpression(x) && this.checker.isTupleType(this.t(x.expression))) return ts.isNumericLiteral(x.argumentExpression) ? `${this.val(x.expression)}.${x.argumentExpression.text}` : this.no(x, "computed tuple index")
    if (ts.isElementAccessExpression(x)) return `${this.val(x.expression)}[${this.index(x.argumentExpression)}]`
    if (ts.isNewExpression(x)) return this.error(x)
    if (ts.isCallExpression(x)) return this.call(x, want)
    if (this.isEffect(x)) return this.no(e, "effect stored as a value")
    return this.no(e, `expression ${S[x.kind]}`)
  }
  protected wants(x: ts.Expression) { return { t: this.checker.getContextualType(x) ?? this.t(x), key: this.slot(x) } }
  protected optional(t: ts.Type): boolean { return t.isUnion() && t.types.some((x) => x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) }
  /** Parentheses, unless `s` is already one tight expression. */
  protected group(s: string): string {
    let depth = 0, quoted = false
    for (const c of s) {
      if (c === '"') quoted = !quoted
      else if (!quoted && "([{".includes(c)) depth++
      else if (!quoted && ")]}".includes(c)) depth--
      else if (!quoted && c === " " && depth === 0) return `(${s})`
    }
    return s.startsWith("-") || s.startsWith("{") ? `(${s})` : s
  }
  protected index(e: ts.Expression): string { const x = strip(e); return ts.isNumericLiteral(x) ? x.text : `${this.group(this.num(e, false))}.to_u64()` }
  bool(e: ts.Expression): string {
    if (!(this.t(e).flags & ts.TypeFlags.BooleanLike) && !this.t(e).isUnion()) return this.no(e, "truthiness of a non-boolean")
    if (this.t(e).isUnion() && !(this.t(e) as ts.UnionType).types.every((t) => t.flags & ts.TypeFlags.BooleanLike)) return this.no(e, "truthiness of a non-boolean")
    return this.val(e)
  }
  protected name(x: ts.Identifier): string {
    const b = this.bound.get(x.text)
    if (b !== undefined) return b
    const s = this.sym(x), d = s?.valueDeclaration
    if (s && d && ts.isVariableDeclaration(d) && ts.isSourceFile(d.parent.parent.parent) && this.inFiles(d)) {
      const init = d.initializer && strip(d.initializer)
      if (init && !(d.parent.flags & ts.NodeFlags.Const)) return this.no(x, "mutable global")
      if (init && (ts.isNumericLiteral(init) || ts.isStringLiteral(init) || init.kind === S.TrueKeyword || init.kind === S.FalseKeyword)) return this.num2(init, x)
      return `${this.need(d)}()`
    }
    if (!this.locals.has(snake(x.text))) return this.no(x, `name ${x.text}`)
    return snake(x.text)
  }
  protected num2(init: ts.Expression, at: ts.Expression): string { return this.isNum(init) ? this.num(init, this.isFloat(at)) : this.val(init) }

  protected prop(x: ts.PropertyAccessExpression): string {
    const b = this.bound.get(x.getText())
    if (b !== undefined) return b
    const o = x.expression, t = this.t(o), n = x.name.text, l = this.lib(x)
    if (l === "Option.none") return ".None"
    if (l === "js.Number.MAX_SAFE_INTEGER") return "9007199254740991"
    if (l === "js.Math.PI") return "3.141592653589793"
    if (l) return this.no(x, l)
    // a literal's length is known here; Blood's own `len` counts bytes, JS counts UTF-16 units
    if (n === "length" && ts.isStringLiteral(this.origin(o))) return `${(this.origin(o) as ts.StringLiteral).text.length}`
    const size = n === "length" && this.checker.isTupleType(t) ? this.checker.getTypeAtLocation(x) : undefined
    if (size) return size.isNumberLiteral() && this.isPlace(o) ? `${size.value}` : this.no(x, "length of this tuple")
    if (n === "length") return t.flags & ts.TypeFlags.StringLike ? `std.utf16.utf8_to_utf16(${this.val(o)}).len().to_i64()` : `${this.group(this.val(o))}.len().to_i64()`
    if (["Option", "Exit"].includes(this.kind(t))) return this.no(x, `.${n} without a check right before it`)
    if (t.isUnion()) return this.no(x, "field of an unmatched union")
    if (n === "_tag") return this.no(x, "_tag outside of a match")
    const p = this.checker.getSymbolAtLocation(x.name)
    if (!p || !this.fields(t).some((f) => f.name === n)) return this.no(x, `property .${n}`)
    return `${this.val(o)}.${snake(n)}`
  }

  protected binary(x: ts.BinaryExpression): string {
    const op = x.operatorToken.kind, o = x.operatorToken.getText()
    if (op >= S.FirstAssignment && op <= S.LastAssignment) return this.no(x, "assignment used as a value")
    if (op === S.AmpersandAmpersandToken || op === S.BarBarToken) {
      const opt = this.optionTest(x.left)
      if (opt && opt.some === (op === S.AmpersandAmpersandToken)) return this.nested(() => {
        const v = this.bindSome(opt.of)
        const rest = this.bool(x.right)
        return opt.some ? `${this.subject(opt.of)} is .Some(${v}) && ${this.group(rest)}` : `match ${this.subject(opt.of)} { .Some(${v}) => ${rest}, .None => true }`
      })
      return `${this.group(this.bool(x.left))} ${o} ${this.group(this.bool(x.right))}`
    }
    if (op === S.QuestionQuestionToken) return `${this.group(this.own(x.left))} ?? ${this.own(x.right)}`
    if (op === S.EqualsEqualsEqualsToken || op === S.ExclamationEqualsEqualsToken) return this.equal(x.left, x.right, op === S.EqualsEqualsEqualsToken, x)
    if (this.isNum(x.left) && this.isNum(x.right)) {
      if (op === S.SlashToken) { const r = this.group(this.num(x.right, true)); return `${this.typed(this.group(this.num(x.left, true)), true, [r])} / ${r}` }
      const f = this.isFloat(x) || this.isFloat(strip(x.left)) || this.isFloat(strip(x.right))
      if ([S.PlusToken, S.MinusToken, S.AsteriskToken, S.PercentToken, S.LessThanToken, S.GreaterThanToken, S.LessThanEqualsToken, S.GreaterThanEqualsToken].includes(op)) { const r = this.operand(x.right, f, op, true); return `${this.typed(this.operand(x.left, f, op), f, [r])} ${o} ${r}` }
      return this.no(x, `operator ${o} on numbers`)
    }
    if (op === S.PlusToken) return this.text(x)
    if (this.t(x.left).flags & ts.TypeFlags.StringLike && this.t(x.right).flags & ts.TypeFlags.StringLike) return this.no(x, "string ordering")
    return this.no(x, `operator ${o}`)
  }
  protected operand(e: ts.Expression, float: boolean, outer: ts.SyntaxKind, right = false): string {
    const s = this.num(e, float), i = strip(e)
    if (!ts.isBinaryExpression(i) && !ts.isConditionalExpression(i) && !/^(match|if|\{)/.test(s)) return s
    const tight = (k: ts.SyntaxKind) => k === S.AsteriskToken || k === S.SlashToken || k === S.PercentToken ? 2 : 1
    return ts.isBinaryExpression(i) && !right && tight(i.operatorToken.kind) >= tight(outer) && s.includes(" ") ? s : this.group(s)
  }
  equal(a: ts.Expression, b: ts.Expression, yes: boolean, at: ts.Node, deep = false): string {
    const o = yes ? "==" : "!=", ta = this.t(a), tb = this.t(b)
    if (this.lib(strip(b)) === "undefined") return `${this.group(this.val(a))}.${yes ? "is_none" : "is_some"}()`
    if (this.isNum(a) && this.isNum(b)) { const f = this.isFloat(strip(a)) || this.isFloat(strip(b)); const r = this.group(this.num(b, f)); return `${this.typed(this.group(this.num(a, f)), f, [r])} ${o} ${r}` }
    const prim = ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.NumberLike
    if (!deep && !(ta.flags & prim && tb.flags & prim)) return this.no(at, "identity of objects")
    const ka = this.slot(a) ?? this.slot(b)
    const typed = this.val(a, { t: ta, key: ka })
    return `${this.group(typed)} ${o} ${this.group(this.val(b, { t: deep ? ta : tb, key: ka }))}`
  }
  /** `Option.isSome(x)` and friends. */
  protected optionTest(e: ts.Expression): { of: ts.Expression; some: boolean } | undefined {
    const x = strip(e)
    if (ts.isPrefixUnaryExpression(x) && x.operator === S.ExclamationToken) { const r = this.optionTest(x.operand); return r && { of: r.of, some: !r.some } }
    const l = this.libCall(x)
    if (l === "Option.isSome" || l === "Option.isNone") return { of: (x as ts.CallExpression).arguments[0]!, some: l === "Option.isSome" }
    if (ts.isBinaryExpression(x) && this.lib(strip(x.right)) === "undefined" && this.optional(this.t(x.left))) return { of: x.left, some: x.operatorToken.kind === S.ExclamationEqualsEqualsToken }
    return undefined
  }
  /** An option that is looked at. Nothing around it gives `.Some(1)` a type, so it is spelled out. */
  protected subject(e: ts.Expression): string {
    const v = this.val(e)
    return v.startsWith(".") ? `${this.ty(this.t(e), this.slot(e), e)}${v}` : v
  }
  protected bindSome(of: ts.Expression): string {
    const x = strip(of)
    const v = this.fresh(ts.isIdentifier(x) ? `${x.text}Value` : ts.isPropertyAccessExpression(x) ? x.name.text : "some")
    if (this.isPlace(x)) this.bound.set(this.kind(this.t(of)) === "Option" ? `${x.getText()}.value` : x.getText(), v)
    return v
  }
  choose(c: ts.Expression, yes: () => string, no: () => string): string {
    const opt = this.optionTest(c)
    if (opt) {
      const on = this.subject(opt.of)
      return this.nested(() => { const v = this.nested(() => { const v = this.bindSome(opt.of); return [v, opt.some ? yes() : no()] as const }); return `match ${on} { .Some(${v[0]}) => ${v[1]}, .None => ${opt.some ? no() : yes()} }` })
    }
    return this.nested(() => `if ${this.bool(c)} { ${yes()} } else { ${no()} }`)
  }

  protected array(x: ts.ArrayLiteralExpression, want?: { t: ts.Type; key: string | undefined }): string {
    const at = want ? this.checker.getNonNullableType(want.t) : this.t(x), key = want?.key ?? this.slot(x)
    const el = typeArgs(this.checker, at)[0]
    if (this.checker.isTupleType(at)) return `(${x.elements.map((e, i) => this.own(e, { t: typeArgs(this.checker, at)[i] ?? this.t(e), key: this.sub(key, i) })).join(", ")})`
    const w = el && !(el.flags & ts.TypeFlags.Never) ? { t: el, key: this.sub(key, 0) } : undefined
    if (!x.elements.some(ts.isSpreadElement)) return `[${x.elements.map((e) => this.own(e, w)).join(", ")}]`
    const out = this.fresh("out")
    const lines = x.elements.map((e) => ts.isSpreadElement(e) ? `for x in ${this.val(e.expression)} { ${out}.push(x${w && this.isCopy(w.t) ? "" : ".clone()"}) }` : `${out}.push(${this.own(e, w)})`)
    return `{\n${pad(`let ${out}: ${this.ty(at, key, x)} = []\n${lines.join("\n")}\n${out}`)}\n}`
  }
  protected record(x: ts.ObjectLiteralExpression): string {
    const t = this.shapeOf(x)!, tagged = x.properties.find((p) => p.name?.getText() === "_tag")
    const ctx = this.checker.getContextualType(x), u = ctx && this.checker.getNonNullableType(ctx)
    const name = tagged && u?.isUnion() ? `${this.ty(u, undefined, x)}.${this.tag(t)}` : this.struct(t, x)
    let base = ""
    const got = new Map<string, string>()
    for (const p of x.properties) {
      if (p === tagged) continue
      if (ts.isSpreadAssignment(p)) { if (this.struct(this.t(p.expression), p) !== name) return this.no(p, "spread of another type"); base = this.own(p.expression); continue }
      const f = p.name && this.checker.getPropertyOfType(t, p.name.getText())
      if (!f) return this.no(p, "extra property")
      const w = { t: this.checker.getTypeOfSymbol(f), key: this.symKey(f) }
      if (ts.isPropertyAssignment(p)) got.set(f.name, `${snake(f.name)}: ${this.own(p.initializer, w)}`)
      else if (ts.isShorthandPropertyAssignment(p)) { const v = this.own(p.name, w); got.set(f.name, v === snake(f.name) ? v : `${snake(f.name)}: ${v}`) }
      else return this.no(p, "method in an object")
    }
    if (!base) for (const f of this.fields(t)) if (!got.has(f.name)) { if (this.optional(this.checker.getTypeOfSymbol(f))) got.set(f.name, `${snake(f.name)}: .None`); else return this.no(x, `missing field ${f.name}`) }
    const all = [...got.values(), ...(base ? [`..${base}`] : [])]
    return all.length ? `${name} { ${all.join(", ")} }` : tagged ? name : `${name} {}`
  }
  protected error(x: ts.NewExpression): string {
    const t = this.t(x), a = x.arguments?.[0]
    const name = this.struct(t, x)
    if (!a) return `${name} {}`
    if (!ts.isObjectLiteralExpression(a)) return this.no(x, "constructor argument")
    const fs = a.properties.map((p) => {
      const f = p.name && this.checker.getPropertyOfType(t, p.name.getText())
      if (!f || !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))) return this.no(p, "constructor argument")
      const v = this.own(ts.isPropertyAssignment(p) ? p.initializer : p.name, { t: this.checker.getTypeOfSymbol(f), key: this.symKey(f) })
      return v === snake(f.name) ? v : `${snake(f.name)}: ${v}`
    })
    return `${name} { ${fs.join(", ")} }`
  }

  // ---------------------------------------------------------------- calls

  /** The body of an inline function with its parameters bound to Blood expressions. */
  protected inline(f: ts.Expression, args: ReadonlyArray<string>, body: (e: ts.Expression) => string = (e) => this.own(e)): string {
    const x = strip(f)
    if (!isLambda(x)) {
      const d = this.sym(x)?.valueDeclaration
      if (d && this.inFiles(d) && ts.isIdentifier(x)) return this.callFn(d, args)
      return this.no(f, "function passed by name")
    }
    return this.nested(() => {
      x.parameters.forEach((p, i) => { if (!ts.isIdentifier(p.name)) return this.no(p, "destructured parameter"); this.bound.set(p.name.text, args[i] ?? this.no(p, "extra parameter")) })
      if (ts.isBlock(x.body)) return `{\n${pad(this.stmts(x.body.statements, body))}\n}`
      return body(x.body)
    })
  }
  protected param(f: ts.Expression, i: number, base: string): string {
    const x = strip(f)
    const p = isLambda(x) ? x.parameters[i]?.name : undefined
    return this.fresh(p && ts.isIdentifier(p) ? p.text : base)
  }
  protected callFn(d: ts.Node, args: ReadonlyArray<string>): string {
    return `${this.need(d)}(${args.join(", ")})`
  }
  protected args(d: ts.SignatureDeclaration, xs: ReadonlyArray<ts.Expression>): string[] {
    return d.parameters.map((p, i) => {
      const a = xs[i], w = { t: this.t(p), key: ts.isIdentifier(p.name) ? this.slot(p.name) : undefined }
      if (!a) return p.questionToken || p.initializer ? this.no(p, "omitted argument") : this.no(p, "missing argument")
      if (this.kind(this.t(p)) === "Effect") return this.thunk(a, p)
      const m = this.mode(p)
      if (m === "mut") return `mut ${this.val(a)}`
      if (m === "move") { const v = this.own(a, w); return this.isPlace(a) && !v.endsWith(".clone()") ? `move ${v}` : v }
      return this.val(a, w)
    })
  }
  /** Reads borrow, writes take `mut`. A borrowed value that is stored or returned gets cloned there. */
  mode(p: ts.ParameterDeclaration): "" | "mut" | "move" {
    const f = p.parent as ts.FunctionLikeDeclaration
    if (!ts.isIdentifier(p.name) || !f.body) return ""
    const s = this.sym(p.name)
    let m: "" | "mut" | "move" = ""
    const see = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && n !== p.name && this.sym(n) === s) {
        let q: ts.Node = n
        while ((ts.isPropertyAccessExpression(q.parent) || ts.isElementAccessExpression(q.parent)) && q.parent.expression === q) {
          if (ts.isPropertyAccessExpression(q.parent) && ["push", "pop", "sort", "reverse", "splice", "shift", "unshift"].includes(q.parent.name.text)) m = "mut"
          q = q.parent
        }
        const b = q.parent
        if (ts.isBinaryExpression(b) && b.left === q && b.operatorToken.kind >= S.FirstAssignment && b.operatorToken.kind <= S.LastAssignment) { if (q === n) this.no(b, "assignment to a parameter"); m = "mut" }
        if ((ts.isPostfixUnaryExpression(b) || ts.isPrefixUnaryExpression(b)) && [S.PlusPlusToken, S.MinusMinusToken].includes(b.operator)) { if (q === n) this.no(b, "assignment to a parameter"); m = "mut" }
      }
      ts.forEachChild(n, see)
    }
    see(f.body)
    return m
  }
  protected call(x: ts.CallExpression, want?: { t: ts.Type; key: string | undefined }): string {
    const l = this.lib(x.expression), a = x.arguments
    if (l) return this.libValue(l, x, want)
    if (ts.isIdentifier(x.expression)) {
      const d = this.checker.getResolvedSignature(x)?.declaration
      if (!d || !this.inFiles(d)) return this.no(x, `call of ${x.expression.text}`)
      if (this.isEffect(x)) return this.no(x, "effect stored as a value")
      const n = this.need(d)
      return `${n}(${this.args(d as ts.SignatureDeclaration, a).join(", ")})`
    }
    if (!ts.isPropertyAccessExpression(x.expression)) return this.no(x, "computed call")
    const o = x.expression.expression, m = x.expression.name.text, t = this.t(o)
    if (m === "pipe") return this.pipe(o, a, (e) => this.own(e, want))
    if (this.kind(t) === "Array") return this.arrayMethod(x, o, m)
    if (t.flags & ts.TypeFlags.StringLike) {
      const s = this.group(this.val(o))
      if (m === "includes" && a.length === 1) return `${s}.contains(${this.val(a[0]!)})`
      if (m === "startsWith" && a.length === 1) return `${s}.starts_with(${this.val(a[0]!)})`
      if (m === "endsWith" && a.length === 1) return `${s}.ends_with(${this.val(a[0]!)})`
      if (m === "split" && a.length === 1 && this.val(a[0]!) !== `""`) return `${s}.split(${this.val(a[0]!)})`
    }
    return this.no(x, `method .${m}`)
  }
  protected arrayMethod(x: ts.CallExpression, o: ts.Expression, m: string): string {
    const a = x.arguments, xs = this.val(o), ek = this.sub(this.slot(o), 0), et = typeArgs(this.checker, this.t(o))[0]!
    const loop = (init: string, step: (v: string) => string, end: string, v: string) => `{\n${pad(`${init}\nfor ${v} in ${xs} {\n${pad(step(v))}\n}\n${end}`)}\n}`
    if (["map", "filter", "reduce", "some", "every", "forEach"].includes(m) && a[0] && isLambda(strip(a[0])) && (strip(a[0]) as Lambda).parameters.length > (m === "reduce" ? 2 : 1)) return this.no(x, `.${m} with an index`)
    switch (m) {
      case "push": { if (a.some(ts.isSpreadElement)) return this.no(x, "push with spread"); return a.map((e) => `${xs}.push(${this.own(e, { t: et, key: ek })})`).join("\n") }
      case "map": return this.nested(() => {
        const v = this.param(a[0]!, 0, "x"), out = this.fresh("out"), rt = typeArgs(this.checker, this.t(x))[0]!, w = { t: rt, key: this.sub(this.slot(x), 0) }
        return loop(`let ${out}: ${this.ty(this.t(x), this.slot(x), x)} = Vec.with_capacity(${this.group(xs)}.len())`, () => `${out}.push(${this.inline(a[0]!, [v], (e) => this.own(e, w))})`, out, v)
      })
      case "filter": return this.nested(() => {
        const v = this.param(a[0]!, 0, "x"), out = this.fresh("out")
        return loop(`let ${out}: ${this.ty(this.t(x), this.slot(x), x)} = []`, () => `if ${this.inline(a[0]!, [v], (e) => this.bool(e))} { ${out}.push(${v}${this.isCopy(et) ? "" : ".clone()"}) }`, out, v)
      })
      case "reduce": return this.nested(() => {
        if (!a[1]) return this.no(x, "reduce without a start value")
        const acc = this.param(a[0]!, 0, "acc"), v = this.param(a[0]!, 1, "x"), w = { t: this.t(x), key: this.slot(x) }
        return loop(`let ${acc}: ${this.ty(w.t, w.key, x)} = ${this.own(a[1]!, w)}`, () => `${acc} = ${this.inline(a[0]!, [acc, v], (e) => this.own(e, w))}`, acc, v)
      })
      case "some": case "every": return this.nested(() => {
        const v = this.param(a[0]!, 0, "x"), hit = this.fresh("hit"), some = m === "some"
        return loop(`let ${hit}: bool = ${!some}`, () => { const c = this.inline(a[0]!, [v], (e) => this.bool(e)); return `if ${some ? c : `!(${c})`} { ${hit} = ${some}\nbreak }` }, hit, v)
      })
      case "forEach": return this.nested(() => { const v = this.param(a[0]!, 0, "x"); return `for ${v} in ${xs} {\n${pad(this.inline(a[0]!, [v], (e) => this.val(e)))}\n}` })
      case "includes": return `${this.group(xs)}.contains(${this.val(a[0]!, { t: et, key: ek })})`
      case "slice": if (a.length === 0) return `${xs}.clone()`; break
      case "join": if (et.flags & ts.TypeFlags.StringLike) return `std.text.join(${xs}, ${a[0] ? this.val(a[0]) : `","`})`
    }
    return this.no(x, `method .${m} of arrays`)
  }
  protected pickNum(x: ts.ConditionalExpression, float: boolean): string {
    return this.choose(x.condition, () => this.typed(this.num(x.whenTrue, float), float), () => this.num(x.whenFalse, float))
  }
  /** Halves go up. Adding 0.5 first would round 0.49999999999999994 to 1. */
  protected round(x: ts.CallExpression, float: boolean): string {
    return this.nested(() => {
      const v = this.fresh("exact"), low = this.fresh("low"), r = `if ${v} - ${low} >= 0.5 { ${v}.ceil() } else { ${low} }`
      return `{\n    let ${v}: f64 = ${this.num(x.arguments[0]!, true)}\n    let ${low} = ${v}.floor()\n    ${float ? r : `(${r}).to_i64()`}\n}`
    })
  }
  protected float1(f: string, x: ts.CallExpression): string { return `${this.group(this.typed(this.num(x.arguments[0]!, true), true))}.${f}()` }

  /** `a.pipe(f, g(x))` is g(f(a), x): both library styles end in `apply`. */
  protected pipe(self: ts.Expression, fs: ReadonlyArray<ts.Expression>, end: (e: ts.Expression) => string): string {
    if (fs.length === 0) return end(self)
    const f = strip(fs[fs.length - 1]!)
    return this.apply(f, () => ({ e: self, rest: fs.slice(0, -1) }))
  }
  protected piped: { e: ts.Expression; rest: ReadonlyArray<ts.Expression> } | undefined
  protected apply(f: ts.Expression, self: () => { e: ts.Expression; rest: ReadonlyArray<ts.Expression> }): string {
    const l = ts.isCallExpression(f) ? this.lib(f.expression) : this.lib(f)
    if (!l) return this.no(f, "own function in a pipe")
    const old = this.piped
    this.piped = self()
    try { return l.startsWith("Option.") ? this.option(l, ts.isCallExpression(f) ? f.arguments : [], f) : this.no(f, l) } finally { this.piped = old }
  }
  protected libValue(l: string, x: ts.CallExpression, want?: { t: ts.Type; key: string | undefined }): string {
    const a = x.arguments
    switch (l) {
      case "js.Math.max": case "js.Math.min": {
        // for floats: NaN wins and -0 is below 0, as in JS
        const f = this.isFloat(x), max = l.endsWith("max"), op = f ? `std.f64.${max ? "maximum" : "minimum"}` : `std.num.${max ? "max" : "min"}`
        return a.slice(1).reduce((s, e) => `${op}(${s}, ${this.num(e, f)})`, this.typed(this.num(a[0]!, f), f))
      }
      case "js.Math.abs": return `${this.group(this.typed(this.num(a[0]!, this.isFloat(x)), this.isFloat(x)))}.abs()`
      case "js.Math.floor": case "js.Math.ceil": case "js.Math.trunc": return `${this.float1(l.slice(8), x)}${this.isFloat(x) ? "" : ".to_i64()"}`
      case "js.Math.round": return this.round(x, this.isFloat(x))
      case "js.Math.sqrt": return this.float1("sqrt", x)
      case "js.Number.isInteger": { const v = this.num(a[0]!, true); return `${this.group(v)} == ${this.group(v)}.floor()` }
    }
    if (l === "Function.pipe" || l === "effect.pipe") return this.pipe(a[0]!, a.slice(1), (e) => this.own(e, want))
    if (l.startsWith("Option.")) return this.option(l, a, x)
    if (l === "Exit.succeed") return `.Ok(${this.own(a[0]!, this.arg0(want))})`
    if (l === "Exit.fail") return `.Err(${this.failure(a[0]!)})`
    if (l === "Exit.isSuccess" || l === "Exit.isFailure") return `${this.group(this.val(a[0]!))}.${l === "Exit.isSuccess" ? "is_ok" : "is_err"}()`
    return this.no(x, l)
  }
  protected arg0(w?: { t: ts.Type; key: string | undefined }) {
    if (!w) return undefined
    const t = this.kind(w.t) === "Option" ? this.optionArg(w.t) : typeArgs(this.checker, w.t)[0]
    return t && !(t.flags & ts.TypeFlags.Never) ? { t, key: this.sub(w.key, 0) } : undefined
  }
  protected option(l: string, args: ReadonlyArray<ts.Expression>, at: ts.Expression): string {
    // data-first takes the option as the first argument, data-last gets it from the pipe
    const p = this.piped
    const f = l.slice(7)
    this.piped = undefined
    const self = (): string => p ? this.pipe(p.e, p.rest, (e) => this.subject(e)) : this.subject(args[0]!)
    const rest = p ? args : args.slice(1)
    const st = p ? undefined : args[0]
    // in a pipe the step is a function, and its result is what counts
    const step = p ? this.t(at).getCallSignatures()[0]?.getReturnType() : undefined
    const w = step ? { t: step, key: `${this.slot(at)}.r` } : this.wants(at)
    switch (f) {
      case "some": return `.Some(${this.own(args[0]!, this.arg0({ t: this.t(at), key: this.slot(at) }))})`
      case "none": return ".None"
      case "isSome": return `${this.group(self())}.is_some()`
      case "isNone": return `${this.group(self())}.is_none()`
      case "getOrElse": return this.nested(() => { const s = self(); return `${this.group(s)}${st && !this.isCopy(this.t(st)) ? ".clone()" : ""} ?? ${this.inline(rest[0]!, [], (e) => this.own(e, w))}` })
      case "map": case "flatMap": case "filter": return this.nested(() => {
        const s = self(), v = this.param(rest[0]!, 0, "x"), a0 = this.arg0(w), O = this.ty(w.t, w.key, at)
        if (f === "filter") return this.no(at, l)
        return `match ${s} { .Some(${v}) => ${f === "map" ? `${O}.Some(${this.inline(rest[0]!, [v], (e) => this.own(e, a0))})` : this.inline(rest[0]!, [v], (e) => this.own(e, w))}, .None => ${O}.None }`
      })
      case "match": return this.nested(() => {
        const o = strip(rest[0]!), s = self()
        if (!ts.isObjectLiteralExpression(o)) return this.no(at, l)
        const get = (n: string) => { const q = o.properties.find((r) => r.name?.getText() === n); return q && ts.isPropertyAssignment(q) ? q.initializer : this.no(o, l) }
        const v = this.param(get("onSome"), 0, "x")
        return `match ${s} { .Some(${v}) => ${this.inline(get("onSome"), [v], (e) => this.own(e, w))}, .None => ${this.inline(get("onNone"), [], (e) => this.own(e, w))} }`
      })
    }
    return this.no(at, l)
  }

  // filled in by effects.ts
  run(_: ts.Expression): string { throw new Error("abstract") }
  protected thunk(_: ts.Expression, __: ts.ParameterDeclaration): string { throw new Error("abstract") }
  need(_: ts.Node): string { throw new Error("abstract") }
  failure(_: ts.Expression): string { throw new Error("abstract") }
  protected place(e: ts.Expression): string {
    const x = strip(e)
    if (!this.isPlace(x)) return this.no(e, "assignment target")
    return this.val(x)
  }
  stmts(_: ReadonlyArray<ts.Statement>, __: (e: ts.Expression) => string): string { throw new Error("abstract") }
}
