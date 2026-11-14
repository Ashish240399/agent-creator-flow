"use client";

import { Check, Copy } from "lucide-react";
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from "@/lib/markdown";
import { cn } from "@/lib/utils";

/**
 * Renders a chat answer written in Markdown. The text is untrusted model output: it is parsed
 * into a tree (src/lib/markdown.ts) and turned into React elements, never into HTML.
 */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className={cn("grid min-w-0 gap-2 wrap-break-word", className)}>{renderBlocks(blocks, "b")}</div>;
});

const HEADING_SIZES = ["text-base", "text-sm", "text-sm", "text-xs", "text-xs", "text-xs"];

function renderBlocks(blocks: MarkdownBlock[], keyPrefix: string): ReactNode[] {
  return blocks.map((block, index) => renderBlock(block, `${keyPrefix}${index}`));
}

function renderBlock(block: MarkdownBlock, key: string): ReactNode {
  switch (block.type) {
    case "paragraph":
      return <p key={key}>{renderInlines(block.children, key)}</p>;
    case "heading": {
      // Shifted down two levels so an answer never outranks the page's own headings.
      const Tag = `h${Math.min(block.level + 2, 6)}` as "h3" | "h4" | "h5" | "h6";
      return <Tag className={cn("font-semibold", HEADING_SIZES[block.level - 1])} key={key}>{renderInlines(block.children, key)}</Tag>;
    }
    case "code":
      return <CodeBlock key={key} lang={block.lang} text={block.text} />;
    case "list": {
      const items = block.items.map((item, index) => {
        // A one-paragraph item renders without a <p>, so tight lists stay tight.
        const only = item.length === 1 && item[0].type === "paragraph" ? item[0] : null;
        return <li className="pl-0.5" key={`${key}i${index}`}>{only ? renderInlines(only.children, `${key}i${index}`) : <div className="grid gap-1.5">{renderBlocks(item, `${key}i${index}b`)}</div>}</li>;
      });
      return block.ordered
        ? <ol className="grid list-decimal gap-1 pl-5" key={key} start={block.start === 1 ? undefined : block.start}>{items}</ol>
        : <ul className="grid list-disc gap-1 pl-5" key={key}>{items}</ul>;
    }
    case "blockquote":
      return <blockquote className="grid gap-2 border-l-2 border-border pl-3 text-muted-foreground" key={key}>{renderBlocks(block.children, `${key}q`)}</blockquote>;
    case "table":
      return (
        <div className="relative max-w-full overflow-x-auto rounded-lg border" key={key}>
          <table className="w-full border-collapse text-left">
            <thead className="bg-muted/60">
              <tr>{block.header.map((cell, index) => <th className="border-b px-2 py-1 font-semibold" key={index} scope="col" style={{ textAlign: block.align[index] ?? undefined }}>{renderInlines(cell, `${key}h${index}`)}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => <tr className="border-t first:border-t-0" key={rowIndex}>{row.map((cell, index) => <td className="px-2 py-1 align-top" key={index} style={{ textAlign: block.align[index] ?? undefined }}>{renderInlines(cell, `${key}r${rowIndex}c${index}`)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      );
    case "hr":
      return <hr className="border-border" key={key} />;
  }
}

function renderInlines(nodes: MarkdownInline[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text": return <Fragment key={key}>{node.text}</Fragment>;
      case "br": return <br key={key} />;
      case "strong": return <strong className="font-semibold" key={key}>{renderInlines(node.children, key)}</strong>;
      case "em": return <em key={key}>{renderInlines(node.children, key)}</em>;
      case "del": return <del key={key}>{renderInlines(node.children, key)}</del>;
      case "code": return <code className="rounded bg-foreground/[0.07] px-1 py-px font-mono text-[0.92em]" key={key}>{node.text}</code>;
      case "link": return <a className="font-medium text-primary underline underline-offset-2 hover:no-underline" href={node.href} key={key} rel="noopener noreferrer nofollow" target="_blank">{renderInlines(node.children, key)}</a>;
    }
  });
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked (insecure page or no permission): the code can still be selected by hand.
    }
  };
  return (
    <div className="relative min-w-0 overflow-hidden rounded-lg border bg-foreground/[0.04]">
      <div className="flex items-center justify-between gap-2 border-b px-2 py-0.5 text-[10px] text-muted-foreground">
        <span className="font-mono">{lang || "code"}</span>
        <button aria-label={copied ? "Copied" : "Copy code"} className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => void copy()} type="button">
          {copied ? <Check aria-hidden="true" className="size-3" /> : <Copy aria-hidden="true" className="size-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-2 font-mono text-[11px] leading-relaxed"><code>{text}</code></pre>
    </div>
  );
}
