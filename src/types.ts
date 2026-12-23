// What the TypeScript checker knows, in the words of the model.
import * as path from "node:path"
import ts from "typescript"
import type { Member, Type, TypeDecl } from "./model.ts"

const F = ts.TypeFlags

/** The module of Effect a file is the source of: `Array`, `internal/array`. */
const moduleOf = (f: ts.SourceFile): string | undefined => /\/node_modules\/effect\/src\/(.*)\.ts$/.exec(f.fileName)?.[1]

/** Code without an exact counterpart. */
export class Unsupported { constructor(readonly at: ts.SourceFile, readonly line: number, readonly why: string, readonly missing?: string) {} }

export const typeArgs = (checker: ts.TypeChecker, t: ts.Type): readonly ts.Type[] =>
  t.aliasTypeArguments ?? ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference ? checker.getTypeArguments(t as ts.TypeReference) : [])

export class Types {
  readonly checker: ts.TypeChecker
  /** Number slot 0 is an integer and 1 a float, for functions of Blood. */
  protected ids = 2
  readonly decls = new Map<string, TypeDecl>()
  protected shapes = new Map<ts.Type, string>()
  /** What a parameter of an inlined function stands for: the argument, as it is written at the call. */
  protected stands = new Map<ts.Symbol, ts.Expression>()
  /** The types a generic function is read with. */
  protected bound = new Map<ts.Type, ts.Type>()
  /** The call an inlined function is read for. */
  protected site: ts.Node | undefined

  /** `files` are converted: the program first, then what the library brings. */
  constructor(readonly program: ts.Program, readonly files: ReadonlyArray<ts.SourceFile>) { this.checker = program.getTypeChecker(); this.known_ = new Set(files) }
  private readonly known_: ReadonlySet<ts.SourceFile>
  /** Does the library bring this file, and not the program? */
  protected shared(f: ts.SourceFile): boolean { return moduleOf(f) !== undefined }
  /** What a file is called in messages. */
  nameOf(f: ts.SourceFile): string {
    const near = path.relative(process.cwd(), f.fileName)
    return near.startsWith("..") ? path.basename(f.fileName) : near
  }

  /** Numbers for expressions, variables and number types come from the same row. */
  protected next(): number { return this.ids++ }

  // ---------------------------------------------------------------- places in the source

  no(n: ts.Node, why: string): never {
    const f = n.getSourceFile()
    throw new Unsupported(f, f.getLineAndCharacterOfPosition(n.getStart()).line + 1, why)
  }
  /** The line in the function that is being read. */
  protected line(n: ts.Node): number {
    const f = n.getSourceFile()
    if (this.site && f !== this.site.getSourceFile() && this.shared(f)) return this.line(this.site)
    return f.getLineAndCharacterOfPosition(n.getStart()).line + 1
  }
  /** The name of a field where it is written down: `a`, `"a"`. */
  protected key(n: ts.PropertyName): string
  protected key(n: ts.PropertyName | undefined): string | undefined
  protected key(n: ts.PropertyName | undefined): string | undefined { return n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) ? n.text : n?.getText() }
  /** The expression without parentheses and type annotations. A parameter of an inlined function is its argument. */
  strip(e: ts.Expression): ts.Expression {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) return this.strip(e.expression)
    if (this.stands.size > 0 && ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
      // `options.onSuccess`, where the options are written down at the call
      const o = this.strip(e.expression), p = o !== e.expression && ts.isObjectLiteralExpression(o) ? o.properties.find((q) => this.key(q.name) === e.name.text) : undefined
      return p && ts.isPropertyAssignment(p) ? this.strip(p.initializer) : e
    }
    const s = this.stands.size > 0 && ts.isIdentifier(e) ? this.sym(e) : undefined, a = s && this.stands.get(s)
    return a ? this.strip(a) : e
  }
  inFiles(n: ts.Node | undefined): boolean { return !!n && this.known_.has(n.getSourceFile()) }
  /** Can the code of this function be read? The files of the program can, and the source Effect comes with. */
  protected isReadable(n: ts.Node | undefined): boolean { return !!n && (this.inFiles(n) || moduleOf(n.getSourceFile()) !== undefined) }
  sym(n: ts.Node): ts.Symbol | undefined {
    const s = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? this.checker.getShorthandAssignmentValueSymbol(n.parent) : this.checker.getSymbolAtLocation(n)
    return s && s.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(s) : s
  }

  // ---------------------------------------------------------------- library calls

  /** `Effect.map` for a call or name that belongs to the effect package or a JS global, else undefined. */
  lib(n: ts.Expression): string | undefined {
    if (moduleOf(n.getSourceFile()) !== undefined) return this.libInside(n)
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const d = this.checker.getSymbolAtLocation(n.expression)?.declarations?.[0]
      if (d && this.isOwn(this.sym(n.expression))) return undefined
      if (d && (ts.isImportSpecifier(d) || ts.isNamespaceImport(d) || ts.isImportClause(d))) return `${ts.isImportSpecifier(d) ? (d.propertyName ?? d.name).text : this.module(d)}.${n.name.text}`
      if (d && !this.inFiles(d) && ["Math", "Number", "Array", "Object", "console", "JSON", "String", "Date"].includes(n.expression.text)) return `js.${n.expression.text}.${n.name.text}`
    }
    if (ts.isIdentifier(n)) {
      const d = this.checker.getSymbolAtLocation(n)?.declarations?.[0]
      if (d && ts.isImportSpecifier(d) && !this.isOwn(this.sym(n))) return `${this.module(d)}.${(d.propertyName ?? d.name).text}`
      if (!d && n.text === "undefined") return "undefined"
    }
    return undefined
  }
  /** The same in the source of Effect, whose files import each other. What isn't exported has no name for others. */
  private libInside(n: ts.Expression): string | undefined {
    if (!ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression))) return undefined
    if (ts.isIdentifier(n) && n.text === "undefined") return "undefined"
    const d = this.meant(n)?.declarations?.[0], m = d && moduleOf(d.getSourceFile())
    if (m) return !m.includes("/") && ts.isSourceFile(d.parent.parent?.parent ?? d.parent) && ts.getCombinedModifierFlags(d as ts.Declaration) & ts.ModifierFlags.Export || !m.includes("/") && ts.isFunctionDeclaration(d) && ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Export ? `${m}.${(d as ts.NamedDeclaration).name!.getText()}` : undefined
    if (!ts.isPropertyAccessExpression(n)) return undefined
    // `export const Array = globalThis.Array`
    const o = this.sym(n.expression)?.declarations?.[0], global = o && moduleOf(o.getSourceFile()) ? ts.isVariableDeclaration(o) && /^globalThis\.(\w+)$/.exec(o.initializer?.getText() ?? "")?.[1] : o && (n.expression as ts.Identifier).text
    return global && ["Math", "Number", "Array", "Object", "JSON", "String"].includes(global) ? `js.${global}.${n.name.text}` : undefined
  }
  /** What `x` or `File.x`, after `import * as File`, stands for. */
  meant(n: ts.Expression): ts.Symbol | undefined {
    if (ts.isIdentifier(n)) return this.sym(n)
    const from = ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) ? this.sym(n.expression)?.declarations?.[0] : undefined
    return from && ts.isSourceFile(from) ? this.sym((n as ts.PropertyAccessExpression).name) : undefined
  }
  /** Something the program itself defines, in whatever file. */
  private isOwn(s: ts.Symbol | undefined): boolean { return s?.declarations?.some((d) => this.inFiles(d)) ?? false }
  /** `Effect` for `effect/Effect`; other packages keep their whole name. */
  private module(n: ts.Node): string { const p = this.importPath(n); return p.startsWith("effect/") ? path.basename(p) : p }
  private importPath(n: ts.Node): string {
    while (!ts.isImportDeclaration(n)) n = n.parent
    return (n.moduleSpecifier as ts.StringLiteral).text
  }
  libCall(n: ts.Node): string | undefined { return ts.isCallExpression(n) ? this.lib(n.expression) : undefined }
  /** The generator behind `Effect.fn("name")(function* () {})` or `Effect.fn(function* () {})`. */
  effectFn(n: ts.Node | undefined): ts.FunctionExpression | undefined {
    if (!n || !ts.isCallExpression(n)) return undefined
    const is = (x: ts.Node) => ["Effect.fn", "Effect.fnUntraced"].includes(this.libCall(x) ?? "")
    const g = n.arguments[0]
    return (is(n) || is(n.expression)) && n.arguments.length === 1 && g && ts.isFunctionExpression(g) && g.asteriskToken ? g : undefined
  }

  /** The parameters of a function. `Effect.fn` collects them in one, `(...args: [a: A, b: B])`. */
  parameters(s: ts.Signature, at: ts.Node): ReadonlyArray<{ readonly name: string; readonly type: ts.Type }> {
    return s.getParameters().flatMap((p) => {
      const type = this.checker.getTypeOfSymbolAtLocation(p, at)
      const d = p.valueDeclaration
      // with a default the function always has a value
      if (d && ts.isParameter(d) && d.initializer) return [{ name: p.name, type: this.checker.getTypeAtLocation(d) }]
      if (!d || !ts.isParameter(d) || !d.dotDotDotToken || !this.checker.isTupleType(type)) return [{ name: p.name, type }]
      return this.args(type).map((x, i) => ({ name: `${p.name}${i}`, type: x }))
    })
  }

  // ---------------------------------------------------------------- types

  /** A list of fixed length, unless it is `["a", "b"] as const`, which is just a list that never changes. */
  protected isTuple(t: ts.Type): boolean {
    if (!this.checker.isTupleType(t)) return false
    const of = this.args(t), first = of[0]
    // Blood has no tuple with one part, and a list with one element does the same
    if (of.length === 1) return false
    // `[A, ...A[]]` is a list that isn't empty
    if (first && (t as ts.TupleTypeReference).target.combinedFlags & ts.ElementFlags.Rest && of.every((x) => x === first)) return false
    return !((t as ts.TupleTypeReference).target.readonly && first && of.every((x) => x.isLiteral() && (x.flags & F.StringLike) === (first.flags & F.StringLike)))
  }
  /** Literal types are widened: `"a" | "b"` is text here, and so is `string & Brand<"Id">`, which only the checker tells apart. */
  wide(t0: ts.Type): ts.Type {
    const t = this.actual(t0), base = t.isIntersection() ? t.types.find((x) => x.flags & (F.StringLike | F.NumberLike)) : undefined
    return this.checker.getBaseTypeOfLiteralType(base ?? t)
  }
  /** A type parameter is the type it stands for, also inside `NonNullable<T>`. */
  actual(t: ts.Type): ts.Type {
    if (this.bound.size === 0) return t
    if (t.isUnion() && t.types.some((x) => this.bound.has(x))) {
      const parts = [...new Set(t.types.map((x) => this.wide(x)))].filter((x) => !(x.flags & F.Never))
      return parts.length === 1 ? parts[0]! : t
    }
    if (t.aliasSymbol?.name === "Exclude" && t.aliasTypeArguments?.length === 2 && t.aliasTypeArguments[1]!.flags & (F.Undefined | F.Null)) return this.without(this.actual(t.aliasTypeArguments[0]!), t.aliasTypeArguments[1]!.flags)
    const p = t.isIntersection() ? t.types.find((x) => this.bound.has(x)) : t, to = p && this.bound.get(p)
    if (!to || !t.isIntersection()) return to ? this.actual(to) : t
    // `A & {}` is there, `A & ({} | undefined)` isn't null
    const may = t.types.filter((x) => x !== p).reduce((f, x) => f & (x.isUnion() ? x.types.reduce((g, y) => g | y.flags, 0) : x.flags), F.Undefined | F.Null)
    return this.without(this.actual(to), (F.Undefined | F.Null) & ~may)
  }
  /** The type without undefined, null or both. If only one of two goes, it stays as it is, which says too much but nothing wrong. */
  private without(t: ts.Type, gone: number): ts.Type {
    const has = t.isUnion() ? t.types.reduce((f, x) => f | x.flags & (F.Undefined | F.Null), 0) : 0
    return has & ~gone ? t : this.checker.getNonNullableType(t)
  }
  /** Learns from `t`, a type in a generic function, and what it is at the call. */
  protected learn(t: ts.Type, is: ts.Type, into: Map<ts.Type, ts.Type>): void {
    if (this.kind(t) === "Option" && this.kind(is) === "Option") return this.learn(this.args(t)[0]!, this.optionArg(is), into)
    if (t.flags & F.TypeParameter) { if (!into.has(t) && !(is.flags & F.Any)) into.set(t, this.wide(is)); return }
    if (t.isUnion()) {
      // `A | undefined` against `string | undefined`
      const open = t.types.filter((x) => x.flags & F.TypeParameter), rest = t.types.filter((x) => !(x.flags & F.TypeParameter))
      if (open.length === 1 && !into.has(open[0]!)) {
        const left = this.optional(t) ? this.checker.getNonNullableType(is) : is
        if (rest.every((x) => x.flags & (F.Undefined | F.Null))) into.set(open[0]!, this.wide(left))
      }
      return
    }
    const f = t.getCallSignatures()[0], g = is.getCallSignatures()[0]
    if (f && g) {
      f.getParameters().forEach((p, i) => { const q = g.getParameters()[i]; if (q) this.learn(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(q), into) })
      return this.learn(f.getReturnType(), g.getReturnType(), into)
    }
    if (t.symbol && t.symbol.flags & ts.SymbolFlags.TypeLiteral) for (const p of t.getProperties()) {
      const q = is.getProperty(p.name)
      if (q) this.learn(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(q), into)
    }
    const a = this.args(t), b = is.isUnion() && this.kind(is) === "Effect" ? this.effectArgs(is, this.files[0]!) : this.args(is)
    a.forEach((x, i) => { if (b[i]) this.learn(x, b[i]!, into) })
  }
  t(n: ts.Node): ts.Type {
    const t = this.wide(this.checker.getTypeAtLocation(n))
    if (!t.isUnion() || !ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n) || !t.types.every((x) => this.tag(x))) return t
    // some cases of a union are ruled out by now, but it is still that union
    const s = this.sym(ts.isIdentifier(n) ? n : n.name), whole = s && this.wide(this.checker.getTypeOfSymbol(s))
    return whole?.isUnion() && whole.types.length > t.types.length && whole.types.every((x) => this.tag(x)) && t.types.every((x) => whole.types.includes(x)) ? whole : t
  }
  kind(t0: ts.Type): string {
    const t = this.actual(t0)
    const names = (x: ts.Type) => x.aliasSymbol?.name ?? x.symbol?.name ?? ""
    const n = names(t)
    if (["Option", "Effect", "Exit", "Result", "Either", "Fiber", "Deferred", "Ref", "Layer"].includes(n)) return n
    if (t.isUnion() && t.types.length === 2 && t.types.every((x) => ["Some", "None"].includes(names(x)))) return "Option"
    if (t.isUnion() && t.types.some((x) => names(x) === "Failure") && t.types.some((x) => names(x) === "Success")) return "Exit"
    if (t.isUnion() && t.types.every((x) => names(x) === "Effect")) return "Effect"
    if (n === "Some" || n === "None") return "Option"
    return n === "Array" || n === "ReadonlyArray" || n === "Iterable" || this.checker.isArrayType(t) || this.checker.isTupleType(t) && !this.isTuple(t) ? "Array" : ""
  }
  args(t: ts.Type): readonly ts.Type[] { return typeArgs(this.checker, this.actual(t)) }
  optionArg(t: ts.Type): ts.Type {
    if (t.isUnion()) return this.optionArg(t.types.find((x) => this.args(x).length > 0 && !(this.args(x)[0]!.flags & F.Never)) ?? t.types[0]!)
    return this.args(t)[0]!
  }
  /** `[A, E, R]`; branches such as `fail | succeed` are merged. */
  effectArgs(t: ts.Type, at: ts.Node): readonly [ts.Type, ts.Type, ts.Type] {
    const list = t.isUnion() ? t.types.map((x) => this.args(x)) : [this.args(t)]
    const merge = (i: number): ts.Type => {
      const xs = [...new Set(list.map((a) => this.wide(a[i] ?? this.no(at, "effect type"))))].filter((x) => !(x.flags & F.Never))
      if (xs.length <= 1) return xs[0] ?? this.wide(list[0]![i]!)
      return this.no(at, "branches with different effect types")
    }
    return [merge(0), merge(1), merge(2)]
  }
  /** May be missing: `T | undefined`. */
  optional(t0: ts.Type): boolean { const t = this.actual(t0); return t.isUnion() && t.types.some((x) => x.flags & (F.Undefined | F.Null)) }
  isFunction(t: ts.Type): boolean { return this.actual(t).getCallSignatures().length > 0 }
  isUnit(t: ts.Type): boolean { return (this.actual(t).flags & (F.Void | F.Undefined)) !== 0 }
  isNumber(t: ts.Type): boolean { return (this.actual(t).flags & F.NumberLike) !== 0 }
  isText(t0: ts.Type): boolean { const t = this.actual(t0); return (t.flags & F.StringLike) !== 0 || (t.isUnion() && t.types.every((x) => x.flags & F.StringLike)) }
  isBool(t0: ts.Type): boolean { const t = this.actual(t0); return (t.flags & F.BooleanLike) !== 0 || (t.isUnion() && t.types.every((x) => x.flags & F.BooleanLike)) }

  private isError(t: ts.Type): boolean { return !!t.getProperty("_tag") && !!t.getProperty("stack") }
  /** What decoding fails with. Only its message has a counterpart. */
  private isSchemaError(t: ts.Type): boolean { const d = t.symbol?.name === "SchemaError" ? t.symbol.declarations?.[0] : undefined; return !!d && moduleOf(d.getSourceFile()) === "Schema" }
  protected schemaName(_: ts.Type): string | undefined { return undefined }
  fields(t: ts.Type): ts.Symbol[] {
    if (this.isSchemaError(t)) return [t.getProperty("message")!]
    const err = this.isError(t)
    const own = (p: ts.Symbol) => { const d = p.declarations?.[0]; return !!d && this.inFiles(d) && !ts.isClassDeclaration(d) }
    return this.checker.getPropertiesOfType(t).filter((p) => p.name !== "_tag" && !p.name.startsWith("__@") && !(err && !own(p)))
  }
  tag(m: ts.Type): string {
    const p = m.getProperty("_tag"), t = p && this.checker.getTypeOfSymbol(p)
    return t && t.isStringLiteral() ? t.value : ""
  }

  /** The model's type. Every call makes new number slots, the core finds out which belong together. */
  type(t0: ts.Type, at: ts.Node): Type {
    const t = this.wide(t0)
    if (this.isNumber(t)) { if (t.flags & F.EnumLike) return this.no(at, "enum"); return { Number: { slot: this.next() } } }
    if (this.isBool(t)) return "Bool"
    if (this.isText(t)) return "Text"
    if (t.flags & F.Never) return "Never"
    if (this.isUnit(t)) return "Unit"
    const arg = (i: number) => this.type(this.args(t)[i] ?? this.no(at, `type ${this.show(t)}`), at)
    const k = this.kind(t)
    if (k === "Option") return { Option: { of: this.type(this.optionArg(t), at) } }
    if (k === "Array") return { List: { of: arg(0) } }
    if (k === "Exit") return { Result: { value: arg(0), error: this.single(this.args(t)[1]!, at) } }
    if (k === "Effect" || k === "Fiber" || k === "Deferred" || k === "Ref" || k === "Layer" || k === "Result" || k === "Either") return this.no(at, `${k} stored as a value`)
    if (t.isUnion()) {
      if (this.optional(t)) return { Option: { of: this.type(this.checker.getNonNullableType(t), at) } }
      if (t.types.every((x) => this.tag(x) !== "")) return { Named: { name: this.union(t, at) } }
      return this.no(at, `union ${this.show(t)}`)
    }
    if (this.isTuple(t)) return { Tuple: { items: this.args(t).map((x) => this.type(x, at)) } }
    if (t.flags & F.TypeParameter) return this.no(at, "generic function")
    if (t.flags & (F.Any | F.Unknown)) return this.no(at, "unknown or any")
    if (t.getCallSignatures().length > 0) return this.no(at, "function stored as a value")
    if (t.flags & F.Object || this.isPlain(t)) return { Named: { name: this.record(t, at) } }
    return this.no(at, `type ${this.show(t)}`)
  }
  show(t: ts.Type): string { const s = this.checker.typeToString(t, undefined, ts.TypeFormatFlags.NoTruncation); return s.length > 200 ? `${s.slice(0, 200)} ..` : s }
  private single(e: ts.Type, at: ts.Node): Type {
    const xs = this.errors(e, at)
    return xs.length === 1 ? { Named: { name: xs[0]!.name } } : xs.length === 0 ? "Never" : this.no(at, "exit with several error types")
  }
  /** The errors behind an effect's error type. Blood wants a name for each, so text and numbers get a record around them. */
  errors(e: ts.Type, at: ts.Node): ReadonlyArray<{ readonly name: string; readonly type: ts.Type }> {
    if (e.flags & F.Never) return []
    const found = new Map<string, ts.Type>()
    const all = (t: ts.Type): ts.Type[] => { const x = this.wide(t); return x.isUnion() ? x.types.flatMap(all) : x.flags & F.Never ? [] : [x] }
    for (const x of all(e)) found.set(this.isText(x) ? this.wrapper("Failure", "Text") : this.isNumber(x) ? this.wrapper("FailureCode", undefined) : this.record(x, at), x)
    return [...found].map(([name, type]) => ({ name, type })).sort((a, b) => a.name < b.name ? -1 : 1)
  }
  private wrapper(name: string, ty: Type | undefined): string {
    if (!this.decls.has(name)) this.decls.set(name, { name, union: false, cases: [{ name, fields: [{ name: "error", ty: ty ?? { Number: { slot: this.next() } } }] }] })
    return name
  }
  private members(t: ts.Type, at: ts.Node): Member[] { return this.fields(t).map((p) => ({ name: p.name, ty: this.type(this.checker.getTypeOfSymbol(p), at) })) }
  record(t: ts.Type, at: ts.Node): string {
    const old = this.shapes.get(t)
    if (old !== undefined) return old
    const d = t.symbol?.declarations?.[0]
    if (!this.isPlain(t) && d && !this.inFiles(d) && !this.isSchemaError(t)) return this.no(at, `type ${this.show(t)} of a library`)
    if (d && ts.isClassDeclaration(d) && d.members.length > 0 && !this.isSchemaError(t)) return this.no(at, "class with members")
    const own = (s: ts.Symbol | undefined) => s && !s.name.startsWith("__") && s.declarations?.some((d) => this.inFiles(d)) ? s.name : undefined
    const parts = this.fields(t).map((p) => p.name.split(/[^A-Za-z0-9]+/).map((w) => w.slice(0, 1).toUpperCase() + w.slice(1)).join(""))
    const base = own(t.aliasSymbol) ?? own(t.symbol) ?? (this.isSchemaError(t) ? "SchemaError" : undefined) ?? this.alias(t) ?? this.schemaName(t) ?? "Record" + (parts.length > 4 ? [...parts.slice(0, 3), "And", parts.length - 3] : parts).join("")
    return this.shape(t, base, (name) => ({ name, union: false, cases: [{ name, fields: this.members(t, at) }] }))
  }
  /** An object type the checker has worked out, such as `Readonly<Record<"a" | "b", number>>`: only fields with names. */
  private isPlain(t: ts.Type): boolean {
    const mapped = t.flags & F.Object && (t as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped, all = t.isIntersection() && t.types.every((x) => x.flags & F.Object)
    return !!(mapped || all) && t.getProperties().length > 0 && t.getCallSignatures().length === 0 && this.checker.getIndexInfosOfType(t).length === 0
  }
  /** What the program calls a type that has lost its name on the way. */
  private alias(t: ts.Type): string | undefined {
    if (!this.aliases_) {
      this.aliases_ = []
      for (const f of this.files) for (const s of f.statements) if (ts.isTypeAliasDeclaration(s) && !s.typeParameters) this.aliases_.push([this.checker.getTypeAtLocation(s.name), s.name.text])
    }
    const same = (x: ts.Type) => x === t || x.isUnion() && t.isUnion() && x.types.length === t.types.length && x.types.every((y) => t.types.includes(y))
    return this.aliases_.find(([x]) => same(x))?.[1]
  }
  private aliases_: Array<readonly [ts.Type, string]> | undefined
  private union(t: ts.UnionType, at: ts.Node): string {
    const old = this.shapes.get(t)
    if (old !== undefined) return old
    return this.shape(t, t.aliasSymbol?.name ?? this.alias(t) ?? this.no(at, "tagged union without a name"), (name) => ({ name, union: true, cases: t.types.map((m) => ({ name: this.tag(m), fields: this.members(m, at) })) }))
  }
  /** Two types with the same name and different fields both need one. */
  private shape(t: ts.Type, base: string, make: (name: string) => TypeDecl): string {
    const plain = (d: TypeDecl) => JSON.stringify(d.cases.map((c) => [d.union ? c.name : "", c.fields]), (k, v) => k === "slot" ? 0 : v)
    let name = base
    for (let i = 2; ; name = `${base}${i++}`) {
      const there = this.decls.get(name)
      this.shapes.set(t, name)
      if (!there) this.decls.set(name, { name, union: false, cases: [] })
      try {
        const d = make(name)
        if (!there) { this.decls.set(name, d); return name }
        if (there.union === d.union && plain(there) === plain(d)) return name
      } catch (e) { this.shapes.delete(t); if (!there) this.decls.delete(name); throw e }
    }
  }
}
