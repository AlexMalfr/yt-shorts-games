import {
  ArrowRight,
  Broadcast,
  Flower,
  Lightning,
  SneakerMove,
  UsersThree,
} from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { LandingArt } from './LandingArt';
import styles from './LandingPage.module.css';

const games = [
  {
    name: 'Quiz Flash',
    icon: Lightning,
    color: 'var(--score)',
    rule: 'Trouve la bonne réponse.',
  },
  {
    name: 'Potager vs Horde',
    icon: Flower,
    color: 'var(--team-b)',
    rule: 'Plante une fleur ou attaque !',
  },
  {
    name: 'Laby individuel',
    icon: SneakerMove,
    color: 'var(--team-a)',
    rule: 'Bats tes adversaires à la course.',
  },
  {
    name: 'Laby partagé',
    icon: UsersThree,
    color: 'var(--primary)',
    rule: 'Un pion par équipe. Votez ensemble !',
  },
];

export function LandingPage() {
  return (
    <main className={styles['page']}>
      <section className={styles['hero']} aria-labelledby="landing-title">
        <div className={styles['intro']}>
          <p className={styles['eyebrow']}>
            <Broadcast weight="bold" size={23} aria-hidden />
            Mini-jeux en direct
          </p>
          <h1 id="landing-title" className={styles['title']}>
            Tous aux <span>manettes !</span>
          </h1>
          <p className={styles['pitch']}>
            Ton avatar devient ton pion. Fais gagner ton équipe ici ou dans le chat du live !
          </p>
          <div className={styles['actions']}>
            <Link to="/play" data-cta className={styles['play']}>
              Jouer maintenant <ArrowRight weight="bold" size={24} aria-hidden />
            </Link>
            <span>Sans inscription</span>
          </div>
        </div>
        <div className={styles['poster']}>
          <LandingArt />
        </div>
      </section>

      <section className={styles['rotation']} aria-labelledby="rotation-title">
        <h2 id="rotation-title">Les jeux de BIMZ</h2>
        <ul className={styles['games']}>
          {games.map(({ name, icon: Icon, color, rule }) => (
            <li key={name}>
              <h3>
                <Icon color={color} weight="fill" size={28} aria-hidden />
                {name}
              </h3>
              <p>{rule}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
