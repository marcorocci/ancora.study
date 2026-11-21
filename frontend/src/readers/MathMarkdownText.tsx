import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { type ParsedStudioCitation, parseStudioCitation } from '../lib/studioApi';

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

/**
 * Precarica in background il motore KaTeX locale (chunk separato, NF-20, NF-23)
 * così le formule in streaming SSE vengono tipografate all'istante (0 ms) senza flash grezzi.
 */
export function preloadKatex(): Promise<void> {
  return ensureKatexLoaded().then(() => undefined);
}

function hasMathDelimiters(text: string): boolean {
  return (
    text.includes('$$') ||
    text.includes('\\[') ||
    text.includes('\\(') ||
    /\$[^$\n]+\$/.test(text)
  );
}

/**
 * Normalizza costrutti comuni generati dagli LLM (es. underscore non protetto dentro `\text{heap_size}`)
 * che altrimenti causerebbero un errore sintattico in LaTeX/KaTeX.
 */
function normalizeLatexForKatex(expr: string): string {
  return expr.replace(
    /\\(text|textbf|textit|texttt|mathrm|operatorname)\{([^{}]*)\}/g,
    (_full, cmd: string, inner: string) =>
      `\\${cmd}{${inner.replace(/\\_/g, '\uE010').replace(/_/g, '\\_').replace(/\uE010/g, '\\_')}}`
  );
}

/**
 * Distingue una vera espressione matematica (`$Q[1 : n]$`, `$Q.\text{size}$`, `$1 \le i \le n$`, `$0$`)
 * da coppie valutarie discorsive in inglese come `"costs $5 and $10"`.
 */
function looksLikeProseCurrencySpan(expr: string): boolean {
  if (!/^\d+(?:[.,]\d+)?\s+[a-zA-Z]{2,}/.test(expr)) {
    return false;
  }
  return !/[\\_^[\]{}=<>+\-*/()]/.test(expr);
}

interface MathMarkdownTextProps {
  text: string;
  className?: string;
  testId?: string;
  citationSources?: ReadonlyArray<{ documentId: string; title: string }>;
  onJumpCitation?: (citation: ParsedStudioCitation) => void;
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

function renderInlineMathNode(
  rawExpr: string,
  katexMod: KatexModule | null,
  nodeKey: string
): ReactNode {
  const expr = normalizeLatexForKatex(rawExpr.trim());
  if (katexMod) {
    try {
      const html = katexMod.renderToString(expr, {
        displayMode: false,
        throwOnError: false,
        strict: 'ignore',
      });
      return (
        <span
          key={nodeKey}
          data-testid="rendered-math-inline"
          className="inline-block align-middle mx-0.5"
          // Output generato esclusivamente da KaTeX locale con throwOnError=false
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } catch {
      return (
        <code key={nodeKey} className="px-1 rounded-xs bg-surface-muted font-mono text-xs">
          {rawExpr.trim()}
        </code>
      );
    }
  }
  return (
    <code key={nodeKey} className="px-1 rounded-xs bg-surface-muted font-mono text-xs">
      {rawExpr.trim()}
    </code>
  );
}

/**
 * Parser inline a due passate ("math-first"):
 * 1) Estrae prima formule LaTeX (`\(...\)`, `` `$...$` ``, `$...$`) e code span (`` `...` ``) in segnaposto atomici,
 *    così espressioni dentro grassetto/corsivo come `**$Q[1 : n]$**`, `**$Q.\text{size}$**` o `**$A^*$**`
 *    vengono sempre riconosciute e renderizzate con KaTeX.
 * 2) Applica poi l'enfasi Markdown (`**grassetto**`, `*corsivo*`) espandendo i segnaposto all'interno.
 */
function renderInlineNodes(
  line: string,
  katexMod: KatexModule | null,
  keyPrefix: string,
  citationSources?: ReadonlyArray<{ documentId: string; title: string }>,
  onJumpCitation?: (citation: ParsedStudioCitation) => void
): ReactNode[] {
  const atoms: ReactNode[] = [];
  let atomSeq = 0;

  const pushAtom = (node: ReactNode): string => {
    const idx = atoms.length;
    atoms.push(node);
    return `\uE000${idx}\uE001`;
  };

  // Passata 1: tokenizza formule inline e code span prima dell'enfasi Markdown
  const atomicPattern =
    /`\$([^`\n]+?)\$`|`\\\(([^`\n]+?)\\\)`|`([^`\n]+)`|\\\(([^\n]+?)\\\)|\$(?!\s*\$)([^$\n]+?)\$(?!\d)|\[([^\[\]\n]{3,90})\]/g;

  const tokenizedLine = line.replace(
    atomicPattern,
    (
      fullMatch,
      backtickDollarMath: string | undefined,
      backtickParenMath: string | undefined,
      codeSpan: string | undefined,
      parenMath: string | undefined,
      dollarMath: string | undefined,
      bracketCandidate: string | undefined
    ) => {
      if (bracketCandidate !== undefined) {
        if (!onJumpCitation) {
          return fullMatch;
        }
        const parsedCit = parseStudioCitation(bracketCandidate, citationSources);
        if (!parsedCit) {
          return fullMatch;
        }
        return pushAtom(
          <button
            key={`${keyPrefix}-cit-${atomSeq++}`}
            type="button"
            data-testid="inline-citation-jump"
            onClick={() => onJumpCitation(parsedCit)}
            className="min-h-touch min-w-touch px-2.5 py-1 mx-0.5 my-0.5 inline-flex items-center justify-center rounded-pill bg-amber-tint text-amber-text border border-border text-xs font-semibold cursor-pointer align-middle"
          >
            {parsedCit.label} ↗
          </button>
        );
      }
      if (backtickDollarMath !== undefined || backtickParenMath !== undefined) {
        const expr = (backtickDollarMath ?? backtickParenMath ?? '').trim();
        if (!expr || looksLikeProseCurrencySpan(expr)) {
          return fullMatch;
        }
        return pushAtom(renderInlineMathNode(expr, katexMod, `${keyPrefix}-bm-${atomSeq++}`));
      }

      if (codeSpan !== undefined) {
        return pushAtom(
          <code
            key={`${keyPrefix}-c-${atomSeq++}`}
            className="px-1.5 py-0.5 rounded-xs bg-surface-muted border border-border font-mono text-[0.9em] text-text"
          >
            {codeSpan}
          </code>
        );
      }

      const expr = (parenMath ?? dollarMath ?? '').trim();
      if (!expr || (dollarMath !== undefined && looksLikeProseCurrencySpan(expr))) {
        return fullMatch;
      }

      return pushAtom(renderInlineMathNode(expr, katexMod, `${keyPrefix}-m-${atomSeq++}`));
    }
  );

  const expandAtoms = (segment: string): ReactNode[] => {
    const placeholderPattern = /\uE000(\d+)\uE001/g;
    const parts: ReactNode[] = [];
    let lastIdx = 0;
    for (const m of segment.matchAll(placeholderPattern)) {
      const mIdx = m.index ?? 0;
      if (mIdx > lastIdx) {
        parts.push(segment.slice(lastIdx, mIdx));
      }
      const atomIdx = Number.parseInt(m[1] ?? '-1', 10);
      if (atomIdx >= 0 && atomIdx < atoms.length) {
        parts.push(atoms[atomIdx]);
      }
      lastIdx = mIdx + m[0].length;
    }
    if (lastIdx < segment.length) {
      parts.push(segment.slice(lastIdx));
    }
    return parts;
  };

  // Passata 2: applica **grassetto** e *corsivo* espandendo eventuali formule atomiche annidate
  const emphasisPattern = /\*\*([^*\n]+)\*\*|\*(?!\s)([^*\n]+?)(?<!\s)\*/g;
  const out: ReactNode[] = [];
  let cursor = 0;
  let emphSeq = 0;

  for (const match of tokenizedLine.matchAll(emphasisPattern)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      out.push(...expandAtoms(tokenizedLine.slice(cursor, idx)));
    }

    const boldInner = match[1];
    const italicInner = match[2];

    if (boldInner !== undefined) {
      out.push(
        <strong key={`${keyPrefix}-b-${emphSeq++}`} className="font-semibold text-text">
          {expandAtoms(boldInner)}
        </strong>
      );
    } else if (italicInner !== undefined) {
      out.push(
        <em key={`${keyPrefix}-i-${emphSeq++}`} className="italic text-text">
          {expandAtoms(italicInner)}
        </em>
      );
    }

    cursor = idx + match[0].length;
  }

  if (cursor < tokenizedLine.length) {
    out.push(...expandAtoms(tokenizedLine.slice(cursor)));
  }

  return out;
}

/**
 * Renderer leggero per testo di studio, pseudocodice e formule matematiche LaTeX ($...$, $$...$$).
 * Carica KaTeX on-demand in chunk separato solo in presenza di delimitatori matematici (NF-20, NF-23).
 */
export function MathMarkdownText({
  text,
  className = '',
  testId,
  citationSources,
  onJumpCitation,
}: MathMarkdownTextProps) {
  const needsMath = useMemo(() => hasMathDelimiters(text), [text]);
  const [loadedKatex, setLoadedKatex] = useState<KatexModule | null>(() => cachedKatex);
  const katexMod = loadedKatex ?? cachedKatex;

  useEffect(() => {
    if (!needsMath || katexMod) {
      return;
    }
    let cancelled = false;
    void ensureKatexLoaded().then((loaded) => {
      if (!cancelled && loaded) {
        setLoadedKatex(() => loaded);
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
          const normalizedExpr = normalizeLatexForKatex(blk.expr);
          if (katexMod) {
            try {
              const html = katexMod.renderToString(normalizedExpr, {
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
                {renderInlineNodes(
                  headingMatch[2],
                  katexMod,
                  `hd-${blkIdx}-${lineIdx}`,
                  citationSources,
                  onJumpCitation
                )}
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
                {renderInlineNodes(
                  bulletMatch[1],
                  katexMod,
                  `li-${blkIdx}-${lineIdx}`,
                  citationSources,
                  onJumpCitation
                )}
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
                {renderInlineNodes(
                  orderedMatch[1],
                  katexMod,
                  `oli-${blkIdx}-${lineIdx}`,
                  citationSources,
                  onJumpCitation
                )}
              </li>
            );
            return;
          }

          flushList(`list-p-${blkIdx}-${lineIdx}`);
          renderedLines.push(
            <p key={`p-${blkIdx}-${lineIdx}`} className="m-0">
              {renderInlineNodes(
                rawLine,
                katexMod,
                `p-${blkIdx}-${lineIdx}`,
                citationSources,
                onJumpCitation
              )}
            </p>
          );
        });

        flushList(`list-end-${blkIdx}`);
        return renderedLines;
      })}
    </div>
  );
}
