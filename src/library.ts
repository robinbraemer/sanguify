// The library: how functions of JavaScript and Effect are said in TypeScript the converter knows.
// One file for one function, its path is its name: `library/js/Array/at.ts`.
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript"

/** What comes with transfuse, and what a project adds for itself. */
export const SHIPPED = path.join(import.meta.dir, "..", "library")
export const OWN = path.join("transfused", "library")
/** Declares `blood(..)`, which calls a function of Blood itself. */
export const BLOOD = path.join(SHIPPED, "blood.ts")

/** The files by name. The project's own come first, so an entry can be tried out before it is shared. */
export const entryFiles = (own: string): ReadonlyMap<string, string> => {
  const found = new Map<string, string>()
  for (const dir of [SHIPPED, path.resolve(own)]) {
    if (!fs.existsSync(dir)) continue
    for (const f of (fs.readdirSync(dir, { recursive: true }) as string[]).sort()) if (/^\w+\/\w+\/\w+\.ts$/.test(f)) found.set(f.slice(0, -3), path.join(dir, f))
  }
  return found
}
/** The functions of Blood beside the entries, each with its file. They are called as `library.NAME`. */
export const bloodFiles = (files: ReadonlyMap<string, string>): ReadonlyMap<string, string> => new Map([...files.values()].flatMap((f) => {
  const b = f.replace(/\.ts$/, ".blood")
  return fs.existsSync(b) ? [...fs.readFileSync(b, "utf8").matchAll(/^pub fn (\w+)/gm)].map((m) => [m[1]!, b] as const) : []
}))
/** The code a program needs of them: the files with `names`, and what those call in turn. `reads` adds what reads JSON. */
export const bloodCode = (known: ReadonlyMap<string, string>, names: ReadonlySet<string>, reads: boolean): string => {
  const files = new Set<string>(reads ? [path.join(SHIPPED, "reader.blood")] : [])
  const add = (name: string): void => {
    const f = known.get(name)
    if (!f || files.has(f)) return
    files.add(f)
    for (const m of fs.readFileSync(f, "utf8").matchAll(/\b(\w+)\(/g)) add(m[1]!)
  }
  names.forEach(add)
  return files.size === 0 ? "" : `/// What Blood itself doesn't have.\nnamespace library\n\n${[...files].sort().map((f) => fs.readFileSync(f, "utf8").trim()).join("\n\n")}\n`
}

/** `js/Array/at` and the folder it is in, for a file that is an entry. */
export const entryOf = (file: string): { readonly key: string; readonly root: string } | undefined => {
  const m = /^(.*\/library)\/(\w+\/\w+\/\w+)\.ts$/.exec(path.resolve(file))
  return m ? { key: m[2]!, root: m[1]! } : undefined
}

/** The function a file is about: the export with its name, or with `_` behind it where the name is a keyword. */
export const declared = (src: ts.SourceFile, key: string): ts.VariableDeclaration | undefined => {
  const name = path.basename(key)
  for (const s of src.statements) if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) {
    if ([name, `${name}_`].includes(d.name.getText(src)) && d.initializer && ts.isArrowFunction(d.initializer)) return d
  }
  return undefined
}

/** Effect comes with its source, which says what its functions do. */
const readable = (r: ts.ResolvedModuleWithFailedLookupLocations): ts.ResolvedModuleWithFailedLookupLocations => {
  const f = r.resolvedModule?.resolvedFileName.replace(/(\/node_modules\/effect)\/dist\/(.*)\.d\.ts$/, "$1/src/$2.ts")
  return f && f !== r.resolvedModule!.resolvedFileName && fs.existsSync(f) ? { ...r, resolvedModule: { ...r.resolvedModule!, resolvedFileName: f, extension: ts.Extension.Ts } } : r
}

/** Files that stay the same, however many programs are read. */
const kept = new Map<string, ts.SourceFile>()
/** Finds the modules an entry imports: Effect as the program has it, whatever version transfuse uses itself. */
export const hostFor = (file: string, options: ts.CompilerOptions, inside: ReadonlySet<string>): ts.CompilerHost => {
  const host = ts.createCompilerHost(options), open = host.getSourceFile
  host.getSourceFile = (f, ...rest) => {
    if (!f.includes("/node_modules/")) return open(f, ...rest)
    const s = kept.get(f) ?? open(f, ...rest)
    if (s) kept.set(f, s)
    return s
  }
  host.resolveModuleNameLiterals = (names, from) => names.map((n) => {
    if (n.text === "transfuse") return { resolvedModule: { resolvedFileName: BLOOD, extension: ts.Extension.Ts, isExternalLibraryImport: false } }
    const as = (f: string) => ts.resolveModuleName(n.text, f, options, host)
    const theirs = inside.has(from) && !n.text.startsWith(".") ? as(file) : undefined
    return readable(theirs?.resolvedModule ? theirs : as(from))
  })
  return host
}
