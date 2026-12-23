// Typed Effect TS -> idiomatic Blood. No JS runtime underneath: structs, enums, Vec, borrows and moves.
// Whatever has no exact counterpart is refused with a reason.
import * as path from "node:path"
import ts from "typescript"
import { Concurrency } from "./concurrency.ts"
import { Sharing } from "./sharing.ts"
import { Numbers, typeArgs } from "./numbers.ts"

export class Unsupported { constructor(readonly at: string, readonly why: string) {} }
type Row = { fails: ReadonlyArray<string>; needs: ReadonlyArray<string> }
export interface Fn { name: string; head: string; ret: string; row: Row; body: string; extras: Set<string>; calls: Set<string>; kind?: "test" | "layer"; provides?: boolean }

const KEYWORDS = new Set("test type match in is fn move mut view loop fail fails needs provide layer service struct enum const let pub priv scope fork all race try catch defer as from where impl trait linear str bool break continue return if else for while region assert bundle requires ensures use mod self".split(" "))
export const snake = (s: string): string => {
  const r = s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/\$/g, "_").toLowerCase()
  return KEYWORDS.has(r) ? `${r}_` : r
}

export class Converter {
  readonly checker: ts.TypeChecker
  readonly nums: Numbers
  protected types = new Map<string, string>()
  protected typeOk = new Map<string, boolean>()
  protected fns = new Map<ts.Node, Fn | Unsupported>()
  protected cur!: Fn
  protected bound = new Map<string, string>()      // narrowed option / caught error: source text -> Blood name
  /** Places that would behave differently in Blood, with the reason. */
  protected readonly unsafe: ReadonlyMap<ts.Node, string>
  protected aliases = new Map<ts.Symbol, string>() // const x = yield* Service
  protected locals = new Set<string>()
  protected depthInLoop = 0
  protected top = true                             // may `return` leave the Blood function here?

  /** Does the output need the `exact` package for number text? */
  exact = false

  /** `native`: floats print the way Blood prints them, which differs from TypeScript at the extremes. */
  constructor(readonly program: ts.Program, readonly files: ReadonlyArray<ts.SourceFile>, readonly native = false) {
    this.checker = program.getTypeChecker()
    this.nums = new Numbers(this.checker)
    for (const f of files) this.flow(f)
    this.nums.settle()
    this.unsafe = new Map([...new Sharing(this.checker, (n) => this.sym(n), (n) => !!this.callee(n), files).found, ...new Concurrency(this, files).found])
  }

  refusal(n: ts.Node, why: string): Unsupported {
    const f = n.getSourceFile(), p = f.getLineAndCharacterOfPosition(n.getStart())
    return new Unsupported(`${path.basename(f.fileName)}:${p.line + 1}`, why)
  }
  no(n: ts.Node, why: string): never { throw this.refusal(n, why) }
  /** Literal types are widened: `"a" | "b"` is a string here. */
  t(n: ts.Node): ts.Type { return this.checker.getBaseTypeOfLiteralType(this.checker.getTypeAtLocation(n)) }
  inFiles(n: ts.Node | undefined): boolean { return !!n && this.files.includes(n.getSourceFile()) }
  sym(n: ts.Node): ts.Symbol | undefined {
    let s = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? this.checker.getShorthandAssignmentValueSymbol(n.parent) : this.checker.getSymbolAtLocation(n)
    if (s && s.flags & ts.SymbolFlags.Alias) s = this.checker.getAliasedSymbol(s)
    return s
  }
  protected symKey(s: ts.Symbol): string { return this.nums.id(s.valueDeclaration ?? s.declarations?.[0] ?? s) }

  // ---------------------------------------------------------------- library calls

  /** `Effect.map` for a call or name that belongs to the effect package or a JS global, else undefined. */
  lib(n: ts.Expression): string | undefined {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const s = this.checker.getSymbolAtLocation(n.expression)
      const d = s?.declarations?.[0]
      if (d && (ts.isImportSpecifier(d) || ts.isNamespaceImport(d) || ts.isImportClause(d))) return `${ts.isImportSpecifier(d) ? (d.propertyName ?? d.name).text : path.basename(this.importPath(d))}.${n.name.text}`
      if (d && !this.inFiles(d) && ["Math", "Number", "Array", "Object", "console", "JSON", "String", "Date"].includes(n.expression.text)) return `js.${n.expression.text}.${n.name.text}`
    }
    if (ts.isIdentifier(n)) {
      const d = this.checker.getSymbolAtLocation(n)?.declarations?.[0]
      if (d && ts.isImportSpecifier(d) && !this.importPath(d).startsWith(".")) return `${path.basename(this.importPath(d))}.${(d.propertyName ?? d.name).text}`
      if (!d && n.text === "undefined") return "undefined"
    }
    return undefined
  }
  protected importPath(n: ts.Node): string {
    while (!ts.isImportDeclaration(n)) n = n.parent
    return (n.moduleSpecifier as ts.StringLiteral).text
  }
  libCall(n: ts.Node, name?: string): string | undefined {
    if (!ts.isCallExpression(n)) return undefined
    const l = this.lib(n.expression)
    return name === undefined ? l : l === name ? l : undefined
  }

  /** `Layer.succeed(Tag, impl)`, `Layer.succeed(Tag)(impl)`, either with `Tag.of(impl)`. */
  layerParts(n: ts.Expression): { tag: ts.Expression; impl: ts.Expression } | undefined {
    if (!ts.isCallExpression(n)) return undefined
    const args = this.libCall(n, "Layer.succeed") ? n.arguments : this.libCall(n.expression, "Layer.succeed") ? [...(n.expression as ts.CallExpression).arguments, ...n.arguments] : []
    const [tag, impl] = args
    if (args.length !== 2 || !tag || !impl) return undefined
    const of = ts.isCallExpression(impl) && ts.isPropertyAccessExpression(impl.expression) && impl.expression.name.text === "of" && impl.expression.expression.getText() === tag.getText()
    return { tag, impl: of ? (impl as ts.CallExpression).arguments[0]! : impl }
  }
  /** The generator behind `Effect.fn("name")(function* () {})` or `Effect.fn(function* () {})`. */
  effectFn(n: ts.Node | undefined): ts.FunctionExpression | undefined {
    if (!n || !ts.isCallExpression(n)) return undefined
    const is = (x: ts.Node) => !!this.libCall(x, "Effect.fn") || !!this.libCall(x, "Effect.fnUntraced")
    const g = n.arguments[0]
    return (is(n) || is(n.expression)) && n.arguments.length === 1 && g && ts.isFunctionExpression(g) && g.asteriskToken ? g : undefined
  }
  /** What a call runs: the function in these files, seen through `Effect.fn`. */
  callee(n: ts.CallExpression | ts.NewExpression): ts.SignatureDeclaration | undefined {
    const d = this.checker.getResolvedSignature(n)?.declaration
    if (d && this.inFiles(d) && !ts.isJSDocSignature(d)) return d
    const v = ts.isIdentifier(n.expression) ? this.sym(n.expression)?.valueDeclaration : undefined
    return v && ts.isVariableDeclaration(v) && this.inFiles(v) ? this.effectFn(v.initializer) : undefined
  }

  // ---------------------------------------------------------------- number flow

  slot(n: ts.Expression): string | undefined {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n)) return this.slot(n.expression)
    if (ts.isNumericLiteral(n) || (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand))) {
      if (Number.isSafeInteger(Number(n.getText().replace(/_/g, "")))) return undefined
      const k = this.nums.id(n); this.nums.markFloat(k); return k
    }
    if (ts.isIdentifier(n)) { const s = this.sym(n); return s ? this.symKey(s) : undefined }
    if (ts.isPropertyAccessExpression(n)) {
      if (["length", "size"].includes(n.name.text)) return undefined
      if (["value", "success", "failure"].includes(n.name.text) && ["Option", "Exit", "Result", "Either"].includes(this.kind(this.t(n.expression)))) return this.sub(this.slot(n.expression), n.name.text === "failure" ? 1 : 0)
      const s = this.checker.getSymbolAtLocation(n.name)
      return s ? this.symKey(s) : undefined
    }
    if (ts.isElementAccessExpression(n)) return this.sub(this.slot(n.expression), 0)
    if (ts.isYieldExpression(n) && n.expression) return this.sub(this.slot(n.expression), 0)
    return this.nums.id(n)
  }
  protected sub(k: string | undefined, i: number): string | undefined { return k === undefined ? undefined : `${k}.${i}` }
  protected ret(d: ts.Node): string { return `${this.nums.id(d)}.r` }
  protected linkEx(e: ts.Expression, to: string | undefined, t = this.t(e)): void {
    const s = this.slot(e)
    if (s !== undefined && to !== undefined) this.nums.move(t, s, to)
  }
  /** Links the pieces of a declared library type to actual places through its type parameters. */
  protected generic(decl: ts.Type, key: string, actual: ts.Type, tp: Map<ts.Symbol, [string, ts.Type]>, depth = 0): void {
    if (depth > 5) return
    if (decl.flags & ts.TypeFlags.TypeParameter) {
      const seen = tp.get(decl.symbol)
      if (seen === undefined) tp.set(decl.symbol, [key, actual])
      else for (const t of [actual, seen[1]]) this.nums.link(t, key, seen[0]) // one of the two may still be generic
      return
    }
    const ds = decl.getCallSignatures(), as = actual.getCallSignatures()
    if (ds.length > 0 && as.length > 0 && !((decl as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference)) {
      ds[0]!.getParameters().forEach((p, i) => {
        const q = as[0]!.getParameters()[i]
        if (q) this.generic(this.checker.getTypeOfSymbol(p), `${key}.p${i}`, this.checker.getTypeOfSymbol(q), tp, depth + 1)
      })
      this.generic(ds[0]!.getReturnType(), `${key}.r`, as[0]!.getReturnType(), tp, depth + 1)
      return
    }
    if (decl.isUnion()) { for (const m of decl.types) this.generic(m, key, actual, tp, depth + 1); return }
    if (decl.flags & ts.TypeFlags.Object && decl.symbol?.name === "__type" && ds.length === 0) for (const p of decl.getProperties()) {
      const q = actual.getProperty(p.name)
      if (q) this.generic(this.checker.getTypeOfSymbol(p), this.symKey(p), this.checker.getTypeOfSymbol(q), tp, depth + 1)
    }
    const da = typeArgs(this.checker, decl), aa = typeArgs(this.checker, actual)
    da.forEach((d, i) => { if (aa[i]) this.generic(d, `${key}.${i}`, aa[i]!, tp, depth + 1) })
  }
  protected propTarget(n: ts.ObjectLiteralExpression, name: string): ts.Symbol | undefined {
    const c = this.shapeOf(n)
    return c ? this.checker.getPropertyOfType(c, name) : undefined
  }
  /** The declared type an object literal fills; a tagged union is narrowed by the literal's `_tag`. */
  shapeOf(n: ts.ObjectLiteralExpression): ts.Type | undefined {
    let c = this.checker.getContextualType(n)
    if (!c || c.flags & ts.TypeFlags.TypeParameter || c.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return this.t(n)
    c = this.checker.getNonNullableType(c)
    if (c.isUnion()) {
      const tag = n.properties.find((p) => p.name?.getText() === "_tag")
      const lit = tag && ts.isPropertyAssignment(tag) ? this.checker.getTypeAtLocation(tag.initializer) : undefined
      const hit = c.types.find((m) => { const p = m.getProperty("_tag"); return p && lit && this.checker.typeToString(this.checker.getTypeOfSymbol(p)) === JSON.stringify((lit as ts.StringLiteralType).value) })
      return hit ?? this.t(n)
    }
    return c.getProperties().length > 0 ? c : this.t(n)
  }
  protected flow(n: ts.Node): void {
    ts.forEachChild(n, (c) => this.flow(c))
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) this.linkEx(n.initializer, this.slot(n.name))
    if ((ts.isParameter(n) || ts.isBindingElement(n)) && n.initializer && ts.isIdentifier(n.name)) this.linkEx(n.initializer, this.slot(n.name))
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) {
      const k = this.nums.id(n)
      n.parameters.forEach((p, i) => { if (ts.isIdentifier(p.name)) this.nums.link(this.t(p), `${k}.p${i}`, this.slot(p.name)!) })
      if (n.body && !ts.isBlock(n.body)) this.linkEx(n.body, `${k}.r`)
      const s = n.name && this.sym(n.name)
      if (s) for (const q of [".r", ...n.parameters.map((_, i) => `.p${i}`)]) this.nums.union(`${this.symKey(s)}${q}`, `${k}${q}`)
    }
    const gen = ts.isCallExpression(n) ? this.effectFn(n) : undefined
    if (gen) {
      // the generator's return value is the effect's success value
      const r = this.checker.getSignatureFromDeclaration(gen)!.getReturnType(), a = typeArgs(this.checker, r)[1]
      if (a) this.nums.link(a, `${this.ret(gen)}.1`, `${this.nums.id(gen)}.fx.0`)
    }
    if (ts.isFunctionTypeNode(n)) {
      const k = this.nums.id(n)
      n.parameters.forEach((p, i) => { if (ts.isIdentifier(p.name)) this.nums.link(this.t(p), `${k}.p${i}`, this.slot(p.name)!) })
      if (ts.isPropertySignature(n.parent)) this.nums.link(this.t(n), this.symKey(this.checker.getSymbolAtLocation(n.parent.name)!), k)
    }
    if (ts.isReturnStatement(n) && n.expression) {
      let f: ts.Node = n
      while (!ts.isFunctionLike(f)) f = f.parent
      this.linkEx(n.expression, (f as ts.FunctionExpression).asteriskToken ? `${this.ret(f)}.1` : this.ret(f))
    }
    if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer)) {
      const v = n.initializer.declarations[0]!.name
      if (ts.isIdentifier(v)) this.nums.link(this.t(v), this.slot(v)!, this.sub(this.slot(n.expression), 0) ?? "?")
    }
    if (ts.isConditionalExpression(n)) { this.linkEx(n.whenTrue, this.slot(n)); this.linkEx(n.whenFalse, this.slot(n)) }
    if (ts.isArrayLiteralExpression(n)) for (const e of n.elements) { if (ts.isSpreadElement(e)) this.linkEx(e.expression, this.slot(n)); else this.linkEx(e, `${this.slot(n)}.0`) }
    if (ts.isObjectLiteralExpression(n)) for (const p of n.properties) {
      const to = p.name && this.propTarget(n, p.name.getText())
      if (!to) continue
      if (ts.isPropertyAssignment(p)) this.linkEx(p.initializer, this.symKey(to))
      if (ts.isShorthandPropertyAssignment(p)) this.linkEx(p.name, this.symKey(to))
    }
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.kind, S = ts.SyntaxKind
      const num = (e: ts.Expression) => (this.t(e).flags & ts.TypeFlags.NumberLike) !== 0
      if (op === S.SlashToken || op === S.SlashEqualsToken) { this.nums.markFloat(this.slot(n)!); if (op === S.SlashEqualsToken) this.nums.markFloat(this.slot(n.left)!) }
      else if (op >= S.FirstAssignment && op <= S.LastAssignment) this.linkEx(n.right, this.slot(n.left))
      else if (num(n.left) && num(n.right)) {
        // comparisons convert where they are emitted
        if (num(n)) { this.linkEx(n.left, this.slot(n)); this.linkEx(n.right, this.slot(n)) }
      } else if ([S.BarBarToken, S.AmpersandAmpersandToken, S.QuestionQuestionToken, S.EqualsEqualsEqualsToken].includes(op)) { this.linkEx(n.left, this.slot(n)); this.linkEx(n.right, this.slot(n)) }
    }
    if (ts.isPrefixUnaryExpression(n) && !ts.isNumericLiteral(n.operand)) this.linkEx(n.operand, this.slot(n))
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) this.flowCall(n)
  }
  protected flowCall(n: ts.CallExpression | ts.NewExpression): void {
    const l = ts.isCallExpression(n) ? this.lib(n.expression) : undefined
    const args = n.arguments ?? []
    if (l && ["js.Math.max", "js.Math.min", "js.Math.abs"].includes(l)) { for (const a of args) this.linkEx(a, this.slot(n)); return }
    if (l && ["js.Math.sqrt", "js.Math.pow", "js.Math.sin", "js.Math.cos", "js.Math.log", "js.Math.exp", "js.Math.random", "js.Date.now"].includes(l)) { this.nums.markFloat(this.slot(n)!); return }
    if (l && ["js.Math.floor", "js.Math.ceil", "js.Math.trunc", "js.Math.round"].includes(l)) { this.finite(args[0]!, this.slot(n)!); return }
    const sig = this.checker.getResolvedSignature(n)
    const d = sig?.declaration
    if (!sig || !d) return
    const own = ts.isCallExpression(n) ? this.callee(n) : undefined
    if (own) {
      const f = this.nums.id(own)
      args.forEach((a, i) => { const p = sig.getParameters()[i]; if (p) this.linkEx(a, `${f}.p${i}`, this.checker.getTypeOfSymbol(p)) })
      this.nums.link(sig.getReturnType(), this.slot(n)!, (own as ts.FunctionExpression).asteriskToken ? `${f}.fx` : `${f}.r`)
      return
    }
    const g = ts.isJSDocSignature(d) ? undefined : this.checker.getSignatureFromDeclaration(d)
    if (!g) return
    const tp = new Map<ts.Symbol, [string, ts.Type]>()
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const self = n.expression.expression, st = this.t(self), k = this.slot(self)
      // methods of Array and friends: the receiver binds the interface's own parameters
      if (k && !l) {
        const target = (st as ts.TypeReference).target
        typeArgs(this.checker, st).forEach((x, i) => { const p = target?.typeParameters?.[i]; if (p) tp.set(p.symbol, [`${k}.${i}`, x]) })
        const own = d.parent && ts.isInterfaceDeclaration(d.parent) ? d.parent.typeParameters : undefined
        own?.forEach((p, i) => { const s = this.checker.getSymbolAtLocation(p.name), x = typeArgs(this.checker, st)[i]; if (s && x) tp.set(s, [`${k}.${i}`, x]) })
        const th = ts.isMethodSignature(d) ? d.parameters.find((p) => p.name.getText() === "this") : undefined
        if (th) this.generic(this.t(th), k, st, tp)
      }
    }
    const ps = g.getParameters()
    args.forEach((a, i) => { const p = ps[Math.min(i, ps.length - 1)], k = this.slot(a); if (p && k) this.generic(this.checker.getTypeOfSymbol(p), k, this.t(a), tp) })
    this.generic(g.getReturnType(), this.slot(n)!, sig.getReturnType(), tp)
    // these two compute their result type conditionally, so it is linked by hand
    const out = typeArgs(this.checker, sig.getReturnType())[0]
    if (l === "Effect.forEach" && args[1] && out && this.kind(out) === "Array") this.nums.link(typeArgs(this.checker, out)[0]!, `${this.slot(args[1])}.r.0`, `${this.slot(n)}.0.0`)
    if (l === "Effect.catchTag" || l === "Effect.catchTags") {
      const h = args[args.length - 1]!, self = args.length === (l === "Effect.catchTag" ? 3 : 2)
      const to = self ? `${this.slot(n)}.0` : `${this.slot(n)}.r.0`
      const hs = ts.isObjectLiteralExpression(h) ? h.properties.flatMap((p) => ts.isPropertyAssignment(p) ? [p.initializer] : []) : [h]
      for (const f of hs) { const r = this.t(f).getCallSignatures()[0]?.getReturnType(), a = r && typeArgs(this.checker, r)[0]; if (a) this.nums.link(a, `${this.slot(f)}.r.0`, to) }
    }
    const xs = l === "Effect.all" ? args[0] : undefined
    if (xs && ts.isArrayLiteralExpression(xs) && out) xs.elements.forEach((e, i) => {
      const t = typeArgs(this.checker, out)[this.checker.isTupleType(out) ? i : 0]
      if (t) this.nums.link(t, `${this.slot(e)}.0`, `${this.slot(n)}.0.${this.checker.isTupleType(out) ? i : 0}`)
    })
  }
  /** Rounding gives an integer only when its operand can be neither NaN nor infinite; otherwise `to` stays a float. */
  protected finite(e: ts.Expression, to: string): void {
    const S = ts.SyntaxKind
    if (ts.isParenthesizedExpression(e)) return this.finite(e.expression, to)
    if (ts.isNumericLiteral(e)) return
    if (ts.isPrefixUnaryExpression(e) && e.operator === S.MinusToken) return this.finite(e.operand, to)
    if (ts.isConditionalExpression(e)) { this.finite(e.whenTrue, to); return this.finite(e.whenFalse, to) }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind, r = ts.isParenthesizedExpression(e.right) ? e.right.expression : e.right
      if (op === S.SlashToken || op === S.PercentToken) return ts.isNumericLiteral(r) && Number(r.text) !== 0 ? this.finite(e.left, to) : this.nums.markFloat(to)
      if ([S.PlusToken, S.MinusToken, S.AsteriskToken].includes(op)) { this.finite(e.left, to); return this.finite(e.right, to) }
    }
    this.linkEx(e, to)
  }
  isFloat(e: ts.Expression): boolean {
    const s = this.slot(e)
    return s !== undefined && this.nums.isFloat(s)
  }

  // ---------------------------------------------------------------- types

  kind(t: ts.Type): string {
    const names = (x: ts.Type) => x.aliasSymbol?.name ?? x.symbol?.name ?? ""
    const n = names(t)
    if (["Option", "Effect", "Exit", "Result", "Either", "Fiber", "Deferred", "Ref", "Layer"].includes(n)) return n
    if (t.isUnion() && t.types.length === 2 && t.types.every((x) => ["Some", "None"].includes(names(x)))) return "Option"
    if (t.isUnion() && t.types.some((x) => names(x) === "Failure") && t.types.some((x) => names(x) === "Success")) return "Exit"
    if (t.isUnion() && t.types.every((x) => names(x) === "Effect")) return "Effect"
    if (names(t) === "Some" || names(t) === "None") return "Option"
    if (["Array", "ReadonlyArray"].includes(n) || this.checker.isArrayType(t)) return "Array"
    return ""
  }
  protected optionArg(t: ts.Type): ts.Type {
    if (t.isUnion()) return this.optionArg(t.types.find((x) => typeArgs(this.checker, x).length > 0 && !(typeArgs(this.checker, x)[0]!.flags & ts.TypeFlags.Never)) ?? t.types[0]!)
    return typeArgs(this.checker, t)[0]!
  }
  /** `[A, E, R]`; branches such as `fail | succeed` are merged. */
  effectArgs(t: ts.Type): readonly ts.Type[] {
    if (!t.isUnion()) return typeArgs(this.checker, t)
    const all = t.types.map((x) => typeArgs(this.checker, x))
    return [0, 1, 2].map((i) => {
      const xs = [...new Set(all.map((a) => this.checker.getBaseTypeOfLiteralType(a[i]!)))].filter((x) => !(x.flags & ts.TypeFlags.Never))
      return xs.length <= 1 ? xs[0] ?? all[0]![i]! : this.checker.getTypeOfSymbol(t.types[0]!.symbol) && (() => { throw new Unsupported("types", "branches with different effect types") })()
    })
  }
  isCopy(t: ts.Type): boolean {
    const F = ts.TypeFlags
    if (t.flags & (F.NumberLike | F.BooleanLike | F.Void | F.Undefined | F.Never)) return true
    if (t.flags & F.StringLike) return false
    if (this.kind(t) === "Option") { const a = this.optionArg(t); return !!a && this.isCopy(a) }
    if (this.kind(t) !== "") return false
    if (t.isUnion()) return t.types.every((x) => this.isCopy(x))
    const ps = this.fields(t)
    return ps.length < 9 && ps.every((p) => { const x = this.checker.getTypeOfSymbol(p); return x.getCallSignatures().length === 0 && this.isCopy(x) })
  }
  protected isError(t: ts.Type): boolean { return !!t.getProperty("_tag") && !!t.getProperty("stack") }
  fields(t: ts.Type): ts.Symbol[] {
    const err = this.isError(t)
    return this.checker.getPropertiesOfType(t).filter((p) => p.name !== "_tag" && !p.name.startsWith("__@") && !(err && !this.ownErrorField(t, p)))
  }
  protected ownErrorField(t: ts.Type, p: ts.Symbol): boolean {
    const d = p.declarations?.[0]
    return !!d && this.inFiles(d) && !ts.isClassDeclaration(d) && t !== undefined
  }
  ty(t0: ts.Type, key: string | undefined, at: ts.Node): string {
    const F = ts.TypeFlags, t = this.checker.getBaseTypeOfLiteralType(t0)
    if (t.flags & F.NumberLike) return key !== undefined && this.nums.isFloat(key) ? "f64" : "i64"
    if (t.flags & F.BooleanLike) return "bool"
    if (t.flags & F.StringLike) return "str"
    if (t.flags & (F.Void | F.Undefined | F.Never)) return "()"
    const arg = (i: number) => this.ty(typeArgs(this.checker, t)[i]!, this.sub(key, i), at)
    switch (this.kind(t)) {
      case "Option": { const a = this.optionArg(t); return a ? `Option<${this.ty(a, this.sub(key, 0), at)}>` : this.no(at, "option type") }
      case "Array": return `Vec<${arg(0)}>`
      case "Exit": return `Result<${arg(0)}, ${this.single(typeArgs(this.checker, t)[1]!, at)}>`
      case "Effect": case "Fiber": case "Deferred": case "Ref": case "Layer": case "Result": case "Either": return this.no(at, `${this.kind(t)} stored as a value`)
    }
    if (t.isUnion()) {
      const some = t.types.filter((x) => !(x.flags & (F.Undefined | F.Null)))
      if (some.length < t.types.length) {
        const rest = some.length === 1 ? some[0]! : this.checker.getNonNullableType(t)
        return `Option<${this.ty(rest, key, at)}>`
      }
      if (t.types.every((x) => x.flags & F.StringLike)) return "str"
      if (t.types.every((x) => x.getProperty("_tag"))) return this.enumOf(t, at)
      return this.no(at, `union ${this.checker.typeToString(t).slice(0, 60)}`)
    }
    if (this.checker.isTupleType(t)) return `(${typeArgs(this.checker, t).map((_, i) => arg(i)).join(", ")})`
    if (t.flags & F.TypeParameter) return this.no(at, "generic function")
    if (t.flags & (F.Any | F.Unknown)) return this.no(at, "unknown or any")
    if (t.getCallSignatures().length > 0) return this.no(at, "function stored as a value")
    if (t.flags & F.Object) return this.struct(t, at)
    return this.no(at, `type ${this.checker.typeToString(t).slice(0, 60)}`)
  }
  protected single(e: ts.Type, at: ts.Node): string {
    const xs = this.errorNames(e, at)
    return xs.length === 1 ? xs[0]! : xs.length === 0 ? "std.tasks.NoError" : this.no(at, "exit with several error types")
  }
  /** Errors must be nominal in Blood, so a plain string or number error gets a wrapper struct. */
  errorNames(e: ts.Type, at: ts.Node): string[] {
    if (e.flags & ts.TypeFlags.Never) return []
    const all = e.isUnion() ? e.types : [e]
    return [...new Set(all.map((x) => {
      if (x.flags & ts.TypeFlags.StringLike) { this.types.set("Failure", "@derive(Eq) pub struct Failure { error: str }"); return "Failure" }
      if (x.flags & ts.TypeFlags.NumberLike) { this.types.set("FailureCode", "@derive(Copy, Eq) pub struct FailureCode { error: i64 }"); return "FailureCode" }
      return this.struct(x, at)
    }))].sort()
  }
  protected body(t: ts.Type, at: ts.Node): string {
    const fs = this.fields(t).map((p) => `${snake(p.name)}: ${this.ty(this.checker.getTypeOfSymbol(p), this.symKey(p), at)}`)
    return fs.length ? `{ ${fs.join(", ")} }` : "{}"
  }
  struct(t: ts.Type, at: ts.Node): string {
    const d = t.symbol?.declarations?.[0]
    if (d && !this.inFiles(d)) return this.no(at, `library type ${this.checker.typeToString(t).slice(0, 40)}`)
    if (d && ts.isClassDeclaration(d) && d.members.length > 0) return this.no(at, "class with members")
    const named = t.aliasSymbol?.name ?? (t.symbol && !t.symbol.name.startsWith("__") ? t.symbol.name : undefined)
    const name = named ?? "Record" + this.fields(t).map((p) => p.name[0]!.toUpperCase() + p.name.slice(1)).join("")
    if (!this.types.has(name)) {
      this.types.set(name, "")
      try { this.types.set(name, `@derive(${this.isCopy(t) ? "Copy, " : ""}Eq) pub struct ${name} ${this.body(t, at)}`) } catch (e) { this.types.delete(name); throw e }
    }
    return name
  }
  protected enumOf(t: ts.UnionType, at: ts.Node): string {
    const name = t.aliasSymbol?.name ?? this.no(at, "tagged union without a name")
    if (!this.types.has(name)) {
      this.types.set(name, "")
      const vs = t.types.map((m) => { const b = this.body(m, at); return `    ${this.tag(m)}${b === "{}" ? "" : ` ${b}`}` })
      this.types.set(name, `@derive(${this.isCopy(t) ? "Copy, " : ""}Eq) pub enum ${name} {\n${vs.join("\n")}\n}`)
    }
    return name
  }
  tag(m: ts.Type): string { return (this.checker.getTypeOfSymbol(m.getProperty("_tag")!) as ts.StringLiteralType).value }

  // ---------------------------------------------------------------- output

  /** Functions written so far, without `main`. */
  get converted(): number { return [...this.fns.values()].filter((f) => !(f instanceof Unsupported) && f.kind !== "layer" && f.name !== "main").length }
  render(ns: string): string {
    // capabilities such as printing spread along the call graph
    const all = [...this.fns.values()].filter((f): f is Fn => !(f instanceof Unsupported))
    const by = new Map(all.map((f) => [f.name, f]))
    for (let again = true; again;) {
      again = false
      for (const f of all) for (const c of f.calls) for (const x of by.get(c)?.extras ?? []) if (!f.extras.has(x) && !(f.provides && x === "std.tasks.Tasks")) { f.extras.add(x); again = true }
    }
    const fn = (f: Fn) => {
      if (f.kind === "test") return `${f.head} {\n${f.body}\n}`
      const needs = [...new Set([...f.row.needs, ...f.extras])].sort()
      if (f.kind === "layer") return `${f.head}${needs.length ? ` needs { ${needs.join(", ")} }` : ""} {\n${f.body}\n}`
      return `${f.head}${f.ret === "()" ? "" : ` -> ${f.ret}`}${needs.length ? ` needs { ${needs.join(", ")} }` : ""}${f.row.fails.length ? ` fails { ${f.row.fails.join(", ")} }` : ""} {\n${f.body}\n}`
    }
    return [`namespace ${ns}`, ...[...this.types.values()].filter(Boolean), ...all.map(fn)].join("\n\n") + "\n"
  }
}
