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
        <NavLink to="/play" aria-label="Arène Arcade" className={styles['brand'] ?? ''}>
          <span className={styles['brandBadge']} aria-hidden="true">
            <GameController size={34} weight="fill" />
          </span>
          <span className={styles['brandText']}>ARÈNE ARCADE</span>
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
