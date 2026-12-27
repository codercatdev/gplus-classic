import type { ReactNode } from 'react';
import type { UserProfile } from '../../types/gplus';
import { escapeRegex, safeHref } from './utils';

interface FormattedTextProps {
  text: string;
  users: UserProfile[];
  onNavigate: (path: string) => void;
}

/**
 * Safely renders classic Google+ post formatting (**bold**, *bold*, _italic_,
 * -strikethrough-, #hashtags, +Mentions, and http/https URLs) as React nodes.
 */
export function FormattedText({ text, users, onNavigate }: FormattedTextProps) {
  if (!text) return null;

  const userNames = users
    .map((u) => ({
      uid: u.uid,
      displayName: u.displayName,
      vanity: (u.vanityUrl || '').replace(/^\+/, ''),
    }))
    .filter((u) => u.displayName);

  // Build regex recognizing tokens in priority order
  const mentionNames = userNames
    .flatMap((u) => {
      const list = [u.displayName];
      if (u.vanity) list.push(u.vanity);
      return list;
    })
    .sort((a, b) => b.length - a.length)
    .map((n) => escapeRegex(n));

  const mentionGroup = mentionNames.length > 0 ? `\\+(?:${mentionNames.join('|')})` : '\\+[A-Za-z][A-Za-z0-9_]+';

  const tokenRe = new RegExp(
    [
      '(https?:\\/\\/[^\\s<]+)',
      '\\*\\*([^*\\n]+)\\*\\*',
      '(?<![A-Za-z0-9*])\\*([^\\s*][^*\\n]*?)\\*(?![A-Za-z0-9*])',
      '(?<![A-Za-z0-9_])_([^\\s_][^_\\n]*?)_(?![A-Za-z0-9_])',
      '(?<![A-Za-z0-9-])-(?!-)([^\\s-][^-\\n]*?)-(?![A-Za-z0-9-])',
      '((?:^|\\s)#[A-Za-z0-9_]{2,40})',
      `(${mentionGroup})`,
    ].join('|'),
    'gi'
  );

  const findUserByMention = (rawMention: string): UserProfile | undefined => {
    const clean = rawMention.replace(/^\+/, '').toLowerCase();
    return users.find(
      (u) =>
        u.displayName.toLowerCase() === clean ||
        (u.vanityUrl || '').replace(/^\+/, '').toLowerCase() === clean ||
        u.displayName.split(/\s+/)[0]?.toLowerCase() === clean
    );
  };

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }

    const [
      fullMatch,
      urlMatch,
      doubleBoldMatch,
      singleBoldMatch,
      italicMatch,
      strikeMatch,
      hashtagMatch,
      mentionMatch,
    ] = match;

    const k = `ft-${keyCounter++}`;

    if (urlMatch) {
      const cleaned = urlMatch.replace(/[.,;:!?)]+$/, '');
      const trailing = urlMatch.slice(cleaned.length);
      const valid = safeHref(cleaned);
      if (valid) {
        parts.push(
          <a key={k} href={valid} target="_blank" rel="noopener noreferrer">
            {cleaned}
          </a>
        );
        if (trailing) parts.push(trailing);
      } else {
        parts.push(fullMatch);
      }
    } else if (doubleBoldMatch) {
      parts.push(<strong key={k}>{doubleBoldMatch}</strong>);
    } else if (singleBoldMatch) {
      parts.push(<strong key={k}>{singleBoldMatch}</strong>);
    } else if (italicMatch) {
      parts.push(<em key={k}>{italicMatch}</em>);
    } else if (strikeMatch) {
      parts.push(<del key={k}>{strikeMatch}</del>);
    } else if (hashtagMatch) {
      const leadingWs = hashtagMatch.startsWith('#') ? '' : hashtagMatch.slice(0, hashtagMatch.indexOf('#'));
      const tagToken = hashtagMatch.slice(leadingWs.length);
      const href = `/search?q=${encodeURIComponent(tagToken)}`;
      if (leadingWs) parts.push(leadingWs);
      parts.push(
        <a
          key={k}
          href={href}
          className="gs-hashtag-link"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onNavigate(href);
          }}
        >
          {tagToken}
        </a>
      );
    } else if (mentionMatch) {
      const matchedUser = findUserByMention(mentionMatch);
      if (matchedUser) {
        const href = `/u/${encodeURIComponent(matchedUser.uid)}`;
        parts.push(
          <a
            key={k}
            href={href}
            className="gs-mention-link"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onNavigate(href);
            }}
          >
            {mentionMatch}
          </a>
        );
      } else {
        parts.push(
          <span key={k} className="gs-mention-link">
            {mentionMatch}
          </span>
        );
      }
    } else {
      parts.push(fullMatch);
    }

    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <>{parts}</>;
}
