import { useId, useState, type FormEvent } from 'react';
import { Globe, Plus } from 'lucide-react';
import { useGPlus } from '../../App';

export function ExternalPlusOneWidget() {
  const { authedPost, ensureSignedIn, refreshPublicFeed, showToast, showError } = useGPlus();
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const urlId = useId();
  const titleId = useId();
  const errId = useId();

  const validateUrl = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return 'Enter a web URL starting with https:// or http://.';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'URL must start with https:// or http://.';
      }
      return null;
    } catch {
      return 'Enter a valid web address (for example, https://example.com).';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const validationErr = validateUrl(url);
    if (validationErr) {
      setErrorMsg(validationErr);
      document.getElementById(urlId)?.focus();
      return;
    }
    setErrorMsg(null);

    const signedUser = await ensureSignedIn();
    if (!signedUser) return;

    setSubmitting(true);
    try {
      await authedPost('/api/posts/external-plus-one', {
        url: url.trim(),
        title: title.trim(),
      });
      setUrl('');
      setTitle('');
      setTouched(false);
      await refreshPublicFeed();
      showToast('+1 saved and shared to the public stream!');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not +1 that link right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="gs-widget" aria-labelledby={`ext-plusone-heading-${urlId}`}>
      <h2 id={`ext-plusone-heading-${urlId}`} className="gs-widget-title">
        <span className="gs-plus-badge-inline">+1</span>
        <span>Recommend a Web URL</span>
      </h2>
      <p className="gs-widget-desc">
        Found something great online? Give it a +1 to recommend it to the stream.
      </p>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="gplus-field">
          <label htmlFor={urlId} className="gplus-label">
            Web URL
          </label>
          <input
            id={urlId}
            type="url"
            required
            className="gplus-input"
            placeholder="https://example.com/article"
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            value={url}
            aria-invalid={touched && Boolean(errorMsg)}
            aria-describedby={touched && errorMsg ? errId : undefined}
            data-error={errId}
            onChange={(e) => {
              setUrl(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            onBlur={() => {
              setTouched(true);
              if (url.trim()) setErrorMsg(validateUrl(url));
            }}
          />
          {touched && errorMsg && (
            <span id={errId} className="gplus-error-text">
              Error: {errorMsg}
            </span>
          )}
        </div>

        <div className="gplus-field">
          <label htmlFor={titleId} className="gplus-label">
            Title (optional)
          </label>
          <input
            id={titleId}
            type="text"
            className="gplus-input"
            maxLength={140}
            placeholder="Article or site title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <button type="submit" className="gplus-btn gplus-btn--primary" disabled={submitting}>
          <Globe size={15} aria-hidden="true" />
          <Plus size={14} aria-hidden="true" />
          <span>{submitting ? 'Sharing…' : '+1 & Share Link'}</span>
        </button>
      </form>
    </section>
  );
}
