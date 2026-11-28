// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outline } from '../src/layout/Outline';

describe('Outline', () => {
  it('jumps to a heading and collapses', async () => {
    const onJump = vi.fn();
    const onToggle = vi.fn();
    render(<Outline headings={[{ level: 1, text: '背景', index: 0 }]} activeIndex={0} onJump={onJump} collapsed={false} onToggle={onToggle} />);
    await userEvent.click(screen.getByText('背景'));
    expect(onJump).toHaveBeenCalledWith(0);
    await userEvent.click(screen.getByRole('button', { name: '收起目录' }));
    expect(onToggle).toHaveBeenCalled();
  });
});
