import { blood } from "transfuse"

export const isFinite_ = (n: number): boolean => blood(".is_finite(f64) -> bool", n)

export const whole = (n: number): boolean => isFinite(n)
export const ratio = (a: number, b: number): boolean => isFinite(a / b)
export const huge = (n: number): boolean => isFinite((n > 0 ? 1e308 : n) * 10)
