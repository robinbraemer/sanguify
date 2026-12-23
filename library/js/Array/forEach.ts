export const forEach = <A>(xs: ReadonlyArray<A>, run: (a: A, i: number) => void): void => {
  for (let i = 0; i < xs.length; i++) run(xs[i]!, i)
}

export const placed = (xs: ReadonlyArray<number>): number => { let sum = 0; xs.forEach((x, i) => { sum += x % 100 * i }); return sum }
export const listed = (xs: ReadonlyArray<string>): Array<string> => { const out: Array<string> = []; xs.forEach((x, i) => { if (i % 2 === 0) out.push(`${i}${x}`) }); return out }
