import { useId } from "react";
import { Modal } from "react-responsive-modal";
import { useTranslation } from '@/components/useTranslations';
import styles from '@/styles/promptModal.module.css';

export default function PromptModal({ open, onClose, title, description, icon, discord = false, children }) {
  const { t: text } = useTranslation("common");
  const titleId = useId();
  return (
    <Modal
      open={open}
      center
      onClose={onClose}
      ariaLabelledby={titleId}
      showCloseIcon={false}
      animationDuration={200}
      classNames={{ modal: discord ? styles.discord : styles.account }}
    >
      <button type="button" className={styles.close} onClick={onClose} aria-label={text("close")}>✕</button>
      {icon && <div className={styles.icon}>{icon}</div>}
      <h2 id={titleId} className={styles.title}>{title}</h2>
      <p className={styles.description}>{description}</p>
      {children}
    </Modal>
  );
}
