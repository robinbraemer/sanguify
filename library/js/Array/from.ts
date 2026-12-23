export const from = <A>(xs: ReadonlyArray<A>): Array<A> => xs.slice()

export const copied = (xs: ReadonlyArray<number>): Array<number> => { const out = Array.from(xs); out.push(1); return out }
export const texts = (xs: ReadonlyArray<string>): Array<string> => Array.from(xs)
