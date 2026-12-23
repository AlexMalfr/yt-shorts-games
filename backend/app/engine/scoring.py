from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.database import SessionLocal
from app.games.sdk import ActivePlayer, GameMode, GameResult
from app.models import Match, MatchParticipant, Player, PlayerPortrait

_PARTICIPATION_POINTS = 10
_TEAM_WIN_BONUS = 50
_TEAM_TIE_BONUS = 25
_SOLO_PODIUM_BONUSES = (100, 70, 50)
_SOLO_TOP_QUARTER_BONUS = 30


def _is_bot_player(player: ActivePlayer) -> bool:
    return player.platform == "bot" or player.is_bot


def _resolve_winner_label(
    mode: GameMode,
    result: GameResult,
) -> str:
    if result.is_tie:
        return "draw"
    if mode == "team":
        return result.winner_team or "draw"
    if result.winner_player_keys:
        return result.winner_player_keys[0][:128]
    return "draw"


class ScoringService:
    """Computes cross-game points and persists match results in one SQLite WAL transaction."""

    def __init__(self, session_factory: sessionmaker = SessionLocal) -> None:
        self._session_factory = session_factory

    def compute_awards(
        self,
        mode: GameMode,
        result: GameResult,
        players: dict[str, ActivePlayer],
        active_action_keys: set[str],
    ) -> dict[str, tuple[int, bool]]:
        awards: dict[str, tuple[int, bool]] = {pk: (0, False) for pk in players}

        if mode == "team":
            for pk, player in players.items():
                if pk not in active_action_keys:
                    continue
                points = _PARTICIPATION_POINTS
                is_winner = False
                if result.is_tie:
                    points += _TEAM_TIE_BONUS
                elif result.winner_team is not None and player.team == result.winner_team:
                    points += _TEAM_WIN_BONUS
                    is_winner = True
                awards[pk] = (points, is_winner)
            return awards

        # Solo mode
        winner_set = set(result.winner_player_keys)
        all_keys = list(players.keys())
        for pk in result.scores_by_player:
            if pk not in players:
                all_keys.append(pk)

        ranked = [
            pk
            for pk in all_keys
            if result.scores_by_player.get(pk, 0) > 0 or pk in winner_set
        ]
        ranked.sort(
            key=lambda pk: (
                1 if pk in winner_set else 0,
                result.scores_by_player.get(pk, 0),
            ),
            reverse=True,
        )

        # Infer implicit single winner when caller omitted winner_player_keys on non-tie
        effective_winners = set(winner_set)
        if not effective_winners and not result.is_tie and ranked:
            effective_winners.add(ranked[0])

        total_participants = max(len(players), len(ranked))
        top_quarter_cutoff = int(total_participants * 0.25)

        bonus_by_key: dict[str, int] = {}
        for idx, pk in enumerate(ranked):
            if idx < len(_SOLO_PODIUM_BONUSES):
                bonus_by_key[pk] = _SOLO_PODIUM_BONUSES[idx]
            elif idx < top_quarter_cutoff:
                bonus_by_key[pk] = _SOLO_TOP_QUARTER_BONUS

        for pk in all_keys:
            base = _PARTICIPATION_POINTS if pk in active_action_keys else 0
            bonus = bonus_by_key.get(pk, 0)
            is_winner = pk in effective_winners
            awards[pk] = (base + bonus, is_winner)

        return awards

    def commit_match(
        self,
        game_id: str,
        mode: GameMode,
        result: GameResult,
        players: dict[str, ActivePlayer],
        active_action_keys: set[str],
        started_at: datetime,
        ended_at: datetime,
        had_tiebreaker: bool,
        unranked: bool,
    ) -> dict[str, Any]:
        awards = self.compute_awards(mode, result, players, active_action_keys)
        winner_label = _resolve_winner_label(mode, result)
        summary_payload = dict(result.summary)
        if mode == "solo" and result.winner_player_keys and "winner" not in summary_payload:
            winner_names = [
                players[k].username
                for k in result.winner_player_keys
                if k in players
            ]
            if winner_names:
                summary_payload["winner"] = winner_names[0]
        player_totals: dict[str, int] = {}

        with self._session_factory() as db, db.begin():
            match = Match(
                game_id=game_id,
                mode=mode,
                winner_label=winner_label,
                had_tiebreaker=had_tiebreaker,
                player_count=len(players),
                unranked=unranked,
                started_at=started_at,
                ended_at=ended_at,
                summary_json=summary_payload,
            )
            db.add(match)
            db.flush()

            for pk, player in players.items():
                if _is_bot_player(player):
                    continue

                db_player = db.scalar(
                    select(Player).where(
                        Player.platform == player.platform,
                        Player.platform_user_id == player.platform_user_id,
                    )
                )
                if db_player is None:
                    db_player = Player(
                        platform=player.platform,
                        platform_user_id=player.platform_user_id,
                        username=player.username,
                        avatar_url=player.avatar_url,
                        total_points=0,
                        games_played=0,
                        games_won=0,
                        created_at=started_at,
                        last_seen_at=ended_at,
                    )
                    db.add(db_player)
                    db.flush()
                else:
                    db_player.username = player.username
                    if player.avatar_url is not None:
                        db_player.avatar_url = player.avatar_url
                    db_player.last_seen_at = ended_at

                if player.avatar_seed:
                    if db_player.portrait is None:
                        db_player.portrait = PlayerPortrait(seed=player.avatar_seed)
                    else:
                        db_player.portrait.seed = player.avatar_seed

                raw_pts, raw_win = awards.get(pk, (0, False))
                persisted_pts = 0 if unranked else raw_pts
                persisted_win = False if unranked else raw_win

                if not unranked:
                    db_player.total_points += persisted_pts
                    db_player.games_played += 1
                    if persisted_win:
                        db_player.games_won += 1

                db.add(
                    MatchParticipant(
                        match_id=match.id,
                        player_id=db_player.id,
                        team=player.team,
                        game_score=result.scores_by_player.get(pk, 0),
                        points_awarded=persisted_pts,
                        is_winner=persisted_win,
                    )
                )
                player_totals[pk] = db_player.total_points

            match_id = match.id

        return {
            "match_id": match_id,
            "game_id": game_id,
            "mode": mode,
            "winner_label": winner_label,
            "had_tiebreaker": had_tiebreaker,
            "unranked": unranked,
            "player_count": len(players),
            "awards": {
                pk: {
                    "pawn_id": players[pk].pawn_id if pk in players else None,
                    "points_awarded": 0 if unranked else pts,
                    "is_winner": is_win,
                    "game_score": result.scores_by_player.get(pk, 0),
                    "team": players[pk].team if pk in players else None,
                    "username": players[pk].username if pk in players else pk,
                    "avatar_url": players[pk].avatar_url if pk in players else None,
                    "avatar_seed": players[pk].avatar_seed if pk in players else None,
                    "platform": players[pk].platform if pk in players else None,
                    "is_bot": _is_bot_player(players[pk]) if pk in players else False,
                }
                for pk, (pts, is_win) in awards.items()
            },
            "player_totals": player_totals,
        }


__all__ = ["ScoringService"]
