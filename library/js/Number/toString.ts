export const toString = (n: number): string => `${n}`

export const whole = (n: number): string => n.toString()
export const ratio = (a: number, b: number): string => (a / b).toString()
export const huge = (n: number): string => (n / 3 * 4294967296 * 4294967296).toString() + (n / 10000000000).toString()
