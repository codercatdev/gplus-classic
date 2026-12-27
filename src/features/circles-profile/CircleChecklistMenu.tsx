import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, CircleDot } from 'lucide-react';
import type { Circle } from '../../types/gplus';
import { positionPopoverFallback } from './utils';

interface CircleChecklistMenuProps {
  personName: string;
  memberId: string;
  circles: Circle[];
  onToggle: (circleId: string, memberId: string) => Promise<void> | void;
  buttonLabel?: string;
  buttonClassName?: string;
  compact?: boolean;
}

export function CircleChecklistMenu({
  personName,
  memberId,
  circles,
  onToggle,
  buttonLabel,
  buttonClassName,
  compact = false,
}: CircleChecklistMenuProps) {
  const triggerId = useId();
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const memberCount = circles.filter((c) => c.memberIds.includes(memberId)).length;
  const supportsFocusGroup =
    typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

  useEffect(() => {
    const pop = popoverRef.current;
    if (!pop) return;

    const handleToggle = (evt: Event) => {
      const te = evt as ToggleEvent;
      const isOpen = te.newState === 'open';
      setOpen(isOpen);
      if (isOpen) {
        positionPopoverFallback(triggerRef.current, pop);
        const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]');
        firstItem?.focus({ preventScroll: true });
      }
    };

    pop.addEventListener('toggle', handleToggle);
    return () => {
      pop.removeEventListener('toggle', handleToggle);
    };
  }, []);

  const handleTriggerClick = () => {
    const pop = popoverRef.current;
    const trigger = triggerRef.current;
    if (!pop || !trigger) return;

    try {
      const isCurrentlyOpen = pop.matches(':popover-open');
      if (isCurrentlyOpen) {
        pop.hidePopover?.();
      } else if (typeof pop.showPopover === 'function') {
        try {
          (pop as HTMLElement & { showPopover: (opts?: { source?: HTMLElement }) => void }).showPopover({
            source: trigger,
          });
        } catch {
          pop.showPopover();
        }
        positionPopoverFallback(trigger, pop);
      } else {
        setOpen((v) => !v);
      }
    } catch {
      positionPopoverFallback(trigger, pop);
      setOpen((v) => !v);
    }
  };

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current;
    if (!menu) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      try {
        popoverRef.current?.hidePopover?.();
      } catch {
        setOpen(false);
      }
      triggerRef.current?.focus();
      return;
    }
    if (supportsFocusGroup) return;

    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = -1;
    if (e.key === 'ArrowDown') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
    } else if (e.key === 'ArrowUp') {
      nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = items.length - 1;
    }
    if (nextIndex >= 0) {
      e.preventDefault();
      items[nextIndex].focus();
    }
  };

  const label =
    buttonLabel ??
    (memberCount > 0 ? `In ${memberCount} Circle${memberCount === 1 ? '' : 's'}` : 'Add to Circle');

  return (
    <div style={{ position: 'relative', display: 'inline-block' }}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className={buttonClassName || (compact ? 'cp-tiny-btn' : 'gplus-btn')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} for ${personName}`}
        onClick={handleTriggerClick}
      >
        <CircleDot
          size={compact ? 13 : 15}
          aria-hidden="true"
          style={{ color: memberCount > 0 ? 'var(--gplus-green)' : 'var(--text-secondary)' }}
        />
        <span>{label}</span>
        <ChevronDown size={compact ? 12 : 14} aria-hidden="true" />
      </button>
      <div
        ref={popoverRef}
        id={popoverId}
        className="cp-menu-popover"
        {...({ popover: 'auto' } as Record<string, string>)}
      >
        <div
          ref={menuRef}
          className="gplus-menu-list"
          aria-labelledby={triggerId}
          role={!supportsFocusGroup ? 'menu' : undefined}
          {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
          onKeyDown={handleMenuKeyDown}
        >
          <div className="cp-menu-heading">Circles for {personName}</div>
          {circles.map((circle) => {
            const isMember = circle.memberIds.includes(memberId);
            return (
              <button
                key={circle.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={isMember}
                className="cp-menu-check"
                onClick={() => void onToggle(circle.id, memberId)}
              >
                <span
                  className="cp-circle-dot"
                  style={{ background: circle.color }}
                  aria-hidden="true"
                />
                <span style={{ flex: 1, minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {circle.name}
                </span>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  {circle.memberIds.length}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
