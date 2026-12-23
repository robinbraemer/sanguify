# sanguify

Sanguify moves existing code to native Blood. It converts what it can, leaves the rest to an agent, and compares both with the original. Today the agent writes most of a real project, so the comparison is what counts most. Effect 4 TypeScript is the first source language. Plain TypeScript, Kotlin, Java, Go and others are meant to follow.

There are two uses, and both have to work:

- **Move once.** The project is converted, an agent finishes what was refused, and people go on in Blood. They edit the result, so it has to be code they want to own.
- **Follow the original.** Others maintain the source, and it is converted again whenever it changes. The same input has to give the same output, and nothing may need edits inside generated files.

Most users arrive by giving an agent the link to this repository. The command, its messages and the README have to be enough for it.

Everything below follows from three promises to the user:

1. **Same behavior.** A converted program does what the original does.
2. **No guessing.** Code without an exact counterpart is refused with file, line and reason. A refusal is a good result, a wrong program is the worst one.
3. **Readable output.** The result looks like Blood a person would write.

## Commands

`blood` must be on the `PATH`.

```sh
bun run check                         # types only
bun run test                          # everything, needed before a commit; PART=1/3 runs a third of it
bun run compare test/programs/pure.ts # one program, function by function
bun run prove library/js/Array/at.ts  # entries of the library
bun run fuzz --seed 7                 # 60 random functions
```

## Rules

- **Start from a failing comparison.** To fix a bug or add a feature, first put the smallest TypeScript that shows it into `test/programs/`, then change the converter.
- **A function belongs in the library, not in the converter.** `library/` has a file for each, with its proof, and grows through the people who use sanguify. `CONTRIBUTING.md` has the rules. What stands somewhere as readable source, such as the pure functions of Effect, is read from there and gets no entry, unless the Blood would be ugly or slow. The converter only gets what entries can't be built from. If an entry can't be written, find the building block that is missing and add that.
- **What sanguify prints is read by agents.** A refusal says what to do next, so that nobody has to read this repository first.
- **The original decides what is right.** Compare against TypeScript, never against what the output should probably be.
- **Written code belongs to whoever wrote it.** Sanguify never changes a function in `gaps.blood`, uses it even if it could convert the original by now, and says so when it no longer fits.
- **A difference is a missing refusal.** The comparison is the safety net. What it catches has to be converted correctly or refused before it runs.
- **Refuse what you don't handle.** That includes options and extra arguments: an ignored option is a wrong program. Add the case to `test/refused.ts`.
- **Extend `test/fuzz.ts`** when a new expression is supported. Fixed examples miss combinations.
- **Check that a new test can fail.** Break the converter on purpose once and see the test notice.
- **No JavaScript runtime in the output.** Use Blood's standard library or write the code in place. The only exception is `exact/`, which formats floats like JavaScript and is copied into packages that need it. `--native` must work without it.
- **Never fix generated Blood in this repository**, `examples/*.blood` included. Change the converter and generate again.
- **Only Effect 4.** Older versions are refused, not supported.
- **The picture in the README** comes from `docs/how-it-works.html`. `bun run diagram` renders it.
- **The README sells the finished tool with real output.** A visitor should get the value in the first lines. Its terminal output, code, numbers and support table come from real runs, and what doesn't work yet is said so. After a change to the output, copy `out/orders/main.blood` to `examples/orders.blood` and update the excerpt.
- Use Bun, not npm. Use Effect in TypeScript where it handles errors or resources.

## Design

`docs/how-it-works.html` shows the parts. Where the code doesn't separate them yet, a change should move it closer.

- **The checker belongs to the language.** Its own compiler knows the types. Use it, never rewrite it, and ask in batches: a few lines of code raise thousands of questions.
- **One adapter per language.** It reads what the code means, not only its types: what a function needs, how it fails, how a division rounds, who shares an object. It also runs the original for the comparison.
- **One core for all languages.** It decides on numbers, borrowing and layout, and prints. Nothing in it knows the source language, and what the adapter hands over must fit more than one.
- **Gaps instead of a stop.** Convert every function that can be converted and report all refusals at once. What an agent writes for a gap lives in a file of its own, survives the next conversion and is compared like the rest.
- **A tree, not text.** The core builds a tree of Blood code and a printer lays it out. The tree is our own: the one in Blood's `compiler/syntax` has no `+=` or `..=`, because its parser rewrites them, and it can't be used without the whole compiler. Look again when Blood offers it as a package. Don't add code that inspects generated strings.
- **A small core.** It has building blocks, not functions of some library. A generic function, Effect's own included, is read once for each use, and equal copies are written once.
- **Blood wherever possible.** The core is Blood. The user's own `blood` builds it on first use, and it is kept until its source changes. Adapters should follow, talking to the checker as a separate process.

## Where JavaScript and Blood differ

These have all caused wrong results before:

- JavaScript hands on the same object, Blood copies or moves it. That is the same only if nobody changes it afterwards. Refuse the rest.
- A `number` can be `NaN`, infinite or `-0`, an `i64` can't. `1 / -0` makes the lost sign visible. Convert the operands to `f64` before an operation, not its result afterwards.
- `Math.floor` and its relatives give an integer only if their operand is certainly finite.
- `Math.max` returns `NaN` if any argument is `NaN`. In Blood that is `std.f64.maximum`, not `std.num.max`.
- `s.length` counts UTF-16 units, Blood's `len()` counts bytes.
- `trim`, `split("")`, `toUpperCase` and `toLowerCase` exist in both and disagree about some characters.
- Blood prints `5.0`, JavaScript prints `5`.

## Where Effect and Blood differ

- Effect runs an effect until it waits and stops the others once their result isn't needed. Blood runs them on threads and only cuts a `sleep` short. The order of output, the winner of a race and the first error can differ, sometimes only in one run out of twenty.
- `Effect.raceFirst` is Blood's `race`. `Effect.race` waits for a success, and if both sides fail it reports the earliest error, while Blood's `race_ok` reports the first one in the code.
- `Effect.repeat` with a schedule returns the schedule's output, with `{ times }` the effect's.
- Blood catch arms for errors that can't happen are rejected.
- An `Option` counts as an effect at run time. Decide by the type.

## Working with Blood

- Some things the compiler accepts but can't build: a function that calls itself through a closure (a method can), and a derived JSON reader for an enum with more than about 30 cases (write it by hand).
- Blood is pre-alpha and changes. `blood guide TOPIC` describes the installed version.
- A number without a typed neighbor needs a suffix: `4i64 % 3`, `0.5f64 > 0.5`.
- A function that takes a closure needs `@inline` if that closure has closures of its own, and `@inline` allows only one place that runs it.
- Closures can't be stored. Effects kept in a `const` are written out where they run, and passed effects become closure parameters.
- `blood test --seeds N` runs only the random tests, plain `blood test` only 8 random cases. Run both.
- `$` in a Blood string is written `$$`.
