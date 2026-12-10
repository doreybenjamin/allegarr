import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Checkbox } from '../../src/web/components/Checkbox.js';
import { Tabs } from '../../src/web/components/Tabs.js';
import { styleAttributes } from './helpers.js';

describe('Checkbox', () => {
  it('is a checkbox named by its label and described by its hint, and reports the new value', async () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox label="Enabled" hint="Help text" checked={false} onCheckedChange={onCheckedChange} />);
    const box = screen.getByRole('checkbox', { name: 'Enabled' });
    expect(box.getAttribute('aria-describedby')).toBe(screen.getByText('Help text').id);
    expect(box.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(box);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('can be drawn as a switch, which then has the switch role', async () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox label="Freeleech only" checked onCheckedChange={onCheckedChange} switch />);
    const box = screen.getByRole('switch', { name: 'Freeleech only' });
    expect(box.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(box);
    expect(onCheckedChange).toHaveBeenCalledWith(false);
  });

  it('cannot be toggled while disabled', async () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox label="Max quality" checked={false} disabled onCheckedChange={onCheckedChange} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Max quality' }));
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});

describe('style attributes', () => {
  it('are only the ones Radix sets from script: its hidden form input, the first tab panel and the tab list', () => {
    render(
      <form>
        <Checkbox label="A" checked={false} onCheckedChange={() => {}} />
        <Checkbox label="B" checked onCheckedChange={() => {}} switch />
        <Tabs label="Onglets" tabs={[{ id: 'a', label: 'A' }]} value="a" onChange={() => {}}>
          contenu
        </Tabs>
      </form>,
    );
    expect(document.querySelectorAll('[style]').length).toBeGreaterThan(0);
    expect(styleAttributes()).toEqual([]);
  });

  it('still reports any other style attribute', () => {
    render(<div style={{ color: 'red' }}>x</div>);
    expect(styleAttributes()).toHaveLength(1);
  });
});
