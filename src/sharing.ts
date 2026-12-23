// Finds values that two names share in JavaScript while one of them changes. Blood copies there, so the change would get lost.
import ts from "typescript"

const S = ts.SyntaxKind
const WRITES = new Set(["push", "pop", "sort", "reverse", "splice", "shift", "unshift", "fill", "copyWithin"])
const FRESH = new Set(["map", "filter", "slice", "concat", "flatMap", "toSorted", "toReversed", "split"])
const INLINE = new Set(["map", "filter", "reduce", "some", "every", "forEach", "find", "flatMap"])
const isAssignment = (n: ts.Node): n is ts.BinaryExpression => ts.isBinaryExpression(n) && n.operatorToken.kind >= S.FirstAssignment && n.operatorToken.kind <= S.LastAssignment
const isWrapper = (n: ts.Node): n is ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.SatisfiesExpression => ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n)
const strip = (n: ts.Node): ts.Node => isWrapper(n) ? strip(n.expression) : n
const isPlace = (n: ts.Node): n is ts.Identifier | ts.PropertyAccessExpression | ts.ElementAccessExpression => ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)
const root = (n: ts.Node): ts.Node => { const x = strip(n); return ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) ? root(x.expression) : x }

interface Write { readonly at: ts.Node; readonly target: ts.Expression }

export class Sharing {
  /** Every place that must not be converted, with the reason. */
  readonly found = new Map<ts.Node, string>()
  private writes: Write[] = []
  private uses = new Map<ts.Symbol, ts.Identifier[]>()
  private assigned = new Map<ts.Symbol, ts.Expression[]>()
  /** Kinds of values that change through a name that is not their only one. */
  private changing = new Set<string>()
  /** Changes of a variable that holds a value made for it. */
  private local = new Map<ts.Symbol, ts.Node[]>()
  private known = new Map<ts.Type, Set<string>>()

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly sym: (n: ts.Node) => ts.Symbol | undefined,
    private readonly own: (n: ts.CallExpression) => boolean,
    files: ReadonlyArray<ts.SourceFile>
  ) {
    for (const f of files) this.collect(f)
    for (const w of this.writes) this.sort(w)
    if (this.writes.length > 0) for (const f of files) this.look(f)
  }

  private collect(n: ts.Node): void {
    if (isAssignment(n)) {
      const left = strip(n.left), s = ts.isIdentifier(left) ? this.sym(left) : undefined
      if (s) this.assigned.set(s, [...this.assigned.get(s) ?? [], n.right])
      this.write(n, left)
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === S.PlusPlusToken || n.operator === S.MinusMinusToken)) this.write(n, strip(n.operand))
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && WRITES.has(n.expression.name.text) && this.isArray(n.expression.expression)) this.writes.push({ at: n, target: n.expression.expression })
    if (ts.isIdentifier(n)) { const s = this.sym(n); if (s) this.uses.set(s, [...this.uses.get(s) ?? [], n]) }
    ts.forEachChild(n, (c) => this.collect(c))
  }
  private write(at: ts.Node, left: ts.Node): void {
    if (ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) this.writes.push({ at, target: left.expression })
  }
  private isArray(n: ts.Expression): boolean { const t = this.checker.getTypeAtLocation(n); return this.checker.isArrayType(t) || this.checker.isTupleType(t) }

  /** A change of a variable's own fresh value concerns only that variable, any other one everything of its kind. */
  private sort({ at, target }: Write): void {
    const x = strip(target), s = ts.isIdentifier(x) ? this.sym(x) : undefined, d = s?.valueDeclaration
    const from = root(target), v = ts.isIdentifier(from) ? this.sym(from)?.valueDeclaration : undefined
    if (v && ((ts.isVariableDeclaration(v) && ts.isForOfStatement(v.parent.parent)) || (ts.isParameter(v) && this.inline(v.parent) === "each"))) this.found.set(at, `change of an element through ${v.name.getText()}`)
    if (s && d && ts.isVariableDeclaration(d) && d.initializer && [d.initializer, ...this.assigned.get(s) ?? []].every((e) => this.fresh(e))) this.local.set(s, [...this.local.get(s) ?? [], at])
    else this.changing.add(this.kind(this.checker.getTypeAtLocation(target)))
  }
  private fresh(e: ts.Expression): boolean {
    const x = strip(e)
    if (ts.isConditionalExpression(x)) return this.fresh(x.whenTrue) && this.fresh(x.whenFalse)
    if (ts.isCallExpression(x)) return ts.isPropertyAccessExpression(x.expression) && FRESH.has(x.expression.name.text) && !this.own(x)
    return ts.isArrayLiteralExpression(x) || ts.isObjectLiteralExpression(x) || ts.isNewExpression(x)
  }
  /** A function written as the argument of an array method runs right there. */
  private inline(f: ts.Node): "each" | "fold" | undefined {
    const c = f.parent
    if (!c || !ts.isCallExpression(c) || c.arguments[0] !== f || !ts.isPropertyAccessExpression(c.expression) || !INLINE.has(c.expression.name.text) || !this.isArray(c.expression.expression)) return undefined
    return c.expression.name.text === "reduce" ? "fold" : "each"
  }
  /** The function that runs `n`. */
  private home(n: ts.Node): ts.Node { let p = n.parent; while (p.parent && (!ts.isFunctionLike(p) || this.inline(p))) p = p.parent; return p }
  private loops(n: ts.Node): ts.Node[] {
    const out: ts.Node[] = [], end = this.home(n)
    for (let p = n.parent; p && p !== end; p = p.parent) if (ts.isIterationStatement(p, false) || this.inline(p)) out.push(p)
    return out
  }
  /** Can `other` run after `n`, for a variable declared at `d`? */
  private after(other: ts.Node, n: ts.Node, d: ts.Node): boolean {
    if (this.home(other) !== this.home(d) || this.home(n) !== this.home(d)) return true
    const outside = new Set(this.loops(d))
    return other.pos > n.pos || this.loops(n).some((l) => !outside.has(l) && other.pos >= l.pos && other.end <= l.end)
  }

  // ---------------------------------------------------------------- types

  /** Types that can describe the same object have the same kind, so readonly makes no difference. */
  private kind(t: ts.Type): string {
    const x = this.checker.getNonNullableType(t)
    if (this.checker.isArrayType(x) || this.checker.isTupleType(x)) return `[${[...new Set(this.checker.getTypeArguments(x as ts.TypeReference).map((a) => this.kind(a)))].sort().join()}]`
    if (x.isUnion()) return [...new Set(x.types.map((m) => this.kind(m)))].sort().join("|")
    if (x.flags & ts.TypeFlags.Object) return `{${this.checker.getPropertiesOfType(x).map((p) => p.name).sort().join()}}`
    return this.checker.typeToString(this.checker.getBaseTypeOfLiteralType(x))
  }
  /** The kinds a value can hold, itself included. */
  private holds(t: ts.Type): Set<string> {
    const old = this.known.get(t)
    if (old) return old
    const out = new Set<string>()
    this.known.set(t, out)
    const add = (x: ts.Type) => { for (const k of this.holds(x)) out.add(k) }
    if (t.isUnionOrIntersection()) t.types.forEach(add)
    if (!(t.flags & ts.TypeFlags.Object)) return out
    out.add(this.kind(t))
    t.aliasTypeArguments?.forEach(add)
    if ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) this.checker.getTypeArguments(t as ts.TypeReference).forEach(add)
    for (const p of this.checker.getPropertiesOfType(t)) if (p.valueDeclaration && !/\/node_modules\//.test(p.valueDeclaration.getSourceFile().fileName)) add(this.checker.getTypeOfSymbol(p))
    return out
  }
  private touches(t: ts.Type, inner: boolean): boolean {
    const own = this.kind(t)
    return [...this.holds(t)].some((k) => this.changing.has(k) && !(inner && k === own))
  }

  // ---------------------------------------------------------------- places that keep a value

  private look(n: ts.Node): void {
    if (ts.isCallExpression(n) && this.own(n)) this.args(n)
    if (ts.isExpression(n) && isPlace(n) && !this.isName(n)) {
      const how = this.keeps(n)
      if (how) this.check(n, how === "copy")
    }
    ts.forEachChild(n, (c) => this.look(c))
  }
  /** Identifiers that are part of a declaration, a type or a longer access are no values. */
  private isName(n: ts.Node): boolean {
    const p = n.parent
    if (ts.isShorthandPropertyAssignment(p)) return false
    return ts.isTypeNode(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isExportSpecifier(p) || ts.isLabeledStatement(p) || ts.isExpressionWithTypeArguments(p) || (ts.isPropertyAccessExpression(p) && p.name === n) || ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionLike(p) || ts.isClassLike(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isBindingElement(p) || ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) && p.name === n)
  }
  /** Does the value get a second name here? A `copy` gives one only to what is inside. */
  private keeps(n: ts.Node): "same" | "copy" | undefined {
    const p = n.parent
    if (isWrapper(p)) return this.keeps(p)
    if (ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) return "copy"
    if (ts.isPropertyAccessExpression(p)) return ts.isCallExpression(p.parent) && p.parent.expression === p && FRESH.has(p.name.text) && p.name.text !== "map" ? "copy" : undefined
    if (ts.isElementAccessExpression(p) || ts.isExpressionStatement(p) || ts.isForOfStatement(p) || ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isSwitchStatement(p) || ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p) || ts.isTemplateSpan(p) || ts.isTypeOfExpression(p)) return undefined
    if (ts.isConditionalExpression(p)) return p.condition === n ? undefined : this.keeps(p)
    if (isAssignment(p)) return p.right === n ? "same" : undefined
    if (ts.isBinaryExpression(p)) return [S.QuestionQuestionToken, S.BarBarToken, S.AmpersandAmpersandToken].includes(p.operatorToken.kind) ? this.keeps(p) : undefined
    if (ts.isCallExpression(p) && (p.expression === n || this.own(p))) return undefined
    return "same"
  }
  private check(n: ts.Identifier | ts.PropertyAccessExpression | ts.ElementAccessExpression, inner: boolean): void {
    const t = this.checker.getTypeAtLocation(n), s = ts.isIdentifier(n) ? this.sym(n) : undefined, d = s?.valueDeclaration
    if (s && d && ts.isVariableDeclaration(d) && !ts.isForOfStatement(d.parent.parent)) {
      // the last use hands the value over
      if (!this.uses.get(s)!.some((u) => u !== n && u !== d.name && this.after(u, n, d))) return
      if (!inner && this.local.get(s)?.some((w) => this.after(w, n, d))) return this.refuse(n)
    }
    if (this.touches(t, inner)) this.refuse(n)
  }
  /** Own functions borrow their arguments, but the result or another argument may keep them. */
  private args(c: ts.CallExpression): void {
    const result = this.holds(this.checker.getTypeAtLocation(c))
    c.arguments.forEach((a, i) => {
      const x = strip(a)
      if (!isPlace(x)) return
      const t = this.checker.getTypeAtLocation(x), s = ts.isIdentifier(x) ? this.sym(x) : undefined, d = s?.valueDeclaration
      const from = root(x), base = ts.isIdentifier(from) ? this.sym(from) : undefined
      const others = c.arguments.filter((_, j) => j !== i)
      if (base && this.touches(t, false) && others.some((o) => { const r = root(o); return ts.isIdentifier(r) && this.sym(r) === base && this.touches(this.checker.getTypeAtLocation(o), false) })) return this.refuse(x)
      if (!s || !d || !this.local.get(s)?.some((w) => this.after(w, c, d))) return
      // what is inside the variable does not change with it
      const mine = this.kind(t)
      if (result.has(mine) || others.some((o) => this.holds(this.checker.getTypeAtLocation(o)).has(mine))) this.refuse(x)
    })
  }
  private refuse(n: ts.Node): void { this.found.set(n, `second name for ${n.getText()}, which changes`) }
}
