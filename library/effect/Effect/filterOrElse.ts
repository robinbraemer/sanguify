import { Data, Effect } from "effect"

export const filterOrElse = <A, E, R, B, E2, R2>(self: Effect.Effect<A, E, R>, is: (a: A) => boolean, orElse: (a: A) => Effect.Effect<B, E2, R2>): Effect.Effect<A | B, E | E2, R | R2> =>
  Effect.flatMap(self, (a): Effect.Effect<A | B, E2, R2> => is(a) ? Effect.succeed(a) : orElse(a))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const capped = (n: number) => risky(n).pipe(Effect.filterOrElse((x) => x < 100, (x) => Effect.succeed(x % 100)))
export const failing = (n: number) => Effect.filterOrElse(risky(n), (x) => x < 100, (x) => Effect.fail(new Bad({ why: `big ${x}` })))
