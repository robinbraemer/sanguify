import { Data, Effect } from "effect"

export const filterOrFail = <A, E, R, E2>(self: Effect.Effect<A, E, R>, is: (a: A) => boolean, orFail: (a: A) => E2): Effect.Effect<A, E | E2, R> =>
  Effect.flatMap(self, (a) => is(a) ? Effect.succeed(a) : Effect.fail(orFail(a)))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const small = (n: number) => risky(n).pipe(Effect.filterOrFail((x) => x < 100, (x) => new Bad({ why: `big ${x}` })))
