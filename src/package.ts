// One program in, one Blood package out.
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import { core } from "./core.ts"
import { complete, Reader } from "./effect.ts"
import type { Converted, Refusal } from "./model.ts"

export const options: ts.CompilerOptions = {
  strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true
}

/** A package name from the name of a file or folder. */
export const packageName = (s: string): string => s.replace(/[^A-Za-z0-9]/g, "_").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()

/** Writes a Blood package. `exact` adds the number formatting that matches JavaScript. */
export const writePackage = (out: string, name: string, text: string, exact: boolean): void => {
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, "main.blood"), text)
  fs.writeFileSync(path.join(out, "package.blood"), `Package {\n    name: "${name}"\n    entry: "${name}.main"\n}\n`)
  const extra = path.join(out, "exact.blood")
  if (exact) fs.copyFileSync(path.join(import.meta.dir, "..", "exact", "exact.blood"), extra)
  else fs.rmSync(extra, { force: true })
}

export interface Result {
  readonly converted: Converted
  readonly refused: ReadonlyArray<Refusal>
  /** The layer for each service, by its name in both languages. */
  readonly layers: ReadonlyMap<string, string>
  readonly reader: Reader
  readonly source: ts.SourceFile
}

/** Problems of the file as a whole: type errors or an old Effect. */
const unusable = (file: string, program: ts.Program, src: ts.SourceFile): ReadonlyArray<Refusal> => {
  const lib = program.getSourceFiles().map((s) => /^(.*\/node_modules\/effect)\//.exec(s.fileName)?.[1]).find(Boolean)
  const version = lib && (JSON.parse(fs.readFileSync(path.join(lib, "package.json"), "utf8")) as { version: string }).version
  const name = path.basename(file), refusal = (line: number, why: string): Refusal => ({ file: name, line, why, within: "" })
  if (version && !version.startsWith("4.")) return [refusal(1, `Effect ${version} found, Effect 4 is needed`)]
  return ts.getPreEmitDiagnostics(program, src).map((d) => refusal(d.start === undefined ? 1 : src.getLineAndCharacterOfPosition(d.start).line + 1, ts.flattenDiagnosticMessageText(d.messageText, " ")))
}

/** Converts a program, or with `all` every function in it. What has no counterpart is refused and left out. */
export const convert = async (file: string, name: string, { native = false, all = false } = {}): Promise<Result> => {
  const program = ts.createProgram([file], options), source = program.getSourceFile(file)!, reader = new Reader(program, [source])
  const nothing: Converted = { text: "", exact: false, refused: [], types: [], functions: [], fields: [] }
  const bad = unusable(file, program, source)
  if (bad.length > 0) return { converted: nothing, refused: bad, layers: new Map(), reader, source }
  const read = reader.read(source, name, native, all), refused = [...read.refused]
  for (let p = read.program; ;) {
    const converted = await core(p), more = converted.refused
    if (more.length === 0) return { converted, refused, layers: read.layerOf, reader, source }
    refused.push(...more)
    // the rest may stand on its own
    const gone = new Set(more.map((r) => r.within))
    p = complete({ ...p, functions: p.functions.filter((f) => !gone.has(f.name)), layers: p.layers.filter((l) => !gone.has(l.name)) })
  }
}
