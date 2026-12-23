import { Data, Effect } from "effect"

export const mapBoth = <A, E, R, A2, E2>(self: Effect.Effect<A, E, R>, options: { readonly onFailure: (e: E) => E2; readonly onSuccess: (a: A) => A2 }): Effect.Effect<A2, E2, R> =>
  Effect.map(Effect.mapError(self, options.onFailure), options.onSuccess)

class Low extends Data.TaggedError("Low")<{ readonly n: number }> {}
class Bad extends Data.TaggedError("Bad")<{ readonly why: string }> {}
const risky = (n: number): Effect.Effect<number, Low> => n < 5 ? Effect.fail(new Low({ n })) : Effect.succeed(n)
export const both = (n: number) => risky(n).pipe(Effect.mapBoth({ onFailure: (e) => new Bad({ why: `low ${e.n}` }), onSuccess: (x) => `ok ${x}` }))
