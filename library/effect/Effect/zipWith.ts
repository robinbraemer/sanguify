import { Data, Effect } from "effect"

export const zipWith = <A, E, R, B, E2, R2, C>(self: Effect.Effect<A, E, R>, other: Effect.Effect<B, E2, R2>, f: (a: A, b: B) => C): Effect.Effect<C, E | E2, R | R2> =>
  Effect.flatMap(self, (a) => Effect.map(other, (b) => f(a, b)))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const sum = (a: number, b: number) => Effect.zipWith(risky(a), risky(b), (x, y) => x * 1000 + y)
