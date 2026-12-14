import { useCallback, useEffect, useRef, useState } from 'react';
import { useMultiplayer } from '../multiplayer/MultiplayerProvider';
import gameStorage from '../utils/localStorage';
import { newClientId } from './loginApi';

const errors = {
    conflict: 'partyLoginConflict',
    restricted: 'partyLoginRestricted',
    unavailable: 'partyLoginInterrupted',
};

function samePartySeat(attempt, room) {
    return !!attempt && room?.gameId === attempt.gameId && room.state === 'waiting'
        && !room.public && !room.is2v2Lobby && (!room.myId || room.myId === attempt.myId);
}

// A web login response is provisional until the server confirms that the
// account owns this exact guest seat. Never leave and rejoin by party code.
export default function usePartyLogin({ open, close, publish, report }) {
    const { multiplayerState, partyLoginSupported, pendingPartyLogin, subscribeMessages, sendMessage, rejoinPending, ws } = useMultiplayer();
    const room = multiplayerState.inGame ? multiplayerState.gameData : null;
    const current = useRef(null);
    const [attempt, setAttempt] = useState(null);

    const update = useCallback(next => {
        current.current = next;
        setAttempt(next);
    }, []);

    const canBegin = partyLoginSupported && multiplayerState.connected && multiplayerState.guestName
        && room?.myId && room.code && room.public === false && room.state === 'waiting'
        && !room.is2v2Lobby && multiplayerState.lobbyIntent !== '2v2' && !multiplayerState.gameQueued;
    function begin() {
        if (current.current || !canBegin) return;
        update({ gameId: room.gameId, myId: room.myId, requestId: newClientId() });
        open();
    }

    const finish = useCallback(error => {
        pendingPartyLogin.current = null;
        update(null);
        close();
        if (error) report(errors[error] || 'partyLoginFailed');
    }, [close, pendingPartyLogin, report, update]);

    function accept(source, data, method) {
        if (current.current !== source || source.data?.username) return;
        if (data.pendingNameChange || (!data.username && data.banned)) return finish('restricted');
        const next = { ...source, data, method, naming: source.naming || !data.username };
        if (data.username) {
            pendingPartyLogin.current = { gameId: source.gameId, requestId: source.requestId, secret: data.secret };
        }
        update(next);
    }

    // Joining by code resets multiplayerState.verified. The capability comes
    // from the current socket's verify reply and survives that navigation.
    const seated = samePartySeat(attempt, room);
    const connected = !!ws && multiplayerState.connected && !rejoinPending();
    const ready = seated && connected && partyLoginSupported && !!attempt.data?.username;

    useEffect(() => {
        if (!attempt) return;
        if (!seated || (connected && !partyLoginSupported && multiplayerState.guestName)) {
            finish('unavailable');
            return;
        }
        if (!attempt.data?.username) return;
        return subscribeMessages(message => {
            if (current.current !== attempt || message.type !== 'partyLogin'
                || message.requestId !== attempt.requestId || message.gameId !== attempt.gameId) return;
            if (!message.ok) return finish(message.error || 'invalid');
            window.verified = true;
            gameStorage.removeItem('rejoinCode');
            finish();
            publish(attempt.data);
        });
    }, [attempt, connected, finish, multiplayerState.guestName, partyLoginSupported, publish, seated, subscribeMessages]);

    // A dropped reply can mean the server already committed. Resume with
    // the same request id, retrying only after a guest seat is restored.
    useEffect(() => {
        if (!ready) return;
        sendMessage({ type: 'partyLogin', ...pendingPartyLogin.current });
        const reconnect = setTimeout(() => {
            if (current.current === attempt) ws.close();
        }, 10000);
        return () => clearTimeout(reconnect);
    }, [attempt, ws, pendingPartyLogin, ready, sendMessage]);

    useEffect(() => () => {
        current.current = null;
        pendingPartyLogin.current = null;
    }, [pendingPartyLogin]);

    return {
        attempt, begin: canBegin ? begin : null, accept,
        cancel: () => { if (current.current === attempt && !attempt?.data?.username) finish(); },
        keepsLoginOpen: data => samePartySeat(current.current, data),
    };
}
