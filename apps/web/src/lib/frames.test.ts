// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { parseFrame, UnsafeFrameError } from './frames';

describe('parseFrame', () => {
  it('accepts normal events', () => {
    const e = parseFrame<{ data: { message: { id: string; threadRootId: null; body: string } } }>(
      JSON.stringify({
        type: 'message.created',
        data: {
          message: { id: '01M8R00JJPCE2HX72QFYF0P207', threadRootId: null, body: '__proto__' },
        },
      }),
    );
    // Message text may contain anything; only id fields are checked.
    expect(e.data.message.body).toBe('__proto__');
  });
  it('rejects frames whose ids could become dangerous property names', () => {
    for (const bad of ['__proto__', 'constructor', 'a.b', '', 'x'.repeat(200)])
      expect(() =>
        parseFrame(JSON.stringify({ type: 'presence', data: { userId: bad, presence: 'online' } })),
      ).toThrow(UnsafeFrameError);
    expect(() => parseFrame('{"data":{"channelId":{"__proto__":1}}}')).toThrow(UnsafeFrameError);
    expect(() => parseFrame('{"data":{"id":42}}')).toThrow(UnsafeFrameError);
  });
});
