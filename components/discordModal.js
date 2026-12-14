import PromptModal from "./ui/PromptModal";
import { useTranslation } from '@/components/useTranslations';
import gameStorage from "./utils/localStorage";

export default function DiscordModal({ shown, setOpen }) {
  const { t: text } = useTranslation("common");

  const handleClose = () => {
    gameStorage.setItem("shownDiscordModal", Date.now().toString());
    setOpen(false);
  };

  return (
    <PromptModal
      open={shown}
      onClose={handleClose}
      discord
      title={text("joinDiscord")}
      description={text("joinDiscordDesc")}
    >
      <div style={{
        borderRadius: '12px',
        overflow: 'hidden',
        border: '1px solid rgba(255, 255, 255, 0.1)',
        boxShadow: '0 4px 15px rgba(0, 0, 0, 0.25)',
        marginBottom: '20px',
        background: 'rgba(0, 0, 0, 0.2)',
      }}>
        <iframe
          src="https://discord.com/widget?id=1229957469116301412&theme=dark"
          width="100%"
          height="350"
          allowtransparency="true"
          sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
          style={{ display: 'block' }}
        ></iframe>
      </div>

      <button
        onClick={handleClose}
        style={{
          background: 'none',
          border: 'none',
          color: 'rgba(255, 255, 255, 0.65)',
          fontSize: '0.95rem',
          fontFamily: 'inherit',
          cursor: 'pointer',
          padding: '6px 12px',
          textDecoration: 'underline',
          textDecorationColor: 'rgba(255, 255, 255, 0.3)',
          textUnderlineOffset: '2px',
          transition: 'color 0.2s',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.color = 'rgba(255, 255, 255, 0.9)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = 'rgba(255, 255, 255, 0.55)'; }}
      >
        {text("notNow")}
      </button>
    </PromptModal>
  );
}
