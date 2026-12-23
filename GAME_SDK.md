# GAME_SDK.md — API & Contrats des Mini-Jeux

> **Objectif** : Spécifier l'interface complète (backend Python + frontend TypeScript) permettant de développer, enregistrer et tester un mini-jeu autonome pour la plateforme `yt-shorts-games` sans modifier le moteur principal (`SessionOrchestrator`).  
> **Architecture globale** : Voir [DESIGN.md](DESIGN.md) et [PRODUCT.md](PRODUCT.md).

---

## 1. Principes du SDK

1. **Un mini-jeu = 1 module Python + 1 module client TypeScript** (moteur de rendu **Canvas 2D** partagé + panneau de contrôles React `/play` optionnel), reliés par un `game_id` unique (ex. `"pvz"`, `"quiz"`).
2. **Modèle d'exécution hybride déterministe** :
   - `async def setup(ctx)` est appelé **une fois** avant le début de la manche (pendant l'intermission) pour charger des données externes (ex. questions de quiz depuis la DB).
   - Tous les hooks temps réel (`on_start`, `on_player_join`, `on_tick`, handlers `@command`, `@fallback_handler`, `get_public_state`, `get_player_state`, `get_results`) sont **strictement synchrones** : état pur en mémoire, zéro race condition, testable unitairement sans `asyncio`.
3. **Commandes déclaratives** : Les commandes sont déclarées par décorateur `@command(...)` sur les méthodes du `GameModule`. Le routeur de la plateforme gère automatiquement le matching, les vérifications d'équipe, le cooldown par commande, le parsing/typage des arguments et la génération de l'aide affichée sur `/stream` et `/play`.
4. **Même commande pour Chat et `/play`** : Un clic direct sur le plateau Canvas (`onPointerDown`) ou sur les contrôles React `/play` (`Controls`) appelle `onCommand("plant B2")`, qui passe dans exactement le même routeur de commandes que les messages YouTube et TikTok.

---

## 2. Types Backend (Python 3.12 / Pydantic v2)

Emplacement cible : `backend/app/games/sdk.py` (ré-exporté par `backend/app/games/base.py`).

### 2.1 Types de base & Joueurs

```python
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from re import Match
from typing import Any, Callable, Literal, Protocol

from pydantic import BaseModel, Field

Platform = Literal["youtube", "tiktok", "twitch", "web", "bot"]
TeamId = Literal["team_a", "team_b"]
GameMode = Literal["team", "solo"]


class ActivePlayer(BaseModel):
    """Représentation en mémoire d'un joueur actif dans la manche."""
    player_key: str               # Clé unique en mémoire : f"{platform}:{platform_user_id}"
    platform: Platform
    platform_user_id: str
    username: str                 # Sanitisé, max 24 caractères
    avatar_url: str | None = None
    team: TeamId | None = None    # Toujours None si mode == "solo"
    is_bot: bool = False
    joined_at: datetime


class TeamDefinition(BaseModel):
    """Personnalisation d'un camp par un mini-jeu en équipe."""
    name: str                     # ex. "Plantes"
    color_hex: str                # ex. "#22c55e"
    aliases: list[str] = Field(default_factory=list)  # ex. ["plantes", "p"]


class TeamsConfig(BaseModel):
    team_a: TeamDefinition = Field(default_factory=lambda: TeamDefinition(name="Équipe A", color_hex="#3b82f6"))
    team_b: TeamDefinition = Field(default_factory=lambda: TeamDefinition(name="Équipe B", color_hex="#ef4444"))
```

### 2.2 Commandes, Contexte & Retours

```python
class CommandSpec(BaseModel):
    """Métadonnées d'une commande enregistrée (exposées au HUD /stream et à /play)."""
    name: str                     # Identifiant logique (ex. "plant")
    aliases: list[str] = Field(default_factory=list)
    prefix: Literal[""] = ""      # Les commandes sont toujours sans préfixe.
    pattern: str | None = None    # Regex optionnelle (prioritaire sur le nom si définie)
    team: TeamId | None = None    # Si défini, réservé à cette équipe
    cooldown_sec: float = 0.0     # Cooldown par joueur pour cette commande
    hide_from_feed: bool = False  # True = ne pas afficher le message dans recent_feed
    description: str = ""         # Description courte
    usage: str = ""               # Exemple affiché dans le HUD (ex. "p B2")
    handler_name: str             # Nom de la méthode sur le GameModule


class ActionFeedback(BaseModel):
    """Résultat retourné par un handler de commande."""
    accepted: bool = True
    reason: str | None = None           # Message d'erreur court renvoyé sur /play si accepted=False
    defer_feed: bool = False  # Publier à l’appel de ctx.reveal_commands()
    hide_from_feed: bool | None = None  # Surcharge ponctuelle du hide_from_feed de @command
    sfx_id: str | None = None           # Effet sonore à déclencher sur /stream
    cooldown_override_sec: float | None = None


class TeamView(Protocol):
    """Vue en lecture sur le TeamManager fournie au GameModule."""
    def get_team(self, player_key: str) -> TeamId | None: ...
    def get_members(self, team: TeamId) -> list[ActivePlayer]: ...
    def count(self, team: TeamId) -> int: ...


class GameContext(Protocol):
    """Services de la plateforme exposés au mini-jeu."""
    @property
    def players(self) -> dict[str, ActivePlayer]: ...
    @property
    def teams(self) -> TeamView | None: ...
    @property
    def elapsed_sec(self) -> float: ...
    @property
    def duration_sec(self) -> int: ...

    def reveal_commands(self) -> None: ...
    def emit_sfx(self, sfx_id: str) -> None: ...
    def emit_toast(self, message: str, team: TeamId | None = None) -> None: ...


class SetupContext(Protocol):
    """Contexte asynchrone passé à setup() avant le démarrage de la manche."""
    def get_db_session(self) -> Any: ...   # Session SQLAlchemy pour charger des données (ex. questions)


class CommandContext(BaseModel):
    """Contexte passé en premier argument de tout handler @command / @fallback_handler."""
    model_config = {"arbitrary_types_allowed": True}

    player: ActivePlayer
    game_ctx: GameContext
    raw_text: str
    matched_command: str | None = None     # Nom de la commande matchée (None pour fallback)
    regex_match: Match[str] | None = None  # Présent si matché via pattern regex


class GameResult(BaseModel):
    """Résultat final d'une manche retourné par get_results()."""
    is_tie: bool = False
    winner_team: TeamId | None = None                      # Pour mode == "team"
    winner_player_keys: list[str] = Field(default_factory=list)  # Pour mode == "solo"
    scores_by_player: dict[str, int] = Field(default_factory=dict)  # Score normalisé 0..100 par player_key
    summary: dict[str, Any] = Field(default_factory=dict)  # Données libres affichées en phase RESULTS
```

### 2.3 Classe de base `GameModule` & Registre

```python
class GameModule(ABC):
    """Classe de base de tout mini-jeu."""
    game_id: str                           # Identifiant unique (ex. "pvz", "quiz")
    display_name: str                      # Nom affiché sur /stream
    mode: GameMode                         # "team" ou "solo"
    duration_sec: int = 120
    grace_period_sec: float = 0.0          # Fenêtre optionnelle fin de manche pour latence chat
    allow_manual_team: bool = True
    teams_config: TeamsConfig = TeamsConfig()

    async def setup(self, ctx: SetupContext) -> None:
        """Optionnel : préchargement asynchrone avant on_start()."""

    @abstractmethod
    def on_start(self, ctx: GameContext) -> None:
        """Initialise l'état de la manche avec les joueurs déjà ready."""

    def time_remaining(self, elapsed: float) -> float:
        """Par défaut duration_sec moins le temps écoulé. Les labyrinthes renouvellent ce délai à chaque pas."""
        return max(0.0, self.duration_sec - elapsed)

    def accepts_join(self) -> bool:
        """Refuser les nouvelles inscriptions après la première arrivée en course individuelle."""
        return True

    def on_player_join(self, player: ActivePlayer) -> None:
        """Optionnel : appelé quand un joueur rejoint en cours de manche (drop-in)."""

    def on_filler_removed(self, player: ActivePlayer) -> None:
        """Retirer le vote ou le pion du bot remplacé. Les résultats déjà publiés restent figés."""

    def on_player_team_change(self, player: ActivePlayer, old_team: TeamId, new_team: TeamId) -> None:
        """Optionnel : appelé si un joueur change d'équipe manuellement."""

    @abstractmethod
    def on_tick(self, dt: float, elapsed: float) -> bool:
        """Appelé à ~10 Hz. Retourne True pour terminer la manche immédiatement."""

    @abstractmethod
    def get_public_state(self) -> dict[str, Any]:
        """État JSON sérialisable diffusé à /stream et /play."""

    def get_player_state(self, player_key: str) -> dict[str, Any] | None:
        """Optionnel : état privé envoyé dans `me.game_state` sur /play."""
        return None

    @abstractmethod
    def get_results(self) -> GameResult:
        """Appelé en fin de manche pour le tie-breaker, le scoring et la phase RESULTS."""

    @classmethod
    def get_commands(cls) -> list[CommandSpec]:
        """Introspecte et retourne les commandes déclarées via @command sur la classe."""
        ...
```

Enregistrement dans le registre global (`backend/app/games/registry.py`) :

```python
def register_game(cls: type[GameModule]) -> type[GameModule]:
    """Décorateur enregistrant un GameModule dans GameRegistry."""
    ...
```

---

## 3. Décorateurs de commandes & Pipeline de routage

### 3.1 Décorateurs `@command` et `@fallback_handler`

```python
def command(
    name: str,
    *,
    aliases: tuple[str, ...] | list[str] = (),
    prefix: Literal[""] = "",
    pattern: str | None = None,
    team: TeamId | None = None,
    cooldown_sec: float = 0.0,
    hide_from_feed: bool = False,
    description: str = "",
    usage: str = "",
) -> Callable[[Callable[..., ActionFeedback | None]], Callable[..., ActionFeedback | None]]:
    """Déclare une commande sur une méthode synchrone de GameModule."""
    ...


def fallback_handler(
    *,
    team: TeamId | None = None,
    cooldown_sec: float = 0.0,
    hide_from_feed: bool = False,
) -> Callable[[Callable[[Any, CommandContext], ActionFeedback | None]], Callable[..., ActionFeedback | None]]:
    """Déclare le handler appelé pour les messages qui ne matchent aucune @command (ex. réponse libre de Quiz)."""
    ...
```

### 3.2 Ordre de priorité de routage (en phase `PLAYING`)

Pour chaque `NormalizedChatEvent` entrant :

Tous les messages commençant par `!` ou `/` sont des discussions. Seul `ready` inscrit explicitement un joueur pendant l’attente ou en cours de jeu. Un premier vote valide permet aussi de rejoindre directement la partie. Le départage utilise `hype`.

1. **Commandes plateforme** : si `mode == "team"` et `allow_manual_team == True`, le routeur vérifie d'abord `team1`, `team2` ainsi que `teams_config.team_a.aliases` / `team_b.aliases`.
2. **Commandes `@command` nommées** (`pattern is None`) : matching insensible à la casse du premier token contre `name` et ses alias.
3. **Commandes `@command(pattern=...)`** : matching regex (`re.fullmatch` insensible à la casse) évalué dans l'ordre de déclaration sur la classe.
4. **`@fallback_handler`** : appelé si aucun des cas précédents n'a matché et que le jeu en définit un.

### 3.3 Gardes & Parsing automatique des arguments

Avant d'invoquer le handler d'une `@command`, le `CommandRouter` exécute dans l'ordre :

1. **Garde d'équipe** : si `spec.team is not None` et `player.team != spec.team`, rejet silencieux (`ActionFeedback(accepted=False, reason="wrong_team")`).
2. **Garde de cooldown** : si `spec.cooldown_sec > 0` et que le joueur est encore en cooldown sur `(player_key, spec.name)`, rejet (`ActionFeedback(accepted=False, reason="cooldown")`).
3. **Parsing & validation typée des arguments** :
   - Le routeur inspecte la signature Python du handler après `(self, ctx: CommandContext, ...)`.
   - Les tokens restants après la commande sont convertis via `pydantic.TypeAdapter` selon les annotations de type du handler (`str`, `int`, `float`, `bool`, `Literal[...]`, `Enum`).
   - Les paramètres avec valeur par défaut sont optionnels ; un paramètre `rest: str` annoté `GreedyStr` (ou `list[str]`) capture le reste de la ligne.
   - Si le nombre ou le type des arguments est invalide, le handler n'est **pas** appelé et le routeur renvoie `ActionFeedback(accepted=False, reason="invalid_args")`.
4. **Appel synchrone du handler** : si le handler retourne `None`, le routeur l'interprète comme `ActionFeedback(accepted=True)`. Le cooldown n'est consommé que si `feedback.accepted` est `True`.

---

## 4. Types Frontend (TypeScript strict)

Emplacement cible : `frontend/src/sdk/types.ts`, `frontend/src/sdk/registry.ts` et `frontend/src/sdk/canvas.ts`.

```ts
import type { ComponentType } from "react";

export const STAGE_SIZE = 1080; // Espace de coordonnées virtuel 1:1 (0..1080)

export type Phase = "INTERMISSION" | "PLAYING" | "TIEBREAKER" | "RESULTS";
export type Platform = "youtube" | "tiktok" | "twitch" | "web" | "bot";
export type TeamId = "team_a" | "team_b";
export type GameMode = "team" | "solo";

export interface CommandMeta {
  name: string;
  aliases: string[];
  prefix: string;
  pattern: string | null;
  team: TeamId | null;
  cooldown_sec: number;
  description: string;
  usage: string;
}

export interface PlayerSummary {
  player_key: string;
  platform: Platform;
  username: string;
  avatar_url: string | null;
  team: TeamId | null;
}

export interface TeamSnapshot {
  id: TeamId;
  name: string;
  color_hex: string;
  rule: string | null;              // ex. "A–M" en mode ALPHA_SPLIT, null en mode LIST
  count: number;
  members_preview: PlayerSummary[]; // Rempli en mode LIST (≤ 20 joueurs)
}

export interface TeamsPayload {
  strategy: "LIST" | "ALPHA_SPLIT";
  team_a: TeamSnapshot;
  team_b: TeamSnapshot;
}

export interface FeedItem {
  seq: number;
  is_command: boolean;
  username: string;
  avatar_url: string | null;
  platform: Platform;
  text: string;
}

export interface GamePayload<TGameState = Record<string, unknown>> {
  id: string;
  name: string;
  mode: GameMode;
  commands: CommandMeta[];
  state: TGameState;
}

export interface MeState<TPlayerState = Record<string, unknown>> {
  player_key: string;
  username: string;
  team: TeamId | null;
  score_in_match: number;
  global_score: number;
  cooldowns_ms: Record<string, number>; // Cooldown restant par nom de commande
  game_state: TPlayerState | null;      // Issu de GameModule.get_player_state()
}

export interface StateUpdatePayload<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  type: "state_update";
  server_ts: number;
  phase: Phase;
  time_left: number;
  active_players_count: number;
  game: GamePayload<TGameState> | null;
  teams: TeamsPayload | null;
  recent_feed: FeedItem[];
  sfx_events: string[];
  me?: MeState<TPlayerState>;           // Présent uniquement sur /ws/play
}

/** Frame courante passée au moteur Canvas 2D à chaque animation frame. */
export interface GameRenderFrame<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  state: TGameState;
  teams: TeamsPayload | null;
  commands: CommandMeta[];
  timeLeft: number;
  phase: Phase;
  isStreamView: boolean;
  me?: MeState<TPlayerState>; // Défini uniquement sur /play
  nowSec: number;             // Horloge locale monotone (animations)
  dt: number;                 // Delta temps en secondes (borné à 0.1 s)
}

/** Moteur de rendu Canvas 2D partagé entre /stream (passif) et /play. */
export interface GameCanvasRenderer<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  /** Optionnel : réagir à chaque state_update WebSocket (particules, flashs, interpolation). */
  onState?(frame: Omit<GameRenderFrame<TGameState, TPlayerState>, "dt">): void;
  /** Dessine le plateau dans un carré (0, 0) → (1080, 1080) déjà clippé et translaté par la plateforme. */
  render(ctx: CanvasRenderingContext2D, frame: GameRenderFrame<TGameState, TPlayerState>): void;
  /** Optionnel (/play uniquement) : clic ou tap direct sur le plateau en coordonnées 0..1080. */
  onPointerDown?(
    x: number,
    y: number,
    frame: GameRenderFrame<TGameState, TPlayerState>,
    onCommand: (rawCommand: string) => void,
  ): void;
  /** Optionnel : libère d'éventuelles ressources au changement de jeu. */
  dispose?(): void;
}

/** Props du panneau de contrôles React affiché uniquement sur /play (à côté ou sous le canvas). */
export interface GameControlsProps<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  state: TGameState;
  teams: TeamsPayload | null;
  commands: CommandMeta[];
  timeLeft: number;
  phase: Phase;
  me?: MeState<TPlayerState>;
  /** Envoie une commande brute (ex. "pull 2") sur /ws/play. */
  onCommand: (rawCommand: string) => void;
}

/** Définition complète d'un mini-jeu côté frontend. */
export interface GameClientDefinition<
  TGameState = Record<string, unknown>,
  TPlayerState = Record<string, unknown>,
> {
  createRenderer: () => GameCanvasRenderer<TGameState, TPlayerState>;
  credits?: { source: string; url: string; author: string; license: string; licenseUrl: string };
  BoardControls?: ComponentType<GameControlsProps<TGameState, TPlayerState>>;
  /** Optionnel : contrôles dédiés sur /play (boutons A/B/C/D, actions rapides…). */
  Controls?: ComponentType<GameControlsProps<TGameState, TPlayerState>>;
}
```

### Cycle de vie Canvas côté plateforme

- **Sur `/stream`** : la plateforme dessine le HUD haut et bas dans l'unique `<canvas data-stream-canvas>` (1080×1920), fait `ctx.save()`, translate et clippe la zone centrale **1080×1080**, puis appelle `renderer.render(ctx, frame)` à chaque `requestAnimationFrame` (`dt` borné à `0.1 s`, `isStreamView = true`). Le mini-jeu dessine toujours dans `(0, 0) → (1080, 1080)` sans se soucier du HUD autour.
- **Sur `/play`** : la plateforme monte un `<canvas width={1080} height={1080}>` responsive piloté par le **même `renderer`** (`isStreamView = false`), convertit automatiquement les clics/taps en coordonnées `0..1080` pour `onPointerDown`, et rend le composant React `Controls` à côté ou sous le plateau lorsqu'il est défini. Pour les jeux à zones cliquables, `BoardControls` remplace `onPointerDown` par des contrôles React superposés au carré. Le composant reçoit les mêmes props que `Controls`. Utiliser des boutons natifs activés au clic pour permettre le défilement tactile et le jeu au clavier. Garder les indications du chat sur le stream et éviter de répéter le contenu du plateau dans les commandes Web.

### Enregistrement côté Frontend (`frontend/src/sdk/registry.ts`)

```ts
import type { GameClientDefinition } from "./types";

const registry = new Map<string, GameClientDefinition<any, any>>();

export function registerGame<TState, TPlayerState = Record<string, unknown>>(
  gameId: string,
  definition: GameClientDefinition<TState, TPlayerState>,
): void {
  registry.set(gameId, definition);
}

export function getGameClient(gameId: string) {
  return registry.get(gameId) ?? null;
}
```

### Utilitaires partagés

- **Canvas 2D (`frontend/src/sdk/canvas.ts`)** : `drawPlayerAvatar(ctx, player, x, y, radius)` (photo en cache, portrait procédural et anneau d’équipe) et les constantes `HYPER_ARCADE_THEME` reflétant `frontend/src/styles/theme.css`.
- **Pages React (`frontend/src/components/sdk/`)** : `<PlayerAvatar player={...} size={40} />` (fallback SVG déterministe pour `/play`, `/leaderboard`, `/profile/:id`), tokens CSS de `frontend/src/styles/theme.css` et icônes `@phosphor-icons/react`.
- Transmettre `platform`, `avatar_url` et `avatar_seed` avec chaque pion. Les deux rendus partagent les mêmes tracés dans `frontend/src/sdk/portraits.ts`. Le générateur de robots et son badge dépendent de `platform === "bot"`, indépendamment du pseudo.

---

## 5. Exemple minimal de bout en bout (« Tug of War »)

Cet exemple illustre comment écrire un mini-jeu complet (en équipe, avec commande typée, cooldown, état public/privé, moteur de rendu Canvas 2D partagé et contrôles interactifs `/play`).

### Backend (`backend/app/games/demo/tug_of_war.py`)

```python
from app.games.registry import register_game
from app.games.sdk import (
    ActionFeedback,
    CommandContext,
    GameContext,
    GameModule,
    GameResult,
    TeamDefinition,
    TeamsConfig,
    command,
)


@register_game
class TugOfWarGame(GameModule):
    game_id = "tug_of_war"
    display_name = "Tir à la corde"
    mode = "team"
    duration_sec = 45
    teams_config = TeamsConfig(
        team_a=TeamDefinition(name="Bleus", color_hex="#3b82f6", aliases=["bleu"]),
        team_b=TeamDefinition(name="Rouges", color_hex="#ef4444", aliases=["rouge"]),
    )

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.position = 0.0          # -100 (team_a gagne) à +100 (team_b gagne)
        self.pulls: dict[str, int] = {}

    @command("pull", aliases=["p"], cooldown_sec=1.5, usage="pull [1-3]", description="Tirer la corde")
    def handle_pull(self, ctx: CommandContext, power: int = 1) -> ActionFeedback:
        power = max(1, min(3, power))
        delta = -power if ctx.player.team == "team_a" else power
        self.position = max(-100.0, min(100.0, self.position + delta))
        self.pulls[ctx.player.player_key] = self.pulls.get(ctx.player.player_key, 0) + power
        return ActionFeedback(accepted=True, sfx_id="rope_pull")

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return abs(self.position) >= 100.0

    def get_public_state(self) -> dict:
        return {"position": self.position}

    def get_player_state(self, player_key: str) -> dict | None:
        return {"my_pulls": self.pulls.get(player_key, 0)}

    def get_results(self) -> GameResult:
        if self.position == 0.0:
            return GameResult(is_tie=True, scores_by_player=self.pulls)
        winner = "team_a" if self.position < 0 else "team_b"
        return GameResult(winner_team=winner, scores_by_player=self.pulls)
```

### Frontend (`frontend/src/games/tugOfWar/index.tsx`)

```tsx
import { STAGE_SIZE, type GameCanvasRenderer, type GameControlsProps } from "../../sdk/types";
import { registerGame } from "../../sdk/registry";

interface TugState {
  position: number; // -100..100
}

interface TugPlayerState {
  my_pulls: number;
}

function createTugOfWarRenderer(): GameCanvasRenderer<TugState, TugPlayerState> {
  return {
    render(ctx, { state, teams }) {
      const barX = 90;
      const barY = STAGE_SIZE / 2 - 24;
      const barW = STAGE_SIZE - 180;
      const barH = 48;
      const ratio = (state.position + 100) / 200;

      ctx.fillStyle = "#112430";
      ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

      ctx.fillStyle = teams?.team_a.color_hex ?? "#00EFFF";
      ctx.fillRect(barX, barY, barW * ratio, barH);
      ctx.fillStyle = teams?.team_b.color_hex ?? "#FF29B8";
      ctx.fillRect(barX + barW * ratio, barY, barW * (1 - ratio), barH);

      ctx.strokeStyle = "#0A1016";
      ctx.lineWidth = 6;
      ctx.strokeRect(barX, barY, barW, barH);

      const markerX = barX + barW * ratio;
      ctx.fillStyle = "#FFE600";
      ctx.beginPath();
      ctx.arc(markerX, STAGE_SIZE / 2, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    },
  };
}

function TugOfWarControls({ me, onCommand }: GameControlsProps<TugState, TugPlayerState>) {
  return (
    <button type="button" onClick={() => onCommand("pull 2")}>
      Tirer ! ({me?.game_state?.my_pulls ?? 0})
    </button>
  );
}

registerGame<TugState, TugPlayerState>("tug_of_war", {
  createRenderer: createTugOfWarRenderer,
  Controls: TugOfWarControls,
});
```
