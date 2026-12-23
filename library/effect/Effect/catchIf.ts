import { Data, Effect } from "effect"

export const catchIf = <A, E, R, B, E2, R2>(self: Effect.Effect<A, E, R>, is: (e: E) => boolean, f: (e: E) => Effect.Effect<B, E2, R2>): Effect.Effect<A | B, E | E2, R | R2> =>
  Effect.catch(self, (e): Effect.Effect<B, E | E2, R2> => is(e) ? f(e) : Effect.fail(e))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const some = (n: number) => risky(n).pipe(Effect.catchIf((e) => e.n > 0, (e) => Effect.succeed(e.n)))
export const other = (n: number) => Effect.catchIf(risky(n), (e) => e.n < 0, (e) => Effect.fail(new Bad({ why: `low ${e.n}` })))
