import { describe, expect, it } from 'vitest';
import { greetingName } from '../utils/greetingName';

describe('greetingName', () => {
  it('skips a civility title', () => {
    expect(greetingName('M. Karim Alaoui')).toBe('Karim');
    expect(greetingName('Mme Sara')).toBe('Sara');
    expect(greetingName('Mr Youssef')).toBe('Youssef');
  });

  it('keeps a plain name and handles empty values', () => {
    expect(greetingName('Nouredine')).toBe('Nouredine');
    expect(greetingName('M.')).toBe('');
    expect(greetingName(null)).toBe('');
  });
});
