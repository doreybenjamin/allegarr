import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field } from '../../src/web/components/Field.js';

describe('Field', () => {
  it('announces its error and ties it to the input', () => {
    render(<Field label="Nom" error="Rejected value" />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Rejected value');
    const input = screen.getByLabelText('Nom');
    expect(input.getAttribute('aria-describedby')).toContain(alert.id);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('has no alert without an error', () => {
    render(<Field label="Nom" hint="Help text" />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
