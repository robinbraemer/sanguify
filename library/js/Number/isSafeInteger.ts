export const isSafeInteger = (n: number): boolean => Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER

export const whole = (n: number): boolean => Number.isSafeInteger(n)
export const half = (n: number): boolean => Number.isSafeInteger(n / 2)
export const edge = (n: number): boolean => Number.isSafeInteger(n > 0 ? 9007199254740991 : (9007199254740991 + 1) * (n < 0 ? 1 : -1))
export const far = (n: number): boolean => Number.isSafeInteger((n > 0 ? 1e300 : -1) / n)
