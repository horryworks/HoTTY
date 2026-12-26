import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { CloseIcon, TriangleIcon } from './SignIcons';

describe('SignIcons', () => {
  it.each([['CloseIcon', CloseIcon, '16'], ['TriangleIcon', TriangleIcon, '12']] as const)(
    '%s is a hidden drawing with no text in it',
    (_name, Icon, size) => {
      const { container } = render(<Icon />);
      const svg = container.querySelector('svg')!;
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('height')).toBe(size);
      expect(container.textContent).toBe('');
    },
  );

  it('takes a size', () => {
    const { container } = render(<CloseIcon size={22} />);
    expect(container.querySelector('svg')!.getAttribute('width')).toBe('22');
  });
});
