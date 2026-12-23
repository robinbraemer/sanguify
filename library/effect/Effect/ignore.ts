import { Data, Effect } from "effect"

export const ignore = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> => Effect.orElseSucceed(Effect.asVoid(self), () => {})

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const after = (n: number) => Effect.gen(function* () {
  let seen = 0
  yield* risky(n).pipe(Effect.tap((x) => Effect.sync(() => { seen += x })), Effect.ignore)
  return seen
})
