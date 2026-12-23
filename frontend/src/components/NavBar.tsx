import { NavLink } from 'react-router-dom'
import { GameController, Trophy, TiktokLogo, YoutubeLogo } from '@phosphor-icons/react'
import styles from './NavBar.module.css'

function linkClassName({ isActive }: { isActive: boolean }): string {
  return [styles['link'], isActive ? styles['linkActive'] : undefined].filter(Boolean).join(' ')
}

export function NavBar() {
  return (
    <header className={styles['bar']}>
      <nav className={styles['inner']} aria-label="Navigation principale">
        <NavLink to="/" aria-label="BIMZ – Accueil" className={styles['brand'] ?? ''}>
          <img className={styles['brandBadge']} src="/bimz.png" width="42" height="42" alt="" />
          <span className={styles['brandText']}>BIMZ</span>
        </NavLink>

        <div className={styles['links']}>
          <NavLink to="/play" className={linkClassName}>
            <GameController size={18} weight="fill" aria-hidden="true" />
            <span>Jouer</span>
          </NavLink>
          <NavLink to="/leaderboard" className={linkClassName}>
            <Trophy size={18} weight="fill" aria-hidden="true" />
            <span>Classement</span>
          </NavLink>
          <div className={styles['socials']}>
            <a
              href="https://www.youtube.com/@bimzdottop"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="BIMZ sur YouTube (nouvel onglet)"
              title="YouTube @bimzdottop"
            >
              <YoutubeLogo size={26} weight="fill" aria-hidden="true" />
            </a>
            <a
              href="https://www.tiktok.com/@bimz.top"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="BIMZ sur TikTok (nouvel onglet)"
              title="TikTok @bimz.top"
            >
              <TiktokLogo size={23} weight="fill" aria-hidden="true" />
            </a>
          </div>
        </div>
      </nav>
    </header>
  )
}
