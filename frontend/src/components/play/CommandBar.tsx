import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle,
  Lightning,
  PaperPlaneTilt,
  WarningCircle,
} from '@phosphor-icons/react';
import type { ActionFeedbackPayload, CommandMeta, MeState } from '../../sdk/types';
import styles from './CommandBar.module.css';

const MAX_CHAT_LENGTH = 200;
const FEEDBACK_TIMEOUT_MS = 2600;

export interface CommandBarProps {
  commands: CommandMeta[];
  me?: MeState | undefined;
  connected: boolean;
  disabled?: boolean | undefined;
  lastFeedback: ActionFeedbackPayload | null;
  onSendChat: (text: string) => void;
}

function formatFeedbackReason(reason: string | null): string {
  switch (reason) {
    case 'cooldown':
      return 'Commande en cooldown, patiente un instant.';
    case 'wrong_team':
      return 'Cette commande est réservée à l’autre équipe.';
    case 'wrong_guess':
      return 'Mauvaise réponse, essaie encore !';
    case 'invalid_command':
    case 'already_voted':
      return 'Ton vote est déjà enregistré pour ce tour.';
    case 'vote_closed':
      return 'Votes clos. Attends le prochain tour.';
    case 'unmatched':
      return 'Commande non reconnue.';
    case 'invalid_args':
      return 'Arguments de commande invalides.';
    case 'team_imbalance':
      return 'Changement refusé : les équipes seraient déséquilibrées.';
    case 'already_on_team':
      return 'Tu es déjà dans cette équipe.';
    case 'manual_team_disabled':
      return 'Le changement manuel d’équipe est désactivé.';
    case 'ignored_in_phase':
      return 'Action ignorée pendant cette phase.';
    case 'not_in_match':
      return 'Tu ne participes pas à cette manche.';
    case 'not_contender':
      return 'Tu ne participes pas au tie-breaker.';
    case 'no_team':
      return 'Aucune équipe assignée.';
    case 'not_playing':
      return 'Aucune manche en cours.';
    case 'no_tiebreaker':
      return 'Aucun tie-breaker actif.';
    case 'rate_limited':
      return 'Doucement ! Trop de messages envoyés.';
    case 'banned':
      return 'Tu as été suspendu du chat.';
    default:
      return reason ? `Action refusée (${reason})` : 'Action refusée.';
  }
}

function formatCooldownMs(ms: number): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  return `${Math.ceil(ms / 100) / 10}s`;
}

export function CommandBar({
  commands,
  me,
  connected,
  disabled = false,
  lastFeedback,
  onSendChat,
}: CommandBarProps) {
  const [text, setText] = useState('');
  const [dismissedFeedback, setDismissedFeedback] =
    useState<ActionFeedbackPayload | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!lastFeedback) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setDismissedFeedback(lastFeedback);
    }, FEEDBACK_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [lastFeedback]);

  const visibleFeedback =
    lastFeedback !== null && lastFeedback !== dismissedFeedback ? lastFeedback : null;

  const myTeam = me?.team ?? null;
  const visibleCommands = commands.filter(
    (cmd) => !cmd.pattern && (cmd.team === null || myTeam === null || cmd.team === myTeam),
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !connected || disabled) {
      return;
    }
    onSendChat(trimmed.slice(0, MAX_CHAT_LENGTH));
    setText('');
  };

  const handleQuickCommand = (cmd: CommandMeta) => {
    if (!connected || disabled) {
      return;
    }
    const base = `${cmd.prefix}${cmd.name}`;
    if (cmd.pattern === null) {
      onSendChat(base);
      return;
    }
    setText(`${base} `);
    inputRef.current?.focus();
  };

  const trimmedLength = text.trim().length;

  return (
    <div className={styles['container']}>
      {visibleFeedback ? (
        <output
          className={[
            styles['feedback'],
            visibleFeedback.accepted ? styles['feedbackOk'] : styles['feedbackErr'],
          ].join(' ')}
        >
          {visibleFeedback.accepted ? (
            <CheckCircle size={18} weight="fill" />
          ) : (
            <WarningCircle size={18} weight="fill" />
          )}
          <span>
            {visibleFeedback.accepted
              ? visibleFeedback.command
                ? `Commande ${visibleFeedback.command} envoyée !`
                : 'Action acceptée !'
              : formatFeedbackReason(visibleFeedback.reason)}
          </span>
        </output>
      ) : null}

      {visibleCommands.length > 0 ? (
        <div className={styles['commands']} aria-label="Commandes rapides">
          {visibleCommands.map((cmd) => {
            const cooldownMs = me?.cooldowns_ms[cmd.name] ?? 0;
            const onCooldown = cooldownMs > 0;
            const teamClass =
              cmd.team === 'team_a'
                ? styles['cmdTeamA']
                : cmd.team === 'team_b'
                  ? styles['cmdTeamB']
                  : undefined;

            return (
              <button
                key={cmd.name}
                type="button"
                className={[styles['cmdBtn'], teamClass].filter(Boolean).join(' ')}
                disabled={!connected || disabled || onCooldown}
                title={cmd.description || cmd.usage}
                onClick={() => handleQuickCommand(cmd)}
              >
                <Lightning size={14} weight="fill" />
                <span className={styles['cmdUsage']}>{cmd.usage || `${cmd.prefix}${cmd.name}`}</span>
                {onCooldown ? (
                  <span className={styles['cooldownBadge']}>{formatCooldownMs(cooldownMs)}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      <form className={styles['form']} onSubmit={handleSubmit}>
        <div className={styles['inputWrap']}>
          <input
            ref={inputRef}
            type="text"
            className={styles['input']}
            value={text}
            maxLength={MAX_CHAT_LENGTH}
            disabled={!connected || disabled}
            placeholder={
              connected
                ? 'Commande (!...) ou message...'
                : 'Connexion au serveur...'
            }
            aria-label="Message ou commande"
            onChange={(event) => setText(event.target.value)}
          />
          <span className={styles['charCount']}>
            {text.length}/{MAX_CHAT_LENGTH}
          </span>
        </div>
        <button
          type="submit"
          className={styles['sendBtn']}
          disabled={!connected || disabled || trimmedLength === 0}
          aria-label="Envoyer"
        >
          <PaperPlaneTilt size={18} weight="fill" />
          <span>Envoyer</span>
        </button>
      </form>
    </div>
  );
}
