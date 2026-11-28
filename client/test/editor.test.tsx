// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

it('does not commit on Enter while an IME composition is active', () => {
  const onCommit = vi.fn().mockResolvedValue(undefined);
  render(<TitleInput value="旧标题" onCommit={onCommit} />);
  const input = screen.getByDisplayValue('旧标题');
  input.focus();
  fireEvent.change(input, { target: { value: '新标题' } });

  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });

  expect(onCommit).not.toHaveBeenCalled();
});

it('does not commit on the IME composition key code 229', () => {
  const onCommit = vi.fn().mockResolvedValue(undefined);
  render(<TitleInput value="旧标题" onCommit={onCommit} />);
  const input = screen.getByDisplayValue('旧标题');
  input.focus();
  fireEvent.change(input, { target: { value: '新标题' } });

  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });

  expect(onCommit).not.toHaveBeenCalled();
});

it('commits on a normal Enter', async () => {
  const onCommit = vi.fn().mockResolvedValue(undefined);
  render(<TitleInput value="旧标题" onCommit={onCommit} />);
  const input = screen.getByDisplayValue('旧标题');
  input.focus();
  fireEvent.change(input, { target: { value: '新标题' } });

  fireEvent.keyDown(input, { key: 'Enter' });

  await waitFor(() => expect(onCommit).toHaveBeenCalledWith('新标题'));
});
