import { useEffect, useState } from 'react';

interface TitleInputProps {
  value: string;
  onCommit: (title: string) => Promise<void>;
}

const UNTITLED = '未命名文档';

/**
 * Document title field. Commits on blur or Enter when the value changed; a
 * blank title falls back to `未命名文档` so a document is never nameless.
 */
export function TitleInput({ value, onCommit }: TitleInputProps) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = async () => {
    const next = draft.trim() || UNTITLED;
    if (next === value) {
      setDraft(value);
      return;
    }

    setDraft(next);
    try {
      await onCommit(next);
    } catch {
      setDraft(value);
    }
  };

  return (
    <input
      className="doc-title-input"
      aria-label="文档标题"
      placeholder={UNTITLED}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        void commit();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        // Enter confirms an IME candidate while composing; keyCode 229 covers
        // browsers/environments that report the composition key that way.
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
}
