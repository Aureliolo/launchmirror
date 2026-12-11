import { expect, test } from 'vitest';
import pkg from '../package.json';

test('lint and format scripts name root files, never a root glob', () => {
  expect(pkg.scripts.lint).not.toContain('*');
  expect(pkg.scripts['format:check']).not.toContain('*');
});
