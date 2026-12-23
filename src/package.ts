// One program in, one Blood package out.
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import { core } from "./core.ts"
import { Reader } from "./effect.ts"
import { functionsOf, type Gap } from "./gaps.ts"
import { callsOf, complete, elsewhere, leadingTo } from "./program.ts"
import { BLOOD, bloodCode, bloodFiles, declared, entryFiles, hostFor, OWN } from "./library.ts"
import type { Converted, Function, Program, Refusal } from "./model.ts"

export const options: ts.CompilerOptions = {
  strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true
}

/** A package name from the name of a file or folder. */
export const packageName = (s: string): string => s.replace(/[^A-Za-z0-9]/g, "_").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/^\w+$/, (n) => KEYWORDS.has(n) ? `${n}_` : n)
/** What Blood keeps for itself. The core has the same list. */
const KEYWORDS = new Set(/RESERVED: str = "([^"]*)"/.exec(fs.readFileSync(path.join(import.meta.dir, "..", "core", "tree.blood"), "utf8"))![1]!.trim().split(" "))

/** Does the package have a program, or only functions for others? */
export const runs = (c: Converted): boolean => c.functions.some((f) => f.name === "main")

/** Writes a Blood package, with an entry if it `runs`. `exact` adds the number formatting that matches JavaScript, `library` functions that Blood doesn't have. */
export const writePackage = (out: string, name: string, text: string, runs: boolean, exact: boolean, library: string): void => {
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, "main.blood"), text)
  fs.writeFileSync(path.join(out, "package.blood"), `Package {\n    name: "${name}"\n${runs ? `    entry: "${name}.main"\n` : ""}}\n`)
  const extra = path.join(out, "exact.blood"), more = path.join(out, "library.blood")
  if (library) fs.writeFileSync(more, library)
  else fs.rmSync(more, { force: true })
  if (exact) fs.copyFileSync(path.join(import.meta.dir, "..", "exact", "exact.blood"), extra)
  else fs.rmSync(extra, { force: true })
}

/** What the project says about where modules are. */
const places = (file: string): ts.CompilerOptions => {
  const config = ts.findConfigFile(path.dirname(file), ts.sys.fileExists)
  if (!config) return {}
  const { options: o } = ts.parseJsonConfigFileContent(ts.readConfigFile(config, ts.sys.readFile).config, { ...ts.sys, readDirectory: () => [] }, path.dirname(config))
  return Object.fromEntries(["paths", "pathsBasePath", "baseUrl", "customConditions", "types", "typeRoots", "jsx"].flatMap((k) => o[k] === undefined ? [] : [[k, o[k]]]))
}

export interface Result {
  readonly converted: Converted
  /** The code of `library.blood`, if the program needs one. */
  readonly library: string
  readonly refused: ReadonlyArray<Refusal>
  /** Functions that are called but still have to be written in Blood. */
  readonly gaps: ReadonlyArray<Gap>
  /** Those gaps and everything that sooner or later calls one. */
  readonly waiting: ReadonlySet<string>
  /** The layer for each service, by its name in both languages. */
  readonly layers: ReadonlyMap<string, string>
  readonly reader: Reader
  readonly source: ts.SourceFile
  /** All files of the program, `source` first. */
  readonly files: ReadonlyArray<ts.SourceFile>
  /** The function the file is an entry for. */
  readonly entry: ts.VariableDeclaration | undefined
}

/** Problems of the file as a whole: type errors or an old Effect. */
const unusable = (program: ts.Program, sources: ReadonlyArray<ts.SourceFile>, nameOf: (f: ts.SourceFile) => string): ReadonlyArray<Refusal> => {
  const lib = program.getSourceFiles().map((s) => /^(.*\/node_modules\/effect)\//.exec(s.fileName)?.[1]).find(Boolean)
  const version = lib && (JSON.parse(fs.readFileSync(path.join(lib, "package.json"), "utf8")) as { version: string }).version
  const refusal = (f: ts.SourceFile, line: number, why: string): Refusal => ({ file: nameOf(f), line, why, within: "" })
  if (version && !version.startsWith("4.")) return [refusal(sources[0]!, 1, `Effect ${version} found, Effect 4 is needed`)]
  return sources.flatMap((src) => [...program.getSyntacticDiagnostics(src), ...program.getSemanticDiagnostics(src)].map((d) => refusal(src, d.start === undefined ? 1 : src.getLineAndCharacterOfPosition(d.start).line + 1, ts.flattenDiagnosticMessageText(d.messageText, " "))))
}

/** A refusal inside a function of the library, at the lines that call it. */
const atCaller = (r: Refusal, p: Program, own: ReadonlySet<string>): ReadonlyArray<Refusal> => {
  const seen = new Set<string>(), found: Refusal[] = []
  const callers = (name: string): void => {
    if (seen.has(name)) return
    seen.add(name)
    for (const f of [...p.functions, ...p.layers.flatMap((l) => l.operations.map((o) => ({ ...o, name: l.name })))]) for (const line of callsOf(f.body, name)) {
      if (own.has(f.file)) found.push({ file: f.file, line, why: `${r.why}, in ${r.file}`, within: f.name })
      else callers(f.name)
    }
  }
  if (own.has(r.file)) return [r]
  callers(r.within)
  return found.length > 0 ? found : [r]
}

const where = ({ within: _, ...r }: Refusal) => r
/** A declaration as it stands in the file. */
const textOf = (d: ts.FunctionDeclaration | ts.VariableDeclaration | undefined): string => {
  const s = d && ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent) && ts.isVariableStatement(d.parent.parent) && d.parent.declarations.length === 1 ? d.parent.parent : d
  return s?.getText() ?? ""
}

/** The parameters of the program's own functions as floats. */
const withFloats = (p: Program, own: ReadonlySet<string>): Program => {
  const float = <A>(x: A): A => JSON.parse(JSON.stringify(x), (k, v) => k === "slot" ? 1 : v) as A
  return { ...p, functions: p.functions.map((f) => own.has(f.file) && f.generic === null ? { ...f, params: f.params.map((x) => ({ ...x, ty: float(x.ty) })) } : f) }
}

/**
 * Converts a program, or with `all` every function in it. What has no counterpart is refused and left out.
 * With `floats` every number a function takes may be a fraction or NaN, even where integers would do.
 * With `written`, the text of a file with Blood code, a function that can't be converted is taken from there,
 * or comes back as a gap.
 */
export const convert = async (file: string, name: string, { native = false, all = false, floats = false, library = OWN, written = undefined as string | undefined } = {}): Promise<Result> => {
  const files = entryFiles(library), paths = [...files.values()], brought = new Set([...paths, BLOOD]), settings = { ...places(file), ...options }
  const program = ts.createProgram([file, ...paths, BLOOD], settings, hostFor(file, settings, new Set(paths))), source = program.getSourceFile(file)!
  // the program's own files, packages of the same workspace included
  const mine = [source, ...program.getSourceFiles().filter((f) => f !== source && !f.isDeclarationFile && !brought.has(f.fileName) && !f.fileName.includes("/node_modules/"))]
  const entries = new Map([...files].flatMap(([key, f]) => { const d = declared(program.getSourceFile(f)!, key); return d ? [[key, d] as const] : [] }))
  const reader = new Reader(program, [...mine, ...paths.map((f) => program.getSourceFile(f)!).filter((f) => f !== source)], entries), own = new Set(mine.map((f) => reader.nameOf(f)))
  const nothing: Converted = { text: "", exact: false, reads: false, refused: [], types: [], functions: [], gaps: [], unfit: [], fields: [] }
  const rest = { reader, source, files: mine, library: "", entry: [...files].flatMap(([key, f]) => f === source.fileName ? declared(source, key) ?? [] : [])[0] }
  const bad = unusable(program, mine, (f) => reader.nameOf(f))
  if (bad.length > 0) return { converted: nothing, refused: bad, gaps: [], waiting: new Set(), layers: new Map(), ...rest }
  const leaves = written !== undefined, read = reader.read(source, name, native, all, leaves), refused = [...read.refused], left = new Map(reader.left)
  /** The function without its code, if somebody else can write that. */
  const leave = (f: Function, why: Refusal): Function | undefined => {
    if (!leaves || f.name === "main" || f.generic !== null || !own.has(f.file)) return undefined
    if (!left.has(f.name)) left.set(f.name, why)
    return { ...f, constant: false, body: elsewhere(f.body.id, f.line, f.result) }
  }
  const whole = (p: Program) => complete(p, (f, n) => {
    const why: Refusal = { file: f.file, line: f.line, why: `uses ${n}, which can't be converted`, within: f.name }
    if (f.name === "main") refused.push(why)
    return leave(f, why)
  })
  for (let p = whole({ ...(floats ? withFloats(read.program, own) : read.program), written: functionsOf(written ?? "") }); ;) {
    const converted = await core(p), more = converted.refused
    if (more.length === 0) return { converted, waiting: leadingTo(p, new Set(converted.gaps.map((g) => g.name))), gaps: converted.gaps.map((g) => ({ ...g, ...where(left.get(g.name)!), original: textOf(reader.nodes.get(g.name)) })), refused: [...new Map([...refused, ...converted.unfit].map((r) => [`${r.file}:${r.line}:${r.why}:${all ? r.within : ""}`, r])).values()], layers: read.layerOf, ...rest, library: bloodCode(bloodFiles(files), reader.natives, converted.reads) }
    const found = more.flatMap((r) => atCaller(r, p, own)), gone = new Map(found.map((r) => [r.within, r] as const).reverse()), names = new Set([...more.map((r) => r.within), ...gone.keys()])
    const open = new Map(p.functions.flatMap((f) => { const r = gone.get(f.name), x = r && leave(f, r); return x ? [[f.name, x] as const] : [] }))
    refused.push(...found.filter((r) => !open.has(r.within)))
    p = whole({ ...p, functions: p.functions.flatMap((f) => open.get(f.name) ?? (names.has(f.name) ? [] : [f])), layers: p.layers.filter((l) => !names.has(l.name)) })
  }
}
