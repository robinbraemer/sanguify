#!/usr/bin/env bun
import { Data, Effect } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"
import { Unsupported, snake } from "./convert.ts"
import { EffectConverter } from "./effects.ts"

const USAGE = `transfuse [--native] PROGRAM.ts OUT_DIR

Converts one Effect program to a Blood package in OUT_DIR.

  --native   print floats the way Blood does (1e17) instead of the way JavaScript does`

class Refused extends Data.TaggedError("Refused")<{ readonly text: string }> {}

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

const convert = (file: string, name: string, native: boolean) => Effect.try({
  try: () => {
    if (!fs.existsSync(file)) throw new Refused({ text: `${file} does not exist` })
    const program = ts.createProgram([file], options), src = program.getSourceFile(file)!
    const errors = ts.getPreEmitDiagnostics(program, src)
    if (errors.length > 0) throw new Refused({ text: errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("\n") })
    const c = new EffectConverter(program, [src], native)
    c.main(src)
    return { text: c.render(name), exact: c.exact }
  },
  catch: (e) => e
}).pipe(Effect.catchAll((e) =>
  e instanceof Unsupported ? Effect.fail(new Refused({ text: `${e.at}: not supported: ${e.why}` })) : e instanceof Refused ? Effect.fail(e) : Effect.die(e)))

const main = Effect.gen(function* () {
  const args = process.argv.slice(2), files = args.filter((a) => !a.startsWith("--"))
  const [input, out] = files
  if (args.includes("--help")) return console.log(USAGE)
  if (!input || !out || files.length > 2 || args.some((a) => a.startsWith("--") && a !== "--native")) return yield* Effect.fail(new Refused({ text: USAGE }))
  const name = snake(path.basename(path.resolve(out)).replace(/[^A-Za-z0-9]/g, "_"))
  const blood = yield* convert(path.resolve(input), name, args.includes("--native"))
  yield* Effect.sync(() => writePackage(out, name, blood.text, blood.exact))
}).pipe(Effect.catchTag("Refused", (e) => Effect.sync(() => { console.error(e.text); process.exitCode = 1 })))
if (import.meta.main) Effect.runSync(main)
