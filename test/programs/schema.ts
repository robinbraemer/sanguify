import { Effect, Schema } from "effect"

const Address = Schema.Struct({ street: Schema.String, zip: Schema.optionalKey(Schema.String) })
export const User = Schema.Struct({
  name: Schema.String,
  age: Schema.Int,
  score: Schema.Number,
  admin: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  address: Address,
  others: Schema.Array(Address)
})
export type User = typeof User.Type

export const decodeUser = Schema.decodeUnknownEffect(Schema.fromJsonString(User))
export const nameOf = (text: string) => Effect.gen(function* () {
  const user = yield* decodeUser(text)
  return `${user.name} ${user.age} ${user.address.street} ${user.others.length}`
})
export const why = (text: string) => decodeUser(text).pipe(Effect.map((u) => u.tags.length), Effect.catchTag("SchemaError", (e) => Effect.succeed(e.message.length)))
export const inline = (text: string) => Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.Number)))(text).pipe(Effect.map((xs) => xs.length))
export const message = (text: string) => decodeUser(text).pipe(Effect.map((u) => u.name), Effect.catch((e) => Effect.succeed(e.message)))

// What a value has to be besides its type. Every check has its own message, and the first that fails is the one that is told.
const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))
const Server = Schema.Struct({
  host: Schema.NonEmptyString,
  port: Port,
  load: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThan(1.5)),
  code: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(4)),
  name: Schema.String.check(Schema.isMaxCodePoints(3, { message: "too long" })),
  half: Schema.Int.check(Schema.isGreaterThan(0.5)),
  replicas: Schema.Array(Schema.Struct({ id: Schema.Int })).check(Schema.isMinLength(1), Schema.isMaxLength(2))
})
export const server = Schema.decodeUnknownEffect(Schema.fromJsonString(Server))
export const load = (text: string) => server(text).pipe(Effect.map((s) => s.load + s.port + s.replicas.length))

// `null`, what may be missing, and both at once
const Level = Schema.Literals(["low", "high"])
const Note = Schema.Struct({
  by: Schema.NullOr(Schema.String),
  at: Schema.optional(Schema.Number),
  both: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  level: Level,
  maybe: Schema.NullOr(Level),
  either: Schema.optional(Schema.Literals(["a", "b\"c"])),
  kind: Schema.Literal("note"),
  reply: Schema.NullOr(Schema.Struct({ text: Schema.NonEmptyString })),
  more: Schema.optional(Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Boolean))))
})
export const note = Schema.decodeUnknownEffect(Schema.fromJsonString(Note))
export const by = (text: string) => note(text).pipe(Effect.map((n) => `${n.by ?? "nobody"} ${n.at ?? 0} ${n.level} ${n.reply === null ? "-" : n.reply.text}`))

// one of several
const Circle = Schema.TaggedStruct("Circle", { radius: Schema.Number })
const Box = Schema.TaggedStruct("Box", { width: Schema.Number, height: Schema.Number, label: Schema.optional(Schema.String) })
const Shape = Schema.Union([Circle, Box, Schema.TaggedStruct("Dot", {})])
type Shape = typeof Shape.Type
export const area = (s: Shape): number => s._tag === "Circle" ? s.radius * s.radius * 3 : s._tag === "Box" ? s.width * s.height : 0
export const shapes = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.NullOr(Shape))))
export const shape = Schema.decodeUnknownEffect(Schema.fromJsonString(Shape))
const Case = Schema.Struct({ one: Schema.optional(Schema.NullOr(Circle)), other: Schema.NullOr(Circle), bark: Schema.optionalKey(Schema.Union([Schema.Struct({ is: Schema.Literal("bark"), loud: Schema.Boolean })])) })
export const inCase = Schema.decodeUnknownEffect(Schema.fromJsonString(Case))
export const circle = Schema.decodeUnknownEffect(Schema.fromJsonString(Circle))

// a class is read like its fields
class Pet extends Schema.Class<Pet>("Pet")({ name: Schema.NonEmptyString, age: Schema.optionalKey(Schema.Int) }) {}
class Bark extends Schema.TaggedClass<Bark>()("Bark", { loud: Schema.Boolean }) {}
const Owner = Schema.Struct({ pets: Schema.Array(Pet), last: Schema.NullOr(Pet), said: Schema.Array(Bark) })
export const owner = Schema.decodeUnknownEffect(Schema.fromJsonString(Owner))
export const oldest = (text: string) => owner(text).pipe(Effect.map((o) => o.pets.map((p) => `${p.name} ${p.age ?? 0}`)))

// a schema that contains itself, and what annotations change
interface Tree { readonly v: number; readonly kids: ReadonlyArray<Tree> }
const Tree: Schema.Codec<Tree> = Schema.Struct({ v: Schema.Number, kids: Schema.Array(Schema.suspend(() => Tree)) })
export const tree = Schema.decodeUnknownEffect(Schema.fromJsonString(Tree))
const Named = Schema.Struct({ id: Schema.String.pipe(Schema.brand("Id")).annotateKey({ messageMissingKey: "id is needed" }), to: Schema.Struct({ x: Schema.Number }).annotate({ message: "no place" }) }).annotate({ identifier: "Named" })
export const named = Schema.decodeUnknownEffect(Schema.fromJsonString(Named))
