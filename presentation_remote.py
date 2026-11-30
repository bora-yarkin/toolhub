"""Bounded, in-memory relay for the ToolHub presentation remote."""

from __future__ import annotations

import json
import re
import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from urllib.parse import urlsplit

PATH = '/api/presentation-remote'
MAX_BODY = 1024 * 1024
MAX_SESSIONS = 16
MAX_COMMANDS = 16
COMMAND_SECONDS = 10
PAIR_SECONDS = 600
IDLE_SECONDS = 120
SESSION_SECONDS = 8 * 3600
TOKEN = re.compile(r'[0-9a-f]{64}')
FRAME = re.compile(r'[A-Za-z0-9_-]+')


@dataclass
class Session:
    presenter: str
    invitation: str
    created: float
    last_seen: float
    phone: str | None = None
    state: str | None = None
    state_version: int = 0
    commands: deque = field(default_factory=deque)
    sequence: int = 0


class PresentationRelay:
    def __init__(self):
        self.sessions = {}
        self.lock = threading.Lock()
        self.requests = threading.BoundedSemaphore(16)

    def exchange(self, request):
        if not isinstance(request, dict):
            return 400, {}
        with self.lock:
            now = time.monotonic()
            self._prune(now)
            if request.get('operation') == 'create':
                if len(self.sessions) >= MAX_SESSIONS:
                    return 503, {}
                session_id, presenter, invitation = (secrets.token_hex(32) for _ in range(3))
                self.sessions[session_id] = Session(presenter, invitation, now, now)
                return 201, {'id': session_id, 'presenter': presenter, 'invitation': invitation}
            return self._exchange(request, now)

    def prune(self):
        with self.lock:
            self._prune(time.monotonic())

    def _prune(self, now):
        for key, session in tuple(self.sessions.items()):
            if now - session.created >= SESSION_SECONDS or now - session.last_seen >= IDLE_SECONDS:
                del self.sessions[key]

    def _exchange(self, request, now):
        session_id, token = request.get('id'), request.get('token')
        if not all(isinstance(value, str) and TOKEN.fullmatch(value) for value in (session_id, token)):
            return 400, {}
        session = self.sessions.get(session_id)
        if session is None:
            return 404, {}
        operation = request.get('operation')
        if secrets.compare_digest(token, session.presenter):
            if operation == 'close':
                del self.sessions[session_id]
                return 200, {}
            if operation == 'present':
                ack = request.get('ack')
                frame = request.get('frame')
                if (type(ack) is not int or not 0 <= ack <= session.sequence
                        or (frame is not None and not self._valid_frame(frame))):
                    return 400, {}
                session.last_seen = now
                self._prune_commands(session, now, ack)
                if frame is not None:
                    session.state = frame
                    session.state_version += 1
                return 200, {
                    'paired': session.phone is not None,
                    'pairable': now - session.created < PAIR_SECONDS,
                    'commands': [(sequence, command) for sequence, _, command in session.commands],
                }
        if operation == 'pair' and secrets.compare_digest(token, session.invitation):
            phone = request.get('phone')
            if not isinstance(phone, str) or not TOKEN.fullmatch(phone):
                return 400, {}
            if now - session.created >= PAIR_SECONDS:
                return 410, {}
            if session.phone is not None and not secrets.compare_digest(phone, session.phone):
                return 409, {}
            session.phone = phone
            return 200, self._state(session, request.get('seen'))
        if session.phone is not None and secrets.compare_digest(token, session.phone):
            if operation == 'view':
                return 200, self._state(session, request.get('seen'))
            if operation == 'command':
                frame = request.get('frame')
                if not self._valid_frame(frame, limit=1024):
                    return 400, {}
                self._prune_commands(session, now)
                if len(session.commands) >= MAX_COMMANDS:
                    return 429, {}
                session.sequence += 1
                session.commands.append((session.sequence, now, frame))
                return 200, {}
        return 403, {}

    @staticmethod
    def _state(session, seen):
        return {'version': session.state_version,
                'frame': None if seen == session.state_version else session.state}

    @staticmethod
    def _prune_commands(session, now, ack=0):
        while session.commands:
            sequence, created, _ = session.commands[0]
            if sequence > ack and now - created < COMMAND_SECONDS:
                break
            session.commands.popleft()

    @staticmethod
    def _valid_frame(frame, limit=MAX_BODY):
        return isinstance(frame, str) and 38 <= len(frame) <= limit and FRAME.fullmatch(frame) is not None


def handle_remote(handler, relay):
    """Require same-origin JSON, with HTTP limited to loopback or the opted-in LAN listener."""
    handler.connection.settimeout(5)
    origin = handler.headers.get('Origin', '')
    host = handler.headers.get('Host', '')
    try:
        parsed = urlsplit(origin)
        local = parsed.hostname in ('127.0.0.1', 'localhost', '::1')
        address, port = handler.server.server_address
        lan_test = handler.server.lan_http_remote and host == (address if port == 80 else f'{address}:{port}')
        allowed = (origin == f'{parsed.scheme}://{host}'
                   and (parsed.scheme == 'https' or (parsed.scheme == 'http' and (local or lan_test))))
    except ValueError:
        allowed = False
    status, response = 403, {}
    if (allowed and handler.headers.get('X-ToolHub-Remote') == '1'
            and handler.headers.get('Content-Type') == 'application/json'
            and not handler.headers.get('Transfer-Encoding')):
        if relay.requests.acquire(blocking=False):
            try:
                status, response = _read_request(handler, relay)
            finally:
                relay.requests.release()
        else:
            status = 503
    body = json.dumps(response, separators=(',', ':')).encode()
    handler.send_response(status)
    handler.send_header('Content-Type', 'application/json')
    handler.send_header('Cache-Control', 'no-store')
    handler.send_header('Content-Length', str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def _read_request(handler, relay):
    lengths = handler.headers.get_all('Content-Length', [])
    length = lengths[0] if len(lengths) == 1 else ''
    if not re.fullmatch(r'[0-9]{1,8}', length):
        return 400, {}
    count = int(length)
    if not 0 < count <= MAX_BODY:
        return 413, {}
    try:
        body = handler.rfile.read(count)
        if len(body) != count:
            return 400, {}
        request = json.loads(body)
    except (ValueError, RecursionError, TimeoutError):
        return 400, {}
    return relay.exchange(request)
