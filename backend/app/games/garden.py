"""Four lanes. Flowers fire once per wave, at the nearest intruder first."""

import random
from collections import Counter

from app.games.registry import register_game
from app.games.rounds import VoteGame
from app.games.sdk import (
    ActionFeedback,
    CommandContext,
    GameContext,
    GameResult,
    TeamDefinition,
    TeamsConfig,
    TeamId,
    command,
)


@register_game
class Garden(VoteGame):
    game_id = "garden"
    display_name = "Potager vs Horde"
    rounds, period, voting = 8, 15, 11
    duration_sec = rounds * period
    bot_choices = "1234"
    goal = 5
    teams_config = TeamsConfig(
        team_a=TeamDefinition(name="Potager", color_hex="#00EFFF"),
        team_b=TeamDefinition(name="Horde", color_hex="#FF29B8"),
    )

    def on_start(self, ctx: GameContext) -> None:
        super().on_start(ctx)
        self.flowers = [[1] for _ in range(4)]
        self.incoming = [0] * 4
        self.breaches = 0
        self.stopped = 0
        self.battle: dict = {}

    @command(
        "1",
        prefix="",
        pattern=r"!?[1-4]",
        usage="1 / 2 / 3 / 4",
        description="Choisis une ligne à défendre ou à attaquer",
        hide_from_feed=True,
    )
    def choose(self, ctx: CommandContext) -> ActionFeedback:
        return self.vote(ctx, int(ctx.raw_text.strip()[-1]) - 1)

    def _lane(self, side: TeamId) -> int:
        votes = self.for_team(side)
        counts = Counter(votes.values())
        # Empty camps play automatically. Ties do not favour the fastest viewer.
        best = max(counts.values(), default=0)
        lane = random.choice([i for i in range(4) if counts[i] == best])
        for key, choice in votes.items():
            if choice == lane:
                self.scores[key] += 1
        return lane

    def _advance(self, attack: int | None) -> None:
        for i, flowers in enumerate(self.flowers):
            near = self.incoming[i]
            far = 2 if attack == i else 0
            shots = min(len(flowers), near + far)
            self.flowers[i] = [
                hp - (j < shots) for j, hp in enumerate(flowers) if hp > (j < shots)
            ]
            self.stopped += shots
            self.breaches += max(0, near - shots)
            self.incoming[i] = far - max(0, shots - near)

    def resolve(self) -> None:
        plant, attack = self._lane("team_a"), self._lane("team_b")
        self.flowers[plant].append(2)
        self.battle = dict(
            plant=plant,
            attack=attack,
            before=self.incoming.copy(),
            batteries=[row.copy() for row in self.flowers],
            previous=self.breaches,
        )
        self._advance(attack)
        if self.index == self.rounds - 1:
            # Resolve the final approach too, so the last vote always matters.
            self.battle["final"] = dict(
                before=self.incoming.copy(),
                batteries=[row.copy() for row in self.flowers],
                attack=None,
            )
            self._advance(None)
        self.ctx.emit_sfx("alert" if self.breaches > self.battle["previous"] else "hit")

    def on_tick(self, dt: float, elapsed: float) -> bool:
        done = super().on_tick(dt, elapsed)
        return done or (self.breaches >= self.goal and not self.revealed)

    def get_public_state(self) -> dict:
        return dict(
            **self.common_state(),
            flowers=self.flowers,
            incoming=self.incoming,
            breaches=self.breaches,
            stopped=self.stopped,
            goal=self.goal,
            battle=self.battle if self.revealed else None,
        )

    def get_results(self) -> GameResult:
        return GameResult(
            winner_team="team_b" if self.breaches >= self.goal else "team_a",
            scores_by_player=dict(self.scores),
            summary=dict(breaches=self.breaches, stopped=self.stopped),
        )
