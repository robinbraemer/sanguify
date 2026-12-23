// Finds inputs that take the original through all of its branches. It is run with a mark at each branch,
// inputs that reach a new one are kept, and the next ones are made from those and from the words in the code.
import RandExp from "randexp"
import ts from "typescript"

const S = ts.SyntaxKind
/** A place the original can come by. `outcome` is what a condition there gave. */
export interface Place { readonly file: string; readonly line: number; readonly within: string; readonly text: string; readonly outcome: boolean | undefined }

const COMPARES = new Set([S.EqualsEqualsEqualsToken, S.ExclamationEqualsEqualsToken, S.EqualsEqualsToken, S.ExclamationEqualsToken, S.LessThanToken, S.LessThanEqualsToken, S.GreaterThanToken, S.GreaterThanEqualsToken])
const RIGHT = new Set([S.AmpersandAmpersandToken, S.BarBarToken, S.QuestionQuestionToken])

/**
 * The text of a statement that says where it comes by: `__at(3)` for a branch, `__is(4, x)` for a question.
 * `__of(4, word)` is what the question is about, because every word of a list is a branch of its own.
 */
export const marked = (s: ts.Statement, checker: ts.TypeChecker, places: Place[]): string => {
  const src = s.getSourceFile(), text = src.text
  const within = ts.isVariableStatement(s) ? s.declarationList.declarations[0]!.name.getText() : (s as ts.FunctionDeclaration).name?.getText() ?? ""
  const place = (at: ts.Node, outcome?: boolean): number => {
    const start = at.getStart()
    return places.push({ file: src.fileName, line: src.getLineAndCharacterOfPosition(start).line + 1, within, text: text.slice(start, at.end).split("\n")[0]!.slice(0, 60), outcome }) - 1
  }
  const passing = (e: ts.Node, out: string): string => ` (__at(${place(e)}), ${out})`
  const block = (b: ts.Node, out: string): string => ts.isBlock(b) ? out.replace("{", () => `{ __at(${place(b)});`) : `{ __at(${place(b)}); ${out}\n}`
  const asks = (n: ts.Node): boolean => (ts.isBinaryExpression(n) && COMPARES.has(n.operatorToken.kind) || ts.isCallExpression(n)) && (checker.getNonNullableType(checker.getTypeAtLocation(n)).flags & ts.TypeFlags.BooleanLike) !== 0
  /** `table.get(word)` */
  const looksUp = (n: ts.Node): n is ts.CallExpression => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "get" && isText(n.arguments[0])
  const emit = (n: ts.Node): string => {
    if (ts.isTypeNode(n) || ts.isEnumDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return text.slice(n.pos, n.end)
    let out = "", at = n.pos
    ts.forEachChild(n, (c) => {
      if (c.pos < at) return
      out += text.slice(at, c.pos) + child(n, c, emit(c))
      at = c.end
    })
    out += text.slice(at, n.end)
    if (ts.isIfStatement(n) && !n.elseStatement) return `${out} else { __at(${place(n, false)}) }`
    if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && isText(n.argumentExpression)) {
      const from = out.indexOf("[")
      return `${out.slice(0, from)}[__in(${place(n)}, ${n.expression.text}, ${out.slice(from + 1)}`.replace(/\]$/, ")]")
    }
    if (looksUp(n)) return ` __got(${place(n)}, ${out})`
    if (asks(n)) { const yes = place(n, true); place(n, false); return ` __is(${yes}, ${out})` }
    return out
  }
  const isText = (e: ts.Node | undefined): boolean => e !== undefined && (checker.getTypeAtLocation(e).flags & ts.TypeFlags.StringLike) !== 0
  /** The part `c` of `n`, with a mark if it only runs sometimes. */
  const child = (n: ts.Node, c: ts.Node, out: string): string => {
    if (ts.isIfStatement(n) && (c === n.thenStatement || c === n.elseStatement)) return ` ${block(c, out)}`
    if (ts.isIterationStatement(n, false) && c === n.statement) return ` ${block(c, out)}`
    if (ts.isConditionalExpression(n) && (c === n.whenTrue || c === n.whenFalse)) return passing(c, out)
    if (ts.isBinaryExpression(n) && c === n.right && RIGHT.has(n.operatorToken.kind)) return passing(c, out)
    if (ts.isArrowFunction(n) && c === n.body && !ts.isBlock(c)) return passing(c, out)
    if (ts.isFunctionLike(n) && c === (n as ts.FunctionLikeDeclaration).body && ts.isBlock(c)) return block(c, out)
    if (ts.isSwitchStatement(n) && c === n.expression && isText(c)) {
      const cases = n.caseBlock.clauses.flatMap((x) => ts.isCaseClause(x) && ts.isStringLiteralLike(x.expression) ? [[x.expression.text, 1]] : [])
      return `__in(${place(c)}, ${JSON.stringify(Object.fromEntries(cases))}, ${out})`
    }
    if (ts.isCaseOrDefaultClause(n) && c === n.statements[0]) return ` __at(${place(n)}); ${out}`
    // the number is that of the question around it, which comes next
    if (ts.isCallExpression(n) && c === n.arguments[0] && (asks(n) || looksUp(n)) && isText(c) && !ts.isSpreadElement(c)) return ` __of(${out})`
    return out
  }
  return emit(s)
}

/** The texts, patterns and numbers a function mentions, or what it calls, in the order of the code: the keys to its branches. */
export interface Words { readonly texts: ReadonlyArray<string | RegExp>; readonly numbers: ReadonlyArray<number>; /** What JSON in a text has to be, by `schemas.ts`. */ readonly schemas: ReadonlyArray<number> }

export const wordsOf = (d: ts.Node, checker: ts.TypeChecker, inside: (f: ts.SourceFile) => boolean, schemaOf: (n: ts.Node) => number | undefined): Words => {
  const schemas = new Set<number>(), texts = new Set<string | RegExp>(), numbers = new Set<number>(), seen = new Set<ts.Node>()
  const visit = (n: ts.Node): void => {
    if (ts.isTypeNode(n)) return
    const schema = schemaOf(n)
    if (schema !== undefined) schemas.add(schema)
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) { if (n.text) texts.add(n.text) }
    else if (ts.isNumericLiteral(n)) numbers.add(Number(n.text))
    else if (ts.isRegularExpressionLiteral(n)) { const end = n.text.lastIndexOf("/"); texts.add(new RegExp(n.text.slice(1, end), n.text.slice(end + 1))) }
    // a table is asked for its keys
    else if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name)) texts.add(n.name.text)
    else if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
      const s = checker.getSymbolAtLocation(n), of = s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s, to = of?.valueDeclaration
      if (to && (ts.isVariableDeclaration(to) || ts.isFunctionDeclaration(to)) && inside(to.getSourceFile())) go(to)
    }
    ts.forEachChild(n, visit)
  }
  const go = (n: ts.Node): void => { if (!seen.has(n)) { seen.add(n); ts.forEachChild(n, visit) } }
  go(d)
  return { texts: [...texts], numbers: [...numbers], schemas: [...schemas] }
}

/** A text the pattern finds, if it is one that can be turned around. */
export const sample = (pattern: RegExp, int: (n: number) => number): string => {
  try {
    const r = new RandExp(pattern)
    r.max = 3
    r.randInt = (from: number, to: number) => from + int(to - from + 1)
    return r.gen()
  } catch { return "" }
}
