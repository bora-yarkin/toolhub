from argparse import ArgumentParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

from presentation_remote import PATH as REMOTE_PATH, PresentationRelay, handle_remote


SITE = Path(__file__).resolve().parent / 'site'
LAN_NETWORKS = tuple(map(IPv4Network, ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')))
OFFICE_PATH = '/vendor/onlyoffice-9.3/'
OFFICE_QUERY = frozenset(('_dc', 'lang', 'customer', 'type', 'frameEditorId', 'parentOrigin',
                         'headerlogo', 'uitheme', 'isForm', 'fileType', 'mode', 'wopi'))


class ToolHubServer(ThreadingHTTPServer):
    def __init__(self, address, handler, lan_http_remote=False):
        self.lan_http_remote = lan_http_remote
        self.presentation_relay = PresentationRelay()
        super().__init__(address, handler)

    def service_actions(self):
        self.presentation_relay.prune()


class StaticFiles(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json'}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE), **kwargs)

    def log_message(self, *_args):
        pass

    def end_headers(self):
        path = urlsplit(self.path).path
        editor = path.startswith(OFFICE_PATH) or path == '/office-editor.html'
        scripts = "'unsafe-inline' 'unsafe-eval' blob:" if editor else "'wasm-unsafe-eval'"
        local = " blob: data:" if editor else ""
        ancestors = "'self'" if editor else "'none'"
        self.send_header('Content-Security-Policy',
                         f"default-src 'none'; script-src 'self' {scripts}; "
                         "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
                         f"worker-src 'self' blob:; connect-src 'self'{local}; font-src 'self' blob: data:; "
                         f"base-uri 'none'; object-src 'none'; form-action 'none'; frame-src 'self'{local}; "
                         f"media-src 'self'{local}; frame-ancestors {ancestors}")
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()

    def send_head(self):
        url = urlsplit(self.path)
        office_query = url.path.startswith(OFFICE_PATH) and all(
            name in OFFICE_QUERY for name, _ in parse_qsl(url.query, keep_blank_values=True)
        )
        if (not url.path.startswith('/') or (url.query and not office_query)
                or url.path.startswith('/vendor/libreoffice-')
                or url.path == OFFICE_PATH + 'document_editor_service_worker.js'):
            self.send_error(404)
            return None
        return super().send_head()

    def do_POST(self):
        if self.path == REMOTE_PATH:
            handle_remote(self, self.server.presentation_relay)
        else:
            self.send_error(501)

    def list_directory(self, _path):
        self.send_error(404)
        return None


def main():
    parser = ArgumentParser(description='Serve the local ToolHub workspace')
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--lan-http-remote', action='store_true',
                        help='Enable unencrypted presentation pairing on a private IPv4 address for testing')
    args = parser.parse_args()
    if args.lan_http_remote:
        try:
            ip = IPv4Address(args.host)
        except ValueError:
            parser.error('--lan-http-remote requires --host with your Mac’s private IPv4 address')
        if not any(ip in network for network in LAN_NETWORKS):
            parser.error('--lan-http-remote requires --host with a private IPv4 address')
    with ToolHubServer((args.host, args.port), StaticFiles, args.lan_http_remote) as server:
        print(f'ToolHub is available at http://{args.host}:{server.server_port}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
