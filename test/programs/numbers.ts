import { Console, Effect } from "effect"

// powers of ten and an awkward factor, across the ranges where number formats differ
const program = Effect.gen(function* () {
  let seed = 12345
  for (let round = 0; round < 60; round++) {
    let scale = 1e-12
    for (let step = 0; step < 40; step++) {
      seed = (seed * 48271) % 2147483647
      const x = seed / 1000003 * scale
      yield* Console.log(`${x} ${-x} ${scale}`)
      scale = scale * 10
    }
  }
  const huge = 1.5e300 * 1e10
  yield* Console.log(`${huge * 1e10} ${-huge * 1e10} ${0.5 - 0.5} ${"ä".length}`)
})

Effect.runPromise(program)
