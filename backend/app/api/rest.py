from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import case, func, select, text
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Match, MatchParticipant, Player, PointReset
from app.schemas.api import (
    BadgeOut,
    HealthResponse,
    LeaderboardEntry,
    LeaderboardResponse,
    MatchSummaryOut,
    PlayerProfileResponse,
    PlayerRecentMatch,
)

router = APIRouter(prefix="/api", tags=["Public API"])
Database = Annotated[Session, Depends(get_db)]


def _compute_badges(
    player: Player, rank: int | None, recent_participants: list[tuple[MatchParticipant, Match]]
) -> list[BadgeOut]:
    badges: list[BadgeOut] = []
    if player.games_won >= 1:
        badges.append(
            BadgeOut(
                id="first_win",
                name="Première victoire",
                description="Remporter au moins une manche.",
            )
        )
    if player.games_played >= 10:
        badges.append(
            BadgeOut(
                id="veteran_10",
                name="10 parties jouées",
                description="Participer à au moins 10 manches.",
            )
        )
    if rank is not None and rank <= 10 and player.total_points > 0:
        badges.append(
            BadgeOut(
                id="top_10",
                name="Top 10",
                description="Figurer parmi les 10 meilleurs joueurs.",
            )
        )
    if player.total_points >= 100:
        badges.append(
            BadgeOut(
                id="centurion",
                name="Centurion",
                description="Cumuler au moins 100 points.",
            )
        )

    streak = 0
    max_streak = 0
    for mp, match in recent_participants:
        if match.unranked:
            continue
        if mp.is_winner:
            streak += 1
            if streak > max_streak:
                max_streak = streak
        else:
            streak = 0
    if max_streak >= 3:
        badges.append(
            BadgeOut(
                id="win_streak_3",
                name="Série de 3 victoires",
                description="Enchaîner 3 victoires consécutives.",
            )
        )
    return badges


@router.get("/health", response_model=HealthResponse)
def health(request: Request, db: Database) -> HealthResponse:
    db_ok = True
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_ok = False

    hub = getattr(request.app.state, "hub", None)
    orchestrator = getattr(request.app.state, "orchestrator", None)

    adapters = (
        {k: v.model_dump() for k, v in hub.get_statuses().items()}
        if hub is not None
        else {}
    )
    phase = orchestrator._phase if orchestrator is not None else "INTERMISSION"
    active_game = (
        orchestrator._active_game.game_id
        if orchestrator is not None and orchestrator._active_game is not None
        else None
    )
    return HealthResponse(
        status="ok" if db_ok else "degraded",
        db_ok=db_ok,
        adapters=adapters,
        phase=phase,
        active_game=active_game,
    )


@router.get("/leaderboard", response_model=LeaderboardResponse)
def get_leaderboard(
    db: Database,
    period: Literal["all", "daily", "weekly"] = "all",
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    q: str = Query("", max_length=80),
) -> LeaderboardResponse:
    search = q.strip()

    if period == "all":
        base_filter = [Player.platform != "bot", Player.is_banned.is_(False)]
        if search:
            base_filter.append(Player.username.ilike(f"%{search}%"))

        total = db.scalar(select(func.count(Player.id)).where(*base_filter)) or 0
        players = db.scalars(
            select(Player)
            .where(*base_filter)
            .order_by(Player.total_points.desc(), Player.games_won.desc(), Player.id.asc())
            .offset(offset)
            .limit(limit)
        ).all()

        items = [
            LeaderboardEntry(
                rank=offset + idx + 1,
                id=p.id,
                platform=p.platform,
                username=p.username,
                avatar_url=p.avatar_url,
                avatar_seed=p.avatar_seed,
                total_points=p.total_points,
                games_played=p.games_played,
                games_won=p.games_won,
                last_seen_at=p.last_seen_at,
            )
            for idx, p in enumerate(players)
        ]
        return LeaderboardResponse(total=total, items=items)

    days = 1 if period == "daily" else 7
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)

    awarded = case(
        (MatchParticipant.match_id <= PointReset.through_match_id, 0),
        else_=MatchParticipant.points_awarded,
    )
    pts_sum = func.coalesce(func.sum(awarded), 0).label("period_points")
    played_cnt = func.count(MatchParticipant.id).label("period_played")
    won_sum = func.coalesce(
        func.sum(case((MatchParticipant.is_winner.is_(True), 1), else_=0)), 0
    ).label("period_won")

    filters = [
        Player.platform != "bot",
        Player.is_banned.is_(False),
        Match.unranked.is_(False),
        Match.ended_at >= cutoff,
    ]
    if search:
        filters.append(Player.username.ilike(f"%{search}%"))

    grouped_subq = (
        select(
            Player.id.label("player_id"),
            pts_sum,
            played_cnt,
            won_sum,
        )
        .join(MatchParticipant, MatchParticipant.player_id == Player.id)
        .join(Match, Match.id == MatchParticipant.match_id)
        .outerjoin(PointReset, PointReset.player_id == Player.id)
        .where(*filters)
        .group_by(Player.id)
        .subquery()
    )

    total = db.scalar(select(func.count()).select_from(grouped_subq)) or 0
    rows = db.execute(
        select(
            Player,
            grouped_subq.c.period_points,
            grouped_subq.c.period_played,
            grouped_subq.c.period_won,
        )
        .join(grouped_subq, grouped_subq.c.player_id == Player.id)
        .order_by(
            grouped_subq.c.period_points.desc(),
            grouped_subq.c.period_won.desc(),
            Player.id.asc(),
        )
        .offset(offset)
        .limit(limit)
    ).all()

    items = [
        LeaderboardEntry(
            rank=offset + idx + 1,
            id=player.id,
            platform=player.platform,
            username=player.username,
            avatar_url=player.avatar_url,
            avatar_seed=player.avatar_seed,
            total_points=int(period_points or 0),
            games_played=int(period_played or 0),
            games_won=int(period_won or 0),
            last_seen_at=player.last_seen_at,
        )
        for idx, (player, period_points, period_played, period_won) in enumerate(rows)
    ]
    return LeaderboardResponse(total=total, items=items)


def _resolve_winner_username(match: Match, db: Session) -> str | None:
    if match.winner_label == "draw":
        return "Draw"
    if match.winner_label == "team_a":
        return "Team A"
    if match.winner_label == "team_b":
        return "Team B"
    if isinstance(match.summary_json, dict):
        summary_winner = match.summary_json.get("winner")
        if isinstance(summary_winner, str) and summary_winner:
            return summary_winner
    if ":" in match.winner_label:
        platform, platform_user_id = match.winner_label.split(":", 1)
        username = db.scalar(
            select(Player.username).where(
                Player.platform == platform,
                Player.platform_user_id == platform_user_id,
            )
        )
        if username:
            return username
    return None


@router.get("/players/{player_id}", response_model=PlayerProfileResponse)
def get_player_profile(player_id: int, db: Database) -> PlayerProfileResponse:
    player = db.get(Player, player_id)
    if player is None or player.platform == "bot":
        raise HTTPException(status_code=404, detail="Joueur introuvable.")

    rank = None
    if not player.is_banned:
        # Use the same tie breakers as the all-time leaderboard.
        tied = Player.total_points == player.total_points
        higher_count = db.scalar(
            select(func.count(Player.id)).where(
                Player.platform != "bot",
                Player.is_banned.is_(False),
                (Player.total_points > player.total_points)
                | (tied & (Player.games_won > player.games_won))
                | (tied & (Player.games_won == player.games_won) & (Player.id < player.id)),
            )
        ) or 0
        rank = int(higher_count) + 1

    recent_rows = db.execute(
        select(MatchParticipant, Match)
        .join(Match, Match.id == MatchParticipant.match_id)
        .where(MatchParticipant.player_id == player.id)
        .order_by(Match.ended_at.desc(), Match.id.desc())
        .limit(20)
    ).all()

    badges = _compute_badges(player, rank, recent_rows)
    recent_matches = [
        PlayerRecentMatch(
            match_id=match.id,
            game_id=match.game_id,
            mode=match.mode,
            winner_label=match.winner_label,
            winner_username=_resolve_winner_username(match, db),
            team=mp.team,
            game_score=mp.game_score,
            points_awarded=mp.points_awarded,
            is_winner=mp.is_winner,
            unranked=match.unranked,
            ended_at=match.ended_at,
        )
        for mp, match in recent_rows
    ]

    return PlayerProfileResponse(
        id=player.id,
        platform=player.platform,
        platform_user_id=player.platform_user_id,
        username=player.username,
        avatar_url=player.avatar_url,
        avatar_seed=player.avatar_seed,
        total_points=player.total_points,
        games_played=player.games_played,
        games_won=player.games_won,
        is_banned=player.is_banned,
        created_at=player.created_at,
        last_seen_at=player.last_seen_at,
        rank=rank,
        badges=badges,
        recent_matches=recent_matches,
    )


@router.get("/matches", response_model=list[MatchSummaryOut])
def get_matches(
    db: Database,
    limit: int = Query(20, ge=1, le=100),
) -> list[MatchSummaryOut]:
    matches = db.scalars(
        select(Match).order_by(Match.ended_at.desc(), Match.id.desc()).limit(limit)
    ).all()
    return [
        MatchSummaryOut(
            id=m.id,
            game_id=m.game_id,
            mode=m.mode,
            winner_label=m.winner_label,
            winner_username=_resolve_winner_username(m, db),
            had_tiebreaker=m.had_tiebreaker,
            player_count=m.player_count,
            unranked=m.unranked,
            started_at=m.started_at,
            ended_at=m.ended_at,
            summary_json=m.summary_json,
        )
        for m in matches
    ]
