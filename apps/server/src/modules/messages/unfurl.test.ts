// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { decodeEntities } from './unfurl.js';

describe('decodeEntities', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities(' Tom &amp; Jerry &lt;3 &quot;hi&quot; &#39;x&#x27; &#128512; ')).toBe(
      'Tom & Jerry <3 "hi" \'x\' 😀',
    );
  });
  it('decodes only once', () => {
    expect(decodeEntities('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
    expect(decodeEntities('&amp;#39;')).toBe('&#39;');
  });
  it('leaves invalid or unknown entities alone instead of throwing', () => {
    expect(decodeEntities('&#99999999; &#xD800; &#0; &nbsp2; &unknown;')).toBe(
      '&#99999999; &#xD800; &#0; &nbsp2; &unknown;',
    );
  });
});
