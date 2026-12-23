export const with_ = <A>(xs: ReadonlyArray<A>, index: number, value: A): Array<A> => {
  const i = Number.isNaN(index) ? 0 : Math.trunc(index)
  const out = xs.slice()
  // outside of the list this stops, where JavaScript throws
  out[i < 0 ? xs.length + i : i] = value
  return out
}

export const number = (xs: ReadonlyArray<number>, i: number, v: number): Array<number> => [v, ...xs, v].with(i % 3, 7)
export const back = (xs: ReadonlyArray<string>, v: string): Array<string> => ["a", ...xs, "b"].with(-2, v)
export const half = (xs: ReadonlyArray<number>, i: number): Array<number> => [1, 2, 3, ...xs].with(i > 0 ? 1.5 : -0.5, i)
