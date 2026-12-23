import { blood } from "transfuse"

export const pow = (base: number, exponent: number): number => blood("library.pow(f64, f64) -> f64", base, exponent)

export const whole = (b: number, e: number): number =>
  Math.pow(b > 3 ? 8 : b > 0 ? 3 : b < -3 ? -7 : b < 0 ? -1 : 0, e > 5 ? 17 : e > 1 ? 4 : e > 0 ? 2 : e < 0 ? 1 : 0)
export const kept = (b: number, e: number): number => Math.pow(b / 7, e > 0 ? 1 : 0)
export const zero = (b: number, e: number): number => 1 / Math.pow(b > 0 ? 0 : -0, e > 0 ? 3 : 100)
export const one = (e: number): number => Math.pow(-1, e > 3 ? 2147483647 : e > 0 ? 1000000 : 7)
export const nan = (b: number): number => Math.pow(0 / 0, b > 0 ? 3 : 0)
