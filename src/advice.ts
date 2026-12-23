// What an agent can do about functions the library has no entry for yet.
import * as fs from "node:fs"
import * as path from "node:path"
import { OWN, SHIPPED } from "./library.ts"
import type { Gap } from "./gaps.ts"
import type { Refusal } from "./model.ts"

const HOME = path.join(import.meta.dir, "..")
const repository = (JSON.parse(fs.readFileSync(path.join(HOME, "package.json"), "utf8")) as { repository: string }).repository.replace("github:", "")

/** What to do about the functions that nobody has written yet. */
export const left = (gaps: ReadonlyArray<Gap>, file: string): string => `
  ${gaps.length === 1 ? "1 function is" : `${gaps.length} functions are`} left for you in ${file}:

${gaps.map((g) => `    ${g.blood}  ${g.file}:${g.line}: ${g.why}`).join("\n")}

Each has the original above it and stops the program until it is written. Replace \`requires false { .. }\` with
Blood code that does the same, then run this command again. It keeps what you wrote and compares it with
the original like everything else. A number that is never a fraction may be i64 instead of f64, and a
parameter the function changes needs \`mut\`. \`blood guide\` explains the language.`

/** Instructions for the reader of the refusals, who is most likely an agent. */
export const advice = (refused: ReadonlyArray<Pick<Refusal, "missing">>): string => {
  const uses = new Map<string, number>()
  for (const r of refused) if (r.missing) uses.set(r.missing, (uses.get(r.missing) ?? 0) + 1)
  if (uses.size === 0) return ""
  const most = [...uses].sort((a, b) => b[1] - a[1]), key = most[0]![0], rest = uses.size === 1 ? "" : ", and so on for the others"
  const example = key.startsWith("js/") ? "js/Array/find" : "effect/Effect/mapError"
  const run = fs.existsSync(path.join(HOME, ".git")) ? "bun src/cli.ts" : `bunx github:${repository}`
  return `

You can add what has no entry in the library yet. An entry is one small file, and this project can use it
right away:

${most.map(([k, n]) => `  ${k}${n > 1 ? `  (${n} places)` : ""}`).join("\n")}

1. See whether somebody has written it already${rest}:

     gh pr list --repo ${repository} --state open --search "${key} in:title"

   If so, read it, take it over and go on with step 3:

     gh pr diff NUMBER --repo ${repository} | git apply --directory=${path.dirname(OWN)}

2. Otherwise write ${OWN}/${key}.ts. It says in plain TypeScript what the function does, and
   below that come a few functions that call the original. They are the proof. This is the entry for
   ${example.split("/").slice(1).join(".")}:

${fs.readFileSync(path.join(SHIPPED, `${example}.ts`), "utf8").trimEnd().split("\n").map((l) => l ? `     ${l}` : "").join("\n")}

   All rules: ${path.join(HOME, "CONTRIBUTING.md")}

3. Prove it against the original, then convert the program again:

     ${run} prove ${OWN}/${key}.ts

4. Others need it too. Ask your user whether you may share it. If they agree, open a pull request at
   https://github.com/${repository} with the file as library/${key}.ts and the title "${key}".
   It must not contain anything from this project: no code, names or data.`
}
