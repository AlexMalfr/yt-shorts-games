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
    rule: 'Choisis A, B, C ou D. Chaque bonne réponse fait monter le score de ton équipe.',
  },
  {
    name: 'Potager vs Horde',
    icon: Flower,
    color: 'var(--team-b)',
    rule: 'Choisis une ligne de 1 à 4. Selon ton camp, plante une fleur ou envoie deux monstres.',
  },
  {
    name: 'Laby · chacun son pion',
    icon: SneakerMove,
    color: 'var(--team-a)',
    rule: 'Fonce vers la sortie. Chaque adversaire que tu devances rapporte un point à ton équipe.',
  },
  {
    name: 'Laby · pion partagé',
    icon: UsersThree,
    color: 'var(--primary)',
    rule: 'Ton équipe pilote un seul pion. Vote pour la prochaine direction toutes les 3 secondes.',
  },
];

export function LandingPage() {
  return (
    <main className={styles['page']}>
      <section className={styles['hero']} aria-labelledby="landing-title">
        <div className={styles['intro']}>
          <p className={styles['eyebrow']}>
            <Broadcast weight="bold" size={23} aria-hidden />
            BIMZ · Mini-jeux en direct
          </p>
          <h1 id="landing-title" className={styles['title']}>
            Tous aux <span>manettes !</span>
          </h1>
          <p className={styles['pitch']}>
            Sur le site ou dans le chat du live, tu joues sur le même plateau. Ton avatar devient
            ton pion. À toi de faire gagner ton équipe !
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
