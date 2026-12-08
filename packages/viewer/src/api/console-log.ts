/** A piece of JSON text and what it is, for console-style colouring. */
export interface JsonToken { text: string; kind: 'key' | 'string' | 'number' | 'literal' | 'punct' }

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** Splits (valid) JSON text into coloured tokens; concatenating their text gives the input back unchanged. */
export function jsonTokens(text: string): JsonToken[] {
  const out: JsonToken[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), kind: 'punct' });
    if (m[1] !== undefined) {
      out.push({ text: m[1], kind: m[2] !== undefined ? 'key' : 'string' });
      if (m[2]) out.push({ text: m[2], kind: 'punct' });
    } else {
      out.push({ text: m[0], kind: /^[-\d]/.test(m[0]) ? 'number' : 'literal' });
    }
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), kind: 'punct' });
  return out;
}

/** One console line: dim time, a prompt, then the coloured JSON (text nodes only: event data is never HTML). */
export function consoleLine(time: string, json: string, error: boolean): HTMLLIElement {
  const li = document.createElement('li');
  li.className = error ? 'error' : 'in';
  const span = (cls: string, text: string) => {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    return s;
  };
  li.append(span('log-time', time), span('log-prompt', ' › '));
  for (const t of jsonTokens(json)) li.append(t.kind === 'punct' ? document.createTextNode(t.text) : span(`log-${t.kind}`, t.text));
  return li;
}
