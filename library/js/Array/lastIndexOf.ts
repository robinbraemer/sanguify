export const lastIndexOf = <A>(xs: ReadonlyArray<A>, value: A, start = xs.length - 1): number => {
  const last = Number.isNaN(start) ? 0 : Math.trunc(start)
  let i = last < 0 ? xs.length + last : Math.min(last, xs.length - 1)
  while (i >= 0) {
    if (xs[i] === value) return i
    i--
  }
  return -1
}

export const number = (xs: ReadonlyArray<number>, n: number): number => xs.lastIndexOf(n)
export const text = (xs: ReadonlyArray<string>, s: string): number => [s, ...xs, s, "z"].lastIndexOf(s)
export const flag = (xs: ReadonlyArray<boolean>): number => xs.lastIndexOf(false)
export const from = (xs: ReadonlyArray<number>, n: number, f: number): number => [n, ...xs, n].lastIndexOf(n, f % 12)
export const nan = (xs: ReadonlyArray<number>, f: number): number => [0, -0, f, ...xs].lastIndexOf(f, f / 2 < 3 ? f / 2 : 1)
