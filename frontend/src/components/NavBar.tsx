import { NavLink } from 'react-router-dom'
import { GameController, Trophy } from '@phosphor-icons/react'
import styles from './NavBar.module.css'

function linkClassName({ isActive }: { isActive: boolean }): string {
  return [styles['link'], isActive ? styles['linkActive'] : undefined]
    .filter(Boolean)
    .join(' ')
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
        </div>
      </nav>
    </header>
  )
}
