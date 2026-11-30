import importlib.util
import json
import sys
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch


root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('toolhub_server', root / 'server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class StaticServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.listener = server.ToolHubServer(('127.0.0.1', 0), server.StaticFiles)
        cls.thread = threading.Thread(target=cls.listener.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.listener.shutdown()
        cls.listener.server_close()
        cls.thread.join()

    def request(self, method, path, body=None, headers=None):
        connection = HTTPConnection('127.0.0.1', self.listener.server_port, timeout=4)
        try:
            connection.request(method, path, body, headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_remote_requires_same_origin_and_enforces_session_roles(self):
        path = '/api/presentation-remote'
        origin = f'http://127.0.0.1:{self.listener.server_port}'
        headers = {'Origin': origin, 'X-ToolHub-Remote': '1', 'Content-Type': 'application/json'}

        def exchange(operation, expected, **fields):
            status, response_headers, body = self.request(
                'POST', path, json.dumps({'operation': operation, **fields}), headers)
            self.assertEqual(status, expected)
            self.assertEqual(response_headers['Cache-Control'], 'no-store')
            return json.loads(body)

        self.assertEqual(self.request('POST', path, '{}', {**headers, 'Origin': 'https://elsewhere.invalid'})[0], 403)
        self.assertEqual(self.request('POST', path, '{}', {'Origin': origin})[0], 403)
        lan_host = f'192.168.1.20:{self.listener.server_port}'
        self.assertEqual(self.request('POST', path, '{"operation":"create"}', {
            **headers, 'Host': lan_host, 'Origin': f'http://{lan_host}',
        })[0], 403)
        self.assertEqual(self.request('POST', path, '{', headers)[0], 400)
        self.assertEqual(self.request('POST', path, None, {**headers, 'Content-Length': '1048577'})[0], 413)
        session = exchange('create', 201)
        owner = {'id': session['id'], 'token': session['presenter']}
        invite = {'id': session['id'], 'token': session['invitation']}
        phone = {'id': session['id'], 'token': 'a' * 64}
        ciphertext = 'b' * 48
        exchange('view', 403, **phone)
        exchange('command', 403, **invite, frame=ciphertext)
        published = exchange('present', 200, **owner, ack=0, frame=ciphertext)
        self.assertFalse(published['paired'])
        self.assertEqual(exchange('pair', 200, **invite, phone=phone['token'])['frame'], ciphertext)
        exchange('pair', 409, **invite, phone='c' * 64)
        exchange('close', 403, **phone)
        exchange('present', 403, **phone, ack=0, frame=ciphertext)
        self.assertIsNone(exchange('view', 200, **phone, seen=1)['frame'])
        exchange('command', 400, **phone, frame={'action': 'next'})
        exchange('command', 200, **phone, frame=ciphertext)
        queued = exchange('present', 200, **owner, ack=0)
        self.assertEqual(queued['commands'], [[1, ciphertext]])
        self.assertEqual(exchange('present', 200, **owner, ack=1)['commands'], [])
        exchange('close', 200, **owner)
        exchange('view', 404, **phone)

    def test_remote_expires_queued_commands_and_inactive_sessions(self):
        relay = server.PresentationRelay()
        with patch('presentation_remote.time.monotonic', return_value=10) as clock:
            _, session = relay.exchange({'operation': 'create'})
            owner = {'id': session['id'], 'token': session['presenter']}
            phone = {'id': session['id'], 'token': 'a' * 64}
            self.assertEqual(relay.exchange({
                'operation': 'pair', 'id': session['id'],
                'token': session['invitation'], 'phone': phone['token'],
            })[0], 200)
            self.assertEqual(relay.exchange({'operation': 'command', **phone, 'frame': 'b' * 48})[0], 200)
            clock.return_value = 21
            status, result = relay.exchange({'operation': 'present', **owner, 'ack': 0})
            self.assertEqual(status, 200)
            self.assertEqual(result['commands'], [])
            clock.return_value = 142
            relay.prune()
            self.assertEqual(relay.exchange({'operation': 'view', **phone})[0], 404)

    def test_serves_editor_and_local_dependencies(self):
        status, headers, body = self.request('GET', '/')
        self.assertEqual(status, 200)
        self.assertIn(b'/js/app.mjs', body)
        self.assertIn("connect-src 'self'", headers['Content-Security-Policy'])
        self.assertIn("'wasm-unsafe-eval'", headers['Content-Security-Policy'])
        self.assertNotIn("'unsafe-eval'", headers['Content-Security-Policy'])
        self.assertEqual(headers['Cross-Origin-Opener-Policy'], 'same-origin')
        self.assertEqual(headers['Cross-Origin-Embedder-Policy'], 'require-corp')
        self.assertNotIn('Set-Cookie', headers)
        for path in ('/js/app.mjs', '/js/pdf-worker.mjs', '/vendor/pdf.mjs', '/vendor/pdf.worker.mjs',
                     '/vendor/tesseract-core.wasm.js', '/vendor/deu.traineddata.gz'):
            self.assertEqual(self.request('HEAD', path)[0], 200, path)

    def test_rejects_uploads_directory_listing_and_query_strings(self):
        self.assertEqual(self.request('POST', '/', b'real documents are never uploaded')[0], 501)
        self.assertEqual(self.request('GET', '/vendor/')[0], 404)
        self.assertEqual(self.request('GET', '/?filename=private')[0], 404)
        self.assertEqual(self.request('GET', '/%2e%2e/server.py')[0], 404)

    def test_office_editor_isolation(self):
        status, headers, _ = self.request('HEAD', '/office-editor.html')
        self.assertEqual(status, 200)
        self.assertIn("'unsafe-eval'", headers['Content-Security-Policy'])
        self.assertIn("frame-ancestors 'self'", headers['Content-Security-Policy'])
        _, headers, _ = self.request('HEAD', '/js/office-render.mjs')
        self.assertNotIn("'unsafe-eval'", headers['Content-Security-Policy'])
        self.assertEqual(self.request('HEAD', '/vendor/libreoffice-27.2-alpha/soffice.js')[0], 404)
        self.assertEqual(self.request('HEAD', '/vendor/onlyoffice-9.3/themes.json?filename=private')[0], 404)


if __name__ == '__main__':
    unittest.main()
