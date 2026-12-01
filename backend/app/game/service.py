"""Runs the simulation in the background and streams it to connected screens."""

import asyncio
import json
import logging

from fastapi import WebSocket

from app import persistence
from app.game import catalog as C
from app.game.engine import CommandResult, Game

log = logging.getLogger(__name__)

FLUSH_EVERY = 5.0  # seconds between two SQLite writes


class GameService:
    def __init__(self, game: Game | None = None):
        self.game = game or Game()
        self.clients: set[WebSocket] = set()
        self._task: asyncio.Task | None = None

    # -- lifecycle ---------------------------------------------------------
    async def start(self) -> None:
        wins, played = await asyncio.to_thread(persistence.load_history)
        self.game.wins = wins
        self.game.round_number = played + 1
        self._task = asyncio.create_task(self._run(), name="game-loop")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        await self._flush()

    # -- commands ----------------------------------------------------------
    def submit(self, platform: str, user: str, text: str) -> CommandResult:
        # called from async routes, i.e. on the event loop thread: no race with the loop
        return self.game.submit(platform, user, text)

    # -- screens -----------------------------------------------------------
    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        hello = {"t": "hello", "catalog": C.catalog_payload(), "state": self.game.snapshot()}
        await ws.send_text(json.dumps(hello))
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    # -- loop --------------------------------------------------------------
    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        dt = 1.0 / C.TICK_RATE
        next_tick = loop.time()
        last_flush = loop.time()
        while True:
            try:
                self.game.step(dt)
                if self.game.tick % C.SNAPSHOT_EVERY == 0:
                    await self._broadcast()
                if loop.time() - last_flush >= FLUSH_EVERY:
                    last_flush = loop.time()
                    await self._flush()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("game tick failed")

            next_tick += dt
            delay = next_tick - loop.time()
            if delay < -0.5:  # we fell far behind: skip instead of fast-forwarding
                next_tick = loop.time()
                delay = 0
            await asyncio.sleep(max(0.0, delay))

    async def _broadcast(self) -> None:
        snap = self.game.snapshot()
        snap["events"] = self.game.drain_events()
        if not self.clients:
            return
        message = json.dumps(snap, separators=(",", ":"))
        await asyncio.gather(*(self._send(ws, message) for ws in list(self.clients)))

    async def _send(self, ws: WebSocket, message: str) -> None:
        try:
            await asyncio.wait_for(ws.send_text(message), timeout=1.0)
        except Exception:
            self.disconnect(ws)

    async def _flush(self) -> None:
        stats, rounds = self.game.drain_persistence()
        if stats or rounds:
            try:
                await asyncio.to_thread(persistence.save, stats, rounds)
            except Exception:
                log.exception("could not persist stats")
