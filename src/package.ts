// One program in, one Blood package out.
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import { Unsupported } from "./convert.ts"
import { EffectConverter } from "./effects.ts"

export const options: ts.CompilerOptions = {
  strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true
}

/** Writes a Blood package. `exact` adds the number formatting that matches JavaScript. */
export const writePackage = (out: string, name: string, text: string, exact: boolean): void => {
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, "main.blood"), text)
  fs.writeFileSync(path.join(out, "package.blood"), `Package {\n    name: "${name}"\n    entry: "${name}.main"\n}\n`)
  const extra = path.join(out, "exact.blood")
  if (exact) fs.copyFileSync(path.join(import.meta.dir, "..", "exact", "exact.blood"), extra)
  else fs.rmSync(extra, { force: true })
}

export type Converted = { readonly text: string; readonly exact: boolean; readonly functions: number } | { readonly refused: ReadonlyArray<string> }

/** Converts a program, or says what stands in the way: type errors, an old Effect, or code without a counterpart. */
export const convertFile = (file: string, name: string, native: boolean): Converted => {
  if (!fs.existsSync(file)) return { refused: [`${file} does not exist`] }
  const program = ts.createProgram([file], options), src = program.getSourceFile(file)!
  const lib = program.getSourceFiles().map((s) => /^(.*\/node_modules\/effect)\//.exec(s.fileName)?.[1]).find(Boolean)
  const version = lib && (JSON.parse(fs.readFileSync(path.join(lib, "package.json"), "utf8")) as { version: string }).version
  if (version && !version.startsWith("4.")) return { refused: [`Effect ${version} found, Effect 4 is needed`] }
  const errors = ts.getPreEmitDiagnostics(program, src)
  if (errors.length > 0) return { refused: errors.map((d) => `${path.basename(file)}:${d.start === undefined ? 0 : src.getLineAndCharacterOfPosition(d.start).line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`) }
  const c = new EffectConverter(program, [src], native)
  try {
    c.main(src)
    return { text: c.render(name), exact: c.exact, functions: c.converted }
  } catch (e) {
    if (e instanceof Unsupported) return { refused: [`${e.at}: not supported: ${e.why}`] }
    return { refused: [`${path.basename(file)}: transfuse failed on this file, please report it: ${e instanceof Error ? e.message : String(e)}`] }
  }
}
