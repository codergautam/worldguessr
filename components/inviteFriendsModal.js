import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal } from 'react-responsive-modal';
import { FaCheck, FaPaperPlane, FaPlus, FaXmark } from 'react-icons/fa6';
import { IoShareOutline } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { timeAgo } from '@/shared/time/timeAgo';
import { useMultiplayer } from './multiplayer/MultiplayerProvider';
import { getPartyLink, SHARES_CODE_ONLY } from './utils/partyLink';
import UsernameWithFlag from './utils/usernameWithFlag';
import styles from '@/styles/inviteFriendsModal.module.css';

const REQUEST_FEEDBACK = [
  'friendReqError', 'friendReqSent', 'friendReqNotAccepting', 'friendReqNotFound',
  'friendReqAlreadySent', 'friendReqAlreadyReceived', 'alreadyFriends',
];
const EMPTY_FORM = { username: '', request: null };

function isOnline(friend) {
  return !!(friend.online && friend.socketId);
}

export default function InviteFriendsModal({ open, onClose, code, players, inCrazyGames, copyLink }) {
  const { t: text } = useTranslation('common');
  const { multiplayerState, sendMessage, subscribeMessages } = useMultiplayer();
  const dialog = useRef(null);
  const list = useRef(null);
  const layout = useRef(null);
  const [friends, setFriends] = useState(null);
  const [invites, setInvites] = useState(new Map());
  const [form, setForm] = useState(EMPTY_FORM);
  const [pendingName, setPendingName] = useState('');
  const { username, request } = form;
  const ready = multiplayerState.connected && multiplayerState.verified;
  const empty = ready && friends?.length === 0;

  useEffect(() => {
    if (!open) return;
    // Socket IDs can change while the dialog is closed or reconnecting.
    setFriends(null);
    if (!ready) return;
    const unsubscribe = subscribeMessages(data => {
      if (data.type === 'friends') {
        // The server appends accepted friends. Put the newest online friend first.
        if (!layout.current && dialog.current) layout.current = { height: dialog.current.offsetHeight, rows: new Map() };
        const online = data.friends.filter(isOnline).reverse();
        const offline = data.friends.filter(friend => !isOnline(friend));
        offline.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
        setFriends([...online, ...offline]);
      }
      if (data.type === 'toast' && data.key === 'newFriend') {
        if (list.current) list.current.scrollTop = 0;
        setForm(prev => prev.sentTo && prev.sentTo === data.name?.toLowerCase() ? EMPTY_FORM : prev);
      }
      if (data.type === 'toast' && data.key === 'inviteSent') {
        setInvites(prev => new Map(prev).set(data.name, { sent: true, until: Date.now() + 5000 }));
      }
    });
    const refresh = () => sendMessage({ type: 'getFriends' });
    refresh();
    const poll = setInterval(refresh, 5000);
    return () => {
      clearInterval(poll);
      unsubscribe();
    };
  }, [open, ready, sendMessage, subscribeMessages]);

  // Move existing rows only when their positions change, never on a routine refresh.
  useLayoutEffect(() => {
    const panel = dialog.current;
    const before = layout.current;
    if (!open || !panel) {
      layout.current = null;
      return;
    }
    const height = panel.offsetHeight;
    const rows = new Map(Array.from(panel.querySelectorAll('li'), row => [row, row.offsetTop]));
    layout.current = { height, rows };
    if (!before) return;
    const timing = { duration: 240, easing: 'cubic-bezier(.2, .75, .3, 1)' };
    const animations = [];
    if (height !== before.height) {
      if (list.current) animations.push(list.current.animate({ overflowY: ['hidden', 'hidden'] }, timing));
      animations.push(panel.animate({ height: [before.height + 'px', height + 'px'] }, timing));
    }
    for (const [row, top] of rows) {
      const from = before.rows.get(row);
      if (from == null || from === top) continue;
      animations.push(row.animate({ transform: [`translateY(${from - top}px)`, 'none'] }, timing));
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [open, ready, friends, request]);

  // Keep the server's five-second cooldown across closing and reopening.
  useEffect(() => {
    if (!invites.size) return;
    const next = Math.min(...Array.from(invites.values(), invite => invite.until));
    const timer = setTimeout(() => {
      setInvites(prev => new Map([...prev].filter(([, invite]) => invite.until > Date.now())));
    }, next - Date.now());
    return () => clearTimeout(timer);
  }, [invites]);

  // Replies carry no request ID. Keep one outstanding submission across close
  // and reopen, without clearing a new draft when the previous reply arrives.
  useEffect(() => {
    if (!pendingName) return;
    if (!ready) {
      setPendingName('');
      return;
    }
    function finish(state) {
      setPendingName('');
      setForm(prev => {
        if (prev.username !== pendingName) return prev;
        if (state === 8) return EMPTY_FORM;
        const request = REQUEST_FEEDBACK[state] || 'friendReqError';
        if (state === 1) return { username: '', request, sentTo: pendingName.trim().toLowerCase() };
        return { ...prev, request };
      });
    }
    const unsubscribe = subscribeMessages(data => {
      if (data.type === 'friendReqState') finish(data.state);
    });
    const timer = setTimeout(() => finish(0), 8000);
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [pendingName, ready, subscribeMessages]);

  function invite(friend) {
    if (sendMessage({ type: 'inviteFriend', friendId: friend.socketId })) {
      setInvites(prev => new Map(prev).set(friend.name, { sent: false, until: Date.now() + 5000 }));
    }
  }

  function addFriend(event) {
    event.preventDefault();
    const name = username.trim();
    if (!open || !name || pendingName || !ready) return;
    const sent = sendMessage({ type: 'sendFriendRequest', name, partyCode: code });
    if (sent) setPendingName(username);
    setForm({ username, request: sent ? null : 'friendReqError' });
  }

  async function share() {
    if (SHARES_CODE_ONLY || !navigator.share || /Windows NT/i.test(navigator.userAgent)) return copyLink();
    try {
      await navigator.share({ title: text('sharePartyInviteTitle'), url: getPartyLink(code, inCrazyGames) });
    } catch (error) {
      if (error.name !== 'AbortError') return copyLink();
    }
  }

  function close() {
    onClose();
    setForm(EMPTY_FORM);
  }

  return (
    <Modal ref={dialog} open={open} onClose={close} center showCloseIcon={false}
      ariaLabelledby="invite-friends-title" animationDuration={200}
      classNames={{ root: styles.root, modal: empty ? `${styles.dialog} ${styles.empty}` : styles.dialog }}>
      <header className={styles.header}>
        <h2 className="party-lobby__title" id="invite-friends-title">{text('inviteFriends')}</h2>
        <button className="party-lobby__icon-btn" aria-label={text('close')} onClick={close}><FaXmark /></button>
      </header>
      <form className={styles.form} onSubmit={addFriend}>
        <div className={styles.field}>
          <input autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false}
            placeholder={text('addFriendPlaceholder')} aria-label={text('addFriendPlaceholder')} maxLength={30}
            value={username} onChange={e => setForm({ username: e.target.value, request: null })} />
          <button className="g2_green_button" title={text('addFriend')} aria-label={text('addFriend')}
            disabled={!ready || !username.trim() || !!pendingName}>{pendingName ? '…' : <FaPlus />}</button>
        </div>
        {request && <p role="status">{text(request)}</p>}
      </form>
      {(!ready || !friends) && (
        <p className={styles.status} role="status">{multiplayerState.connected ? text('loading') + '…' : text('connectionLost')}</p>
      )}
      {ready && !!friends?.length && (
        <ul className={styles.list} ref={list} tabIndex={0} aria-label={text('friendsText')}>
          {friends.map(friend => {
            const online = isOnline(friend);
            const state = invites.get(friend.name);
            const inParty = online && players.some(p => p.accountId === friend.id || p.id === friend.socketId);
            const checked = inParty || state?.sent;
            return (
              <li key={friend.id} data-online={online}>
                <span className="wg-name-clip"><UsernameWithFlag username={friend.name} nameGlow={friend.nameGlow} /></span>
                {online ? (
                  <button className={styles.invite} data-sent={checked} disabled={inParty || !!state} onClick={() => invite(friend)}
                    aria-label={inParty ? text('alreadyInYourGame') : state?.sent ? text('inviteSent', { name: friend.name }) : `${text('invite')} ${friend.name}`}>
                    <span><FaPaperPlane /> {text('invite')}</span>
                    {checked && <FaCheck />}
                  </button>
                ) : (
                  <span className={styles.lastSeen}>
                    {friend.lastSeen ? `${text('lastSeen')} ${timeAgo(text, friend.lastSeen)}` : text('offline').replace('🔴 ', '')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <button className={`${styles.share} g2_green_button`} onClick={share}>
        <IoShareOutline /> {text(SHARES_CODE_ONLY ? 'copyCode' : 'shareInviteLink')}
      </button>
    </Modal>
  );
}
