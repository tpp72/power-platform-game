import "server-only";

export type FormulaLanguage = "dax" | "powerfx";
/** The text is not a formula this game can read. The player may fix it: it does not count as an answer. */
export class FormulaError extends Error {
  constructor(message: string, readonly position: number) { super(message); }
}

type Token = { kind: "number" | "string" | "name" | "quoted" | "column" | "op" | "end"; text: string; at: number };
type Node = { op: string; args: Node[] } | string;

const MAX_LENGTH = 1000;
const MAX_DEPTH = 40;
const OPERATORS = ["&&", "||", "<=", ">=", "<>", "==", "=", "<", ">", "+", "-", "*", "/", "^", "&", "!", "(", ")", "{", "}", "[", "]", ",", ";", ":", "."];
const PRECEDENCE: Record<string, number> = {
  "||": 1, "&&": 2, "=": 3, "<>": 3, "<": 3, ">": 3, "<=": 3, ">=": 3, in: 3, "&": 4, "+": 5, "-": 5, "*": 6, "/": 6, "^": 7,
};
const COMMUTATIVE = new Set(["||", "&&", "=", "<>", "+", "*"]);
const ASSOCIATIVE = new Set(["||", "&&", "+", "*", "&"]);
const WORD_OPERATORS: Record<string, string> = { and: "&&", or: "||", in: "in" };

function tokenize(source: string, language: FormulaLanguage): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const push = (kind: Token["kind"], text: string, length: number) => {
    tokens.push({ kind, text, at });
    at += length;
  };
  /** Text up to the closing mark, where a doubled mark stands for itself. */
  const quoted = (close: string): { text: string; length: number } => {
    let text = "";
    for (let i = at + 1; i < source.length; i++) {
      if (source[i] !== close) text += source[i];
      else if (source[i + 1] === close) { text += close; i++; }
      else return { text, length: i + 1 - at };
    }
    throw new FormulaError(`ไม่มี ${close} ปิดท้าย`, at);
  };
  while (at < source.length) {
    const rest = source.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) { at += space[0].length; continue; }
    const number = /^\d+(\.\d+)?/.exec(rest);
    if (number) { push("number", String(Number(number[0])), number[0].length); continue; }
    const name = /^[\p{L}_][\p{L}\p{M}\p{Nd}_]*/u.exec(rest);
    if (name) { push("name", name[0], name[0].length); continue; }
    if (rest[0] === '"') { const { text, length } = quoted('"'); push("string", text, length); continue; }
    if (rest[0] === "'") { const { text, length } = quoted("'"); push("quoted", text, length); continue; }
    if (rest[0] === "[" && language === "dax") { const { text, length } = quoted("]"); push("column", text.trim(), length); continue; }
    const operator = OPERATORS.find((op) => rest.startsWith(op));
    if (!operator) throw new FormulaError(`ใช้เครื่องหมาย ${[...rest][0]} ในสูตรไม่ได้`, at);
    push("op", operator, operator.length);
  }
  tokens.push({ kind: "end", text: "", at: source.length });
  return tokens;
}

/** Reads a formula into a tree. Nothing is ever executed. */
class Parser {
  private i = 0;
  private depth = 0;
  private readonly functions: Set<string> | null;
  constructor(private readonly tokens: Token[], private readonly language: FormulaLanguage, functions?: string[]) {
    this.functions = functions?.length ? new Set(functions.map((name) => name.toLowerCase())) : null;
  }

  private get token(): Token { return this.tokens[this.i]!; }
  private is(op: string): boolean { return this.token.kind === "op" && this.token.text === op; }
  private take(op: string): boolean {
    if (!this.is(op)) return false;
    this.i++;
    return true;
  }
  private expect(op: string): void {
    if (!this.take(op)) throw new FormulaError(this.token.kind === "end" ? `สูตรยังไม่จบ ขาด ${op}` : `ตรงนี้ควรเป็น ${op}`, this.token.at);
  }

  parse(): Node {
    const node = this.chain();
    if (this.token.kind !== "end") throw new FormulaError(`ไม่คาดว่าจะพบ ${this.token.text} ตรงนี้`, this.token.at);
    return node;
  }

  /** Power Fx runs several actions separated by semicolons. */
  private chain(): Node {
    const steps = [this.expression(0)];
    while (this.language === "powerfx" && this.take(";")) {
      if (this.token.kind === "end" || this.is(")") || this.is(",")) break;
      steps.push(this.expression(0));
    }
    return steps.length === 1 ? steps[0]! : { op: ";", args: steps };
  }

  private infix(): string | null {
    const { kind, text } = this.token;
    if (kind === "op") return text === "==" ? "=" : text in PRECEDENCE ? text : null;
    return kind === "name" ? (WORD_OPERATORS[text.toLowerCase()] ?? null) : null;
  }

  private expression(minimum: number): Node {
    if (++this.depth > MAX_DEPTH) throw new FormulaError("สูตรซ้อนกันลึกเกินไป", this.token.at);
    let left = this.unary();
    for (let op = this.infix(); op !== null && PRECEDENCE[op]! > minimum; op = this.infix()) {
      this.i++;
      left = binary(op, left, this.expression(PRECEDENCE[op]!));
    }
    this.depth--;
    return left;
  }

  private unary(): Node {
    if (++this.depth > MAX_DEPTH) throw new FormulaError("สูตรซ้อนกันลึกเกินไป", this.token.at);
    let node: Node;
    if (this.take("-")) node = { op: "neg", args: [this.unary()] };
    else if (this.take("+")) node = this.unary();
    else if (this.take("!")) node = { op: "not", args: [this.unary()] };
    else node = this.members(this.primary());
    this.depth--;
    return node;
  }

  private members(node: Node): Node {
    let result = node;
    while (this.take(".")) {
      const { kind, text, at } = this.token;
      if (kind !== "name" && kind !== "quoted") throw new FormulaError("หลังจุดต้องเป็นชื่อ", at);
      this.i++;
      result = { op: ".", args: [result, `name:${text.toLowerCase()}`] };
    }
    return result;
  }

  private primary(): Node {
    const token = this.token;
    this.i++;
    switch (token.kind) {
      case "number": return `number:${token.text}`;
      case "string": return `string:${token.text}`;
      case "column": return `[${token.text.toLowerCase()}]`;
      case "quoted": case "name": return this.named(token);
      case "op":
        if (token.text === "(") {
          const inner = this.expression(0);
          this.expect(")");
          return inner;
        }
        if (token.text === "{") return this.language === "powerfx" ? this.record() : { op: "set", args: this.list("}") };
        if (token.text === "[") return { op: "table", args: this.list("]") };
    }
    throw new FormulaError(token.kind === "end" ? "สูตรยังไม่จบ" : `ไม่คาดว่าจะพบ ${token.text} ตรงนี้`, token.at);
  }

  private named(token: Token): Node {
    const name = token.text.toLowerCase();
    if (token.kind === "name" && this.take("(")) {
      if (this.functions && !this.functions.has(name)) {
        throw new FormulaError(`ภารกิจนี้ไม่ได้ใช้ฟังก์ชัน ${token.text}`, token.at);
      }
      const args = this.list(")");
      if (name === "and" && args.length > 1) return args.reduce((a, b) => binary("&&", a, b));
      if (name === "or" && args.length > 1) return args.reduce((a, b) => binary("||", a, b));
      if (name === "not" && args.length === 1) return { op: "not", args };
      return { op: `call:${name}`, args };
    }
    // Sales[Amount] and 'Sales'[Amount] name the same column.
    if (this.token.kind === "column") {
      const column = this.token.text.toLowerCase();
      this.i++;
      return `${name}[${column}]`;
    }
    return `name:${name}`;
  }

  private list(close: string): Node[] {
    const items: Node[] = [];
    if (this.take(close)) return items;
    do items.push(this.chain()); while (this.take(","));
    this.expect(close);
    return items;
  }

  private record(): Node {
    const fields: Node[] = [];
    if (this.take("}")) return { op: "record", args: fields };
    do {
      const { kind, text, at } = this.token;
      if (kind !== "name" && kind !== "quoted") throw new FormulaError("ตรงนี้ควรเป็นชื่อฟิลด์", at);
      this.i++;
      this.expect(":");
      fields.push({ op: `field:${text.toLowerCase()}`, args: [this.expression(0)] });
    } while (this.take(","));
    this.expect("}");
    return { op: "record", args: sorted(fields) };
  }
}

const sorted = (nodes: Node[]): Node[] => {
  const keyed = nodes.map((node) => ({ node, key: JSON.stringify(node) }));
  return keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map(({ node }) => node);
};

/** Puts forms that always mean the same thing into one shape: a+b and b+a, a>b and b<a. */
function binary(op: string, left: Node, right: Node): Node {
  if (op === ">") return { op: "<", args: [right, left] };
  if (op === ">=") return { op: "<=", args: [right, left] };
  const flat = (node: Node): Node[] => (ASSOCIATIVE.has(op) && typeof node !== "string" && node.op === op ? node.args : [node]);
  const args = [...flat(left), ...flat(right)];
  return { op, args: COMMUTATIVE.has(op) ? sorted(args) : args };
}

export interface FormulaRules { language: FormulaLanguage; functions?: string[]; name?: string }

/** Two formulas with the same key are the same answer. Throws FormulaError with the position of the mistake. */
export function formulaKey(source: string, { language, functions, name }: FormulaRules): string {
  if (source.length > MAX_LENGTH) throw new FormulaError("สูตรยาวเกินไป", MAX_LENGTH);
  // "ยอดขายรวม = SUM(…)" and a leading "=" are how the real programs show a formula.
  let start = /^\s*=(?!=)/.exec(source)?.[0].length ?? 0;
  if (name) {
    const prefix = /^\s*([^=]*?)\s*=/.exec(source);
    if (prefix && prefix[1]!.toLowerCase() === name.trim().toLowerCase()) start = prefix[0].length;
  }
  // Spaces keep positions equal to those in the text the player typed.
  const text = " ".repeat(start) + source.slice(start);
  return JSON.stringify(new Parser(tokenize(text, language), language, functions).parse());
}

/** Names of the functions a formula calls, as written. */
export function functionsIn(source: string, language: FormulaLanguage): string[] {
  const tokens = tokenize(source, language);
  return [...new Set(tokens.flatMap((token, i) =>
    (token.kind === "name" && tokens[i + 1]?.text === "(" && tokens[i + 1]?.kind === "op" ? [token.text] : [])))];
}
