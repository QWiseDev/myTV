'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeInternalPlayPath(raw: string): boolean {
  return raw.startsWith('/play?') || raw === '/play';
}

const INLINE_TOKEN_RE =
  /(`[^`\n]+`)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(\*\*([^*\n]+?)\*\*)|(__([^_\n]+?)__)|(\*([^*\n]+?)\*)/g;

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-i-${tokenIndex++}`;

    if (match[1]) {
      // `inline code`
      nodes.push(
        <code
          key={key}
          className='rounded bg-gray-200/80 px-1 py-0.5 font-mono text-[11px] text-gray-900 dark:bg-[#2a2e37] dark:text-gray-100'
        >
          {match[1].slice(1, -1)}
        </code>,
      );
    } else if (match[2]) {
      // [label](url)
      const label = match[3];
      const href = match[4];
      if (isSafeInternalPlayPath(href)) {
        nodes.push(
          <Link
            key={key}
            href={href}
            className='font-medium text-[#009940] underline decoration-[#009940]/40 underline-offset-2 hover:text-[#00b84d] dark:text-[#57e07a]'
          >
            {label}
          </Link>,
        );
      } else if (isSafeExternalUrl(href)) {
        nodes.push(
          <a
            key={key}
            href={href}
            target='_blank'
            rel='noopener noreferrer'
            className='font-medium text-[#009940] underline decoration-[#009940]/40 underline-offset-2 hover:text-[#00b84d] dark:text-[#57e07a]'
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[5] || match[7]) {
      // **bold** or __bold__
      const boldText = match[6] ?? match[8] ?? '';
      nodes.push(
        <strong
          key={key}
          className='font-semibold text-gray-900 dark:text-gray-100'
        >
          {boldText}
        </strong>,
      );
    } else if (match[9]) {
      // *italic*
      nodes.push(
        <em key={key} className='italic'>
          {match[10]}
        </em>,
      );
    }

    lastIndex = INLINE_TOKEN_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function renderLinesWithBreaks(lines: string[], keyPrefix: string): ReactNode {
  return lines.map((line, idx) => (
    <span key={`${keyPrefix}-l-${idx}`}>
      {idx > 0 && <br />}
      {renderInlineMarkdown(line, `${keyPrefix}-l-${idx}`)}
    </span>
  ));
}

export default function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 围栏代码块 ```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i += 1;
      }
      blocks.push(
        <pre
          key={`b-${blocks.length}`}
          className='overflow-x-auto rounded-lg bg-gray-900/90 p-2.5 font-mono text-[11px] leading-relaxed text-gray-100 dark:bg-[#0d0e11]'
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // 标题 # ~ ####
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const sizeClass =
        level === 1
          ? 'text-sm font-bold'
          : level === 2
            ? 'text-[13px] font-bold'
            : 'text-xs font-semibold';
      blocks.push(
        <p
          key={`b-${blocks.length}`}
          className={`${sizeClass} text-gray-900 dark:text-gray-100`}
        >
          {renderInlineMarkdown(headingText, `h-${blocks.length}`)}
        </p>,
      );
      i += 1;
      continue;
    }

    // 分隔线 --- / ***
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`b-${blocks.length}`}
          className='border-gray-200/80 dark:border-[#2c3038]'
        />,
      );
      i += 1;
      continue;
    }

    // 引用块 > ...
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`b-${blocks.length}`}
          className='border-l-2 border-[#00b84d]/60 pl-2.5 text-gray-600 dark:border-[#57e07a]/50 dark:text-gray-300'
        >
          {renderLinesWithBreaks(quoteLines, `q-${blocks.length}`)}
        </blockquote>,
      );
      continue;
    }

    // 无序列表 - / * / •
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i += 1;
      }
      const blockIdx = blocks.length;
      blocks.push(
        <ul
          key={`b-${blockIdx}`}
          className='list-disc space-y-1 pl-4 marker:text-[#00b84d] dark:marker:text-[#57e07a]'
        >
          {items.map((item, idx) => (
            <li key={`ul-${blockIdx}-${idx}`} className='break-words'>
              {renderInlineMarkdown(item, `ul-${blockIdx}-${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // 有序列表 1. 2. ...
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      const blockIdx = blocks.length;
      blocks.push(
        <ol
          key={`b-${blockIdx}`}
          className='list-decimal space-y-1 pl-4 marker:text-gray-500 dark:marker:text-gray-400'
        >
          {items.map((item, idx) => (
            <li key={`ol-${blockIdx}-${idx}`} className='break-words'>
              {renderInlineMarkdown(item, `ol-${blockIdx}-${idx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // 普通段落（合并连续普通文本行，遇到空行或其他块级语法停止）
    const paraLines: string[] = [];
    while (i < lines.length) {
      const curr = lines[i];
      const currTrim = curr.trim();
      if (
        !currTrim ||
        currTrim.startsWith('```') ||
        currTrim.startsWith('>') ||
        /^(#{1,4})\s+/.test(currTrim) ||
        /^[-*•]\s+/.test(currTrim) ||
        /^\d+\.\s+/.test(currTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(currTrim)
      ) {
        break;
      }
      paraLines.push(curr);
      i += 1;
    }
    const blockIdx = blocks.length;
    blocks.push(
      <p key={`b-${blockIdx}`} className='break-words'>
        {renderLinesWithBreaks(paraLines, `p-${blockIdx}`)}
      </p>,
    );
  }

  return <div className='space-y-1.5 leading-relaxed'>{blocks}</div>;
}
