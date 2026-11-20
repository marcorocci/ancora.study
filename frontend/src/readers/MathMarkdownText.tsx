import { type ReactNode, useEffect, useMemo, useState } from 'react';

type KatexModule = typeof import('katex');

let cachedKatex: KatexModule | null = null;
let katexLoadPromise: Promise<KatexModule | null> | null = null;

function ensureKatexLoaded(): Promise<KatexModule | null> {
  if (cachedKatex) {
    return Promise.resolve(cachedKatex);
  }
  if (!katexLoadPromise) {
    katexLoadPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ])
      .then(([mod]) => {
        const resolved = ('default' in mod && mod.default ? mod.default : mod) as KatexModule;
        cachedKatex = resolved;
        return resolved;
      })
      .catch(() => null);
  }
  return katexLoadPromise;
}

function hasMathDelimiters(text: string): boolean {
  return (
    text.includes('$$') ||
    text.includes('\\[') ||
    text.includes('\\(') ||
    /\$[^\s$][^$\n]*\$/.test(text) ||
    /\$[a-zA-Z\\]\$/.test(text)
  );
}

interface MathMarkdownTextProps {
  text: string;
  className?: string;
  testId?: string;
}

type BlockSegment =
  | { kind: 'code'; lang: string; content: string }
  | { kind: 'display_math'; expr: string }
  | { kind: 'text'; content: string };

function splitTopLevelBlocks(raw: string): BlockSegment[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  const blocks: BlockSegment[] = [];
  const pattern = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g;

  let cursor = 0;
  for (const match of normalized.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      blocks.push({ kind: 'text', content: normalized.slice(cursor, idx) });
    }
    if (match[2] !== undefined) {
      blocks.push({
        kind: 'code',
        lang: (match[1] ?? '').trim(),
        content: match[2].replace(/\n$/, ''),
      });
    } else {
      const expr = (match[3] ?? match[4] ?? '').trim();
      blocks.push({ kind: 'display_math', expr });
    }
    cursor = idx + match[0].length;
  }

  if (cursor < normalized.length) {
    blocks.push({ kind: 'text', content: normalized.slice(cursor) });
  }

  return blocks;
}

function renderInlineNodes(
  line: string,
  katexMod: KatexModule | null,
  keyPrefix: string
): ReactNode[] {
  const inlinePattern =
    /`([^`\n]+)`|\\\(([^\n]+?)\\\)|\$([^\s$](?:[^$\n]*?[^\s$])?)\$|\*\*([^*\n]+)\*\*/g;
  const out: ReactNode[] = [];
  let cursor = 0;
  let tokenIdx = 0;

  for (const match of line.matchAll(inlinePattern)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      out.push(line.slice(cursor, idx));
    }

    const codeSpan = match[1];
    const parenMath = match[2];
    const dollarMath = match[3];
    const boldText = match[4];

    if (codeSpan !== undefined) {
      out.push(
        <code
          key={`${keyPrefix}-c-${tokenIdx++}`}
          className="px-1.5 py-0.5 rounded-xs bg-surface-muted border border-border font-mono text-[0.9em] text-text"
        >
          {codeSpan}
        </code>
      );
    } else if (parenMath !== undefined || dollarMath !== undefined) {
      const expr = (parenMath ?? dollarMath ?? '').trim();
      const looksLikeCurrencyPair = /^\d+(?:[.,]\d+)?\s+.*\d*$/.test(expr);
      if (!expr || looksLikeCurrencyPair) {
        out.push(match[0]);
      } else if (katexMod) {
        try {
          const html = katexMod.renderToString(expr, {
            displayMode: false,
            throwOnError: false,
            strict: 'ignore',
          });
          out.push(
            <span
              key={`${keyPrefix}-m-${tokenIdx++}`}
              data-testid="rendered-math-inline"
              className="inline-block align-middle mx-0.5"
              // Output generato esclusivamente da KaTeX con throwOnError=false
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          out.push(
            <code
              key={`${keyPrefix}-mf-${tokenIdx++}`}
              className="px-1 rounded-xs bg-surface-muted font-mono text-xs"
            >
              {expr}
            </code>
          );
        }
      } else {
        out.push(
          <code
            key={`${keyPrefix}-mp-${tokenIdx++}`}
            className="px-1 rounded-xs bg-surface-muted font-mono text-xs"
          >
            {expr}
          </code>
        );
      }
    } else if (boldText !== undefined) {
      out.push(
        <strong key={`${keyPrefix}-b-${tokenIdx++}`} className="font-semibold text-text">
          {boldText}
        </strong>
      );
    }

    cursor = idx + match[0].length;
  }

  if (cursor < line.length) {
    out.push(line.slice(cursor));
  }

  return out;
}

/**
 * Renderer leggero per testo di studio, pseudocodice e formule matematiche LaTeX ($...$, $$...$$).
 * Carica KaTeX on-demand in chunk separato solo in presenza di delimitatori matematici (NF-20, NF-23).
 */
export function MathMarkdownText({ text, className = '', testId }: MathMarkdownTextProps) {
  const needsMath = useMemo(() => hasMathDelimiters(text), [text]);
  const [katexMod, setKatexMod] = useState<KatexModule | null>(() => cachedKatex);

  useEffect(() => {
    if (!needsMath || katexMod) {
      return;
    }
    let cancelled = false;
    void ensureKatexLoaded().then((loaded) => {
      if (!cancelled && loaded) {
        setKatexMod(() => loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [katexMod, needsMath]);

  const blocks = useMemo(() => splitTopLevelBlocks(text), [text]);

  return (
    <div
      data-testid={testId}
      className={`flex flex-col gap-2 text-text leading-relaxed break-words ${className}`.trim()}
    >
      {blocks.map((blk, blkIdx) => {
        if (blk.kind === 'code') {
          return (
            <pre
              key={`blk-code-${blkIdx}`}
              className="m-0 p-3 rounded-lg bg-surface-muted border border-border overflow-x-auto font-mono text-xs leading-relaxed text-text"
            >
              <code>{blk.content}</code>
            </pre>
          );
        }

        if (blk.kind === 'display_math') {
          if (katexMod) {
            try {
              const html = katexMod.renderToString(blk.expr, {
                displayMode: true,
                throwOnError: false,
                strict: 'ignore',
              });
              return (
                <div
                  key={`blk-dmath-${blkIdx}`}
                  data-testid="rendered-math-block"
                  className="my-1 py-2 px-3 rounded-lg bg-surface-muted border border-border overflow-x-auto text-center"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              );
            } catch {
              // Fallback testuale se l'espressione è incompleta durante lo streaming
            }
          }
          return (
            <pre
              key={`blk-dmath-fb-${blkIdx}`}
              className="m-0 py-2 px-3 rounded-lg bg-surface-muted border border-border overflow-x-auto font-mono text-xs text-text"
            >
              {blk.expr}
            </pre>
          );
        }

        const lines = blk.content.split('\n');
        const renderedLines: ReactNode[] = [];
        let listItems: ReactNode[] = [];
        let listOrdered = false;

        const flushList = (flushKey: string) => {
          if (listItems.length === 0) {
            return;
          }
          const items = listItems;
          listItems = [];
          if (listOrdered) {
            renderedLines.push(
              <ol key={flushKey} className="m-0 pl-5 flex flex-col gap-1">
                {items}
              </ol>
            );
          } else {
            renderedLines.push(
              <ul key={flushKey} className="m-0 pl-5 flex flex-col gap-1 list-disc">
                {items}
              </ul>
            );
          }
        };

        lines.forEach((rawLine, lineIdx) => {
          const trimmed = rawLine.trim();
          if (!trimmed) {
            flushList(`list-${blkIdx}-${lineIdx}`);
            return;
          }

          const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
          if (headingMatch?.[2]) {
            flushList(`list-h-${blkIdx}-${lineIdx}`);
            renderedLines.push(
              <strong
                key={`hd-${blkIdx}-${lineIdx}`}
                className="block font-semibold text-text pt-1"
              >
                {renderInlineNodes(headingMatch[2], katexMod, `hd-${blkIdx}-${lineIdx}`)}
              </strong>
            );
            return;
          }

          const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
          if (bulletMatch?.[1]) {
            if (listItems.length > 0 && listOrdered) {
              flushList(`list-sw-${blkIdx}-${lineIdx}`);
            }
            listOrdered = false;
            listItems.push(
              <li key={`li-${blkIdx}-${lineIdx}`}>
                {renderInlineNodes(bulletMatch[1], katexMod, `li-${blkIdx}-${lineIdx}`)}
              </li>
            );
            return;
          }

          const orderedMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
          if (orderedMatch?.[1]) {
            if (listItems.length > 0 && !listOrdered) {
              flushList(`list-swo-${blkIdx}-${lineIdx}`);
            }
            listOrdered = true;
            listItems.push(
              <li key={`oli-${blkIdx}-${lineIdx}`}>
                {renderInlineNodes(orderedMatch[1], katexMod, `oli-${blkIdx}-${lineIdx}`)}
              </li>
            );
            return;
          }

          flushList(`list-p-${blkIdx}-${lineIdx}`);
          renderedLines.push(
            <p key={`p-${blkIdx}-${lineIdx}`} className="m-0">
              {renderInlineNodes(rawLine, katexMod, `p-${blkIdx}-${lineIdx}`)}
            </p>
          );
        });

        flushList(`list-end-${blkIdx}`);
        return renderedLines;
      })}
    </div>
  );
}
