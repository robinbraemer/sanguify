import { Data, Effect } from "effect"

export const mapError = <A, E, R, E2>(self: Effect.Effect<A, E, R>, f: (e: E) => E2): Effect.Effect<A, E2, R> =>
  Effect.catch(self, (e) => Effect.fail(f(e)))

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const renamed = (n: number) => risky(n).pipe(Effect.mapError((e) => new Bad({ why: `low ${e.n}` })))
export const direct = (n: number) => Effect.mapError(risky(n), (e) => new Low({ n: e.n + 1 }))
export const twice = (n: number) => risky(n).pipe(Effect.map((x) => x * 2), Effect.mapError((e) => new Low({ n: e.n * 2 })), Effect.mapError((e) => new Bad({ why: `${e.n}` })))
export const text = (n: number) => risky(n).pipe(Effect.mapError((e) => `low ${e.n}`))
