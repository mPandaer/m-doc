// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Editor } from '../src/editor/Editor';
import { TitleInput } from '../src/editor/TitleInput';

afterEach(cleanup);

it('renders existing document text', () => {
  render(<Editor content={{ type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: '已经写好的内容' }] },
  ] }} onChange={() => {}} />);
  expect(screen.getByText('已经写好的内容')).toBeTruthy();
});

it('commits the title on blur', async () => {
  const onCommit = vi.fn().mockResolvedValue(undefined);
  render(<TitleInput value="旧标题" onCommit={onCommit} />);
  const input = screen.getByDisplayValue('旧标题');
  await userEvent.clear(input);
  await userEvent.type(input, '新标题');
  await userEvent.tab();
  expect(onCommit).toHaveBeenCalledWith('新标题');
});
