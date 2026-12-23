// Functions transfuse can't convert are left to somebody who writes them in Blood, in a file that is theirs.
import * as fs from "node:fs"
import type { Refusal, Written } from "./model.ts"

/** A function that is left, with the reason and the text of the original. */
export interface Gap extends Omit<Refusal, "within"> { readonly name: string; readonly blood: string; readonly head: string; readonly original: string }

/** The name of a function in Blood, as the core writes it. */
export const snake = (s: string): string => s.replace(/([a-z0-9])([A-Z])|([A-Z])(?=[A-Z][a-z0-9])/g, (_, a, b, c) => c ? `${c}_` : `${a}_${b}`).replaceAll("$", "_").toLowerCase()

/** `a: (i64, str) -> bool, mut b: str` in its parts. */
const split = (s: string): ReadonlyArray<string> => {
  const out: string[] = []
  let depth = 0, from = 0
  for (let i = 0; i < s.length; i++) {
    if ("(<[".includes(s[i]!)) depth++
    else if (")]".includes(s[i]!) || s[i] === ">" && s[i - 1] !== "-") depth--
    else if (s[i] === "," && depth === 0) { out.push(s.slice(from, i)); from = i + 1 }
  }
  return [...out, s.slice(from)].map((x) => x.trim()).filter(Boolean)
}

/** The functions of a Blood file, without those that nobody has written yet. */
export const functionsOf = (text: string): ReadonlyArray<Written> => {
  const written: Written[] = []
  for (const m of text.matchAll(/^(?:pub |priv )?fn (\w+)\(/gm)) {
    let i = m.index + m[0].length
    const start = i
    for (let depth = 1; i < text.length; i++) { if (text[i] === "(") depth++; else if (text[i] === ")" && --depth === 0) break }
    const params = split(text.slice(start, i)), row = /^(?:\s*->\s*([\s\S]+?))?(?:\s+needs\s*\{([^}]*)\})?(?:\s+fails\s*\{([^}]*)\})?(\s+requires\s+false)?\s*\{/.exec(text.slice(i + 1))
    if (!row) continue
    if (row[4]) continue
    written.push({
      name: m[1]!, takes: params.map((p) => p.slice(p.indexOf(":") + 1).trim().replace(/\s+/g, " ")), changes: params.map((p) => p.startsWith("mut ")),
      gives: row[1]?.trim().replace(/\s+/g, " ") ?? "()", needs: split(row[2] ?? ""), fails: split(row[3] ?? "")
    })
  }
  return written
}

/** A place to write a function: why it is left, the original, and a body that stops until it is there. */
const stub = (g: Gap): string => {
  const call = `${g.blood}(${split(g.head.slice(g.head.indexOf("(") + 1, closing(g.head))).map((p) => `${p.startsWith("mut ") ? "mut " : ""}${p.replace(/^mut /, "").split(":")[0]}`).join(", ")})${/ fails \{/.test(g.head) ? "?" : ""}`
  return `// ${g.file}:${g.line}\n// Not converted: ${g.why}\n//\n${g.original.split("\n").map((l) => `//     ${l}`.trimEnd()).join("\n")}\n${g.head} requires false { ${call} }\n`
}
const closing = (head: string): number => {
  for (let i = head.indexOf("("), depth = 0; i < head.length; i++) { if (head[i] === "(") depth++; else if (head[i] === ")" && --depth === 0) return i }
  return head.length
}

/** Brings the places for what is still to write up to date. What somebody wrote stays as it is. */
export const addGaps = (file: string, name: string, gaps: ReadonlyArray<Gap>): void => {
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined
  if (old === undefined && gaps.length === 0) return
  const head = `/// What transfuse left to you. It adds what is still to write and never changes what you wrote.\nnamespace ${name}\n`
  const mine = old?.replace(/(?:^\/\/.*\n)*^(?:pub )?fn \w+\(.*requires false \{.*\}\n?/gm, "").replace(/\n{3,}/g, "\n\n").trimEnd().concat("\n") ?? head
  fs.writeFileSync(file, [mine, ...gaps.map(stub)].join("\n"))
}
