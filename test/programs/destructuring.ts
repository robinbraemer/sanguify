import { Data, Effect, Option } from "effect"

// Names for the parts of a value, wherever TypeScript allows them.
class Low extends Data.TaggedError("Low")<{ readonly n: number; readonly why: string }> {}
interface Size { readonly width: number; readonly height: number; readonly unit?: string }
interface Box { readonly name: string; readonly size: Size; readonly at: readonly [number, number]; readonly tags: ReadonlyArray<string> }

const area = ({ width, height }: Size): number => width * height
const written = ({ width: w, unit = "cm" }: Size): string => `${w}${unit}`
const deep = ({ name, size: { height, unit }, at: [x, y] }: Box): string => `${name} ${height} ${unit ?? "?"} ${x + y}`
const inside = (b: Box): number => { const { size, at: [, y] } = b; const { width } = size; return width - y }
const single = (n: number): number => { const [x] = [n]; const one: readonly [number] = [x + 1]; return one[0] * one.length }
const made = (n: number): number => { const { a, b } = { a: n + 1, b: 2 }; return a * b }
const swapped = (a: number, b: number): number => { const [x, y] = [b, a]; return x - y * 2 }
const summed = (bs: ReadonlyArray<Size>): number => { let sum = 0; for (const { width, height } of bs) sum += width - height; return sum }
const paired = (ps: ReadonlyArray<readonly [string, number]>): string => { let out = ""; for (const [k, v] of ps) out += `${k}=${v};`; return out }
const mapped = (bs: ReadonlyArray<Size>): Array<number> => bs.map(({ width }) => width + 1)
const placed = (bs: ReadonlyArray<Size>, n: number): Array<number> => bs.filter(({ width }, i) => width > n - i).map(({ height }) => height)
const folded = (bs: ReadonlyArray<Size>): number => bs.reduce((sum, { width, height }) => sum + width % 100 - height % 10, 0)
const optional = (o: Option.Option<Size>): number => Option.match(o, { onNone: () => 0, onSome: ({ width }) => width })
const early = (s: Size): Effect.Effect<number, Low> => Effect.gen(function* () {
  const { width, unit: why = "none" } = s
  if (width < 0) return yield* new Low({ n: width, why })
  return width
})
const caught = (s: Size) => early(s).pipe(Effect.catchTag("Low", ({ n, why }) => Effect.succeed(why === "none" ? n : -n)))
const both = (n: number) => Effect.gen(function* () {
  const [a, b] = yield* Effect.all([Effect.succeed(n), Effect.succeed("b")])
  const { width, height } = yield* Effect.succeed({ width: n, height: 2 })
  return `${a}${b}${width - height}`
})
const changed = (n: number): number => { const o: { count: number } = { count: n }; const { count } = o; o.count = 5; return count - o.count }

// both ways to be missing
const none = (s: string | null | undefined): number => s == null ? 0 : s.length
const some = (s: string | undefined, n: number | null): string => `${s != null}${n == null ? 0 : n + 1}`
const steps = (s: string | undefined): string => { if (s == null) return "none"; return s + "!" }
const last = (xs: ReadonlyArray<number>): number => { let sum = 0; const ys = xs.slice(1); for (let i = 0; i < ys.length; i++) sum += ys[i]! * i; return sum }

/** Two checks in one condition, and both values are needed behind it. */
const pair = (a: Option.Option<number>, b: Option.Option<string>): string => Option.isSome(a) && Option.isSome(b) ? `${a.value} ${b.value}` : "-"

const firstOnly = (a: Option.Option<number>, b: Option.Option<string>): number => Option.isSome(a) && Option.isSome(b) ? a.value : 0
