import { describe, it, expect } from 'vitest';
import { jsonTokens } from '../src/api/console-log';

describe('jsonTokens (console syntax colouring)', () => {
  it('splits JSON into keys, strings, numbers, literals and punctuation, losing no text', () => {
    const text = '{"type":"mcr:loaded","n":-1.5e3,"ok":true,"w":[null]}';
    const tokens = jsonTokens(text);
    expect(tokens.map((t) => t.text).join('')).toBe(text);
    expect(tokens.filter((t) => t.kind === 'key').map((t) => t.text)).toEqual(['"type"', '"n"', '"ok"', '"w"']);
    expect(tokens.filter((t) => t.kind === 'string').map((t) => t.text)).toEqual(['"mcr:loaded"']);
    expect(tokens.filter((t) => t.kind === 'number').map((t) => t.text)).toEqual(['-1.5e3']);
    expect(tokens.filter((t) => t.kind === 'literal').map((t) => t.text)).toEqual(['true', 'null']);
  });

  it('handles escaped quotes inside strings', () => {
    const text = '{"message":"bad \\"thing\\" here"}';
    const tokens = jsonTokens(text);
    expect(tokens.map((t) => t.text).join('')).toBe(text);
    expect(tokens.find((t) => t.kind === 'string')!.text).toBe('"bad \\"thing\\" here"');
  });
});
