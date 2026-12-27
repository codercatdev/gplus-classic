import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
} from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { Upload, X } from 'lucide-react';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import { isFirestoreSafeImageUrl, uploadOrInlineImage } from '../../lib/mediaUpload';
import { useGPlus } from '../../App';
import { getZagatDescriptor } from './mapsApi';
import type { PlaceSummary } from './types';

interface ZagatReviewDialogProps {
  open: boolean;
  place: PlaceSummary | null;
  onClose: () => void;
  onSaved: (placeId: string) => void;
}

interface FieldErrors {
  quoteSummary?: string;
  reviewText?: string;
  photoUrl?: string;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(30, Math.max(0, Math.round(value)));
}

export function ZagatReviewDialog({ open, place, onClose, onSaved }: ZagatReviewDialogProps) {
  const { ensureSignedIn, showToast } = useGPlus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const keepBtnRef = useRef<HTMLButtonElement>(null);
  const quoteInputRef = useRef<HTMLInputElement>(null);
  const reviewInputRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoFileInputRef = useRef<HTMLInputElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const announceTimerRef = useRef<number | null>(null);

  const titleId = useId();
  const foodId = useId();
  const decorId = useId();
  const serviceId = useId();
  const quoteId = useId();
  const quoteHintId = useId();
  const quoteErrId = useId();
  const reviewId = useId();
  const reviewHintId = useId();
  const reviewErrId = useId();
  const photoId = useId();
  const photoHintId = useId();
  const photoErrId = useId();

  const [foodScore, setFoodScore] = useState(25);
  const [decorScore, setDecorScore] = useState(23);
  const [serviceScore, setServiceScore] = useState(24);
  const [costTier, setCostTier] = useState(2);
  const [quoteSummary, setQuoteSummary] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [liveErrorText, setLiveErrorText] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const isDirty =
    quoteSummary.trim().length > 0 ||
    reviewText.trim().length > 0 ||
    photoUrl.trim().length > 0 ||
    foodScore !== 25 ||
    decorScore !== 23 ||
    serviceScore !== 24 ||
    costTier !== 2;

  const resetForm = useCallback(() => {
    setFoodScore(25);
    setDecorScore(23);
    setServiceScore(24);
    setCostTier(2);
    setQuoteSummary('');
    setReviewText('');
    setPhotoUrl('');
    setErrors({});
    setLiveErrorText('');
    setSubmitError(null);
    setShowDiscardConfirm(false);
    setSubmitting(false);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && place) {
      resetForm();
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close('');
    }
  }, [open, place, resetForm]);

  useEffect(() => {
    return () => {
      if (announceTimerRef.current) {
        window.clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  const scheduleAnnouncement = useCallback((message: string) => {
    if (announceTimerRef.current) window.clearTimeout(announceTimerRef.current);
    announceTimerRef.current = window.setTimeout(() => {
      setLiveErrorText(message);
    }, 500);
  }, []);

  const validateSingle = useCallback((field: keyof FieldErrors, value: string): string | undefined => {
    const trimmed = value.trim();
    if (field === 'quoteSummary') {
      if (trimmed.length > 200) return 'Keep your Zagat quote phrase under 200 characters.';
      return undefined;
    }
    if (field === 'reviewText') {
      if (trimmed.length < 10) return 'Write at least 10 characters sharing what stood out.';
      if (trimmed.length > 4000) return 'Keep your review under 4,000 characters.';
      return undefined;
    }
    if (field === 'photoUrl') {
      if (trimmed && !isFirestoreSafeImageUrl(trimmed)) {
        return 'Enter a valid http:// or https:// image URL, upload a photo, or leave blank.';
      }
      return undefined;
    }
    return undefined;
  }, []);

  const handleFieldBlur = (field: keyof FieldErrors, value: string) => {
    const msg = validateSingle(field, value);
    setErrors((prev) => ({ ...prev, [field]: msg }));
    if (msg) scheduleAnnouncement(msg);
  };

  const handleRequestClose = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
      window.setTimeout(() => keepBtnRef.current?.focus(), 0);
      return;
    }
    dialogRef.current?.close('dismiss');
  };

  const handleDialogCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    if (isDirty) {
      e.preventDefault();
      setShowDiscardConfirm(true);
      window.setTimeout(() => keepBtnRef.current?.focus(), 0);
    }
  };

  const handleDialogClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    setShowDiscardConfirm(false);
    onClose();
  };

  const isOutsideDialog = (e: ReactPointerEvent<HTMLDialogElement>): boolean => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    pointerDownOutsideRef.current = isOutsideDialog(e);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    if (pointerDownOutsideRef.current && isOutsideDialog(e) && !isDirty) {
      dialogRef.current?.close('backdrop');
    }
    pointerDownOutsideRef.current = false;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!place || submitting) return;

    setSubmitError(null);
    const nextErrors: FieldErrors = {
      quoteSummary: validateSingle('quoteSummary', quoteSummary),
      reviewText: validateSingle('reviewText', reviewText),
      photoUrl: validateSingle('photoUrl', photoUrl),
    };
    setErrors(nextErrors);

    if (nextErrors.quoteSummary) {
      quoteInputRef.current?.focus();
      return;
    }
    if (nextErrors.reviewText) {
      reviewInputRef.current?.focus();
      return;
    }
    if (nextErrors.photoUrl) {
      photoInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const signedIn = await ensureSignedIn();
      if (!signedIn) {
        setSubmitError('Sign in with Google to publish your Zagat review.');
        setSubmitting(false);
        return;
      }

      const cleanQuote = quoteSummary.trim().replace(/^["'“”]+|["'“”]+$/g, '').slice(0, 200);
      const cleanPhoto = photoUrl.trim();
      const safeAvatar = isFirestoreSafeImageUrl(signedIn.photoURL || '') || '';
      const safeLat = Number.isFinite(place.position.lat) ? place.position.lat : 0;
      const safeLng = Number.isFinite(place.position.lng) ? place.position.lng : 0;
      const payload: Record<string, unknown> = {
        placeId: String(place.id || '').slice(0, 256),
        placeName: place.name.slice(0, 200),
        placeAddress: place.address.slice(0, 400),
        lat: safeLat,
        lng: safeLng,
        authorId: signedIn.uid,
        authorName: (signedIn.displayName || 'Google+ User').slice(0, 100),
        authorAvatar: safeAvatar,
        foodScore: clampScore(foodScore),
        decorScore: clampScore(decorScore),
        serviceScore: clampScore(serviceScore),
        costTier: Math.min(4, Math.max(1, Math.round(costTier))),
        quoteSummary: cleanQuote,
        reviewText: reviewText.trim().slice(0, 4000),
        isPublic: true,
        plusOneBy: [],
        plusOneCount: 0,
        createdAt: new Date().toISOString(),
      };
      if (cleanPhoto) {
        const safePhoto = isFirestoreSafeImageUrl(cleanPhoto);
        if (!safePhoto) {
          setSubmitError('Please use a valid http:// or https:// image URL or upload a photo.');
          setSubmitting(false);
          return;
        }
        payload.photoUrl = safePhoto;
      }

      try {
        await addDoc(collection(db, 'local_reviews'), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'local_reviews');
      }

      showToast(`Published your Zagat review for ${place.name}.`);
      const savedPlaceId = place.id;
      dialogRef.current?.close('saved');
      onSaved(savedPlaceId);
    } catch (err) {
      setSubmitError(
        formatActionError('Could not save your review right now. Please try again.', err)
      );
    } finally {
      setSubmitting(false);
    }
  };

  const overallPreview = Math.round((foodScore + decorScore + serviceScore) / 3);

  return (
    <dialog
      ref={dialogRef}
      className="gplus-local-dialog"
      aria-labelledby={titleId}
      onCancel={handleDialogCancel}
      onClose={handleDialogClose}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      {...({ closedby: isDirty ? 'none' : 'any' } as Record<string, string>)}
    >
      <div className="gplus-local-dialog-header">
        <div>
          <h1 id={titleId}>Write a Zagat Review</h1>
          {place && <p className="gplus-local-dialog-place">{place.name}{place.address ? ` · ${place.address}` : ''}</p>}
        </div>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          aria-label="Close review dialog"
          onClick={handleRequestClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate style={{ display: 'flex', flexDirection: 'column', minBlockSize: 0 }}>
        <div className="gplus-local-dialog-body">
          <div className="visually-hidden" aria-live="polite" role="status">
            {liveErrorText}
          </div>

          {submitError && (
            <div className="gplus-local-alert" role="alert">
              <span>{submitError}</span>
            </div>
          )}

          {showDiscardConfirm && (
            <div className="gplus-local-dialog-cancel-bar" role="status">
              <span>Discard your unsaved review draft?</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  ref={keepBtnRef}
                  type="button"
                  className="gplus-btn"
                  onClick={() => setShowDiscardConfirm(false)}
                >
                  Keep Editing
                </button>
                <button
                  type="button"
                  className="gplus-btn gplus-btn--primary"
                  onClick={() => dialogRef.current?.close('discard')}
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          <fieldset className="gplus-local-sliders">
            <legend className="gplus-label" style={{ paddingInline: 4 }}>
              Zagat 0–30 Scale Ratings ({getZagatDescriptor(overallPreview)} · {overallPreview}/30 avg)
            </legend>
            <div className="gplus-local-slider-row">
              <label htmlFor={foodId} className="gplus-label">Food</label>
              <input
                id={foodId}
                type="range"
                min={0}
                max={30}
                step={1}
                value={foodScore}
                autoFocus
                onChange={(e) => setFoodScore(clampScore(Number(e.target.value)))}
              />
              <input
                type="number"
                className="gplus-local-slider-num"
                aria-label="Food score out of 30"
                min={0}
                max={30}
                step={1}
                value={foodScore}
                onChange={(e) => setFoodScore(clampScore(Number(e.target.value)))}
              />
            </div>

            <div className="gplus-local-slider-row">
              <label htmlFor={decorId} className="gplus-label">Decor</label>
              <input
                id={decorId}
                type="range"
                min={0}
                max={30}
                step={1}
                value={decorScore}
                onChange={(e) => setDecorScore(clampScore(Number(e.target.value)))}
              />
              <input
                type="number"
                className="gplus-local-slider-num"
                aria-label="Decor score out of 30"
                min={0}
                max={30}
                step={1}
                value={decorScore}
                onChange={(e) => setDecorScore(clampScore(Number(e.target.value)))}
              />
            </div>

            <div className="gplus-local-slider-row">
              <label htmlFor={serviceId} className="gplus-label">Service</label>
              <input
                id={serviceId}
                type="range"
                min={0}
                max={30}
                step={1}
                value={serviceScore}
                onChange={(e) => setServiceScore(clampScore(Number(e.target.value)))}
              />
              <input
                type="number"
                className="gplus-local-slider-num"
                aria-label="Service score out of 30"
                min={0}
                max={30}
                step={1}
                value={serviceScore}
                onChange={(e) => setServiceScore(clampScore(Number(e.target.value)))}
              />
            </div>
          </fieldset>

          <fieldset className="gplus-local-cost-group">
            <legend className="gplus-label" style={{ marginBlockEnd: 6 }}>Estimated Cost</legend>
            {[
              { tier: 1, label: '$', desc: 'Budget' },
              { tier: 2, label: '$$', desc: 'Moderate' },
              { tier: 3, label: '$$$', desc: 'Upscale' },
              { tier: 4, label: '$$$$', desc: 'Splurge' },
            ].map((item) => (
              <label key={item.tier} className="gplus-local-cost-option">
                <input
                  type="radio"
                  name="costTier"
                  value={item.tier}
                  checked={costTier === item.tier}
                  onChange={() => setCostTier(item.tier)}
                />
                <span>{item.label}</span>
                <span style={{ fontWeight: 400, fontSize: '0.78rem', color: 'var(--text-muted)' }}>{item.desc}</span>
              </label>
            ))}
          </fieldset>

          <div className="gplus-field">
            <label htmlFor={quoteId} className="gplus-label">Zagat Quote Phrase (optional)</label>
            <span id={quoteHintId} className="gplus-hint">
              Short classic phrase like &ldquo;Buzzing patio&rdquo; or &ldquo;Crisp espresso bar&rdquo;.
            </span>
            <input
              ref={quoteInputRef}
              id={quoteId}
              type="text"
              className="gplus-input"
              maxLength={200}
              placeholder="Buzzing patio and bold flavors"
              value={quoteSummary}
              data-error={quoteErrId}
              aria-invalid={errors.quoteSummary ? 'true' : 'false'}
              aria-describedby={errors.quoteSummary ? `${quoteHintId} ${quoteErrId}` : quoteHintId}
              onChange={(e) => {
                setQuoteSummary(e.target.value);
                if (errors.quoteSummary) {
                  setErrors((prev) => ({ ...prev, quoteSummary: undefined }));
                }
              }}
              onBlur={() => handleFieldBlur('quoteSummary', quoteSummary)}
            />
            {errors.quoteSummary && (
              <span id={quoteErrId} className="gplus-error-text">
                {errors.quoteSummary}
              </span>
            )}
          </div>

          <div className="gplus-field">
            <label htmlFor={reviewId} className="gplus-label">Your Review</label>
            <span id={reviewHintId} className="gplus-hint">
              At least 10 characters describing the vibe, dishes, or service.
            </span>
            <textarea
              ref={reviewInputRef}
              id={reviewId}
              className="gplus-textarea"
              required
              minLength={10}
              maxLength={4000}
              placeholder="What makes this place worth visiting?"
              value={reviewText}
              data-error={reviewErrId}
              aria-invalid={errors.reviewText ? 'true' : 'false'}
              aria-describedby={errors.reviewText ? `${reviewHintId} ${reviewErrId}` : reviewHintId}
              onChange={(e) => {
                setReviewText(e.target.value);
                if (errors.reviewText) {
                  setErrors((prev) => ({ ...prev, reviewText: undefined }));
                }
              }}
              onBlur={() => handleFieldBlur('reviewText', reviewText)}
            />
            {errors.reviewText && (
              <span id={reviewErrId} className="gplus-error-text">
                {errors.reviewText}
              </span>
            )}
          </div>

          <div className="gplus-field">
            <label htmlFor={photoId} className="gplus-label">Photo URL or upload (optional)</label>
            <span id={photoHintId} className="gplus-hint">
              Direct http:// or https:// image link, or upload an HD photo (up to 25 MB source).
            </span>
            <div className="gs-url-add-row">
              <input
                ref={photoInputRef}
                id={photoId}
                type="url"
                inputMode="url"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="gplus-input"
                placeholder="https://..."
                value={photoUrl.startsWith('data:') ? '' : photoUrl}
                data-error={photoErrId}
                aria-invalid={errors.photoUrl ? 'true' : 'false'}
                aria-describedby={errors.photoUrl ? `${photoHintId} ${photoErrId}` : photoHintId}
                onChange={(e) => {
                  setPhotoUrl(e.target.value);
                  if (errors.photoUrl) {
                    setErrors((prev) => ({ ...prev, photoUrl: undefined }));
                  }
                }}
                onBlur={() => handleFieldBlur('photoUrl', photoUrl)}
              />
              <input
                ref={photoFileInputRef}
                type="file"
                accept="image/*"
                className="visually-hidden"
                aria-label="Upload review photo"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setUploadingPhoto(true);
                  setErrors((prev) => ({ ...prev, photoUrl: undefined }));
                  setSubmitError(null);
                  void uploadOrInlineImage(file, { maxEdge: 1600, preserveGif: false })
                    .then((res) => {
                      setPhotoUrl(res.url);
                      showToast(`Review photo ready (${Math.round(res.bytes / 1024)} KB).`);
                    })
                    .catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Unable to process image.';
                      setErrors((prev) => ({
                        ...prev,
                        photoUrl: msg,
                      }));
                      scheduleAnnouncement(msg);
                    })
                    .finally(() => setUploadingPhoto(false));
                }}
              />
              <button
                type="button"
                className="gplus-btn"
                disabled={uploadingPhoto}
                onClick={() => photoFileInputRef.current?.click()}
              >
                <Upload size={15} aria-hidden="true" />
                {uploadingPhoto ? 'Uploading…' : 'Upload'}
              </button>
            </div>
            {photoUrl && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBlockStart: 6 }}>
                <img
                  src={photoUrl}
                  alt="Review photo preview"
                  style={{ inlineSize: 72, blockSize: 54, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--border-subtle)' }}
                />
                <button
                  type="button"
                  className="gplus-btn gplus-btn--ghost"
                  onClick={() => setPhotoUrl('')}
                >
                  Remove photo
                </button>
              </div>
            )}
            {errors.photoUrl && (
              <span id={photoErrId} className="gplus-error-text" role="alert">
                {errors.photoUrl}
              </span>
            )}
          </div>
        </div>

        <div className="gplus-local-dialog-footer">
          <button type="button" className="gplus-btn" onClick={handleRequestClose}>
            Cancel
          </button>
          <button type="submit" className="gplus-btn gplus-btn--primary" disabled={submitting || uploadingPhoto}>
            {submitting ? 'Publishing...' : 'Publish Zagat Review'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
