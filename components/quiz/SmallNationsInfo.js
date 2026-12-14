import { useId } from 'react';
import { IoClose } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { SmallNationExamples } from './hubPreviews';

export function SmallNationsInfo() {
  const { t: text, lang } = useTranslation('common');
  return (
    <div className="quizzesPage__smallInfo">
      <p>{text('quizSmallNationsInfo')}</p>
      <SmallNationExamples lang={lang} />
      <p>{text('quizSmallNationsShape')}</p>
      <p>{text('quizSmallNationsChoice')}</p>
    </div>
  );
}

export function SmallNationsDialog({ dialogRef, onClose }) {
  const { t: text } = useTranslation('common');
  const titleId = useId();
  return (
    <dialog ref={dialogRef} className="quizzesPage__partyEntry" aria-labelledby={titleId}
      onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <header>
          <h2 id={titleId}>{text('quizSmallNationsTitle')}</h2>
          <button type="button" aria-label={text('close')} onClick={() => dialogRef.current.close()}><IoClose /></button>
        </header>
        <SmallNationsInfo />
      </div>
    </dialog>
  );
}
