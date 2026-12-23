export const indexOf = <A>(xs: ReadonlyArray<A>, value: A, start = 0): number => {
  const first = Number.isNaN(start) ? 0 : Math.trunc(start)
  let i = first < 0 ? Math.max(xs.length + first, 0) : first
  while (i < xs.length) {
    if (xs[i] === value) return i
    i++
  }
  return -1
}

export const number = (xs: ReadonlyArray<number>, n: number): number => xs.indexOf(n)
export const text = (xs: ReadonlyArray<string>, s: string): number => [...xs, s, ...xs].indexOf(s)
export const flag = (xs: ReadonlyArray<boolean>): number => xs.indexOf(true)
export const from = (xs: ReadonlyArray<number>, n: number, f: number): number => [n, ...xs, n].indexOf(n, f % 12)
export const nan = (xs: ReadonlyArray<number>, f: number): number => [0, -0, f, ...xs].indexOf(f, f / 2 < 3 ? f / 2 : 1)
