import { ProfileScore } from "./profileScore";
import { useTranslation } from '@/components/useTranslations'
import { formatPlayTime, joinedAgo } from "../shared/profile/series";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FaClock, FaHourglassHalf, FaPen, FaGamepad, FaGlobe, FaUsers, FaTriangleExclamation } from "react-icons/fa6";
import XPGraph, { useProgression } from "./XPGraph";
import GlobalRank from "./globalRank";
import PendingNameChangeModal from "./pendingNameChangeModal";
import CountrySelectorModal from "./countrySelectorModal";
import CountryFlag from "./utils/countryFlag";
import { fetchWithFallback } from "./utils/retryFetch";
import Season0Badges from "./season0Badges";

export default function AccountView({ accountData, setAccountData, eloData, session, setSession, isPublic = false, username = null, viewingPublicProfile = false, ws = null }) {
    const { t: text, lang } = useTranslation("common");
    const [showForcedNameChangeModal, setShowForcedNameChangeModal] = useState(false);
    const [showCountrySelector, setShowCountrySelector] = useState(false);
    const [currentCountry, setCurrentCountry] = useState(null);

    // Check if user is forced to change their name
    const isForcedNameChange = !isPublic && session?.token?.pendingNameChange;

    // Load current country from accountData (fetched fresh when modal opens)
    useEffect(() => {
        if (!isPublic && accountData?.countryCode !== undefined) {
            setCurrentCountry(accountData.countryCode || null);
        }
    }, [isPublic, accountData?.countryCode]);

    const changeName = async () => {
        // If forced to change name, open the proper modal instead of prompt
        if (isForcedNameChange) {
            setShowForcedNameChangeModal(true);
            return;
        }

        if (window.settingName) return;
        const secret = session?.token?.secret;
        if (!secret) return alert("An error occurred (log out and log back in)");
        // make sure name change is not in progress

        try {
            const response1 = await fetch(window.cConfig.apiUrl + '/api/checkIfNameChangeProgress', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ token: secret })
            });

            // get the json
            const data1 = await response1.json();
            if (data1.name) {
                return alert(text("nameChangeInProgress", { name: data1.name }));
            }
        } catch (error) {
            return alert('An error occurred');
        }

        const username = prompt(text("enterNewName"));

        window.settingName = true;
        const response = await fetchWithFallback(
            (window.cConfig.authUrl || window.cConfig.apiUrl) + '/api/setName',
            window.cConfig.apiUrl + '/api/setName',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ username, token: secret })
            },
            'setName'
        );

        if (response.ok) {
            window.settingName = false;
            alert(text("nameChanged"));

            setTimeout(() => {
                window.location.reload();
            }, 1000);
        } else {
            window.settingName = false;
            try {
                const data = await response.json();
                alert(data.message || 'An error occurred');

            } catch (error) {
                alert('An error occurred');
            }
        }

    };

    // The XP rank saved with the latest game, the same point the rank graph ends on.
    const { data: progression } = useProgression(session, isPublic, username);
    const xpRank = progression?.progression?.at(-1)?.xpRank;

    const rows = [
        [FaClock, text('profileJoined'), <>
            <Season0Badges profileData={accountData} text={text} variant="compact" />
            {joinedAgo(accountData.createdAt, text)}
        </>],
        [FaGamepad, text('profileGames'), (accountData.gamesLen || accountData.gamesPlayed || 0).toLocaleString(lang)],
        [FaHourglassHalf, text('profileTime'), formatPlayTime(eloData?.playTimeSeconds, text)],
    ];
    if (viewingPublicProfile && accountData.profileViews != null) {
        rows.push([FaUsers, text('profileViews'), accountData.profileViews.toLocaleString(lang)]);
    }

    return (
        <div className="player-dashboard">
            <div className="player-summary xp-summary">
                {xpRank > 0 && <GlobalRank rank={xpRank} label={text('xpRank')} />}
                <ProfileScore value={accountData.totalXp} unit="XP" />
                <div className="player-facts">
                    {rows.map(([Icon, label, value]) => (
                        <div key={label}>
                            <Icon aria-hidden="true" />
                            <span>{label}</span>
                            <strong>{value}</strong>
                        </div>
                    ))}
                </div>
                {!isPublic && <div className="player-edit">
                    {isForcedNameChange ? (
                        // Forced name change - always show button, ignore cooldowns
                        <button
                            type="button"
                            className="account-profile-action account-profile-action--required"
                            onClick={changeName}
                        >
                            <FaTriangleExclamation aria-hidden="true" />
                            {text("changeName")} ({text("required") || "Required"})
                        </button>
                    ) : accountData.canChangeUsername ? (
                        <button
                            type="button"
                            className="account-profile-action"
                            onClick={changeName}
                        >
                            <FaPen aria-hidden="true" /> {text("changeName")}
                        </button>
                    ) : accountData.recentChange ? (
                        <div className="player-warning">
                            <FaTriangleExclamation aria-hidden="true" />
                            {text("recentChange")}
                        </div>
                    ) : null}

                    {!isForcedNameChange && accountData.daysUntilNameChange > 0 && (
                        <div className="player-warning">
                            <FaTriangleExclamation aria-hidden="true" />
                            {text("nameChangeCooldown", { days: accountData.daysUntilNameChange })}
                        </div>
                    )}
                    <button
                        type="button"
                        className="account-profile-action"
                        onClick={() => setShowCountrySelector(true)}
                    >
                        {currentCountry
                            ? <><CountryFlag countryCode={currentCountry} size={1.2} />{text("changeFlag") || "Change Flag"}</>
                            : <><FaGlobe aria-hidden="true" />{text("setFlag") || "Set Flag"}</>
                        }
                    </button>
                </div>}
            </div>
            <XPGraph session={session} isPublic={isPublic} username={username} />

            {/* Forced Name Change Modal - use portal to escape parent container's backdrop-filter */}
            {showForcedNameChangeModal && typeof document !== 'undefined' && createPortal(
                <PendingNameChangeModal
                    session={session}
                    isOpen={showForcedNameChangeModal}
                    onClose={() => setShowForcedNameChangeModal(false)}
                />,
                document.body
            )}

            {/* Country Selector Modal */}
            {showCountrySelector && (
                <CountrySelectorModal
                    shown={showCountrySelector}
                    onClose={() => setShowCountrySelector(false)}
                    currentCountry={currentCountry}
                    onSelect={(newCountry) => {
                        // Update local state
                        setCurrentCountry(newCountry);
                        // Update accountData for immediate UI update
                        if (setAccountData) {
                            setAccountData(prev => ({ ...prev, countryCode: newCountry }));
                        }
                        // Update session so accountBtn and other components reflect the change
                        if (setSession) {
                            setSession(prev => ({
                                ...prev,
                                token: { ...prev?.token, countryCode: newCountry }
                            }));
                        }
                    }}
                    session={session}
                    ws={ws}
                />
            )}
        </div>
    );
}
