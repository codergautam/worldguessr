import { useEffect, useState } from "react";
import AccountView from "./accountView";
import { clearProgressionCache } from "./utils/progressionCache";
import EloView from "./eloView";
import { useTranslation } from '@/components/useTranslations';
import CountryFlag from './utils/countryFlag';
import { nameGlowProps, GlowName } from './utils/usernameWithFlag';

export default function PublicProfile({ profileData, eloData }) {
    const { t: text } = useTranslation("common");
    const [activePage, setActivePage] = useState("profile");

    // The next visit refetches the graphs, so games played since are on them.
    useEffect(() => clearProgressionCache, []);

    const navigationItems = [
        { key: "profile", label: text("profile"), icon: "👤" },
        { key: "elo", label: text("ELO"), icon: "🏆" },
    ];

    const renderContent = () => {
        switch (activePage) {
            case "profile":
                return (
                    <div className="profile-content">
                        <AccountView
                            accountData={profileData}
                            eloData={eloData}
                            session={null}
                            isPublic={true}
                            username={profileData?.username}
                            viewingPublicProfile={true}
                        />
                    </div>
                );
            case "elo":
                return (
                    <div className="elo-content">
                        <EloView
                            eloData={eloData}
                            session={null}
                            isPublic={true}
                            username={profileData?.username}
                            viewingPublicProfile={true}
                        />
                    </div>
                );
            default:
                return null;
        }
    };

    // Dark profile chrome → the dark variant. api/publicProfile.js returns only
    // the equipped nameGlow under `cosmetics`; nothing else about a stranger's
    // inventory is public and nothing else is read here.
    const headerGlow = nameGlowProps(profileData?.cosmetics?.equipped?.nameGlow);

    return (
        <div className="public-profile-container">
            <div className="public-profile-content">
                {/* Header: the name and the page buttons share one row. */}
                <div className="public-profile-header">
                    <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        {/* ANIMATED HERE. This is one name on a page nobody
                            scrolls a hundred of — the exact opposite of the
                            leaderboard, and the surface a player links people to
                            when they want the thing they bought to be seen. */}
                        <GlowName glow={headerGlow}>{profileData?.username}</GlowName>
                        {profileData?.countryCode && <CountryFlag countryCode={profileData.countryCode} style={{ fontSize: '0.9em' }} />}
                    </h1>

                    <nav className="public-profile-nav">
                        {navigationItems.map(item => (
                            <button
                                key={item.key}
                                aria-label={item.label}
                                aria-pressed={activePage === item.key}
                                className={`public-profile-nav-item ${activePage === item.key ? 'active' : ''}`}
                                onClick={() => setActivePage(item.key)}
                            >
                                <span className="nav-icon">{item.icon}</span>
                                <span className="nav-label">{item.label}</span>
                            </button>
                        ))}
                    </nav>
                </div>

                {/* Content */}
                <div className="public-profile-body">
                    {renderContent()}
                </div>
            </div>

            <style jsx>{`
                .public-profile-container {
                    width: 100%;
                    padding: 0;
                    box-sizing: border-box;
                    font-family: "Lexend", "Lexend Fallback", sans-serif;
                }

                .public-profile-content {
                    max-width: 1200px;
                    margin: 0 auto;
                }

                .public-profile-header {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    justify-content: space-between;
                    gap: 12px 20px;
                    padding: 0 4% clamp(12px, 2vw, 22px);
                }

                .public-profile-header h1 {
                    margin: 0;
                    font-size: clamp(20px, 3vw, 36px);
                    font-weight: bold;
                    color: white;
                    text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
                    display: flex;
                    align-items: center;
                    justify-content: flex-start;
                    flex: 1 1 auto;
                    min-width: 0;
                    font-family: "Lexend", "Lexend Fallback", sans-serif;
                }

                .public-profile-nav {
                    display: flex;
                    flex: none;
                    gap: 10px;
                }

                .public-profile-nav-item {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    padding: 9px 18px;
                    background: rgba(255, 255, 255, 0.05);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    border-radius: 12px;
                    color: white;
                    font-size: 16px;
                    font-weight: 500;
                    cursor: pointer;
                    transition: background-color 180ms ease, border-color 180ms ease, transform 180ms ease;
                    white-space: nowrap;
                    font-family: "Lexend", "Lexend Fallback", sans-serif;
                    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
                }

                .public-profile-nav-item:hover {
                    background: rgba(255, 255, 255, 0.1);
                    transform: translateY(-2px);
                    border-color: rgba(255, 255, 255, 0.3);
                }

                .public-profile-nav-item.active {
                    background: var(--primaryLight);
                    border-color: rgba(255, 255, 255, 0.3);
                    filter: drop-shadow(0px 4px 6px rgba(0, 0, 0, 0.3));
                }

                .nav-icon {
                    font-size: 20px;
                }

                .nav-label {
                    font-size: 14px;
                }

                /* No height cap: the body grows with its content and the page
                   scrolls, rather than a short box with its own scrollbar. */
                .public-profile-body {
                    padding-bottom: 18px;
                    font-family: "Lexend", "Lexend Fallback", sans-serif;
                }

                .profile-content, .elo-content { animation: fadeIn 240ms ease; }

                @keyframes fadeIn {
                    from {
                        opacity: 0;
                        transform: translateY(10px);
                    }
                    to {
                        opacity: 1;
                        transform: translateY(0);
                    }
                }

                @media (max-width: 679px) {
                    .public-profile-header { padding: 3vw 2% 5vw; gap: 8px; }
                    .public-profile-header h1 { font-size: clamp(18px, 5.5vw, 26px); flex: 1; overflow-wrap: anywhere; }
                    .nav-label { display: none; }
                    .public-profile-nav-item { padding: 8px 10px; }
                    .public-profile-nav { gap: 6px; }
                }
                @media (max-width: 480px) and (min-aspect-ratio: 2/5) and (max-aspect-ratio: 1/2) {
                    .public-profile-header { padding-top: 9vw; }
                }
                @media (max-height: 520px) {
                    .public-profile-header { padding: 0 3% 10px; }
                    .public-profile-nav-item { padding: 5px 12px; }
                }
            `}</style>
        </div>
    );
}
