// `n` itself is 0, -0 or NaN
export const sign = (n: number): number => n > 0 ? 1 : n < 0 ? -1 : n

export const of = (n: number): number => Math.sign(n)
export const lost = (a: number, b: number): number => 1 / Math.sign(a / b)
export const difference = (a: number, b: number): number => Math.sign(a - b)
