// Functions that can't be converted: what is left to an agent, and what happens with the Blood it writes.
import * as fs from "node:fs"
import * as path from "node:path"

const home = path.join(import.meta.dir, ".."), base = path.join(home, "out", "gaps"), left = "requires false"
fs.mkdirSync(base, { recursive: true })
const out = fs.mkdtempSync(path.join(base, "run-")), dir = path.join(out, "gaps"), file = path.join(dir, "gaps.blood")
const run = (program = path.join(home, "test", "programs", "gaps.ts"), dir_ = dir, ...flags: ReadonlyArray<string>): { readonly text: string; readonly ok: boolean } => {
  const p = Bun.spawnSync(["bun", path.join(home, "src", "cli.ts"), program, dir_, ...flags], { cwd: out })
  return { text: p.stdout.toString() + p.stderr.toString(), ok: p.exitCode === 0 }
}
let bad = 0, all = 0
const expect = (what: string, got: boolean, text: string): void => { all++; if (!got) { bad++; console.log(`WRONG ${what}:\n${text}`) } }
/** Writes the function `name` anew, whether somebody wrote it before or not. */
const write = (name: string, code: string): void => {
  const old = fs.readFileSync(file, "utf8"), fresh = old.replace(new RegExp(`^fn ${name}\\([\\s\\S]*?\\}(?: \\})?$(?!\\n[ }])`, "m"), () => code)
  if (fresh === old && !old.includes(code)) throw new Error(`no function ${name} in\n${old}`)
  fs.writeFileSync(file, fresh)
}

const HALF = "fn half(n: i64) -> f64 { twice(n).to_f64() / 4.0 }", CHECK = "fn check(n: i64) -> i64 fails { Bad } { if n > 5 { fail Bad { n: n } } else { n + 1 } }"
const ADD = "fn add(mut xs: Vec<i64>, n: i64) -> i64 { xs.push(n); xs.len().to_i64() }"

const first = run(), stubs = fs.readFileSync(file, "utf8"), main = fs.readFileSync(path.join(dir, "main.blood"), "utf8")
expect("open functions don't count as done", !first.ok && first.text.includes("3 functions are left for you"), first.text)
expect("reason and place", first.text.includes("half  test/programs/gaps.ts:7: rest of a destructured value") || /half  \S*gaps\.ts:7: rest of a destructured value/.test(first.text), first.text)
expect("signatures", ["fn half(n: i64) -> f64 requires false", "fn check(n: i64) -> f64 fails { Bad } requires false"].every((s) => stubs.includes(s)), stubs)
expect("the original as a comment", stubs.includes("//     const half = (n: number): number => {"), stubs)
expect("what doesn't need them is compared", /checks against your TypeScript: all identical/.test(first.text), first.text)
expect("what needs them has to wait", first.text.includes("3 functions can be compared when"), first.text)
expect("a type without a counterpart", /gaps\.ts:16: /.test(first.text) && !main.includes("sizes"), first.text)

write("half", HALF)
write("check", CHECK.replace("n + 1", "n + 2"))
const second = run(), kept = fs.readFileSync(file, "utf8")
expect("a wrong function", !second.ok && /check\(\S+ should give/.test(second.text), second.text)
expect("written code stays", kept.includes(HALF) && kept.includes("n + 2"), kept)
expect("one is left", second.text.includes("1 function is left for you") && kept.split(left).length === 2, second.text + kept)

write("check", CHECK)
write("add", ADD.replace("mut ", "").replace("xs.push(n); xs.len().to_i64()", "xs.len().to_i64() + 1"))
const third = run()
expect("a change that isn't declared", !third.ok && third.text.includes("a change to its argument 1"), third.text)

write("add", ADD)
fs.appendFileSync(file, "\nfn sizes() -> i64 { 0 }\n")
const fourth = run()
expect("everything written", fourth.ok && fourth.text.includes("all identical") && !fourth.text.includes("left for you"), fourth.text)

write("half", "fn half(n: str) -> f64 { 0.0 }")
const fifth = run()
expect("a signature that doesn't fit", !fifth.ok && fifth.text.includes("half in gaps.blood doesn't fit the program, which needs `fn half(n: i64) -> f64`"), fifth.text)

// written code is used even if the original can be converted
write("half", HALF)
fs.appendFileSync(file, "\nfn alone(s: str) -> str { \"$s?\" }\n")
const sixth = run()
expect("written code comes first", !sixth.ok && sixth.text.includes("alone("), sixth.text)

// a program: what only an open function uses is there for whoever writes it
const program = path.join(home, "out", "gaps", "program.ts")
fs.writeFileSync(program, `import { Console, Effect } from "effect"
const twice = (n: number): number => n * 2
const half = (n: number): number => { const { x, ...rest } = { x: twice(n), by: 4 }; return x / rest.by }
Effect.runPromise(Console.log(\`\${half(3)}\`))
`)
const last = run(program, path.join(out, "program"), "--no-check"), code = fs.readFileSync(path.join(out, "program", "main.blood"), "utf8")
expect("what only the open function uses", code.includes("fn twice(n: i64) -> i64") && last.text.includes("1 function is left"), last.text + code)

// one wrong word among many is noticed, although no random text has it
const words = path.join(home, "out", "gaps", "words.ts")
fs.writeFileSync(words, `export const safe = (command: string): boolean => {
  const [first, ...rest] = command.split(" ")
  if (first === "git") return rest[0] === "status" || rest[0] === "log" || rest[0] === "diff" && rest.every((r) => r !== "--output")
  return first === "ls" || first === "pwd"
}
`)
const table = path.join(out, "words"), guard = (word: string): string => `fn safe(command: str) -> bool {
    let rest = [r.clone() for r in std.text.split(command, " ")]
    if rest[0] == "git" { return rest.len() > 1 && (rest[1] == "status" || rest[1] == "log" || rest[1] == "diff" && !rest.any({ r => r == "${word}" })) }
    rest[0] == "ls" || rest[0] == "pwd"
}`
run(words, table)
for (const [word, right] of [["--output", true], ["--outpux", false]] as const) {
  fs.writeFileSync(path.join(table, "gaps.blood"), `namespace words\n\n${guard(word)}\n`)
  const r = run(words, table)
  expect(`the word ${word}`, r.ok === right && r.text.includes(right ? "all identical" : "safe("), r.text)
}

console.log(`gaps: ${all - bad} of ${all} as expected`)
process.exitCode = bad ? 1 : 0
