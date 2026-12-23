import { blood } from "transfuse"

export const isFinite = (n: number): boolean => blood(".is_finite(f64) -> bool", n)

export const whole = (n: number): boolean => Number.isFinite(n)
export const ratio = (a: number, b: number): boolean => Number.isFinite(a / b)
export const huge = (n: number): boolean => Number.isFinite((n > 0 ? 1e308 : n) * 10)
