import { describe, expect, it } from 'vitest';
import { fileStem, looseCode, matchFileName } from '../../supabase/functions/_shared/fileMatch';

// Drive folder watcher: each image file is named after its product code.

const codes = ['69132', 'PD2049/G', 'HS-9230', '157-20', '15720', 'ab-10', 'AB_10', 'X1'];

describe('file name to product code', () => {
  it('strips the image extension, also after a doubled dot', () => {
    expect(fileStem('12450..jpg')).toBe('12450');
    expect(fileStem(' HS-9230.JPG ')).toBe('HS-9230');
    expect(fileStem('PD2049_G.webp')).toBe('PD2049_G');
  });

  it('prefers the exact code', () => {
    expect(matchFileName('69132.jpg', codes)).toEqual({ matched: true, barcode: '69132', how: 'exact' });
    expect(matchFileName('15720.jpg', codes)).toEqual({ matched: true, barcode: '15720', how: 'exact' });
  });

  it('accepts a code that differs only by case', () => {
    expect(matchFileName('hs-9230.jpg', codes)).toEqual({ matched: true, barcode: 'HS-9230', how: 'case' });
  });

  it('accepts a code that differs only by separators when it is the only one', () => {
    // A file name cannot hold "/", so PD2049/G is saved as PD2049_G.
    expect(matchFileName('PD2049_G.jpg', codes)).toEqual({ matched: true, barcode: 'PD2049/G', how: 'loose' });
  });

  it('refuses a loose match that points to several products', () => {
    expect(matchFileName('AB10.jpg', codes)).toEqual({ matched: false, reason: 'ambiguous', candidates: ['ab-10', 'AB_10'] });
  });

  it('does not match very short names loosely', () => {
    expect(matchFileName('x-1.jpg', codes)).toEqual({ matched: false, reason: 'no_product', candidates: [] });
    expect(looseCode('X-1')).toBe('x1');
  });

  it('reports files with no product', () => {
    expect(matchFileName('21722.jpg', codes)).toEqual({ matched: false, reason: 'no_product', candidates: [] });
    expect(matchFileName('.jpg', codes)).toEqual({ matched: false, reason: 'empty_name', candidates: [] });
  });
});
