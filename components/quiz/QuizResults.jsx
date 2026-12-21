import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaChevronDown, FaChevronRight, FaRedo, FaShareAlt, FaTimes, FaTrophy } from 'react-icons/fa';
import { formatMs, MAX_SCORE } from '@mapfinder/quiz-kit/core';
import { asset, localizedPath } from '@/lib/basePath';
import { landingForBoard, landingKey, landingPath } from '@/shared/modes/landings';
import { NO_PROFILE_LINKS } from '../utils/externalLinks';
import { partyQuizLabels } from '@/shared/modes/party';
import { QUIZ_RANK_LIMIT } from '@/shared/modes/run';
import { quizKey, quizOf, regionLabel } from '@/shared/modes/client';
import { QUIZ_PATHS, quizUrl } from '../modes/quizClient';

export function resultLink(mode, region, islands, lang) {
  const page = landingForBoard(mode, region);
  const path = page ? landingPath(page) : QUIZ_PATHS[mode];
  return 'https://www.worldguessr.com' + quizUrl(localizedPath(path, lang), '', region === 'all' && islands);
}

// The share card leads with the challenge, then the score to beat and the
// quiz's name. Long lines wrap (up to two) instead of squeezing, and the stack
// is centred above the wordmark.
async function drawCard(canvas, { headline, result, detail, quiz, placement, date }, src = asset('/world-tile.jpg')) {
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
  const width = 680;
  const wrap = (text, font) => {
    ctx.font = font;
    const lines = [''];
    for (const word of text.split(' ')) {
      const next = lines.at(-1) ? lines.at(-1) + ' ' + word : word;
      if (lines.at(-1) && lines.length < 2 && ctx.measureText(next).width > width) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    return lines;
  };
  const blocks = [
    { font: '600 52px Lexend, sans-serif', color: '#fff', size: 52, lead: 64, lines: wrap(headline, '600 52px Lexend, sans-serif') },
    { font: '800 132px Lexend, sans-serif', color: '#ffce56', size: 132, lead: 132, gap: 28, lines: [result] },
    detail && { font: '500 38px Lexend, sans-serif', color: '#fff', size: 38, lead: 46, gap: 8, lines: [detail] },
    { font: '600 38px Lexend, sans-serif', color: '#a7efbc', size: 38, lead: 48, gap: 34, lines: wrap(quiz, '600 38px Lexend, sans-serif') },
    placement && { font: '600 28px Lexend, sans-serif', color: '#ffce56', size: 28, lead: 34, gap: 16, lines: [placement] },
  ].filter(Boolean);
  const height = blocks.reduce((sum, b) => sum + (b.gap || 0) + b.size + (b.lines.length - 1) * b.lead, 0);
  let y = Math.max(20, (500 - height) / 2);
  for (const block of blocks) {
    ctx.font = block.font;
    ctx.fillStyle = block.color;
    y += (block.gap || 0) + block.size;
    block.lines.forEach((text, i) => ctx.fillText(text, 64, y + i * block.lead, width));
    y += (block.lines.length - 1) * block.lead;
  }
  ctx.font = '48px "Jockey One", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.fillText('WorldGuessr', 64, 572);
  const divider = 64 + ctx.measureText('WorldGuessr').width + 24;
  ctx.fillStyle = '#ffffff66';
  ctx.fillRect(divider, 540, 2, 32);
  ctx.font = '500 28px Lexend, sans-serif';
  ctx.fillStyle = '#c3d3c9';
  ctx.fillText(date, divider + 24, 566);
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

// The quiz's own name ("Oceania Map Quiz"), as its page heads it.
function quizName(t, mode, region) {
  const page = landingForBoard(mode, region);
  return t(page ? landingKey(page, 'Heading') : quizKey(mode, 'Heading'));
}

// The board a run was played on, as the solo and party end cards title it.
export function quizRunTitle(host, mode, region, islands) {
  const { t } = host;
  const board = region === 'all' ? (islands ? t('quizIslands') : '') : regionLabel(mode, region, host);
  return quizOf(mode)?.pool === 'board' && region !== 'all'
    ? [board, partyQuizLabels(t, mode, region).label].join(' · ')
    : [t(quizKey(mode)), board].filter(Boolean).join(' · ');
}

// The value rolls up from zero as the card lands: a race's "1:04.3" or a
// score. Anything else (a fix-up run's sentence) shows as it is.
const ROLL_MS = 1000;
function useRoll(value, lang) {
  const parts = /^(\d+):(\d\d)\.(\d)$/.exec(value);
  const end = parts ? (+parts[1] * 60 + +parts[2]) * 1000 + +parts[3] * 100
    : /^[\d.,\s\u00a0\u202f]+$/.test(value) ? Number(value.replace(/\D/g, '')) : null;
  const show = (n) => (parts ? formatMs(n, true) : Math.round(n).toLocaleString(lang));
  const [shown, setShown] = useState(end == null ? value : show(0));
  useEffect(() => {
    if (end == null) return setShown(value);
    let frame;
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / ROLL_MS);
      setShown(k < 1 ? show(end * (1 - Math.pow(1 - k, 3))) : value);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}

// One warm sentence for how the run went. A race only finishes with every
// place found, so it never speaks of tries.
function cheer(fixing, time, score, max) {
  if (fixing) return 'quizResultPractice';
  if (time) return 'quizResultAll';
  if (score >= max) return 'quizResultPerfect';
  if (score >= max * 0.7) return 'quizResultGreat';
  if (score >= max * 0.4) return 'quizResultGood';
  return 'quizResultStart';
}

export default function QuizResults({ host, mode, region, islands, rank, guest, onClaim, notice, onRetry, result, onShare }) {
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
  // Short races keep the full board size in count, but only played places can be retried.
  const retryCount = useMemo(() => practice ? (result.rows?.().length ?? result.count) - result.first : 0, [practice, result]);
  const perfect = history?.filter(row => row.points === MAX_SCORE).length;
  const title = quizRunTitle(host, mode, region, islands);
  const value = fixing ? t('quizRaceFixedScore', { found: result.first, total: result.count }) : time || score.toLocaleString(lang);
  const detail = time ? '' : '/ ' + (history.length * MAX_SCORE).toLocaleString(lang);
  const best = result.newBest ?? (!time && score > 0 && score >= result.best);
  const placement = !fixing && rank >= 1 && rank <= QUIZ_RANK_LIMIT
    ? t(guest ? 'quizGuestPlacement' : 'quizPlacement', { rank }) : '';
  const canShare = !fixing && !NO_PROFILE_LINKS;
  const shown = useRoll(value, lang);
  return (
    <div className="quizResult">
      <h2>{title}</h2>
      <div className={`quizResultScore${fixing ? ' quizResultScore--fixed' : ''}`}>
        <span className="quizResultRoll"><span aria-hidden="true">{value}</span><span>{shown}</span></span>
        {!time && <span className="quizResultMax">{detail}</span>}
      </div>
      <p className="quizResultCheer">{t(cheer(fixing, time, score, history?.length * MAX_SCORE))}</p>
      {!time && perfect > 0 && <p>{t('quizFullPoints', { perfect, count: history.length })}</p>}
      {best && !fixing && <strong><FaTrophy aria-hidden="true" /> {t('quizNewBest')}</strong>}
      {placement && <strong role="status">{placement}</strong>}
      {!fixing && notice && <p role="status">{t(notice)}{notice === 'quizTopError' && onRetry && (
        <> <button type="button" className="quizResultClaim" onClick={onRetry}>{t('retry')}</button></>
      )}</p>}
      {placement && guest && onClaim && (
        <button type="button" className="quizResultClaim" onClick={onClaim}>{t('quizClaim')}</button>
      )}
      <div className="quizResultButtons">
        {canShare && <QuizShare onShare={onShare} t={t} lang={lang} placement={placement} mode={mode} quiz={quizName(t, mode, region)} result={value}
          max={time ? '' : (history.length * MAX_SCORE).toLocaleString(lang)} detail={detail} url={resultLink(mode, region, islands, lang)} />}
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
export function QuizReview({ open, instant, t, lang, time, rows, history, tag, onRow, onFocus, keyed }) {
  // Mounted closed, then opened a frame later, so the first open slides too.
  // `instant`: open from the first frame (a saved run shown as it ended).
  const [shown, setShown] = useState(!!instant && open);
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

function QuizShare({ t, lang, placement, mode, quiz, result, max, detail, url, onShare }) {
  const [date] = useState(() => new Date().toLocaleDateString(lang, { year: 'numeric', month: 'short', day: 'numeric' }));
  const card = { headline: t(max ? 'quizBeatScore' : 'quizBeatTime'), result, detail, quiz, placement, date };
  const text = max ? t('quizShareScore', { score: result, max, quiz }) : t('quizShareTime', { time: result, quiz });
  const message = text + '\n' + url;
  if (onShare) return (
    <button type="button" className="mf-btn mf-btn--primary" onClick={async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await onShare(message, (canvas, src) => drawCard(canvas, card, src), `${result} - ${quiz}`);
      } finally {
        button.disabled = false;
      }
    }}>
      <FaShareAlt aria-hidden="true" />{t('share')}
    </button>
  );
  return <WebShare {...{ t, mode, card, text, message, url }} />;
}

function WebShare({ t, mode, card, text, message, url }) {
  const dialog = useRef(null);
  const canvas = useRef(null);
  const [image, setImage] = useState(null);
  const [feedback, setFeedback] = useState('');
  const pending = useRef(false);
  const filename = 'worldguessr-' + mode + '.png';

  useEffect(() => {
    let active = true;
    let src;
    setImage(null);
    drawCard(canvas.current, card).then(blob => {
      if (!active || !blob) return;
      src = URL.createObjectURL(blob);
      setImage({ src, file: new File([blob], filename, { type: 'image/png' }) });
    }).catch(() => {}); // Text and link still work if canvas export is unavailable.
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
    // The card is rebuilt each render; redraw only when its text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.headline, card.result, card.detail, card.quiz, card.placement, card.date, filename]);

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
          <canvas ref={canvas} width="1200" height="630" role="img" aria-label={[text, card.placement, card.date].filter(Boolean).join(' ')} />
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
