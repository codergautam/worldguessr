import React, { useLayoutEffect, useRef, useState } from 'react';

export function QuizLoadError({ t, onRetry }) {
  return (
    <div className="mf-banner wg-quiz-load-error" role="alert">
      {t('errorLoadingMap')}
      <button type="button" className="mf-btn mf-btn--primary" onClick={onRetry}>{t('retry')}</button>
    </div>
  );
}

// Only this quiz handles its globe's failure. Unmount the unplayable round
// (including its clock) until the player retries, on both web and native.
export default function QuizMapGuard({ children, t, standby }) {
  const root = useRef(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const el = root.current;
    const fail = () => setFailed(true);
    el.addEventListener('wg-globe-error', fail);
    return () => el.removeEventListener('wg-globe-error', fail);
  }, []);
  return (
    <div ref={root} style={{ display: 'contents' }}>
      {failed ? !standby && (
        <div className="wg-quiz-stage wg-quiz-stage--instant">
          <div className="mf-quiz">
            <div className="mf-space" />
            <QuizLoadError t={t} onRetry={() => setFailed(false)} />
          </div>
        </div>
      ) : children}
    </div>
  );
}
