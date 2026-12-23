"""Questions from OpenQuizzDB, Philippe Bresoux, CC BY-SA 4.0."""

import json
import random
from pathlib import Path

from app.games.registry import register_game
from app.games.rounds import SIDES, VoteGame
from app.games.sdk import (
    ActionFeedback,
    CommandContext,
    GameContext,
    GameResult,
    TeamDefinition,
    TeamsConfig,
    command,
)

BANK = json.loads(
    Path(__file__).with_name("questions.json").read_text(encoding="utf-8")
)


@register_game
class Quiz(VoteGame):
    game_id = "quiz"
    display_name = "Quiz Flash"
    rounds, period, voting = 6, 20, 15
    duration_sec = rounds * period
    bot_choices = "ABCD"
    live_votes = True
    teams_config = TeamsConfig(
        team_a=TeamDefinition(name="Éclairs", color_hex="#00EFFF"),
        team_b=TeamDefinition(name="Comètes", color_hex="#FF29B8"),
    )

    def on_start(self, ctx: GameContext) -> None:
        super().on_start(ctx)
        self.deck = random.sample(BANK, self.rounds)
        self.options = [random.sample(q["options"], 4) for q in self.deck]
        self.points = [0, 0]
        self.gains = [0, 0]
        self.counts = [0] * 4

    @command(
        "A",
        prefix="",
        pattern=r"[a-d1-4]",
        usage="A / B / C / D",
        description="Une réponse par question",
    )
    def answer(self, ctx: CommandContext) -> ActionFeedback:
        symbol = ctx.raw_text.strip()[-1].upper()
        return self.vote(ctx, (self.bot_choices + "1234").index(symbol) % 4)

    @property
    def correct(self) -> int:
        return self.options[self.index].index(self.deck[self.index]["answer"])

    def _vote_counts(self) -> list[int]:
        answers = list(self.votes.values())
        return [answers.count(i) for i in range(len(self.bot_choices))]

    def resolve(self) -> None:
        self.ctx.emit_sfx("score")
        self.counts = self._vote_counts()
        for i, side in enumerate(SIDES):
            votes = self.for_team(side)
            winners = [k for k, choice in votes.items() if choice == self.correct]
            for key in winners:
                self.scores[key] += 1
            # Normalize by respondents so a larger team has no head start.
            self.gains[i] = round(100 * len(winners) / max(1, len(votes)))
            self.points[i] += self.gains[i]

    def get_public_state(self) -> dict:
        return dict(
            **self.common_state(),
            question=self.deck[self.index]["question"],
            options=self.options[self.index],
            points=self.points,
            correct=self.correct if self.revealed else None,
            counts=self.counts if self.revealed else self._vote_counts(),
            gains=self.gains if self.revealed else None,
        )

    def get_results(self) -> GameResult:
        a, b = self.points
        return GameResult(
            is_tie=a == b,
            winner_team=None if a == b else ("team_a" if a > b else "team_b"),
            scores_by_player=dict(self.scores),
            summary={"points": self.points},
        )
