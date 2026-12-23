// What the adapter hands to the core: the shapes of core/model.blood, as they look in JSON.

export type Type =
  | "Unit" | "Never" | "Bool" | "Text"
  | { readonly Number: { readonly slot: number } }
  | { readonly Option: { readonly of: Type } }
  | { readonly List: { readonly of: Type } }
  | { readonly Tuple: { readonly items: ReadonlyArray<Type> } }
  | { readonly Result: { readonly value: Type; readonly error: Type } }
  | { readonly Named: { readonly name: string } }
  | { readonly Code: { readonly takes: ReadonlyArray<Type>; readonly value: Type; readonly errors: ReadonlyArray<string> } }

export interface Member { readonly name: string; readonly ty: Type }
export interface TypeDecl { readonly name: string; readonly union: boolean; readonly cases: ReadonlyArray<{ readonly name: string; readonly fields: ReadonlyArray<Member> }> }
export interface Param { readonly id: number; readonly name: string; readonly ty: Type }
export interface Function {
  readonly name: string; readonly file: string; readonly line: number; readonly params: ReadonlyArray<Param>; readonly result: Type
  readonly fails: ReadonlyArray<string>; readonly needs: ReadonlyArray<string>; readonly body: Expr; readonly constant: boolean; readonly public: boolean; readonly generic: string | null
}
export interface Operation { readonly name: string; readonly params: ReadonlyArray<Member>; readonly result: Type; readonly fails: ReadonlyArray<string> }
export interface Service { readonly name: string; readonly operations: ReadonlyArray<Operation> }
export interface Layer { readonly name: string; readonly service: string; readonly operations: ReadonlyArray<Function> }
export interface Program {
  readonly name: string; readonly native: boolean; readonly types: ReadonlyArray<TypeDecl>; readonly services: ReadonlyArray<Service>
  readonly layers: ReadonlyArray<Layer>; readonly functions: ReadonlyArray<Function>
  /** How records are read from JSON. */
  readonly readers: ReadonlyArray<JsonReader>
  /** Functions of the program that somebody wrote in Blood. */
  readonly written: ReadonlyArray<Written>; readonly next: number
}
/** The signature of a function written in Blood, with the types as they stand there. */
export interface Written { readonly name: string; readonly takes: ReadonlyArray<string>; readonly changes: ReadonlyArray<boolean>; readonly gives: string; readonly needs: ReadonlyArray<string>; readonly fails: ReadonlyArray<string> }

/** Reads the type `ty` from an object. A union has several cases, and the field `tag` says which one it is. */
export interface JsonReader { readonly name: string; readonly ty: Type; readonly tag: { readonly name: string; readonly wrong: string } | null; readonly cases: ReadonlyArray<Fields> }
/** `before` is looked at and forgotten: a tag that is always the same. */
export interface Fields { readonly name: string; readonly before: ReadonlyArray<Entry>; readonly fields: ReadonlyArray<Entry> }
/** `missing` is said if the field isn't there. Without that it is optional. */
export interface Entry { readonly name: string; readonly missing: string | null; readonly want: Want }
/** What a value in JSON has to be, and what is said if it isn't. The checks run in order. */
export interface Want { readonly what: "Text" | "Number" | "Bool" | { readonly List: { readonly of: Want } } | { readonly Read: { readonly reader: string; /** A field that has to say that it is this one before anything else is looked at. */ readonly only: { readonly name: string; readonly text: string; readonly wrong: string } | null } } | { readonly Maybe: { readonly of: Want } }; readonly wrong: string; readonly checks: ReadonlyArray<{ readonly rules: ReadonlyArray<Rule>; readonly wrong: string }> }
export type Rule = "Whole" | "Finite" | { readonly [K in "Than" | "Length" | "Characters"]?: { readonly op: Op; readonly to: string } } | { readonly OneOf: { readonly texts: ReadonlyArray<string> } }

export interface Expr { readonly id: number; readonly line: number; readonly ty: Type; readonly kind: Kind }
export interface Given { readonly name: string; readonly value: Expr }
export interface Arm { readonly pattern: Pattern; readonly body: Expr }
export interface Handler { readonly error: string; readonly bind: Param; readonly body: Expr }
export type Pattern = "Any" | "None" | { readonly Some: { readonly bind: Param } } | { readonly Ok: { readonly bind: Param } } | { readonly Err: { readonly bind: Param } } | { readonly Case: { readonly name: string; readonly bind: Param } }
export type Op = "Add" | "Subtract" | "Multiply" | "Divide" | "Remainder" | "Less" | "LessEqual" | "Greater" | "GreaterEqual" | "Equal" | "NotEqual" | "And" | "Or"
export type MathOp = "Floor" | "Ceil" | "Trunc" | "Round" | "Sqrt" | "Abs" | "Max" | "Min" | "IsInteger" | "IsFinite"

interface Kinds {
  Bool: { value: boolean }; Number: { text: string }; Text: { value: string }; Join: { parts: ReadonlyArray<Expr> }
  Var: { id: number }; Field: { of: Expr; name: string }; Part: { of: Expr; at: number }; Index: { of: Expr; at: Expr }
  Call: { name: string; args: ReadonlyArray<Expr> }; Elsewhere: { changes: ReadonlyArray<number>; needs: ReadonlyArray<string> }; Native: { path: string; takes: ReadonlyArray<Type>; gives: Type; args: ReadonlyArray<Expr> }; Run: { id: number; args: ReadonlyArray<Expr> }; Lambda: { params: ReadonlyArray<Param>; body: Expr }; Operation: { service: string; name: string; args: ReadonlyArray<Expr> }
  Not: { of: Expr }; Negate: { of: Expr }; Binary: { op: Op; left: Expr; right: Expr }; Math: { op: MathOp; args: ReadonlyArray<Expr> }
  Record: { name: string; fields: ReadonlyArray<Given>; base: Expr | null }; Case: { name: string; fields: ReadonlyArray<Given> }
  List: { items: ReadonlyArray<{ readonly spread: boolean; readonly value: Expr }> }; Tuple: { items: ReadonlyArray<Expr> }
  Some: { value: Expr }; Ok: { value: Expr }; Err: { value: Expr }
  If: { cond: Expr; yes: Expr; no: Expr | null }; Match: { of: Expr; arms: ReadonlyArray<Arm> }; Default: { of: Expr; other: Expr }
  Block: { steps: ReadonlyArray<Expr> }; Let: { bind: Param; value: Expr }; Set: { place: Expr; op: Op | null; value: Expr }; Return: { value: Expr }
  While: { cond: Expr; body: Expr }; Count: { bind: Param; from: Expr; to: Expr; last: boolean; body: Expr }; Each: { bind: Param; of: Expr; body: Expr }
  Append: { list: Expr; value: Expr }; Map: { of: Expr; bind: Param; body: Expr }; Filter: { of: Expr; bind: Param; body: Expr }
  Fold: { of: Expr; start: Expr; total: Param; bind: Param; body: Expr }; AnyOf: { of: Expr; bind: Param; body: Expr }; AllOf: { of: Expr; bind: Param; body: Expr }
  Contains: { of: Expr; value: Expr }; Length: { of: Expr }; TextLength: { of: Expr }
  Print: { text: Expr }; Fail: { error: Expr }; Attempt: { body: Expr; handlers: ReadonlyArray<Handler>; rest: "Pass" | { readonly Cover: { readonly value: Expr } } }
  Retry: { times: Expr; body: Expr }; Finally: { action: Expr; body: Expr }; Provide: { layers: ReadonlyArray<string>; body: Expr }; Sleep: { milliseconds: Expr }
  Together: { parts: ReadonlyArray<Expr> }; EachTogether: { of: Expr; bind: Param; body: Expr; limit: Expr | null }; Race: { first: Expr; second: Expr }
  Decode: { text: Expr; want: Want; invalid: string; error: string }
}
export type Kind = "Unit" | "None" | "Break" | "Continue" | { readonly [K in keyof Kinds]: { readonly [P in K]: Readonly<Kinds[K]> } }[keyof Kinds]

/** `missing` names the entry of the library that would have converted it. */
export interface Refusal { readonly file: string; readonly line: number; readonly why: string; readonly within: string; readonly missing?: string }
/** Slot 0 is an integer, slot 1 a float. */
export interface Signature {
  readonly name: string; readonly blood: string; readonly params: ReadonlyArray<{ readonly ty: Type; readonly changes: boolean }>; readonly result: Type
  readonly fails: ReadonlyArray<string>; readonly needs: ReadonlyArray<string>; readonly prints: boolean
}
export interface Converted {
  readonly text: string; readonly exact: boolean; readonly reads: boolean; readonly refused: ReadonlyArray<Refusal>
  readonly types: ReadonlyArray<TypeDecl>; readonly functions: ReadonlyArray<Signature>
  /** Functions that are still to write, and how they have to begin. */
  /** Functions written in Blood that don't fit the program any more. */
  readonly unfit: ReadonlyArray<Refusal>
  readonly gaps: ReadonlyArray<{ readonly name: string; readonly blood: string; readonly head: string }>
  /** What the fields of the types are called in Blood. */
  readonly fields: ReadonlyArray<{ readonly name: string; readonly blood: string }>
}
