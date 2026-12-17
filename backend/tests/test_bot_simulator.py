import asyncio

from app.chat.hub import ChatIngestionHub
from app.chat.simulator import BotSimulator
from app.games.sdk import CommandSpec


def _sample_commands() -> list[CommandSpec]:
    return [
        CommandSpec(
            name="plant",
            prefix="!",
            handler_name="on_plant",
            usage="!plant",
        ),
        CommandSpec(
            name="jump",
            prefix="!",
            handler_name="on_jump",
            usage="!jump",
        ),
    ]


def test_bot_simulator_clamps_count_and_respects_phase_and_unranked():
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    phase_state = {"phase": "INTERMISSION", "commands": _sample_commands()}
    sim = BotSimulator(hub=hub, context_provider=lambda: phase_state)

    status = sim.configure(enabled=False, count=999, rate_per_sec=5.0, unranked=True)
    assert status["count"] == 200
    assert status["unranked"] is True

    status_neg = sim.configure(enabled=False, count=-10, rate_per_sec=5.0, unranked=False)
    assert status_neg["count"] == 0
    assert status_neg["unranked"] is False

    # Inject in INTERMISSION -> !ready
    intermission_events = sim.inject_bots(3)
    assert len(intermission_events) == 3
    assert all(ev.platform == "bot" for ev in intermission_events)
    assert all(ev.text == "!ready" for ev in intermission_events)

    # Inject in PLAYING -> valid command samples
    phase_state["phase"] = "PLAYING"
    playing_events = sim.inject_bots(4)
    assert len(playing_events) == 4
    assert all(ev.platform == "bot" for ev in playing_events)
    assert all(ev.text in {"!plant", "!jump"} for ev in playing_events)
    assert hub.queue.qsize() == 7


async def test_bot_simulator_background_loop_and_clean_stop():
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    phase_state = {"phase": "PLAYING", "commands": _sample_commands()}
    sim = BotSimulator(hub=hub, context_provider=lambda: phase_state)

    sim.configure(enabled=True, count=5, rate_per_sec=50.0, unranked=True)
    assert sim.status()["running"] is True

    await asyncio.sleep(0.1)
    assert hub.queue.qsize() >= 1

    sim.stop()
    await asyncio.sleep(0.02)
    assert sim.status()["enabled"] is False
    assert sim.status()["running"] is False
