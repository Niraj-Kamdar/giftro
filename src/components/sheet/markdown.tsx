// Renders the safe markdown subset as React elements. The parser decides what a
// construct is; this file only maps it to JSX, so there is no HTML string and
// no dangerouslySetInnerHTML anywhere in the path.

import { useMemo } from 'react'
import { parseMarkdown, type MarkdownSpan } from '../../lib/sheet/markdown'

function Span({ span }: { span: MarkdownSpan }) {
  switch (span.type) {
    case 'strong':
      return <strong className="font-semibold text-white/85">{span.value}</strong>
    case 'em':
      return <em className="italic">{span.value}</em>
    case 'code':
      return (
        <code className="cut-sm border border-white/10 bg-black/40 px-1 py-0.5 font-data text-[0.9em] text-aqua-500">
          {span.value}
        </code>
      )
    case 'link':
      return (
        <a
          href={span.href}
          target="_blank"
          rel="noreferrer noopener"
          className="text-aqua-500 underline decoration-aqua-500/40 underline-offset-2 transition hover:text-white"
        >
          {span.value}
        </a>
      )
    default:
      return <>{span.value}</>
  }
}

function Spans({ spans }: { spans: MarkdownSpan[] }) {
  return (
    <>
      {spans.map((span, index) => (
        <Span key={index} span={span} />
      ))}
    </>
  )
}

/**
 * A paragraph-and-list body. Empty source renders nothing rather than an empty
 * box, so a card without details keeps its old height.
 */
export function MarkdownBody({
  source,
  className = '',
}: {
  source: string
  className?: string
}) {
  const blocks = useMemo(() => parseMarkdown(source), [source])
  if (blocks.length === 0) return null

  return (
    <div className={`space-y-2 font-data text-[11px] leading-relaxed text-white/55 ${className}`}>
      {blocks.map((block, index) =>
        block.type === 'list' ? (
          block.ordered ? (
            <ol key={index} className="list-decimal space-y-1 ps-4">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <Spans spans={item} />
                </li>
              ))}
            </ol>
          ) : (
            <ul key={index} className="list-disc space-y-1 ps-4">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <Spans spans={item} />
                </li>
              ))}
            </ul>
          )
        ) : (
          <p key={index}>
            <Spans spans={block.spans} />
          </p>
        ),
      )}
    </div>
  )
}
