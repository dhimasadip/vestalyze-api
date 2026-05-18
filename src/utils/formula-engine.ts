// Plan §9: formula engine for user-defined and built-in financial formulas.
// PEMDAS precedence, right-associative `^`, basic math functions, null propagation
// when any input variable resolves to null (PRD F-09).

export const MAX_EXPRESSION_LENGTH = 500;
export const MAX_AST_DEPTH = 50;

export class FormulaError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'FormulaError';
  }
}

type BinaryOp = '+' | '-' | '*' | '/' | '^';
type UnaryOp = '-';

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; name: string }
  | { type: 'op'; op: BinaryOp }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

export type AstNode =
  | { type: 'num'; value: number }
  | { type: 'var'; name: string }
  | { type: 'binary'; op: BinaryOp; left: AstNode; right: AstNode }
  | { type: 'unary'; op: UnaryOp; operand: AstNode }
  | { type: 'call'; name: string; args: AstNode[] };

const KNOWN_FUNCTIONS = new Set(['SQRT', 'POWER', 'ABS', 'MIN', 'MAX', 'AVG', 'IF', 'LOG', 'EXP']);

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i]!;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (c === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (c === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (c === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (c === '+' || c === '-' || c === '*' || c === '/' || c === '^') {
      tokens.push({ type: 'op', op: c });
      i++;
      continue;
    }
    if ((c >= '0' && c <= '9') || c === '.') {
      let j = i;
      let seenDot = false;
      while (j < expr.length) {
        const cc = expr[j]!;
        if (cc >= '0' && cc <= '9') {
          j++;
          continue;
        }
        if (cc === '.' && !seenDot) {
          seenDot = true;
          j++;
          continue;
        }
        break;
      }
      const raw = expr.slice(i, j);
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new FormulaError('INVALID_NUMBER', `Angka tidak valid: '${raw}'`);
      }
      tokens.push({ type: 'num', value });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j]!)) j++;
      tokens.push({ type: 'ident', name: expr.slice(i, j) });
      i = j;
      continue;
    }
    throw new FormulaError('UNEXPECTED_CHAR', `Karakter tidak dikenal '${c}' di posisi ${i}`);
  }
  return tokens;
}

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const t = this.tokens[this.pos];
    if (!t) throw new FormulaError('UNEXPECTED_END', 'Akhir ekspresi tidak terduga');
    this.pos++;
    return t;
  }

  private expect(type: Token['type']): Token {
    const t = this.consume();
    if (t.type !== type) {
      throw new FormulaError('UNEXPECTED_TOKEN', `Mengharapkan ${type}`);
    }
    return t;
  }

  parse(): AstNode {
    const node = this.parseAdditive();
    if (this.peek()) {
      throw new FormulaError('TRAILING_TOKENS', 'Ada token tersisa setelah ekspresi');
    }
    return node;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    let next = this.peek();
    while (next && next.type === 'op' && (next.op === '+' || next.op === '-')) {
      const op = (this.consume() as { type: 'op'; op: BinaryOp }).op;
      const right = this.parseMultiplicative();
      left = { type: 'binary', op, left, right };
      next = this.peek();
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parsePower();
    let next = this.peek();
    while (next && next.type === 'op' && (next.op === '*' || next.op === '/')) {
      const op = (this.consume() as { type: 'op'; op: BinaryOp }).op;
      const right = this.parsePower();
      left = { type: 'binary', op, left, right };
      next = this.peek();
    }
    return left;
  }

  private parsePower(): AstNode {
    const base = this.parseUnary();
    const next = this.peek();
    if (next && next.type === 'op' && next.op === '^') {
      this.consume();
      const exp = this.parsePower(); // right-associative
      return { type: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  }

  private parseUnary(): AstNode {
    const next = this.peek();
    if (next && next.type === 'op' && next.op === '-') {
      this.consume();
      return { type: 'unary', op: '-', operand: this.parseUnary() };
    }
    if (next && next.type === 'op' && next.op === '+') {
      this.consume();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const tok = this.peek();
    if (!tok) throw new FormulaError('UNEXPECTED_END', 'Akhir ekspresi tidak terduga');

    if (tok.type === 'num') {
      this.consume();
      return { type: 'num', value: tok.value };
    }

    if (tok.type === 'ident') {
      this.consume();
      const after = this.peek();
      if (after && after.type === 'lparen') {
        this.consume();
        const args: AstNode[] = [];
        if (this.peek()?.type !== 'rparen') {
          args.push(this.parseAdditive());
          while (this.peek()?.type === 'comma') {
            this.consume();
            args.push(this.parseAdditive());
          }
        }
        this.expect('rparen');
        const name = tok.name.toUpperCase();
        if (!KNOWN_FUNCTIONS.has(name)) {
          throw new FormulaError('UNKNOWN_FUNCTION', `Fungsi tidak dikenal: ${name}`);
        }
        return { type: 'call', name, args };
      }
      return { type: 'var', name: tok.name };
    }

    if (tok.type === 'lparen') {
      this.consume();
      const inner = this.parseAdditive();
      this.expect('rparen');
      return inner;
    }

    throw new FormulaError('UNEXPECTED_TOKEN', `Token tidak terduga`);
  }
}

function depth(node: AstNode): number {
  switch (node.type) {
    case 'num':
    case 'var':
      return 1;
    case 'unary':
      return 1 + depth(node.operand);
    case 'binary':
      return 1 + Math.max(depth(node.left), depth(node.right));
    case 'call':
      return 1 + node.args.reduce((m, a) => Math.max(m, depth(a)), 0);
  }
}

function collectIdentifiers(node: AstNode, out: Set<string>): void {
  switch (node.type) {
    case 'var':
      out.add(node.name);
      return;
    case 'unary':
      collectIdentifiers(node.operand, out);
      return;
    case 'binary':
      collectIdentifiers(node.left, out);
      collectIdentifiers(node.right, out);
      return;
    case 'call':
      for (const a of node.args) collectIdentifiers(a, out);
      return;
    case 'num':
      return;
  }
}

export interface CompiledFormula {
  ast: AstNode;
  identifiers: string[];
}

export function compileFormula(expression: string): CompiledFormula {
  if (typeof expression !== 'string') {
    throw new FormulaError('INVALID_INPUT', 'Ekspresi harus berupa string');
  }
  const trimmed = expression.trim();
  if (trimmed.length === 0) {
    throw new FormulaError('EMPTY_EXPRESSION', 'Ekspresi tidak boleh kosong');
  }
  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    throw new FormulaError(
      'EXPRESSION_TOO_LONG',
      `Maksimal ${MAX_EXPRESSION_LENGTH} karakter`,
    );
  }
  const tokens = tokenize(trimmed);
  const ast = new Parser(tokens).parse();
  if (depth(ast) > MAX_AST_DEPTH) {
    throw new FormulaError('EXPRESSION_TOO_DEEP', `Maksimal kedalaman ${MAX_AST_DEPTH}`);
  }
  const idents = new Set<string>();
  collectIdentifiers(ast, idents);
  return { ast, identifiers: Array.from(idents) };
}

export interface VariableResolver {
  resolve(name: string): number | null;
}

export interface EvalResult {
  value: number | null;
  missing: string[];
}

function callFunction(
  name: string,
  args: AstNode[],
  walk: (n: AstNode) => number | null,
): number | null {
  switch (name) {
    case 'SQRT': {
      const x = walk(args[0]!);
      return x === null || x < 0 ? null : Math.sqrt(x);
    }
    case 'POWER': {
      const a = walk(args[0]!);
      const b = walk(args[1]!);
      if (a === null || b === null) return null;
      const r = Math.pow(a, b);
      return Number.isFinite(r) ? r : null;
    }
    case 'ABS': {
      const x = walk(args[0]!);
      return x === null ? null : Math.abs(x);
    }
    case 'MIN':
    case 'MAX':
    case 'AVG': {
      const vals = args.map(walk);
      if (vals.some((v) => v === null)) return null;
      const nums = vals as number[];
      if (nums.length === 0) return null;
      if (name === 'MIN') return Math.min(...nums);
      if (name === 'MAX') return Math.max(...nums);
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    }
    case 'IF': {
      const cond = walk(args[0]!);
      if (cond === null) return null;
      return cond !== 0 ? walk(args[1]!) : walk(args[2]!);
    }
    case 'LOG': {
      const x = walk(args[0]!);
      return x === null || x <= 0 ? null : Math.log(x);
    }
    case 'EXP': {
      const x = walk(args[0]!);
      if (x === null) return null;
      const r = Math.exp(x);
      return Number.isFinite(r) ? r : null;
    }
    default:
      throw new FormulaError('UNKNOWN_FUNCTION', `Fungsi tidak dikenal: ${name}`);
  }
}

export function evaluateAst(ast: AstNode, resolver: VariableResolver): EvalResult {
  const missing = new Set<string>();
  function walk(node: AstNode): number | null {
    switch (node.type) {
      case 'num':
        return node.value;
      case 'var': {
        const v = resolver.resolve(node.name);
        if (v === null || v === undefined || !Number.isFinite(v)) {
          missing.add(node.name);
          return null;
        }
        return v;
      }
      case 'unary': {
        const x = walk(node.operand);
        return x === null ? null : -x;
      }
      case 'binary': {
        const l = walk(node.left);
        const r = walk(node.right);
        if (l === null || r === null) return null;
        switch (node.op) {
          case '+':
            return l + r;
          case '-':
            return l - r;
          case '*':
            return l * r;
          case '/':
            return r === 0 ? null : l / r;
          case '^': {
            const v = Math.pow(l, r);
            return Number.isFinite(v) ? v : null;
          }
        }
        return null;
      }
      case 'call':
        return callFunction(node.name, node.args, walk);
    }
  }
  const value = walk(ast);
  return { value, missing: Array.from(missing) };
}

export function evaluateFormula(expression: string, resolver: VariableResolver): EvalResult {
  const { ast } = compileFormula(expression);
  return evaluateAst(ast, resolver);
}

// ---- Variable catalog (returned by GET /formulas/variables) ----

export type FormulaVariableSource = 'quote' | 'valuation' | 'fundamental';
export type FormulaVariableUnit = 'multiplier' | 'percent' | 'idr' | 'count';

export interface FormulaVariable {
  name: string;
  description: string;
  source: FormulaVariableSource;
  unit: FormulaVariableUnit;
}

export const FORMULA_VARIABLES: FormulaVariable[] = [
  { name: 'Price', description: 'Harga terakhir', source: 'quote', unit: 'idr' },
  { name: 'ChangePercent', description: 'Perubahan harga 1H (%)', source: 'quote', unit: 'percent' },
  { name: 'Volume', description: 'Volume transaksi', source: 'quote', unit: 'count' },
  { name: 'MktCap', description: 'Market capitalization', source: 'quote', unit: 'idr' },
  { name: 'PER', description: 'Price-to-Earnings Ratio', source: 'valuation', unit: 'multiplier' },
  { name: 'PBV', description: 'Price-to-Book Value', source: 'valuation', unit: 'multiplier' },
  { name: 'EVEbitda', description: 'EV / EBITDA', source: 'valuation', unit: 'multiplier' },
  { name: 'PSRatio', description: 'Price-to-Sales Ratio', source: 'valuation', unit: 'multiplier' },
  { name: 'EPS', description: 'Earnings per Share', source: 'fundamental', unit: 'idr' },
  { name: 'NetIncome', description: 'Laba bersih', source: 'fundamental', unit: 'idr' },
  { name: 'Revenue', description: 'Pendapatan', source: 'fundamental', unit: 'idr' },
  { name: 'GrossProfit', description: 'Laba kotor', source: 'fundamental', unit: 'idr' },
  { name: 'OperatingIncome', description: 'Laba usaha', source: 'fundamental', unit: 'idr' },
  { name: 'Equity', description: 'Ekuitas', source: 'fundamental', unit: 'idr' },
  { name: 'TotalAssets', description: 'Total aset', source: 'fundamental', unit: 'idr' },
  { name: 'TotalDebt', description: 'Total utang', source: 'fundamental', unit: 'idr' },
  { name: 'CurrentAssets', description: 'Aset lancar', source: 'fundamental', unit: 'idr' },
  {
    name: 'CurrentLiabilities',
    description: 'Liabilitas lancar',
    source: 'fundamental',
    unit: 'idr',
  },
  { name: 'OCF', description: 'Arus kas operasi', source: 'fundamental', unit: 'idr' },
  { name: 'DPS', description: 'Dividend per share', source: 'fundamental', unit: 'idr' },
];

const FUNDAMENTAL_FIELD_BY_VAR: Record<string, keyof FundamentalLikeRow> = {
  EPS: 'eps',
  NetIncome: 'netIncome',
  Revenue: 'revenue',
  GrossProfit: 'grossProfit',
  OperatingIncome: 'operatingIncome',
  Equity: 'equity',
  TotalAssets: 'totalAssets',
  TotalDebt: 'totalDebt',
  CurrentAssets: 'currentAssets',
  CurrentLiabilities: 'currentLiabilities',
  OCF: 'ocf',
  DPS: 'dividendPerShare',
};

interface FundamentalLikeRow {
  eps: number | null;
  netIncome: number | null;
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  equity: number | null;
  totalAssets: number | null;
  totalDebt: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  ocf: number | null;
  dividendPerShare: number | null;
}

export interface ResolverInputs {
  quote: { price: number; changePercent: number; volume: number; mktCap: number | null } | null;
  valuation: {
    per: number | null;
    pbv: number | null;
    evEbitda: number | null;
    psRatio: number | null;
  } | null;
  fundamental: FundamentalLikeRow | null;
}

export function buildResolver(inputs: ResolverInputs): VariableResolver {
  return {
    resolve(name: string): number | null {
      switch (name) {
        case 'Price':
          return inputs.quote?.price ?? null;
        case 'ChangePercent':
          return inputs.quote?.changePercent ?? null;
        case 'Volume':
          return inputs.quote?.volume ?? null;
        case 'MktCap':
          return inputs.quote?.mktCap ?? null;
        case 'PER':
          return inputs.valuation?.per ?? null;
        case 'PBV':
          return inputs.valuation?.pbv ?? null;
        case 'EVEbitda':
          return inputs.valuation?.evEbitda ?? null;
        case 'PSRatio':
          return inputs.valuation?.psRatio ?? null;
        default: {
          const field = FUNDAMENTAL_FIELD_BY_VAR[name];
          if (!field || !inputs.fundamental) return null;
          return inputs.fundamental[field];
        }
      }
    },
  };
}
