#!/usr/bin/env python3
"""Back up private media bytes with a manifest; never print credentials or object names."""
import argparse, datetime as dt, hashlib, json, os, re, shutil, subprocess, tempfile, urllib.parse, urllib.request, uuid
from pathlib import Path

PRODUCTION_REF, FORMAT, MAX_BYTES = 'fivatgdpuenszxxnijpc', 'smc-storage-v1', 128 * 1024 * 1024
RUN_NAME = re.compile(r'\d{4}-\d{2}-\d{2}T\d{6}Z-storage-[a-f0-9]{8}')

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl): return None

def http(method, url, headers, body=None, content_type='application/json', timeout=60, max_bytes=None):
    data = body if isinstance(body, bytes) or body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method, headers={**headers, 'Content-Type': content_type})
    with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as resp:
        raw = resp.read() if max_bytes is None else resp.read(max_bytes + 1)
    if max_bytes is not None and len(raw) > max_bytes:
        raise ValueError('Storage response exceeds the backup size limit')
    return raw

def request(url, headers, body=None):
    return http('POST' if body is not None else 'GET', url, headers, body, max_bytes=MAX_BYTES)

def credentials():
    url = os.environ.get('SUPABASE_URL', f'https://{PRODUCTION_REF}.supabase.co').rstrip('/')
    p = urllib.parse.urlsplit(url)
    prod = p.scheme == 'https' and p.hostname == f'{PRODUCTION_REF}.supabase.co'
    qa = p.scheme == 'http' and p.hostname in {'127.0.0.1', 'localhost'} and p.port == 54331
    if not (prod or qa): raise ValueError('Storage source must be the configured app project or isolated QA service')
    if p.path or p.query or p.fragment or p.username: raise ValueError('Storage source must be a bare origin')
    if not (key := os.environ.get('SUPABASE_SERVICE_ROLE_KEY')):
        if not prod: raise ValueError('Local QA requires its own service key')
        tok = os.environ.get('SUPABASE_ACCESS_TOKEN') or subprocess.run(
            [str(Path.home() / 'bin/zsvault'), 'get', 'supabase_access_token'],
            capture_output=True, text=True, check=True).stdout.strip()
        keys = json.loads(request(f'https://api.supabase.com/v1/projects/{PRODUCTION_REF}/api-keys',
                                  {'Authorization': f'Bearer {tok}'}))
        key = next(i['api_key'] for i in keys if i['name'] == 'service_role')
    return f'{url}/storage/v1', {'Authorization': f'Bearer {key}', 'apikey': key}

def inventory(base, headers, bucket):
    result, pending = [], ['']
    while pending:
        prefix, offset = pending.pop(), 0
        while True:
            body = {'prefix': prefix, 'limit': 1000, 'offset': offset, 'sortBy': {'column': 'name', 'order': 'asc'}}
            rows = json.loads(request(f'{base}/object/list/{bucket}', headers, body))
            if not isinstance(rows, list): raise ValueError('Invalid storage listing')
            for r in rows:
                name = f"{prefix}/{r['name']}".lstrip('/')
                if not r.get('id'): pending.append(name)
                else:
                    m = r.get('metadata', {})
                    result.append({'name': name, 'id': r['id'], 'updated_at': r.get('updated_at'),
                                   'size': m.get('size'), 'content_type': m.get('mimetype')})
            if len(result) + len(pending) > 10000 or len(prefix.split('/')) > 32:
                raise ValueError('Storage inventory exceeds the supported backup bound')
            if len(rows) < 1000: break
            offset += 1000
    return sorted(result, key=lambda i: i['name'])

def verify(directory):
    directory = Path(directory)
    manifest = json.loads((directory / 'manifest.json').read_text())
    if manifest.get('format') != FORMAT: raise ValueError('Unsupported storage backup')
    total = 0
    for e in manifest['objects']:
        if not re.fullmatch('[a-f0-9]{64}', digest := e['sha256']): raise ValueError('Invalid content hash')
        if (path := directory / 'objects' / digest).is_symlink(): raise ValueError('Backup objects cannot be symlinks')
        data = path.read_bytes()
        if len(data) != e['bytes'] or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('Storage backup checksum mismatch')
        total += len(data)
    return {'objects': len(manifest['objects']), 'bytes': total}

def durable_write(path, data):
    with path.open('wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())

def sync_directory(path):
    fd = os.open(path, os.O_RDONLY)
    try: os.fsync(fd)
    finally: os.close(fd)

def backup(destination):
    os.umask(0o077)
    dest = Path(destination)
    dest.mkdir(parents=True, exist_ok=True, mode=0o700)
    base, headers, bucket = *credentials(), 'media'
    before, stage = inventory(base, headers, bucket), Path(tempfile.mkdtemp(prefix='.storage-', dir=dest))
    try:
        (stage / 'objects').mkdir(mode=0o700)
        objects = []
        for item in before:
            data = request(f"{base}/object/{bucket}/{urllib.parse.quote(item['name'], safe='/')}", headers)
            if item['size'] is not None and len(data) != int(item['size']):
                raise ValueError('Storage object changed during backup')
            digest = hashlib.sha256(data).hexdigest()
            durable_write(stage / 'objects' / digest, data)
            objects.append({**item, 'bucket': bucket, 'sha256': digest, 'bytes': len(data)})
        if before != inventory(base, headers, bucket):
            raise ValueError('Storage inventory changed during backup; retry for a stable copy')
        now = dt.datetime.now(dt.timezone.utc)
        manifest = {'format': FORMAT, 'source': base, 'taken_at': now.isoformat(), 'objects': objects}
        durable_write(stage / 'manifest.json', (json.dumps(manifest, indent=2) + '\n').encode())
        sync_directory(stage / 'objects')
        sync_directory(stage)
        result, final = verify(stage), dest / f"{now:%Y-%m-%dT%H%M%SZ}-storage-{uuid.uuid4().hex[:8]}"
        stage.rename(final)
        sync_directory(dest)
        runs = sorted((p for p in dest.iterdir() if p != final and p.is_dir() and not p.is_symlink()
                       and RUN_NAME.fullmatch(p.name)), key=lambda p: p.stat().st_mtime_ns, reverse=True)
        for old in runs[13:]:
            if json.loads((old / 'manifest.json').read_text()).get('format') == FORMAT: shutil.rmtree(old)
        return {**result, 'directory': str(final)}
    finally:
        if stage.exists(): shutil.rmtree(stage)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--verify', type=Path)
    p.add_argument('--dest', type=Path, default=Path.home() / 'Backups/supabase/meal-companion')
    args = p.parse_args()
    try: print(json.dumps({'ok': True, **(verify(args.verify) if args.verify else backup(args.dest))}))
    except Exception as err:
        print(json.dumps({'ok': False, 'error': type(err).__name__}))
        raise SystemExit(1)

if __name__ == '__main__': main()
