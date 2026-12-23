export const slice = <A>(xs: ReadonlyArray<A>, start = 0, end = xs.length): Array<A> => {
  const first = start < 0 ? Math.max(xs.length + Math.trunc(start), 0) : Math.trunc(start)
  const last = end < 0 ? xs.length + Math.trunc(end) : Math.min(Math.trunc(end), xs.length)
  const out: Array<A> = []
  for (let i = first; i < last; i++) out.push(xs[i]!)
  return out
}

export const between = (xs: ReadonlyArray<number>, a: number, b: number): Array<number> => xs.slice(a % 9, b % 9)
export const rest = (xs: ReadonlyArray<string>): Array<string> => xs.slice(1)
export const all = (xs: ReadonlyArray<string>): Array<string> => xs.slice()
export const last = (xs: ReadonlyArray<number>, n: number): Array<number> => xs.slice(-n)
