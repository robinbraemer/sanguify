import { Console, Context, Data, Effect, Layer, Schedule } from "effect"

// Whole-program behavior of effect combinators, where order, failure and repetition matter.
class Down extends Data.TaggedError("Down")<{ readonly host: string }> {}

class Hosts extends Context.Service<Hosts, {
  readonly ping: (host: string) => Effect.Effect<number, Down>
}>()("app/Hosts") {}
const HostsLive = Layer.succeed(Hosts)(Hosts.of({
  ping: (host) => host === "bad" ? Effect.fail(new Down({ host })) : Effect.succeed(host.length)
}))

const ping = Effect.fn("ping")(function* (host: string, times: number) {
  const hosts = yield* Hosts
  const ms = yield* hosts.ping(host)
  if (times > 3) return ms
  return ms * times
})
const report = Effect.fn(function* (text: string) {
  yield* Console.log(`report ${text}`)
})
const later = (text: string, ms: number) => Effect.sleep(ms).pipe(Effect.as(text))
const failLater = (host: string, ms: number): Effect.Effect<string, Down> => Effect.sleep(ms).pipe(Effect.andThen(Effect.fail(new Down({ host }))))

const program = Effect.gen(function* () {
  yield* Console.log(`ping ${yield* ping("local", 2)} ${yield* ping("local", 9)}`)
  yield* report("done")
  const down = yield* ping("bad", 1).pipe(Effect.catch((e) => Effect.succeed(-e.host.length)))
  yield* Console.log(`down ${down}`)

  yield* Console.log(yield* Effect.race(later("slow", 200), later("fast", 5)))
  // raceFirst takes whatever finishes first, failures included
  const first = yield* Effect.raceFirst(failLater("a", 5), later("slow success", 200)).pipe(
    Effect.catch((e) => Effect.succeed(`${e.host} failed first`))
  )
  yield* Console.log(first)
  yield* Console.log(yield* Effect.raceFirst(later("fast", 5), later("slow", 200)))

  let runs = 0
  const last = yield* Effect.sync(() => {
    runs += 1
    return runs * 10
  }).pipe(Effect.repeat({ times: 2 }))
  yield* Console.log(`repeated ${runs} last ${last}`)
  let tries = 0
  const flaky = Effect.gen(function* () {
    tries += 1
    if (tries < 3) return yield* Effect.fail(new Down({ host: "flaky" }))
    return tries
  })
  yield* Console.log(`tries ${yield* flaky.pipe(Effect.retry(Schedule.recurs(4)))}`)
})

Effect.runPromise(program.pipe(Effect.provide(HostsLive)))
