import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { SuggestionKeyDownProps } from '@tiptap/suggestion';
import type { SlashItem } from './extensions/slash';

export interface SlashMenuProps {
  items: SlashItem[];
  command: (item: SlashItem) => void;
}

/** Imperative keyboard protocol required by the Suggestion renderer. */
export interface SlashMenuHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

/**
 * Floating list of slash commands. The suggestion plugin owns positioning and
 * the query filter; this component only tracks the highlighted row.
 */
export const SlashMenu = forwardRef<SlashMenuHandle, SlashMenuProps>(function SlashMenu(
  { items, command },
  ref,
) {
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    setSelected(0);
  }, [items]);

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown: ({ event }) => {
        if (items.length === 0) return false;

        if (event.key === 'ArrowUp') {
          setSelected((index) => (index + items.length - 1) % items.length);
          return true;
        }
        if (event.key === 'ArrowDown') {
          setSelected((index) => (index + 1) % items.length);
          return true;
        }
        if (event.key === 'Enter') {
          const item = items[selected];
          if (item) command(item);
          return true;
        }
        if (event.key === 'Escape') {
          return true;
        }
        return false;
      },
    }),
    [items, command, selected],
  );

  if (items.length === 0) return null;

  return (
    <div className="slash-menu" role="listbox" aria-label="插入">
      {items.map((item, index) => (
        <button
          key={item.title}
          type="button"
          role="option"
          aria-selected={index === selected}
          className={index === selected ? 'slash-menu-item is-selected' : 'slash-menu-item'}
          // Keep the editor selection while clicking a row.
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => setSelected(index)}
          onClick={() => command(item)}
        >
          {item.title}
        </button>
      ))}
    </div>
  );
});
