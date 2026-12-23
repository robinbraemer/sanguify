import { Data, Effect, Option } from "effect"

// Entries of the library and generic functions where they meet each other and the program around them.
class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
interface User { readonly name: string; readonly age: number }

// names an entry uses itself
const at = (xs: ReadonlyArray<number>, index: number): number => (xs.at(index) ?? -1) + index
const find = (s: string, i: number): string => s.slice(i % 5).padStart(i % 7, "ab")
const sameNames = (xs: ReadonlyArray<number>, is: number, a: number): number => (xs.find((x) => x === is + a) ?? a) - is
const known = (s: string | undefined, start: string): string => {
  if (s === undefined) return start
  return s.slice(1).trim() + s.indexOf(start)
}

// calls in calls
const nested = (xs: ReadonlyArray<string>, by: string): string => xs.flatMap((x) => x.split(by + ",").slice(0, 2)).slice(-3).join(by.trim())
const deep = (xs: ReadonlyArray<ReadonlyArray<number>>, n: number): number => xs.find((ys) => ys.findIndex((y) => y > n) > 0)?.length ?? -1
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
const inner = (n: number) => risky(n).pipe(
  Effect.tapError((e) => risky(e.n + 3).pipe(Effect.mapError((e) => new Bad({ why: `${e.n}` })), Effect.ignore)),
  Effect.mapError((e) => new Bad({ why: `${e.n} of ${n}` })),
  Effect.filterOrFail((x) => x % 2 === 0, (x) => new Low({ n: x }))
)
const twice = (n: number) => Effect.mapError(Effect.mapError(risky(n), (e) => new Low({ n: e.n * 2 })), (e) => new Low({ n: e.n + 1 }))

// an argument counts once, before the call
const once = (xs: ReadonlyArray<number>, n: number): number => {
  let calls = 0
  const seen: Array<number> = []
  const i = xs.findIndex((x) => { calls++; seen.push(x); return x > n })
  return calls * 1000 + seen.length * 10 + i
}
const order = (s: string, n: number): string => {
  let i = n % 3
  const part = s.slice(i++, i + 2)
  return part + i
}

// generic functions of the program
const pair = <A, B>(a: A, b: B): readonly [A, B] => [a, b]
const first = <A>(xs: ReadonlyArray<A>, other: A): A => xs.length > 0 ? xs[0]! : other
const apply = <A, B>(a: A, f: (a: A) => B): B => f(a)
const largest = <A>(xs: ReadonlyArray<A>, size: (a: A) => number): Option.Option<A> => {
  let best: Option.Option<A> = Option.none()
  let most = -1
  for (const x of xs) {
    const n = size(x)
    if (n > most) { best = Option.some(x); most = n }
  }
  return best
}
const chunk = <A>(xs: ReadonlyArray<A>, size: number): Array<Array<A>> => xs.length <= size ? [xs.slice()] : [xs.slice(0, size), ...chunk(xs.slice(size), size)]
const orFail = <A>(a: A, ok: boolean): Effect.Effect<A, Low> => ok ? Effect.succeed(a) : Effect.fail(new Low({ n: 1 }))
const pairs = (n: number, s: string): string => { const p = pair(n / 2, s), q = pair(s, n); return `${p[0]}${p[1]}${q[0]}${q[1]}` }
const firsts = (xs: ReadonlyArray<number>, ys: ReadonlyArray<string>, half: number): string => first(xs, 1) + first(ys, "none") + first([half / 2], 0.5)
const applied = (n: number, s: string): string => apply(n, (x) => `${x + 1}`) + apply(s, (x) => x.length) + apply(n, label)
const label = (n: number): string => `#${n}`
const oldest = (us: ReadonlyArray<User>): string => Option.match(largest(us, (u) => u.age), { onNone: () => "", onSome: (u) => u.name })
const longest = (xs: ReadonlyArray<string>): Option.Option<string> => largest(xs, (x) => x.length)
const chunks = (xs: ReadonlyArray<number>, n: number): Array<Array<number>> => chunk(xs, 1 + (n < 0 ? 1 : n % 3))
const failing = (s: string, n: number) => Effect.gen(function* () {
  const a = yield* orFail(s, n > 0)
  return a.length + (yield* orFail(n, n < 50))
})
const outside = (n: number): number => {
  const counted: { count: number } = { count: n }
  const b = apply(n, (x) => { counted.count += 9; return x + counted.count })
  return counted.count * 100 + b
}

// a function that takes one, and a default
const repeatWith = (n: number, f: (i: number) => string, between = "-"): string => {
  let out = ""
  for (let i = 0; i < n; i++) out += (i > 0 ? between : "") + f(i)
  return out
}
const lines = (n: number, s: string): string => repeatWith(n % 5, (i) => `${s}${i}`) + repeatWith(2, (i) => `${i * n}`, "|") + repeatWith(2, label, s)

// a function of the library as an argument of itself
const joined = (a: string): string => [["x", "y"].join("+" + a), "z"].join("-")
const replaced = (s: string, t: string): string => s.replace(t + "a", "1").replace("b", "2")
const added = (xs: ReadonlyArray<string>): Array<string> => xs.concat(["z", ""]).concat(xs)
const zipped = (a: Option.Option<number>, b: Option.Option<number>, c: Option.Option<number>): Option.Option<number> =>
  Option.zipWith(Option.zipWith(a, b, (x, y) => x - y), Option.zipWith(b, c, (x, y) => x * y), (x, y) => x - 2 * y)

// steps inside an argument, results nobody wants, lists of lists, numbers that no integer holds
const placed = <A, B>(xs: ReadonlyArray<A>, f: (a: A, i: number) => B): Array<B> => { const out: Array<B> = []; let i = 0; for (const a of xs) out.push(f(a, i++)); return out }
const products = (xs: ReadonlyArray<number>): Array<number> => placed(xs, (x, i) => x * i)
const unused = (n: number) => Effect.gen(function* () { let runs = 0; yield* Effect.sync(() => { runs++; return runs }).pipe(Effect.when(Effect.succeed(n > 0))); return n + runs })
const lengths = (x: number): number => { let n = 0; for (const a of [[x], []]) n += a.length + 1; return n }
const beyond = (n: number): number => n > 9 ? 1e20 : n > 5 ? NaN : n < -5 ? -Infinity : n
const edge = (n: number): boolean => n / 2 === 9007199254740992

// what is handed over has functions of its own, and a whole number falls back to a fraction
const under = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): number => xs.findIndex((x) => ys.every((y) => y > x) && x !== 4)
const nearest = (xs: ReadonlyArray<number>, i: number, x: number): number => xs.at(i / 2) ?? x / 3
const missing = (x: number, y: number): number => Number.isNaN(x / y) ? 1 : x
const splits = <A>(a: A, b: A, f: (a: A) => boolean): boolean => f(a) && !f(b)
const both = (a: number, b: number, limit: number): boolean => splits(a, b, (x) => x > limit)
