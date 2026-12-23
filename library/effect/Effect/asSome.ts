import { Data, Effect, Option } from "effect"

export const asSome = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<Option.Option<A>, E, R> => Effect.map(self, (a) => Option.some(a))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const number = (n: number) => Effect.asSome(risky(n))
export const text = (s: string) => Effect.succeed(s).pipe(Effect.asSome)
