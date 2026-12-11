import ReactMarkdown from 'react-markdown';

export function ClinicalMarkdown({ children }: { children: string }) {
  return (
    <div className="prose prose-sm max-w-none break-words text-foreground dark:prose-invert prose-headings:my-2 prose-headings:text-base prose-headings:font-semibold prose-p:my-2 prose-ol:list-decimal prose-ol:pl-5 prose-ul:list-disc prose-ul:pl-5 prose-li:my-0.5">
      <ReactMarkdown skipHtml components={{
        a: ({ href, children: label }) => href && /^https?:\/\//i.test(href)
          ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline">{label}</a>
          : <>{label}</>,
        img: ({ alt }) => <>{alt}</>,
      }}>{children}</ReactMarkdown>
    </div>
  );
}
