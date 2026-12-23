// Asks a program what its schemas want. A schema is built when the program starts, so nobody has to read how:
// this starts the program without its last step and looks at the result.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type ts from "typescript"

/** What a value has to be. `wrong` is what the original says if it isn't. */
export type Node = { readonly wrong: string; readonly checks: ReadonlyArray<Check>; readonly optional: boolean } & (
  | { readonly kind: "Text" | "Number" | "Bool" | "Null" | "Undefined" }
  | { readonly kind: "Literal"; readonly value: unknown }
  | { readonly kind: "List"; readonly of: number }
  | { readonly kind: "Record"; readonly fields: ReadonlyArray<{ readonly name: string; readonly missing: string; readonly of: number }> }
  | { readonly kind: "Union"; readonly of: ReadonlyArray<number> }
  /** A text with JSON in it. */
  | { readonly kind: "Json"; readonly of: number }
  /** Something this can't describe. */
  | { readonly kind: "Other"; readonly why: string })
export interface Check { readonly id: string; readonly payload: unknown; readonly wrong: string }
/** The nodes point at each other by their numbers, because a schema can contain itself. */
export interface Schemas { readonly nodes: ReadonlyArray<Node>; readonly asked: ReadonlyArray<number | string> }

/**
 * The schemas behind the expressions `asked`, which use only what stands at the top of their file.
 * An answer that is text says why there is none.
 */
export const schemasOf = (asked: ReadonlyArray<ts.Expression>, files: ReadonlyArray<ts.SourceFile>): Schemas => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfuse-schemas-"))
  try {
    const texts = Object.fromEntries(files.map((f) => [fs.realpathSync(f.fileName), f.statements.filter((s) => s.kind !== EXPRESSION).map((s) => s.getFullText()).join("")
      + `\nexport const __asked = [${asked.map((e, i) => e.getSourceFile() === f ? `[${i}, () => (${e.getText()})]` : "").filter(Boolean).join(", ")}]\n`]))
    fs.writeFileSync(path.join(dir, "texts.json"), JSON.stringify(texts))
    const p = Bun.spawnSync(["bun", import.meta.filename, path.join(dir, "texts.json"), path.join(dir, "schemas.json")], { cwd: process.cwd(), timeout: 20000, stdout: "ignore", stderr: "pipe" })
    if (p.exitCode !== 0) throw new Error(/^\w*error: .*/im.exec(p.stderr.toString())?.[0].slice(0, 300) ?? "it runs longer than 20 seconds")
    return JSON.parse(fs.readFileSync(path.join(dir, "schemas.json"), "utf8")) as Schemas
  } finally { fs.rmSync(dir, { recursive: true }) }
}
/** Nothing is asked of this file. */
const NONE = "__asked = []\n"
const EXPRESSION: ts.SyntaxKind.ExpressionStatement = 245

interface Ast {
  readonly _tag: string; readonly checks?: ReadonlyArray<Raw>; readonly encodingChecks?: unknown; readonly annotations?: Record<string, unknown>; readonly literal?: unknown
  readonly encoding?: ReadonlyArray<Link>; readonly context?: { readonly isOptional: boolean; readonly annotations?: unknown }
  readonly elements?: ReadonlyArray<Ast>; readonly rest?: ReadonlyArray<Ast>; readonly types?: ReadonlyArray<Ast>; readonly options?: { readonly mode?: string }
  readonly typeParameters?: ReadonlyArray<Ast>
  readonly propertySignatures?: ReadonlyArray<{ readonly name: PropertyKey; readonly type: Ast }>; readonly indexSignatures?: ReadonlyArray<unknown>; readonly thunk?: () => Ast
}
interface Link { readonly to: Ast; readonly transformation: { readonly encode: object } }
interface Raw { readonly _tag: string; readonly checks?: ReadonlyArray<Raw>; readonly annotations?: { readonly representation?: { readonly id?: string; readonly payload?: unknown } } }

if (import.meta.main) {
  const texts = JSON.parse(await Bun.file(process.argv[2]!).text()) as Record<string, string>
  Bun.plugin({ name: "schemas", setup: (b) => { b.onLoad({ filter: /\.[cm]?tsx?$/ }, async (a) => ({ contents: texts[a.path] ?? await Bun.file(a.path).text(), loader: a.path.endsWith("x") ? "tsx" : "ts" })) } })
  const nodes: Node[] = [], numbers = new Map<Ast, number>(), inner = new Map<Ast, number>(), asked: Array<number | string> = []
  for (const file of Object.keys(texts)) {
    if (texts[file]!.endsWith(NONE)) continue
    const mod = await import(file) as Record<string, unknown> & { __asked: ReadonlyArray<readonly [number, () => { readonly ast: Ast }]> }
    // the messages come from the Effect of the program
    const { SchemaIssue: I, SchemaParser: P } = await import(Bun.resolveSync("effect", path.dirname(file))) as typeof import("effect"), say = I.makeFormatterDefault()
    const any = (x: unknown) => x as never
    const describe = (a: Ast): Omit<Node, "wrong" | "checks" | "optional"> & { kind: Node["kind"] } => {
      switch (a._tag) {
        case "String": return { kind: "Text" }
        case "Number": return { kind: "Number" }
        case "Boolean": return { kind: "Bool" }
        case "Null": case "Undefined": return { kind: a._tag }
        case "Literal": return typeof a.literal === "bigint" ? other("a bigint literal") : { kind: "Literal", value: a.literal } as never
        case "Arrays": return a.elements!.length > 0 || a.rest!.length !== 1 ? other("a tuple") : { kind: "List", of: node(a.rest![0]!) } as never
        case "Objects": {
          if (a.indexSignatures!.length > 0) return other("a record with any keys")
          if (a.propertySignatures!.length === 0) return other("an object without fields")
          return { kind: "Record", fields: a.propertySignatures!.map((p) => ({ name: String(p.name), missing: say(any(new I.MissingKey(any(p.type.context?.annotations)))), of: node(p.type) })) } as never
        }
        case "Union": return a.options?.mode === "oneOf" ? other("a union that allows only one match") : { kind: "Union", of: a.types!.map((x) => node(x)) } as never
        default: return other(a._tag)
      }
    }
    const other = (why: string) => ({ kind: "Other", why }) as never
    const checks = (a: Ast, cs: ReadonlyArray<Raw> = a.checks ?? []): Check[] => cs.flatMap((c) => c._tag === "FilterGroup" ? checks(a, c.checks)
      : [{ id: c.annotations?.representation?.id ?? "", payload: c.annotations?.representation?.payload, wrong: say(any(new I.Filter(any(c), new I.InvalidValue(undefined, undefined), undefined))) }])
    /** Is it a text with JSON in it, for the schemas of Effect? */
    const isJson = (link: Link): boolean => {
      const content = Object.getOwnPropertySymbols(link.transformation.encode).map((s) => (link.transformation.encode as Record<symbol, unknown>)[s] as { mediaType?: string; preserveSchema?: boolean }).find((c) => c?.mediaType !== undefined)
      return link.to._tag === "String" && !link.to.checks && !link.to.encoding && content?.mediaType === "application/json" && content.preserveSchema === true
    }
    /** `bare`: what is left behind the text that JSON was in. */
    const node = (a: Ast, bare = false): number => {
      if (a._tag === "Suspend" && !a.checks) return node(a.thunk!())
      const known = bare === true ? inner : numbers, old = known.get(a)
      if (old !== undefined) return old
      const at = nodes.push({ kind: "Other", why: "", wrong: "", checks: [], optional: false }) - 1, links = (a.encoding ?? []).slice(0, bare === true ? -1 : undefined), last = links.at(-1), optional = a.context?.isOptional ?? false
      known.set(a, at)
      // an instance of a class is its fields: `Schema.Class`
      const made = a.annotations?.["~constructor"] as ((of: unknown) => { readonly link: Link }) | undefined
      const plain = (x: Ast, checks: ReadonlyArray<Check>): Node => ({ ...describe(x), checks, optional, wrong: say(any(x._tag === "Union" ? new I.AnyOf(any(x), []) : new I.InvalidType(any(x), undefined))) }) as Node
      const no = (why: string): Node => ({ kind: "Other", why, wrong: "", checks: [], optional })
      if (last && isJson(last)) {
        const bad = P.decodeUnknownExit(any({ ast: a }))("{") as { cause?: { reasons: ReadonlyArray<{ error: unknown }> } }
        nodes[at] = { kind: "Json", of: node(a, true), checks: [], optional, wrong: say(any(bad.cause!.reasons[0]!.error)) }
      } else if (last && links.length === 1 && made && made(a.typeParameters).link.transformation === last.transformation && !last.to.encodingChecks && (!last.to.encoding || bare === true)) nodes[at] = plain(last.to, [...checks(last.to), ...checks(a)])
      else nodes[at] = last ? no("a schema that turns its value into another") : a.encodingChecks ? no("checks before decoding") : plain(a, checks(a))
      return at
    }
    const isSchema = (v: unknown): v is { readonly ast: Ast } => (typeof v === "object" || typeof v === "function") && v !== null && "ast" in v
    for (const [i, make] of mod.__asked) try { const s = make(); asked[i] = isSchema(s) ? node(s.ast) : "not a schema" } catch (e) { asked[i] = e instanceof Error ? e.message : String(e) }
  }
  await Bun.write(process.argv[3]!, JSON.stringify({ nodes, asked } satisfies Schemas))
}
