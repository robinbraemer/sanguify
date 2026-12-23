import { Data, Effect, Option } from "effect"

export const tapError = <A, E, R, X, E2, R2>(self: Effect.Effect<A, E, R>, f: (e: E) => Effect.Effect<X, E2, R2>): Effect.Effect<A, E | E2, R | R2> =>
  Effect.catch(self, (e) => Effect.andThen(f(e), Effect.fail(e)))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const counted = (n: number) => Effect.gen(function* () {
  let seen = 0
  const r = yield* risky(n).pipe(Effect.tapError((e) => Effect.sync(() => { seen += e.n })), Effect.option)
  return Option.isSome(r) ? r.value : seen
})
export const replaced = (n: number) => risky(n).pipe(Effect.tapError((e) => e.n < 0 ? Effect.fail(new Bad({ why: `low ${e.n}` })) : Effect.void))
export const direct = (n: number) => Effect.tapError(risky(n), () => Effect.void)
