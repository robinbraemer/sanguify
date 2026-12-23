import { Console, Context, Data, Effect, Exit, Layer, Option, pipe, Ref, Schedule } from "effect"

class Flaky extends Data.TaggedError("Flaky")<{ readonly attempt: number }> {}
class Config extends Context.Service<Config, {
  readonly limit: () => Effect.Effect<number>
  readonly name: (id: number) => Effect.Effect<string>
}>()("Config") {}
const ConfigLive = Layer.succeed(Config, {
  limit: () => Effect.succeed(3),
  name: (id) => Effect.succeed(`user-${id}`)
})

// an effect as a value, used several times
const limit = Effect.gen(function* () {
  const config = yield* Config
  return yield* config.limit()
})
const tripled = limit.pipe(Effect.map((n) => n * 3))

// effects as arguments
const twice = (step: Effect.Effect<number, Flaky>) => Effect.gen(function* () {
  const a = yield* step
  const b = yield* step
  return a + b
})

const parity = (n: number): Effect.Effect<string, Flaky> => n % 2 === 0 ? Effect.succeed("even") : Effect.fail(new Flaky({ attempt: n }))

const program = Effect.gen(function* () {
  yield* Console.log(`limit ${yield* limit} tripled ${yield* tripled}`)

  // retry runs the effect again, side effects included
  const attempts = yield* Ref.make(0)
  const unstable = Effect.gen(function* () {
    const n = yield* Ref.updateAndGet(attempts, (x) => x + 1)
    if (n < 3) return yield* Effect.fail(new Flaky({ attempt: n }))
    return n * 10
  })
  const got = yield* unstable.pipe(Effect.retry(Schedule.recurs(5)))
  yield* Console.log(`got ${got} after ${yield* Ref.get(attempts)}`)
  yield* Ref.set(attempts, 0)
  const gaveUp = yield* pipe(unstable, Effect.retry({ times: 1 }), Effect.catchTag("Flaky", (e) => Effect.succeed(-e.attempt)))
  yield* Console.log(`gave up at ${gaveUp}`)

  yield* Console.log(`twice ${yield* twice(Effect.succeed(21))}`)
  const failed = yield* Effect.exit(twice(Effect.fail(new Flaky({ attempt: 7 }))))
  yield* Console.log(Exit.isFailure(failed) ? "failed" : "ok")

  // the same work in parallel
  const config = yield* Config
  const names = yield* Effect.all([config.name(1), config.name(2), config.name(3)], { concurrency: "unbounded" })
  yield* Console.log(`${names[0]} ${names[2]}`)
  const ids = [4, 5, 6]
  yield* Effect.forEach(ids, (id) => config.name(id).pipe(Effect.flatMap((n) => Console.log(n))), { discard: true })

  const word = yield* parity(4).pipe(Effect.option)
  yield* Console.log(Option.getOrElse(word, () => "none"))
  const odd = yield* parity(5).pipe(Effect.match({ onFailure: (e) => `odd ${e.attempt}`, onSuccess: (w) => w }))
  yield* Console.log(odd)
  yield* Console.log(yield* Effect.ensuring(Effect.succeed("result"), Console.log("cleanup")))
})

Effect.runPromise(program.pipe(Effect.provide(ConfigLive)))
