/** Lenient SNBT parser: compounds, lists, typed arrays, quoted/bare strings, numbers with b/s/l/f/d suffixes, booleans. */
export function parseSnbt(src: string): unknown {
  let i = 0;
  const fail = (msg: string): never => {
    throw new SyntaxError(`SNBT: ${msg} at position ${i}`);
  };
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const take = (re: RegExp) => {
    const start = i;
    while (i < src.length && re.test(src[i])) i++;
    return src.slice(start, i);
  };

  function quoted(): string {
    const q = src[i++];
    let out = '';
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') i++;
      out += src[i++];
    }
    if (src[i] !== q) fail('unterminated string');
    i++;
    return out;
  }

  function compound(): Record<string, unknown> {
    i++;
    const out: Record<string, unknown> = {};
    ws();
    if (src[i] === '}') {
      i++;
      return out;
    }
    for (;;) {
      ws();
      const key = src[i] === '"' || src[i] === "'" ? quoted() : take(/[A-Za-z0-9_\-.+]/);
      if (!key) fail('expected key');
      ws();
      if (src[i] !== ':') fail("expected ':'");
      i++;
      out[key] = value();
      ws();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === '}') { i++; return out; }
      fail("expected ',' or '}'");
    }
  }

  function list(): unknown[] {
    i++;
    ws();
    if (/[BIL]/.test(src[i] ?? '') && src[i + 1] === ';') i += 2;
    const out: unknown[] = [];
    ws();
    if (src[i] === ']') {
      i++;
      return out;
    }
    for (;;) {
      out.push(value());
      ws();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === ']') { i++; return out; }
      fail("expected ',' or ']'");
    }
  }

  function scalar(): unknown {
    const token = take(/[A-Za-z0-9_\-.+:/]/);
    if (!token) fail('unexpected character');
    if (token === 'true') return true;
    if (token === 'false') return false;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[bBsSlLfFdD]?$/.exec(token);
    return m ? Number(m[1]) : token;
  }

  function value(): unknown {
    ws();
    const c = src[i];
    if (c === '{') return compound();
    if (c === '[') return list();
    if (c === '"' || c === "'") return quoted();
    return scalar();
  }

  const result = value();
  ws();
  if (i !== src.length) fail('trailing characters');
  return result;
}
