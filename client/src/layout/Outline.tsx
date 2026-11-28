import type { OutlineHeading } from '../editor/outline';

export const OUTLINE_COLLAPSED_KEY = 'm-doc.outline-collapsed';

/** Read the persisted collapse state; defaults to expanded. */
export function readOutlineCollapsed(): boolean {
  try {
    return window.localStorage.getItem(OUTLINE_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Persist the collapse state. Storage may be unavailable (private mode, tests). */
export function persistOutlineCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(OUTLINE_COLLAPSED_KEY, String(collapsed));
  } catch {
    // Ignore: the panel still collapses for this session.
  }
}

export interface OutlineProps {
  headings: OutlineHeading[];
  activeIndex: number;
  onJump: (index: number) => void;
  collapsed: boolean;
  onToggle: () => void;
}

/** Right-hand document outline: heading list, scroll-spy highlight, collapse. */
export function Outline({ headings, activeIndex, onJump, collapsed, onToggle }: OutlineProps) {
  const toggle = () => {
    persistOutlineCollapsed(!collapsed);
    onToggle();
  };

  return (
    <nav className="outline" aria-label="目录">
      <div className="outline-head">
        <span className="outline-title">目录</span>
        <button
          type="button"
          className="outline-fold"
          aria-label={collapsed ? '展开目录' : '收起目录'}
          onClick={toggle}
        >
          {collapsed ? '»' : '«'}
        </button>
      </div>

      {!collapsed &&
        (headings.length === 0 ? (
          <p className="outline-empty">暂无标题</p>
        ) : (
          <ul className="outline-list">
            {headings.map((heading) => (
              <li key={heading.index}>
                <button
                  type="button"
                  className={
                    heading.index === activeIndex ? 'outline-item outline-item-active' : 'outline-item'
                  }
                  style={{ paddingLeft: 8 + (heading.level - 1) * 16 }}
                  onClick={() => onJump(heading.index)}
                >
                  {heading.text || '未命名标题'}
                </button>
              </li>
            ))}
          </ul>
        ))}
    </nav>
  );
}
