"""Fixed voting windows shared by stream, web and simulated players."""

import random
from abc import abstractmethod
from collections import Counter

from app.games.sdk import (
    ActionFeedback,
    ActivePlayer,
    CommandContext,
    GameContext,
    GameModule,
    TeamId,
)

SIDES = ("team_a", "team_b")


def _pawn(player: ActivePlayer, *, waiting: bool = False) -> dict:
    return dict(
        username=player.username,
        platform=player.platform,
        avatar_seed=player.avatar_seed,
        avatar_url=player.avatar_url,
        team=player.team,
        pawn_id=player.pawn_id,
        player_key=player.avatar_seed or player.username,
        waiting=waiting,
    )


class VoteGame(GameModule):
    mode = "team"
    allow_manual_team = False
    live_votes = False
    rounds: int
    period: int
    voting: int
    bot_choices: str

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.index = 0
        self.clock = 0.0
        self.revealed = False
        self.votes: dict[str, int] = {}
        self.scores: Counter[str] = Counter()

    def on_filler_removed(self, player: ActivePlayer) -> None:
        self.votes.pop(player.player_key, None)
        self.scores.pop(player.player_key, None)

    def vote(self, ctx: CommandContext, option: int) -> ActionFeedback:
        key = ctx.player.player_key
        if self.revealed:
            return ActionFeedback(accepted=False, reason="vote_closed")
        if key in self.votes:
            return ActionFeedback(accepted=False, reason="already_voted")
        self.votes[key] = option
        return ActionFeedback(defer_feed=not self.live_votes)

    def for_team(self, side: TeamId) -> dict[str, int]:
        return {k: v for k, v in self.votes.items() if self.ctx.players[k].team == side}

    @abstractmethod
    def resolve(self) -> None: ...

    def on_tick(self, dt: float, elapsed: float) -> bool:
        # Process every boundary even if the server missed several frames.
        self.clock = round(elapsed + dt, 6)
        while True:
            age = self.clock - self.index * self.period
            if not self.revealed:
                for p in self.ctx.players.values():
                    if (
                        p.is_filler
                        and p.player_key not in self.votes
                    ):
                        # Stagger the lobby fillers without generating synthetic chat traffic.
                        delay = (
                            1
                            + (int(p.platform_user_id[5:]) * 37 % 80)
                            / 100
                            * self.voting
                        )
                        if age >= delay:
                            self.votes[p.player_key] = random.randrange(4)
            if age >= self.voting and not self.revealed:
                self.revealed = True
                self.resolve()
                # Freeze the published ballot even if a real player joins during the reveal.
                self.revealed_count = len(self.votes)
                self.revealed_tokens = self._vote_tokens()
                self.ctx.reveal_commands()
            if age < self.period or self.index + 1 == self.rounds:
                return self.clock >= self.duration_sec
            self.index += 1
            self.revealed = False
            self.votes.clear()

    def _vote_tokens(self) -> list[list[dict]]:
        rows: list[list[dict]] = [[] for _ in self.bot_choices]
        # Bound the snapshot even in large streams. Counts include every vote.
        limit = 200 if self.live_votes else 6
        for key in reversed(self.votes):
            row = rows[self.votes[key]]
            if len(row) < limit:
                row.append(_pawn(self.ctx.players[key]))
        return rows

    def common_state(self) -> dict:
        if self.revealed:
            tokens = self.revealed_tokens
        elif self.live_votes:
            tokens = self._vote_tokens()
        else:
            tokens = [[] for _ in self.bot_choices]
        avatars = {side: [] for side in SIDES}
        for key in reversed(self.votes):
            p = self.ctx.players[key]
            avatar = _pawn(p)
            if p.team and len(avatars[p.team]) < 6:
                avatars[p.team].append(avatar)
        # Keep a visible spot for teammates who haven't voted yet.
        for p in self.ctx.players.values():
            if p.team and p.player_key not in self.votes and len(avatars[p.team]) < 6:
                avatars[p.team].append(_pawn(p, waiting=True))
        age = self.clock - self.index * self.period
        return dict(
            turn=self.index + 1,
            total=self.rounds,
            revealed=self.revealed,
            remaining=round(
                max(0, (self.period if self.revealed else self.voting) - age), 2
            ),
            voting=self.voting,
            avatars=avatars,
            tokens=tokens,
            count=self.revealed_count if self.revealed else len(self.votes),
        )

    def get_player_state(self, player_key: str) -> dict:
        state = dict(choice=self.votes.get(player_key), score=self.scores[player_key])
        player = self.ctx.players.get(player_key)
        if player:
            state["pawn"] = _pawn(player, waiting=player_key not in self.votes)
        return state
