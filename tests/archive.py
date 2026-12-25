"""Check the actual preview artifacts against the just-built Studio bundle."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import zipfile

docker = Path(sys.argv[1] if len(sys.argv) > 1 else '../Takechain-0.40-docker.tar.gz')
android = Path(sys.argv[2] if len(sys.argv) > 2 else '../Takechain-0.40-Preview.apk')
with tarfile.open(docker) as archive:
    manifest, = json.load(archive.extractfile('manifest.json'))
    assert manifest['RepoTags'] == ['takechain:0.40']
    config_bytes = archive.extractfile(manifest['Config']).read()
    assert hashlib.sha256(config_bytes).hexdigest()+'.json' == manifest['Config']
    config = json.loads(config_bytes)
    assert config['architecture'] == 'amd64' and config['os'] == 'linux'
    assert config['config']['User'] == '65534:65534'
    assert config['config']['Labels']['org.opencontainers.image.version'] == '0.40'
    layer, = manifest['Layers']
    data = archive.extractfile(layer).read()
    assert ['sha256:'+hashlib.sha256(data).hexdigest()] == config['rootfs']['diff_ids']

with tarfile.open(fileobj=io.BytesIO(data)) as root, zipfile.ZipFile(android) as apk:
    assert apk.testzip() is None
    assert root.getmember('data').uid == 65534
    for executable in ('node', 'ffmpeg'):
        assert root.getmember(executable).mode & 1
    for name in ('worker.cjs', 'credentials.cjs'):
        assert root.extractfile(name).read() == Path(name).read_bytes()
    files = {str(path) for path in Path('web').rglob('*') if path.is_file()}
    assert files == {m.name for m in root if m.isfile() and m.name.startswith('web/')}
    for name in files:
        assert root.extractfile(name).read() == apk.read(name.replace('web/','assets/',1)) == Path(name).read_bytes(), name
    assert b'api.ltx.io/v2/video-shot-edit' in apk.read('classes.dex')
    assert b'api.ltx.io/v2/video-shot-edit' in root.extractfile('worker.cjs').read()
    print(f'PASS · Docker manifest and layer digests, Android ZIP integrity and {len(files)} identical Studio assets')
