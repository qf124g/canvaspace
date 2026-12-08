import { memo, useEffect, useRef, useState } from 'react';
import { t } from '../locales';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="code-block">
      <div className="code-head">
        <span>{language}</span>
        <button type="button" onClick={copy}>
          {copied ? t('common.copied') : t('common.copy')}
        </button>
      </div>
      <SyntaxHighlighter language={language} style={oneLight}>
        {code}
      </SyntaxHighlighter>
    </div>
  );
}

// Markdown 渲染：支持 GFM 表格、代码块高亮与复制
// 流式阶段按 150ms 节流解析，避免每帧重新解析整段 Markdown
function MarkdownView({ markdown, streaming = false }: { markdown: string; streaming?: boolean }) {
  const latest = useRef(markdown);
  const [rendered, setRendered] = useState(markdown);

  useEffect(() => {
    latest.current = markdown;
  }, [markdown]);

  useEffect(() => {
    if (!streaming) return;
    const timer = window.setInterval(() => setRendered(latest.current), 150);
    return () => window.clearInterval(timer);
  }, [streaming]);

  // 生成结束时立即渲染最终内容，避免残留节流中间态
  useEffect(() => {
    if (!streaming) setRendered(markdown);
  }, [markdown, streaming]);

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code(props) {
            const { className, children } = props;
            const text = String(children).replace(/\n$/, '');
            const match = /language-(\w+)/.exec(className || '');
            const isBlock = Boolean(match) || text.includes('\n');
            if (!isBlock) {
              return <code className={className}>{children}</code>;
            }
            return <CodeBlock language={match?.[1] ?? 'text'} code={text} />;
          },
          a(props) {
            return (
              <a href={props.href} target="_blank" rel="noreferrer">
                {props.children}
              </a>
            );
          },
          table(props) {
            return (
              <div className="table-wrap">
                <table>{props.children}</table>
              </div>
            );
          },
        }}
      >
        {rendered}
      </ReactMarkdown>
    </div>
  );
}

export default memo(MarkdownView);