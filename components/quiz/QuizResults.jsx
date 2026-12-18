import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaChevronDown, FaChevronRight, FaRedo, FaShareAlt, FaTimes, FaTrophy } from 'react-icons/fa';
import { MAX_SCORE } from '@mapfinder/quiz-kit/core';
import { asset } from '@/lib/basePath';
import { landingForBoard, landingPath } from '@/shared/modes/landings';
import { NO_PROFILE_LINKS } from '../utils/externalLinks';
import { partyQuizLabels } from '@/shared/modes/party';
import { quizKey, quizOf, regionLabel } from '@/shared/modes/client';
import { QUIZ_PATHS, quizUrl } from '../modes/quizClient';

export function resultLink(mode, region, islands) {
  const page = landingForBoard(mode, region);
  const path = page ? landingPath(page) : QUIZ_PATHS[mode];
  return 'https://www.worldguessr.com' + quizUrl(path, '', region === 'all' && islands);
}

async function drawCard(canvas, title, result, detail, challenge, src = asset('/world-tile.jpg')) {
  const globe = new Image();
  globe.src = src;
  await Promise.all([globe.decode().catch(() => {}), document.fonts.ready, document.fonts.load('56px "Jockey One"')]);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 1200, 630);
  if (globe.naturalWidth) ctx.drawImage(globe, 605, -64, 760, 760);
  const wash = ctx.createLinearGradient(0, 0, 960, 0);
  wash.addColorStop(0, '#0c291b');
  wash.addColorStop(0.57, '#0c291bfa');
  wash.addColorStop(1, '#0c291b00');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 1200, 630);
  const line = (text, y, font, color = '#fff') => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(text, 64, y, 675);
  };
  line('WorldGuessr', 92, '56px "Jockey One", sans-serif');
  line(title, 210, '600 46px Lexend, sans-serif');
  line(result, 347, '800 124px Lexend, sans-serif', '#ffce56');
  line(detail, 416, '500 40px Lexend, sans-serif');
  line(challenge, 554, '600 40px Lexend, sans-serif', '#a7efbc');
  return new Promise(resolve => canvas.toBlob(resolve));
}

const TIERS = ['missed', 'few', 'first'];
const tierKey = { first: 'quizKeyFirst', few: 'quizKeyFew', missed: 'quizKeyHint' };
// A key entry such as "2 right away", its number bright wherever the
// language puts it.
const MARK = '\u2063';
const keyPhrase = (t, tier, n) => t(tierKey[tier], { n: MARK }).split(MARK).flatMap((part, i) => (i ? [<b key={i}>{n}</b>, part] : [part]));
// A scored round's tier, as the globe colours it (the kit's tierOfRow).
const rowTier = row => row.points >= MAX_SCORE ? 'first' : row.points > 0 ? 'few' : 'missed';

// The board a run was played on, as the solo and party end cards title it.
export function quizRunTitle(host, mode, region, islands) {
  const { t } = host;
  const board = region === 'all' ? (islands ? t('quizIslands') : '') : regionLabel(mode, region, host);
  return quizOf(mode)?.pool === 'board' && region !== 'all'
    ? [board, partyQuizLabels(t, mode, region).label].join(' · ')
    : [t(quizKey(mode)), board].filter(Boolean).join(' · ');
}

export default function QuizResults({ host, mode, region, islands, result, onShare }) {
  const { t, lang } = host;
  const { time, score, history, tag, onRow, play, practice, fixing, onReview, onFocus } = result;
  const [review, setReview] = useState(false);
  // The list stays mounted once opened so it can slide closed.
  const [opened, setOpened] = useState(false);
  const toggleReview = () => {
    setReview(!review);
    setOpened(true);
    onReview?.(!review);
  };
  const retryCount = result.count - result.first;
  const perfect = history?.filter(row => row.points === MAX_SCORE).length;
  const title = quizRunTitle(host, mode, region, islands);
  const value = fixing ? t('quizRaceFixedScore', { found: result.first, total: result.count }) : time || score.toLocaleString(lang);
  const detail = time ? '' : '/ ' + (history.length * MAX_SCORE).toLocaleString(lang);
  const best = time ? result.newBest : score > 0 && score >= result.best;
  const canShare = !fixing && !NO_PROFILE_LINKS;
  return (
    <div className="quizResult">
      <h2>{title}</h2>
      <div className={`quizResultScore${fixing ? ' quizResultScore--fixed' : ''}`}>{value}{!time && <span>{detail}</span>}</div>
      {!time && perfect > 0 && <p>{t('quizFullPoints', { perfect, count: history.length })}</p>}
      {best && !fixing && <strong><FaTrophy aria-hidden="true" /> {t('quizNewBest')}</strong>}
      <div className="quizResultButtons">
        {canShare && <QuizShare onShare={onShare} t={t} title={title} mode={mode} result={value} detail={detail} time={time}
          url={resultLink(mode, region, islands)} />}
        <button type="button" className={`mf-btn mf-btn--${canShare ? 'secondary' : 'primary'}`} onClick={play}>{t('playAgain')}</button>
      </div>
      <div className="quizResultLinks">
        {practice && <button type="button" className="quizRetry" onClick={practice}>
          <FaRedo aria-hidden="true" />{t(retryCount === 1 ? 'quizRetryOne' : 'quizRetryPlaces', { n: retryCount })}
        </button>}
        <button type="button" className="quizReviewToggle" aria-expanded={review} onClick={toggleReview}>
          {t('quizReview')} <FaChevronDown aria-hidden="true" />
        </button>
      </div>
      {opened && <QuizReview open={review} {...{ t, lang, time, history, tag, onRow, onFocus }} rows={time ? result.rows : null} keyed={!!onReview} />}
    </div>
  );
}

// The breakdown under Review. `keyed`: the globe colours these places, so each
// row carries its colour and a key sits above the list. `onFocus` flies the
// globe to a row's place.
function QuizReview({ open, t, lang, time, rows, history, tag, onRow, onFocus, keyed }) {
  // Mounted closed, then opened a frame later, so the first open slides too.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(open));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const [focused, setFocused] = useState(null);
  useEffect(() => { if (!open) setFocused(null); }, [open]);
  const focus = code => {
    setFocused(code);
    onFocus(code);
  };
  const list = useMemo(() => {
    if (!rows) return history.map((row, i) => ({ row, i, tier: rowTier(row) }));
    return TIERS.flatMap(tier => rows().filter(row => row.tier === tier).map(row => ({ row, tier })));
  }, [rows, history]);
  const counts = TIERS.map(tier => [tier, list.filter(item => item.tier === tier).length]).filter(([, n]) => n > 0);
  const dot = tier => keyed && <i className={`quizReviewDot quizReviewDot--${tier}`} aria-hidden="true" />;
  return (
    <div className={`quizReviewPanel${shown ? ' is-open' : ''}`} inert={!open}>
      <div>
        {keyed && <p className="quizReviewKey">{counts.map(([tier, n]) => (
          <span key={tier}>{dot(tier)}<span>{keyPhrase(t, tier, n)}</span></span>
        ))}</p>}
        <ol className="quizReview">
          {time ? list.map(({ row, tier }) => {
            const content = <>
              {dot(tier)}
              {row.flag && <img className="quizReviewFlag" src={row.flag} alt="" draggable={false} />}
              <span className="quizReviewName">{row.name}</span>
              <span className="quizReviewValue">{row.time}</span>
            </>;
            return <li key={row.code}>{onFocus
              ? <button type="button" aria-pressed={focused === row.code} onClick={() => focus(row.code)}>{content}</button>
              : content}</li>;
          }) : list.map(({ row, i, tier }) => {
            const content = <>{dot(tier)}{tag(row)}<span className="quizReviewValue">{row.points.toLocaleString(lang)}</span></>;
            return <li key={i}>{onRow ? <button type="button" onClick={() => onRow(i)}>{content}<FaChevronRight aria-hidden="true" /></button>
              : onFocus && row.country ? <button type="button" aria-pressed={focused === row.country} onClick={() => focus(row.country)}>{content}</button>
              : content}</li>;
          })}
        </ol>
      </div>
    </div>
  );
}

function QuizShare({ t, title, mode, result, detail, time, url, onShare }) {
  const challenge = t('quizChallenge');
  const text = `WorldGuessr · ${title}\n${result}${detail ? ' ' + detail : ''}\n${challenge}`;
  const message = text + '\n' + url;
  if (onShare) return (
    <button type="button" className="mf-btn mf-btn--primary" onClick={async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await onShare(message, (canvas, src) => drawCard(canvas, title, result, detail, challenge, src));
      } finally {
        button.disabled = false;
      }
    }}>
      <FaShareAlt aria-hidden="true" />{t('share')}
    </button>
  );
  return <WebShare {...{ t, title, mode, result, detail, challenge, text, message, url }} />;
}

function WebShare({ t, title, mode, result, detail, challenge, text, message, url }) {
  const dialog = useRef(null);
  const canvas = useRef(null);
  const [image, setImage] = useState(null);
  const [feedback, setFeedback] = useState('');
  const pending = useRef(false);
  const filename = 'worldguessr-' + mode + '.png';

  useEffect(() => {
    let active = true;
    let src;
    drawCard(canvas.current, title, result, detail, challenge).then(blob => {
      if (!active || !blob) return;
      src = URL.createObjectURL(blob);
      setImage({ src, file: new File([blob], filename, { type: 'image/png' }) });
    }).catch(() => {}); // Text and link still work if canvas export is unavailable.
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [title, result, detail, challenge, filename]);

  useEffect(() => {
    if (feedback !== 'copied') return;
    const timer = setTimeout(() => setFeedback(''), 2500);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setFeedback('copied');
    } catch {
      setFeedback('manual');
      dialog.current?.showModal();
    }
  }

  async function share() {
    if (pending.current) return;
    if (!navigator.share) return copy();
    pending.current = true;
    try {
      const data = { text, url };
      const files = image && [image.file];
      if (files && navigator.canShare?.({ ...data, files })) data.files = files;
      await navigator.share(data);
    } catch (error) {
      if (error.name !== 'AbortError') dialog.current?.showModal();
    } finally {
      pending.current = false;
    }
  }

  return (
    <>
      <div className="quizShareGroup">
        <button type="button" className="mf-btn mf-btn--primary quizShare" onClick={share}>
          <FaShareAlt aria-hidden="true" />{t('share')}
        </button>
        <button type="button" className="mf-btn mf-btn--primary quizShareMore" aria-haspopup="dialog"
          aria-label={t('quizShareOptions')} title={t('quizShareOptions')} onClick={() => dialog.current.showModal()}>
          <FaChevronDown aria-hidden="true" />
        </button>
      </div>
      <dialog className="quizShareDialog" ref={dialog} onClose={() => setFeedback('')} aria-label={t('quizShareOptions')}
        onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
        <div>
          <button type="button" className="quizShareClose" aria-label={t('close')} onClick={() => dialog.current.close()}><FaTimes /></button>
          <canvas ref={canvas} width="1200" height="630" role="img" aria-label={text} />
          <div className="quizShareButtons">
            {image && <a download={filename} href={image.src} className="mf-btn mf-btn--secondary">{t('quizSaveImage')}</a>}
            <button type="button" className="mf-btn mf-btn--primary" onClick={copy}>{t('quizCopyResult')}</button>
          </div>
          {feedback === 'copied' && <p role="status">{t('shareCopied')}</p>}
          {feedback === 'manual' && <textarea readOnly aria-label={t('quizCopyResult')} onFocus={e => e.target.select()} value={message} />}
        </div>
      </dialog>
      {feedback === 'copied' && !dialog.current?.open && <span className="quizCopied" role="status">{t('shareCopied')}</span>}
    </>
  );
}
