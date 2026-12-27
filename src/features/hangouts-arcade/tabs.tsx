import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabOption<T extends string> {
  id: T;
  label: string;
  badge?: number;
  badgeVariant?: 'social' | 'game' | 'muted';
  icon?: ReactNode;
  accent?: 'red' | 'blue';
}

interface FocusGroupTabsProps<T extends string> {
  ariaLabel: string;
  tabs: TabOption<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  getTabDomId: (id: T) => string;
}

function supportsNativeFocusGroup(): boolean {
  return typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
}

export function FocusGroupTabs<T extends string>({
  ariaLabel,
  tabs,
  activeId,
  onSelect,
  getTabDomId,
}: FocusGroupTabsProps<T>) {
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hasNative = supportsNativeFocusGroup();

  const handleKeyDown = (idx: number, e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      let nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;

      if (nextIdx !== idx) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        onSelect(nextTab.id);
        const btn = btnRefs.current[nextIdx];
        btn?.focus();
        btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }
  };

  return (
    <div
      className="ha-tablist"
      aria-label={ariaLabel}
      {...({
        focusgroup: 'tablist nomemory',
        ...(!hasNative ? { role: 'tablist' } : {}),
      } as Record<string, string>)}
    >
      {tabs.map((tab, idx) => {
        const selected = tab.id === activeId;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            id={getTabDomId(tab.id)}
            type="button"
            className={`ha-tab${tab.accent === 'blue' ? ' ha-tab--blue' : ''}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            {...({
              ...(selected ? { focusgroupstart: '' } : {}),
              ...(!hasNative ? { role: 'tab' } : {}),
            } as Record<string, string>)}
            onClick={(e) => {
              onSelect(tab.id);
              e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
            }}
            onKeyDown={(e) => handleKeyDown(idx, e)}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof tab.badge === 'number' && tab.badge > 0 && (
              <span
                className={`ha-tab-badge${
                  tab.badgeVariant === 'game'
                    ? ' ha-tab-badge--game'
                    : tab.badgeVariant === 'muted'
                      ? ' ha-tab-badge--muted'
                      : ''
                }`}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
