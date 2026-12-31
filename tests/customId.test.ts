import { describe, expect, it } from 'vitest';
import {
  MAX_CUSTOM_ID_LENGTH,
  buildCustomId,
  createCustomIdCodec,
  parseCustomId,
} from '../src/index.js';

describe('customId codec', () => {
  it('encodes and decodes typed string, number, and boolean parameters', () => {
    const codec = createCustomIdCodec('poll/vote', {
      pollId: 'string',
      option: 'number',
      anonymous: 'boolean',
    });

    const id = codec.build({ pollId: 'a:b/c', option: 2, anonymous: true });
    expect(id.startsWith('lk:poll/vote:v1:')).toBe(true);
    expect(codec.matches(id)).toBe(true);

    const parsed = codec.parse(id);
    expect(parsed).toEqual({ pollId: 'a:b/c', option: 2, anonymous: true });
  });

  it('rejects mismatched prefix, version, arity, or invalid numbers', () => {
    const v1 = createCustomIdCodec('ticket/close', { id: 'number' }, { version: 1 });
    const v2 = createCustomIdCodec('ticket/close', { id: 'number' }, { version: 2 });

    const idV1 = v1.build({ id: 42 });
    expect(v2.parse(idV1)).toBeNull();
    expect(v1.parse('lk:ticket/close:v1:not-a-number')).toBeNull();
    expect(v1.parse('lk:ticket/close:v1:42:extra')).toBeNull();
  });

  it('supports parameterless codecs', () => {
    const codec = createCustomIdCodec('confirm');
    const id = codec.build({});
    expect(id).toBe('lk:confirm:v1');
    expect(codec.parse(id)).toEqual({});
    expect(codec.parse('lk:confirm:v1:extra')).toBeNull();
  });

  it('enforces Discord 100-character customId limit', () => {
    const codec = createCustomIdCodec('long', { text: 'string' });
    expect(() => codec.build({ text: 'x'.repeat(MAX_CUSTOM_ID_LENGTH) })).toThrow(/100-character/);
  });

  it('provides simple buildCustomId / parseCustomId helpers', () => {
    const id = buildCustomId('menu', 'item 1', 7, false);
    expect(parseCustomId(id)).toEqual({
      prefix: 'menu',
      parts: ['item 1', '7', '0'],
    });
  });
});
