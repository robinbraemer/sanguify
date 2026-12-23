// Reads what `Schema.decode..` does. What a schema wants comes from the program itself, see schemas.ts.
import ts from "typescript"
import { Code } from "./code.ts"
import type { Entry, Fields, Function, JsonReader, Op, Rule, Type, Want } from "./model.ts"
import { type Check, schemasOf, type Node, type Schemas } from "./schemas.ts"

/** The functions that make a decoder, and whether the result is an effect. */
const DECODERS: Record<string, true> = { "Schema.decodeUnknownEffect": true, "Schema.decodeEffect": true }

export abstract class Decoding extends Code {
  protected readonly readers = new Map<string, JsonReader>()
  private asked: Schemas & { readonly at: ReadonlyMap<ts.Node, number> } | undefined

  /** The schema in `Schema.decodeUnknownEffect(schema)`. */
  protected decoder(n: ts.Expression | undefined): ts.Expression | undefined {
    const x = n && this.strip(n)
    return x && ts.isCallExpression(x) && DECODERS[this.lib(x.expression) ?? ""] ? x.arguments[0] : undefined
  }

  /** All schemas are asked for at once, because the program has to start for it. */
  private ask(e: ts.Expression): number | string {
    if (!this.asked) {
      const found: ts.Expression[] = []
      const visit = (n: ts.Node): void => { const s = ts.isCallExpression(n) ? this.decoder(n) : undefined; if (s && !this.local(s)) found.push(s); ts.forEachChild(n, visit) }
      for (const f of this.files) if (!this.shared(f)) visit(f)
      let r: Schemas
      try { r = schemasOf(found, this.files.filter((f) => !this.shared(f))) } catch (e) { r = { nodes: [], asked: found.map(() => `the program doesn't start: ${e instanceof Error ? e.message : String(e)}`) } }
      this.asked = { ...r, at: new Map(found.map((x, i) => [x, i])) }
    }
    const i = this.asked.at.get(e)
    return i === undefined ? "a schema made from values of the function around it" : this.asked.asked[i]!
  }
  /** The JSON that a call of `Schema.decode..` wants, and what the numbers mean. */
  jsonOf(n: ts.Node): number | undefined {
    const id = this.asked && ts.isCallExpression(n) && this.decoder(n) ? this.asked.asked[this.asked.at.get(n.arguments[0]!) ?? -1] : undefined, node = typeof id === "number" ? this.asked!.nodes[id] : undefined
    return node?.kind === "Json" ? node.of : undefined
  }
  get jsonNodes(): ReadonlyArray<Node> { return this.asked?.nodes ?? [] }
  /** Does the expression use something that isn't at the top of its file? */
  private local(e: ts.Node): boolean {
    const visit = (n: ts.Node): boolean => {
      const d = ts.isIdentifier(n) ? this.sym(n)?.declarations?.[0] : undefined
      if (d?.getSourceFile() === e.getSourceFile()) for (let up = d.parent; !ts.isSourceFile(up); up = up.parent) if ((ts.isFunctionLike(up) || ts.isBlock(up)) && (up.pos < e.pos || up.end > e.end)) return true
      return ts.forEachChild(n, (c) => visit(c) || undefined) ?? false
    }
    return visit(e)
  }

  /** The function that `n`, a call of `Schema.decode..`, stands for. */
  protected decoding(n: ts.CallExpression, at: Pick<Function, "name" | "file" | "line" | "generic" | "public">): Function {
    const schema = n.arguments[0]!, id = this.ask(schema)
    if (n.arguments.length > 1) return this.no(n, "decoding with options")
    if (typeof id === "string") return this.no(schema, id)
    const root = this.asked!.nodes[id]!
    if (root.kind === "Other") return this.no(schema, root.why)
    if (root.kind !== "Json") return this.no(schema, "decoding of a value that isn't text: put `Schema.fromJsonString(..)` around the schema and give it the text")
    const [to, e] = this.effectArgs(this.t(n).getCallSignatures()[0]!.getReturnType(), n), text = this.param("text", "Text"), error = this.errors(e, n)[0]!.name
    const ty = this.type(to, n), want = this.want(root.of, to, ty, schema)
    return { ...at, params: [text], result: ty, fails: [error], needs: [], constant: false, body: this.node(n, ty, { Decode: { text: this.use(n, text), want, invalid: root.wrong, error } }) }
  }

  /** What a value of the type `t` has to look like. */
  private want(id: number, t0: ts.Type, ty: Type, at: ts.Node): Want {
    const n = this.asked!.nodes[id]!, t = this.wide(t0), rest = { wrong: n.wrong, checks: n.checks.map((c, i) => this.check(c, i, at)) }
    const misfit = () => this.no(at, `a schema for ${this.show(t)} that wants something else`)
    if (n.kind === "Other") return this.no(at, n.why)
    if (n.kind === "Json") return this.no(at, "a text with JSON inside of JSON")
    if (n.kind === "Text" && ty === "Text" || n.kind === "Bool" && ty === "Bool") return { what: n.kind, ...rest }
    if (n.kind === "Number" && this.isNumber(t)) return { what: "Number", ...rest }
    if (n.kind === "Literal" && ty === "Text" && typeof n.value === "string") return { what: "Text", wrong: n.wrong, checks: [{ rules: [{ OneOf: { texts: [n.value] } }], wrong: n.wrong }, ...rest.checks] }
    if (n.kind === "Union") {
      if (n.checks.length > 0) return this.no(at, "a check on a union in a schema")
      if (!this.nullable(id)) return this.choice(id, n, t, ty, at)
      if (typeof ty !== "object" || !("Option" in ty)) return misfit()
      return { what: { Maybe: { of: this.choice(id, n, this.checker.getNonNullableType(t), ty.Option.of, at) } }, ...rest }
    }
    if (typeof ty !== "object") return misfit()
    if (n.kind === "List" && "List" in ty) return { what: { List: { of: this.want(n.of, this.args(t)[0]!, ty.List.of, at) } }, ...rest }
    if (n.kind === "Record" && "Named" in ty) return { what: { Read: { reader: this.reader(id, n, t, ty, at), only: null } }, ...rest }
    return misfit()
  }
  private check(c: Check, i: number, at: ts.Node): Want["checks"][number] {
    const rules = rulesOf(c)
    if (!rules) return this.no(at, c.id ? `the check ${c.id.replace("effect/schema/", "")} in a schema` : "a check of its own in a schema")
    if (rules.includes("Whole") && i > 0) return this.no(at, "a schema with isInt behind another check: put isInt first")
    return { rules, wrong: c.wrong }
  }
  /** May it be `null`? */
  private nullable(id: number): boolean { const n = this.asked!.nodes[id]!; return n.kind === "Union" && n.of.some((i) => this.asked!.nodes[i]!.kind === "Null" || this.nullable(i)) }
  /** What a union wants besides `null` and `undefined`, which JSON doesn't have. */
  private choice(id: number, n: Node & { readonly kind: "Union" }, t: ts.Type, ty: Type, at: ts.Node): Want {
    const of = n.of.map((i) => [i, this.asked!.nodes[i]!] as const).filter(([, x]) => x.kind !== "Null" && x.kind !== "Undefined"), [only] = of
    const texts = of.flatMap(([, x]) => x.kind === "Literal" && typeof x.value === "string" && x.checks.length === 0 ? [x.value] : [])
    if (texts.length === of.length && ty === "Text") return { what: "Text", wrong: n.wrong, checks: [{ rules: [{ OneOf: { texts } }], wrong: n.wrong }] }
    if (of.length === 1 && only) {
      const tags = this.tags(only[1])
      if (tags.length > 1) return this.no(at, "a schema for one object with several fixed fields that may be missing")
      // what isn't even of the right kind is a matter of the whole union
      const said = (w: Want): Want => typeof w.what === "object" && "Maybe" in w.what ? { ...w, what: { Maybe: { of: said(w.what.Maybe.of) } } } : { ...w, wrong: n.wrong }
      const w = said(only[1].kind === "Union" ? this.choice(only[0], only[1], t, ty, at) : this.want(only[0], t, ty, at))
      if (tags.length === 0 || typeof w.what !== "object" || !("Read" in w.what)) return w
      const text = this.literal(only[1], tags[0]!)
      return typeof text === "string" ? { ...w, what: { Read: { ...w.what.Read, only: { name: tags[0]!, text, wrong: n.wrong } } } } : this.no(at, "a fixed field in a schema that isn't text")
    }
    if (typeof ty !== "object" || !("Named" in ty) || !t.isUnion()) return this.no(at, `a schema for ${this.show(t)}`)
    return { what: { Read: { reader: this.reader(id, n, t, ty, at), only: null } }, wrong: n.wrong, checks: [] }
  }
  /** The fields that say which object it is. */
  private tags(n: Node): ReadonlyArray<string> { return n.kind === "Record" ? n.fields.flatMap((f) => { const x = this.asked!.nodes[f.of]!; return x.kind === "Literal" && !x.optional ? [f.name] : [] }) : [] }
  private literal(n: Node, field: string): unknown { const f = n.kind === "Record" ? this.asked!.nodes[n.fields.find((f) => f.name === field)!.of]! : undefined; return f?.kind === "Literal" ? f.value : undefined }
  private made = new Map<string, string>()
  private reader(id: number, n: Node & { readonly kind: "Record" | "Union" }, t: ts.Type, ty: Named, at: ts.Node): string {
    const key = `${id} ${ty.Named.name}`, old = this.made.get(key)
    if (old !== undefined) return old
    let name = ty.Named.name
    for (let i = 2; [...this.made.values()].includes(name); i++) name = `${ty.Named.name}${i}`
    this.made.set(key, name)
    try {
      this.readers.set(name, n.kind === "Record" ? { name, ty, tag: null, cases: [this.fieldsOf(n, t, ty, "", at)] } : {
        name, ty, tag: { name: "_tag", wrong: n.wrong }, cases: n.of.flatMap((i) => {
          const c = this.asked!.nodes[i]!, tag = this.tags(c)
          if (c.kind === "Null" || c.kind === "Undefined") return []
          if (c.kind !== "Record" || tag.length !== 1 || tag[0] !== "_tag") return this.no(at, "a schema for a union whose parts aren't told apart by _tag alone")
          const value = this.literal(c, "_tag"), own = (t as ts.UnionType).types.find((x) => this.tag(x) === value)
          if (c.checks.length > 0) return this.no(at, "a check on a part of a union in a schema")
          return [this.fieldsOf(c, own ?? this.no(at, `the part ${String(value)} of a union in a schema`), ty, String(value), at)]
        })
      })
    } catch (e) { this.made.delete(key); throw e }
    // the same schema can be there twice
    const plain = (n: string) => JSON.stringify({ ...this.readers.get(n)!, name: "" }), twin = [...this.readers.keys()].find((n) => n !== name && plain(n) === plain(name))
    if (twin === undefined) return name
    this.readers.delete(name); this.made.set(key, twin)
    return twin
  }
  private fieldsOf(n: Node & { readonly kind: "Record" }, t: ts.Type, ty: Named, tag: string, at: ts.Node): Fields {
    const own = this.checker.getPropertiesOfType(t).filter((p) => !p.name.startsWith("__@") && !p.name.startsWith("~")), decl = this.decls.get(ty.Named.name)!
    if (own.length !== n.fields.length) return this.no(at, `a schema for ${this.show(t)} with other fields`)
    const members = (tag ? decl.cases.find((c) => c.name === tag)! : decl.cases[0]!).fields
    const always = n.fields.findIndex((f) => f.name === "_tag")
    if (always > 0 && !tag) return this.no(at, "a schema with _tag behind other fields: put it first")
    const before = tag || always < 0 ? [] : [{ name: "_tag", missing: n.fields[0]!.missing, want: this.want(n.fields[0]!.of, this.checker.getStringType(), "Text", at) }]
    return { name: tag, before, fields: n.fields.filter((f) => f.name !== "_tag").map((f): Entry => {
      const p = own.find((q) => q.name === f.name) ?? this.no(at, `the field ${f.name} of a schema`), m = members.find((q) => q.name === f.name) ?? this.no(at, `the field ${f.name} of a schema`), optional = this.asked!.nodes[f.of]!.optional
      // missing and `null` are the same in Blood
      const type = this.checker.getTypeOfSymbol(p), once = optional && !this.nullable(f.of), inner = once && typeof m.ty === "object" && "Option" in m.ty ? m.ty.Option.of : m.ty
      return { name: f.name, missing: optional ? null : f.missing, want: this.want(f.of, once ? this.checker.getNonNullableType(type) : type, inner, at) }
    }) }
  }
  private names_: ReadonlyMap<string, string> | undefined
  /** `User` for the type of `const User = Schema.Struct(..)`, if nothing else gives it a name. */
  protected override schemaName(t: ts.Type): string | undefined {
    const text = (x: ts.Type) => this.checker.typeToString(x, undefined, ts.TypeFormatFlags.NoTruncation)
    this.names_ ??= new Map(this.files.flatMap((f) => this.shared(f) ? [] : f.statements).flatMap((s) => ts.isVariableStatement(s) ? s.declarationList.declarations : []).flatMap((d) => {
      const s = this.checker.getTypeAtLocation(d.name), of = ts.isIdentifier(d.name) && s.getProperty("ast") && s.getProperty("Type")
      return of ? [[text(this.checker.getTypeOfSymbol(of)), (d.name as ts.Identifier).text.replace(/^[a-z]/, (c) => c.toUpperCase())] as const] : []
    }).reverse())
    return this.names_.size === 0 ? undefined : this.names_.get(text(t))
  }
}
type Named = Type & { readonly Named: { readonly name: string } }
type Bounds = { readonly minimum: number; readonly maximum: number; readonly exclusiveMinimum?: boolean; readonly exclusiveMaximum?: boolean }
const than = (op: Op, n: number): Rule => ({ Than: { op, to: String(n) } }), length = (op: Op, n: number): Rule => ({ Length: { op, to: String(n) } }), characters = (op: Op, n: number): Rule => ({ Characters: { op, to: String(n) } })
/** What a check asks for, if it is one of these. */
export const rulesOf = (c: Check): ReadonlyArray<Rule> | undefined => RULES[c.id.replace("effect/schema/", "")]?.(c.payload as never)
/** The checks of Effect and what they mean. */
const RULES: Record<string, (p: never) => ReadonlyArray<Rule>> = {
  isInt: () => ["Whole"],
  isFinite: () => ["Finite"],
  isGreaterThan: (p: { exclusiveMinimum: number }) => [than("Greater", p.exclusiveMinimum)],
  isGreaterThanOrEqualTo: (p: { minimum: number }) => [than("GreaterEqual", p.minimum)],
  isLessThan: (p: { exclusiveMaximum: number }) => [than("Less", p.exclusiveMaximum)],
  isLessThanOrEqualTo: (p: { maximum: number }) => [than("LessEqual", p.maximum)],
  isBetween: (p: Bounds) => [than(p.exclusiveMinimum ? "Greater" : "GreaterEqual", p.minimum), than(p.exclusiveMaximum ? "Less" : "LessEqual", p.maximum)],
  isMinLength: (p: { minLength: number }) => [length("GreaterEqual", p.minLength)],
  isMaxLength: (p: { maxLength: number }) => [length("LessEqual", p.maxLength)],
  isBetweenLength: (p: Bounds) => p.minimum === p.maximum ? [length("Equal", p.minimum)] : [length("GreaterEqual", p.minimum), length("LessEqual", p.maximum)],
  isMinCodePoints: (p: { minCodePoints: number }) => [characters("GreaterEqual", p.minCodePoints)],
  isMaxCodePoints: (p: { maxCodePoints: number }) => [characters("LessEqual", p.maxCodePoints)],
  isBetweenCodePoints: (p: Bounds) => p.minimum === p.maximum ? [characters("Equal", p.minimum)] : [characters("GreaterEqual", p.minimum), characters("LessEqual", p.maximum)]
}
