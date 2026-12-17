import { describe, expect, it } from 'vitest';
import { fontCategory } from './fonts.js';

describe('fontCategory', () => {
  it('uses the first family whose category is known', () => {
    expect(fontCategory(['brand', 'georgia', 'sans-serif'])).toBe('serif');
    expect(fontCategory(['courier new'])).toBe('monospace');
  });

  it('guesses from the name when no family is known', () => {
    expect(fontCategory(['fira code'])).toBe('monospace');
    expect(fontCategory(['open sans'])).toBe('sans-serif');
    expect(fontCategory(['cinzel'])).toBe('serif');
    expect(fontCategory([])).toBe('sans-serif');
  });
});
