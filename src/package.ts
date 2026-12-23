// One program in, one Blood package out.
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import { core } from "./core.ts"
import { callsOf, complete, Reader } from "./effect.ts"
import { BLOOD, bloodCode, bloodFiles, declared, entryFiles, hostFor, OWN } from "./library.ts"
import type { Converted, Program, Refusal } from "./model.ts"

export const options: ts.CompilerOptions = {
  strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true
}

/** A package name from the name of a file or folder. */
export const packageName = (s: string): string => s.replace(/[^A-Za-z0-9]/g, "_").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()

/** Writes a Blood package. `exact` adds the number formatting that matches JavaScript, `library` functions that Blood doesn't have. */
export const writePackage = (out: string, name: string, text: string, exact: boolean, library: string): void => {
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, "main.blood"), text)
  fs.writeFileSync(path.join(out, "package.blood"), `Package {\n    name: "${name}"\n    entry: "${name}.main"\n}\n`)
  const extra = path.join(out, "exact.blood"), more = path.join(out, "library.blood")
  if (library) fs.writeFileSync(more, library)
  else fs.rmSync(more, { force: true })
  if (exact) fs.copyFileSync(path.join(import.meta.dir, "..", "exact", "exact.blood"), extra)
  else fs.rmSync(extra, { force: true })
}

export interface Result {
  readonly converted: Converted
  /** The code of `library.blood`, if the program needs one. */
  readonly library: string
  readonly refused: ReadonlyArray<Refusal>
  /** The layer for each service, by its name in both languages. */
  readonly layers: ReadonlyMap<string, string>
  readonly reader: Reader
  readonly source: ts.SourceFile
  /** The function the file is an entry for. */
  readonly entry: ts.VariableDeclaration | undefined
}

/** Problems of the file as a whole: type errors or an old Effect. */
const unusable = (file: string, program: ts.Program, src: ts.SourceFile): ReadonlyArray<Refusal> => {
  const lib = program.getSourceFiles().map((s) => /^(.*\/node_modules\/effect)\//.exec(s.fileName)?.[1]).find(Boolean)
  const version = lib && (JSON.parse(fs.readFileSync(path.join(lib, "package.json"), "utf8")) as { version: string }).version
  const name = path.basename(file), refusal = (line: number, why: string): Refusal => ({ file: name, line, why, within: "" })
  if (version && !version.startsWith("4.")) return [refusal(1, `Effect ${version} found, Effect 4 is needed`)]
  return ts.getPreEmitDiagnostics(program, src).map((d) => refusal(d.start === undefined ? 1 : src.getLineAndCharacterOfPosition(d.start).line + 1, ts.flattenDiagnosticMessageText(d.messageText, " ")))
}

/** A refusal inside a function of the library, at the lines that call it. */
const atCaller = (r: Refusal, p: Program, own: string): ReadonlyArray<Refusal> => {
  const seen = new Set<string>(), found: Refusal[] = []
  const callers = (name: string): void => {
    if (seen.has(name)) return
    seen.add(name)
    for (const f of [...p.functions, ...p.layers.flatMap((l) => l.operations.map((o) => ({ ...o, name: l.name })))]) for (const line of callsOf(f.body, name)) {
      if (f.file === own) found.push({ file: own, line, why: `${r.why}, in ${r.file.replace(".ts", "")} of the library`, within: f.name })
      else callers(f.name)
    }
  }
  if (r.file === own) return [r]
  callers(r.within)
  return found.length > 0 ? found : [r]
}

/** The parameters of the program's own functions as floats. */
const withFloats = (p: Program, own: string): Program => {
  const float = <A>(x: A): A => JSON.parse(JSON.stringify(x), (k, v) => k === "slot" ? 1 : v) as A
  return { ...p, functions: p.functions.map((f) => f.file === own && f.generic === null ? { ...f, params: f.params.map((x) => ({ ...x, ty: float(x.ty) })) } : f) }
}

/**
 * Converts a program, or with `all` every function in it. What has no counterpart is refused and left out.
 * With `floats` every number a function takes may be a fraction or NaN, even where integers would do.
 */
export const convert = async (file: string, name: string, { native = false, all = false, floats = false, library = OWN } = {}): Promise<Result> => {
  const files = entryFiles(library), paths = [...files.values()]
  const program = ts.createProgram([file, ...paths, BLOOD], options, hostFor(file, options, new Set(paths))), source = program.getSourceFile(file)!
  const entries = new Map([...files].flatMap(([key, f]) => { const d = declared(program.getSourceFile(f)!, key); return d ? [[key, d] as const] : [] }))
  const reader = new Reader(program, [source, ...paths.map((f) => program.getSourceFile(f)!).filter((f) => f !== source)], entries)
  const nothing: Converted = { text: "", exact: false, refused: [], types: [], functions: [], fields: [] }
  const rest = { reader, source, library: "", entry: [...entries.values()].find((d) => d.getSourceFile() === source) }
  const bad = unusable(file, program, source)
  if (bad.length > 0) return { converted: nothing, refused: bad, layers: new Map(), ...rest }
  const read = reader.read(source, name, native, all), refused = [...read.refused]
  for (let p = floats ? withFloats(read.program, path.basename(file)) : read.program; ;) {
    const converted = await core(p), more = converted.refused
    if (more.length === 0) return { converted, refused, layers: read.layerOf, ...rest, library: bloodCode(bloodFiles(files), reader.natives) }
    refused.push(...more.flatMap((r) => atCaller(r, p, path.basename(file))))
    // the rest may stand on its own
    const gone = new Set(more.map((r) => r.within))
    p = complete({ ...p, functions: p.functions.filter((f) => !gone.has(f.name)), layers: p.layers.filter((l) => !gone.has(l.name)) })
  }
}
