import { Data, Effect, Option } from "effect"

// Small functions across everything the converter supports; compare.ts supplies the inputs.
class Negative extends Data.TaggedError("Negative")<{ readonly value: number }> {}
class TooLong extends Data.TaggedError("TooLong")<{ readonly text: string; readonly limit: number }> {}
interface User { readonly name: string; readonly age: number; readonly email?: string | undefined }
type Shape =
  | { readonly _tag: "Circle"; readonly radius: number }
  | { readonly _tag: "Rect"; readonly width: number; readonly height: number }
  | { readonly _tag: "Empty" }

const remainder = (a: number, b: number): number => a % (b === 0 ? 7 : b)
const roundHalf = (x: number): number => Math.round(x / 4)
const floors = (x: number): number => Math.floor(x / 3) + Math.ceil(x / 3) + Math.trunc(x / 3)
const clamp = (x: number, low: number, high: number): number => Math.min(Math.max(x, low / 2), high / 2)
const nearest = (x: number): number => Math.round(x)
const nearestOf = (n: number): number => nearest(n + 0.5)
const minus = (a: number, b: number, c: number): number => a - (b - c) - (a - b)
const ratio = (a: number, b: number, c: number): number => Math.floor(a / (b / c))
const distance = (a: number, b: number): number => Math.abs(a - b)
const average = (xs: ReadonlyArray<number>): number => xs.reduce((s, x) => s + x, 0) / xs.length
const hypotenuse = (a: number, b: number): number => Math.sqrt(a / 2 * a + b / 2 * b)

const describe = (u: User): string => u.email === undefined ? `${u.name} (${u.age})` : `${u.name} <${u.email}>`
const initials = (name: string): string => name.split(" ").filter((p) => p.length > 0).join("")
const lengthOf = (s: string): number => s.length
const prefixed = (s: string, prefix: string): string => s.startsWith(prefix) ? s : prefix + s
const label = (n: number, half: number): string => "n=" + n + ", half=" + half / 2
const has = (s: string, part: string): boolean => s.includes(part) && !s.endsWith(part)

const area = (s: Shape): number => {
  switch (s._tag) {
    case "Circle": return s.radius * s.radius * 3.14159
    case "Rect": return s.width * s.height
    case "Empty": return 0
  }
}
const adults = (us: ReadonlyArray<User>): ReadonlyArray<string> => us.filter((u) => u.age >= 18).map((u) => u.name)
const allNamed = (us: ReadonlyArray<User>): boolean => us.every((u) => u.name !== "") || us.some((u) => u.age === 99)
const firstOver = (xs: ReadonlyArray<number>, limit: number): Option.Option<number> => {
  let found: Option.Option<number> = Option.none()
  for (const x of xs) {
    if (x <= limit) continue
    found = Option.some(x)
    break
  }
  return found
}
const addBirthday = (us: Array<User>, name: string): number => {
  us.push({ name, age: 1 })
  return us.length
}
const older = (u: User, by: number): User => ({ ...u, age: u.age + by })
const doubled = (o: Option.Option<number>): number => Option.getOrElse(Option.map(o, (x) => x * 2), () => -1)
const wrapped = (n: number): number => Option.isSome(Option.some(n)) ? Option.getOrElse(Option.some(n + 1), () => 0) : 0
const steps = (n: number): number => {
  let x = n
  let count = 0
  while (x > 1 && count < 50) {
    x = x % 2 === 0 ? Math.floor(x / 2) : x * 3 + 1
    count++
  }
  return count
}

const checked = (text: string, value: number) => Effect.gen(function* () {
  if (value < 0) return yield* Effect.fail(new Negative({ value }))
  if (text.length > value) return yield* Effect.fail(new TooLong({ text, limit: value }))
  return `${text}:${value}`
})
const recovered = (text: string, value: number) => checked(text, value).pipe(
  Effect.catchTag("TooLong", (e) => Effect.succeed(`${e.text} > ${e.limit}`)),
  Effect.map((s) => s.length)
)
const sumAll = (xs: ReadonlyArray<number>) => Effect.forEach(xs, (x) => x < 0 ? Effect.fail(new Negative({ value: x })) : Effect.succeed(x + 1)).pipe(
  Effect.map((ys) => ys.reduce((a, b) => a + b, 0))
)
