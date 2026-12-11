import React, { useState, useRef, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Loader2 } from 'lucide-react';
import { AnatomicalPlate } from './AnatomicalPlates.jsx';
import { verifyAccessPhrase, setStoredPassphrase } from '../utils/api.js';

const EASE = [0.19, 1, 0.22, 1];

export default function AccessGate({ onUnlocked, notice = '' }) {
  const [phrase, setPhrase] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shakeCount, setShakeCount] = useState(0);
  const [activeNotice, setActiveNotice] = useState(notice);

  const inputRef = useRef(null);
  const submittingRef = useRef(false);
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    setActiveNotice(notice);
  }, [notice]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!submitting && shakeCount > 0) {
      inputRef.current?.focus();
    }
  }, [submitting, shakeCount]);

  const triggerShake = () => {
    setShakeCount((c) => c + 1);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;

    const candidate = phrase.trim();
    if (!candidate) {
      setErrorMsg('Enter an access phrase to proceed.');
      triggerShake();
      inputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    setActiveNotice('');

    try {
      const res = await verifyAccessPhrase(candidate);
      if (res?.ok || res?.unlocked) {
        setStoredPassphrase(candidate);
        onUnlocked?.();
        return;
      }
      setErrorMsg('Incorrect access phrase.');
      triggerShake();
      requestAnimationFrame(() => inputRef.current?.focus());
    } catch (err) {
      if (err?.status === 401) {
        setErrorMsg('Incorrect access phrase.');
      } else {
        setErrorMsg(
          err?.message || 'Unable to verify access with the examination server. Please retry.'
        );
      }
      triggerShake();
      requestAnimationFrame(() => inputRef.current?.focus());
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col justify-between bg-paper text-ink">
      <div className="paper-grain" aria-hidden="true" />

      {/* Minimal Archival Top Hairline */}
      <header className="relative z-10 border-b border-ink/15">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between gap-4 px-5 font-mono text-[10px] tracking-[0.16em] text-ink-faint uppercase sm:px-8 lg:px-12">
          <span className="truncate">University of Ibadan · College of Medicine</span>
          <span className="hidden shrink-0 sm:inline">MB II Oral Examination Hall</span>
        </div>
      </header>

      {/* Main Asymmetric Swiss Entry Gate */}
      <main className="relative z-10 mx-auto flex w-full max-w-[1360px] flex-1 items-center px-5 py-12 sm:px-8 lg:px-12 lg:py-20">
        <div className="grid w-full grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-16">
          {/* Left Column (7 cols): Broadsheet Title + Underline Passphrase Entry */}
          <motion.div
            initial={prefersReduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: EASE }}
            className="lg:col-span-7"
          >
            <p className="font-mono text-[11px] tracking-[0.14em] text-ink-faint uppercase">
              Restricted Academic Instrument
            </p>

            <h1 className="mt-4 font-display text-[3.25rem] leading-[0.95] tracking-[-0.03em] text-ink sm:text-[4.5rem] lg:text-[5.25rem]">
              Viva Socrates
            </h1>

            <p className="mt-4 font-editorial text-xl italic leading-relaxed text-ink-muted sm:text-2xl">
              University of Ibadan · MB II Oral Examination Hall
            </p>

            <div className="mt-10 max-w-md border-t border-ink/15 pt-8">
              <p className="text-sm leading-relaxed text-ink-muted">
                Enter the hall access phrase to open the examiner directory and spoken viva desk.
              </p>

              <motion.form
                key={shakeCount > 0 ? `shake-${shakeCount}` : 'gate-form'}
                initial={false}
                animate={
                  !prefersReduced && shakeCount > 0
                    ? { x: [0, -7, 6, -4, 3, 0] }
                    : { x: 0 }
                }
                transition={{ duration: 0.34, ease: EASE }}
                onSubmit={handleSubmit}
                noValidate
                className="mt-7"
              >
                <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:gap-4">
                  <div className="flex-1">
                    <label
                      htmlFor="access-phrase-input"
                      className="block font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase"
                    >
                      Access Phrase
                    </label>
                    <input
                      ref={inputRef}
                      id="access-phrase-input"
                      type="text"
                      autoFocus
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      value={phrase}
                      onChange={(e) => {
                        setPhrase(e.target.value);
                        if (errorMsg) setErrorMsg('');
                        if (activeNotice) setActiveNotice('');
                      }}
                      disabled={submitting}
                      aria-label="Access phrase"
                      aria-invalid={Boolean(errorMsg)}
                      aria-describedby={errorMsg ? 'access-gate-error' : undefined}
                      placeholder="Enter access phrase"
                      className={`mt-2 w-full border-b bg-transparent py-2.5 text-base text-ink placeholder-ink-faint transition-colors focus:outline-none disabled:opacity-60 ${
                        errorMsg
                          ? 'border-vermilion focus:border-vermilion'
                          : 'border-ink/30 focus:border-ink'
                      }`}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex shrink-0 items-center justify-center gap-2 bg-ink px-6 py-3 text-sm font-medium tracking-[0.02em] text-paper transition-colors hover:bg-vermilion disabled:opacity-55"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <>
                        <span>Enter Hall</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </button>
                </div>

                {/* Hairline Error / Session Notice Region */}
                <div className="mt-4 min-h-[1.5rem]">
                  {errorMsg ? (
                    <p
                      id="access-gate-error"
                      role="alert"
                      className="border-l-2 border-vermilion pl-3 font-mono text-xs text-vermilion"
                    >
                      {errorMsg}
                    </p>
                  ) : activeNotice ? (
                    <p
                      role="status"
                      className="border-l-2 border-ink/35 pl-3 font-mono text-xs text-ink-muted"
                    >
                      {activeNotice}
                    </p>
                  ) : null}
                </div>
              </motion.form>
            </div>
          </motion.div>

          {/* Right Column (5 cols): Open-Air Copperplate Anatomical Heart Engraving */}
          <div className="hidden lg:col-span-5 lg:flex lg:justify-end">
            <div className="w-full max-w-[340px] text-ink/75">
              <AnatomicalPlate
                motif="heart"
                animated
                accentColor="#B81D24"
                showCaption
              />
            </div>
          </div>
        </div>
      </main>

      {/* Quiet Bottom Colophon Hairline */}
      <footer className="relative z-10 border-t border-ink/15">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-5 py-4 font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase sm:px-8 lg:px-12">
          <span>UCH Ibadan · MB II Pathology &amp; Pharmacology</span>
          <span>Candidate Session Protected</span>
        </div>
      </footer>
    </div>
  );
}
