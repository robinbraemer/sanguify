import { Data, Effect, Option } from "effect"

export const when = <A, E, R, E2, R2>(self: Effect.Effect<A, E, R>, condition: Effect.Effect<boolean, E2, R2>): Effect.Effect<Option.Option<A>, E | E2, R | R2> =>
  Effect.flatMap(condition, (yes) => yes ? Effect.map(self, (a) => Option.some(a)) : Effect.succeed(Option.none<A>()))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const big = (n: number) => risky(n).pipe(Effect.when(Effect.succeed(n !== 7)))
export const ran = (n: number) => Effect.gen(function* () {
  let seen = 0
  const r = yield* Effect.when(Effect.sync(() => { seen += n; return seen }), Effect.succeed(n > 0))
  return Option.isSome(r) ? r.value : seen - 1
})
