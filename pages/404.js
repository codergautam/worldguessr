import Head from 'next/head';
import { useRef } from 'react';
import { FaFlag, FaHome, FaPlane } from 'react-icons/fa';
import { useTranslation } from '@/components/useTranslations';
import { asset, localizedPath, navigate } from '@/lib/basePath';
import styles from '@/styles/NotFound.module.css';

export default function NotFound() {
  const { t, lang } = useTranslation();
  const home = navigate(lang === 'en' ? '/' : `/${lang}`);

  const eyes = useRef(null);

  function lookAtPointer(event) {
    if (event.pointerType !== 'mouse') return;
    const { left, top, width, height } = eyes.current.getBoundingClientRect();
    const dx = event.clientX - left - width / 2;
    const dy = event.clientY - top - height / 2;
    const scale = 9 / Math.max(width, Math.hypot(dx, dy));
    eyes.current.style.setProperty('--look', `translate(${dx * scale}px, ${dy * scale}px)`);
  }

  return (
    <main className={styles.page} onPointerMove={lookAtPointer}>
      <Head>
        <title>{`404 · ${t('lostHeading')} · WorldGuessr`}</title>
        <meta name="robots" content="noindex" />
        <link rel="icon" href={asset('/icon.ico')} />
      </Head>
      <a className={styles.wordmark} href={home}>WorldGuessr</a>
      <div className={styles.content}>
        <svg className={styles.scene} viewBox="0 0 900 356" aria-hidden="true">
          <g fill="none" stroke="white" strokeWidth="4" strokeLinecap="round">
            <circle cx="22" cy="232" r="9" />
            <path strokeDasharray="6 12" d="M40 228C153 202 152 76 86 111S88 271 270 193S500 105 622 189S873 265 814 183S714 250 830 104" />
          </g>
          <g transform="rotate(-50 857 70)">
            <FaPlane x="825" y="38" size={64} />
          </g>
          {[224, 676].map(x => (
            <text key={x} x={x} y="321" textAnchor="middle" className={styles.four}
              transform={`rotate(${x < 450 ? -7 : 7} ${x} 230)`}>4</text>
          ))}
          <g className={styles.pin} transform="rotate(-12 450 96)">
            <path fill="#ff474c" d="M450 101C441 88 413 60 413 40a37 37 0 1 1 74 0c0 20-28 48-37 61Z" />
            <text x="450" y="58" textAnchor="middle" fontWeight="800" fontSize="54" fill="white">?</text>
          </g>
          <g transform="translate(330 116)">
            <image href={asset('/icon.png')} width="240" height="240" />
            <g ref={eyes}>
              {[91, 149].map(x => (
                <g key={x}>
                  <ellipse cx={x} cy="115" rx="27" ry="32" fill="white" />
                  <g className={styles.pupil}>
                    <ellipse cx={x} cy="115" rx="14" ry="18" fill="#132039" />
                    <circle cx={x - 4} cy="108" r="5" fill="white" />
                  </g>
                </g>
              ))}
            </g>
            <ellipse cx="120" cy="160" rx="8" ry="10" fill="#132039" />
          </g>
        </svg>
        <h1 aria-label={`404 ${t('lostHeading')}`}>{t('lostHeading')}</h1>
        <p>{t('pageNotFound')}</p>
        <div className={styles.actions}>
          <a href={home}><FaHome aria-hidden="true" />{t('backToHome')}</a>
          <a className={styles.quizzes} href={navigate(localizedPath('/quizzes', lang))}><FaFlag aria-hidden="true" />{t('tryQuiz')}</a>
        </div>
      </div>
    </main>
  );
}
