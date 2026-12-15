import { useState } from "react";
import AccountView from "./accountView";
import EloView from "./eloView";
import { useTranslation } from '@/components/useTranslations';
import CountryFlag from './utils/countryFlag';
import { nameGlowProps, GlowName } from './utils/usernameWithFlag';

export default function PublicProfile({ profileData, eloData }) {
    const { t: text } = useTranslation("common");
    const [activePage, setActivePage] = useState("profile");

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
                    background: rgba(255, 255, 255, 0.05);
                    backdrop-filter: blur(20px);
                    -webkit-backdrop-filter: blur(20px);
                    border-radius: 20px;
                    border: 1px solid rgba(255, 255, 255, 0.1);
                    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
                    overflow: hidden;
                    font-family: "Lexend", "Lexend Fallback", sans-serif;
                }

                .public-profile-header {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    justify-content: space-between;
                    gap: 12px 20px;
                    background: rgba(0, 0, 0, 0.2);
                    padding: 16px 24px;
                    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
                }

                .public-profile-header h1 {
                    margin: 0;
                    font-size: clamp(24px, 4vw, 36px);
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
                    transition: all 0.3s ease;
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
                    background: var(--gradGreenBtn);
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
                    padding: 20px 30px 30px;
                    font-family: "Lexend", "Lexend Fallback", sans-serif;
                }

                .profile-content,
                .elo-content {
                    animation: fadeIn 0.3s ease;
                }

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

                @media (max-width: 768px) {
                    .public-profile-container {
                        padding: 10px;
                    }

                    .public-profile-header {
                        padding: 12px 14px;
                    }

                    .public-profile-body {
                        padding: 14px 20px 20px;
                    }

                    .nav-label {
                        display: none;
                    }

                    .public-profile-nav-item {
                        padding: 9px 12px;
                    }

                    .nav-icon {
                        font-size: 24px;
                    }
                }

                @media (max-width: 480px) {
                    .public-profile-body {
                        padding: 15px;
                    }
                }
            `}</style>
        </div>
    );
}
