import { Console, Data, Effect } from "effect"

// Effects at the same time whose result doesn't depend on how they are run.
class Bad extends Data.TaggedError("Bad")<{ readonly n: number }> {}
const later = (n: number, ms: number) => Effect.sleep(ms).pipe(Effect.as(n))
const failing = (n: number): Effect.Effect<number, Bad> => n > 1 ? Effect.fail(new Bad({ n })) : Effect.succeed(n)
const counted = (n: number) => Effect.gen(function* () {
  // changes only what is its own
  let sum = 0
  for (const x of [n, n + 1]) sum += yield* later(x, 1)
  return sum
})

const program = Effect.gen(function* () {
  // the results keep the order of the list, whoever is ready first
  const slowFirst = yield* Effect.forEach([30, 20, 10], (ms) => later(ms * 2, ms), { concurrency: "unbounded" })
  yield* Console.log(slowFirst.map((n) => `${n}`).join(" "))
  const sums = yield* Effect.all([counted(1), counted(5), later(7, 1)], { concurrency: 3 })
  yield* Console.log(`${sums[0]} ${sums[1]} ${sums[2]} of ${sums.length}`)

  // without waiting, the first failure in the list is the first one in time
  const list = yield* Effect.forEach([1, 3, 2], failing, { concurrency: 3 }).pipe(Effect.as(0), Effect.catchTag("Bad", (e) => Effect.succeed(e.n)))
  const pair = yield* Effect.all([failing(5), failing(4)], { concurrency: 2 }).pipe(Effect.as(0), Effect.catchTag("Bad", (e) => Effect.succeed(e.n)))
  yield* Console.log(`failed ${list} ${pair}`)

  // one side waits, so the other one wins
  yield* Console.log(`first ${yield* Effect.raceFirst(later(1, 200), Effect.succeed(2))} ${yield* Effect.raceFirst(later(1, 2), later(2, 200))}`)
  // the loser stops waiting
  const lost = yield* Effect.raceFirst(later(1, 60000), later(2, 1))
  yield* Console.log(`lost ${lost}`)

  const doubled = yield* Effect.forEach([1, 2], (n) => Effect.succeed(n * 2))
  yield* Console.log(`${doubled.length}`)
  yield* Effect.forEach([1, 2], (n) => Console.log(`${n}`), { discard: true })
  for (const x of [3, -4]) yield* Console.log(`${x}`)
  for (const x of [0.5, 2]) yield* Console.log(`${x}`)
})

Effect.runPromise(program)
