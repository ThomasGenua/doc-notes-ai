import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { LicensedComparison } from './LicensedComparison';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { LicensedArticle, LicensedReview } from '@/lib/api/database.types';

export function LicensedResearch({ scope }: { scope: string }) {
  const ui = useUiTranslation();
  const api = useWorkflowClient('licensed:' + scope);
  const [questions, setQuestions] = useState('');
  const [review, setReview] = useState<LicensedReview | null>(null);
  const [article, setArticle] = useState<LicensedArticle | null>(null);
  const terms = questions
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const valid = terms.length > 0 && terms.length <= 4 && terms.every((q) => q.length >= 2 && q.length <= 220);
  return (
    <details className="space-y-3 rounded border p-3">
      <summary className="font-medium">{ui('Search licensed journals')}</summary>
      <label className="block">
        {ui(
          'Enter up to four literature searches, one per line. Use general terms without patient identifiers.',
        )}
        <textarea
          className="block w-full rounded border bg-background p-2"
          disabled={api.busy}
          maxLength={884}
          value={questions}
          onChange={(e) => {
            setQuestions(e.target.value);
            setReview(null);
            setArticle(null);
          }}
          placeholder={ui('Example search: diabetes prevention')}
        />
      </label>
      <Button
        disabled={!valid || api.busy}
        onClick={async () => {
          setArticle(null);
          setReview(await api.run<LicensedReview>('licensed-research/review', { questions: terms }));
        }}
      >
        {ui('Find cited passages')}
      </Button>
      {review && (
        <div aria-live="polite">
          {review.collections.length === 0 ? (
            <p>{ui('Your clinics have no active publisher collection.')}</p>
          ) : (
            <>
              <p>
                {ui('Licensed collections')} · {review.collections.join(', ')}
              </p>
              {review.results.map((group) => (
                <section className="my-3" key={group.question}>
                  <h3 className="font-semibold">{group.question}</h3>
                  {!group.articles.length && <p>{ui('No matching passages.')}</p>}
                  {group.articles.map((a) => (
                    <article className="my-2 border-l-2 pl-3" key={a.id}>
                      <h4>{a.title}</h4>
                      <blockquote className="whitespace-pre-wrap">{a.passage}</blockquote>
                      <p>
                        {a.citation} · {a.publisher} · {a.version}
                      </p>
                      <Button
                        variant="link"
                        disabled={api.busy}
                        onClick={async () =>
                          setArticle(
                            await api.run<LicensedArticle>('licensed-research/article', { id: a.id }),
                          )
                        }
                      >
                        {ui('Read licensed text')}
                      </Button>
                      <a href={a.url} className="underline" target="_blank" rel="noreferrer">
                        {ui('Publisher source')}
                      </a>
                    </article>
                  ))}
                </section>
              ))}
            </>
          )}
        </div>
      )}
      {review && <LicensedComparison key={questions} scope={scope} review={review} />}
      {article && (
        <article className="space-y-2 border p-3">
          <h3>{article.title}</h3>
          <p>
            {article.citation} · {ui('Access through {date}', { date: article.licensedThrough })}
          </p>
          <p className="max-h-96 overflow-auto whitespace-pre-wrap">{article.body}</p>
          <Button variant="outline" onClick={() => setArticle(null)}>
            {ui('Close article')}
          </Button>
        </article>
      )}
      {api.error && <p role="alert">{api.error}</p>}
    </details>
  );
}
