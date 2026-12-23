"""Create the Linux amd64 Docker archive without a Docker daemon.

After bash bundle.sh, pass trusted Linux x86-64 Node 22 and static FFmpeg
executables to this script. For example, the Node binary in node-linux-x64
22.22.0 and the FFmpeg binary in imageio-ffmpeg 0.6.0 (manylinux2014).
The dynamic loader and Node libraries come from the build host.
"""
import argparse
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

VERSION = '0.38'


def metadata(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ''
    info.mtime = 0
    info.mode = 0o755 if info.isdir() or info.name in ('node', 'ffmpeg') or '.so' in info.name else 0o644
    return info


def add_bytes(archive, name, raw):
    entry = tarfile.TarInfo(name)
    entry.size = len(raw)
    archive.addfile(entry, io.BytesIO(raw))


def make_layer(layer, node, ffmpeg):
    for exe in [node, ffmpeg]:
        with open(exe, 'rb') as f:
            header = f.read(20)
        if header[:6] != b'\x7fELF\x02\x01' or header[18:] != b'\x3e\x00':
            raise ValueError(f'Expected Linux amd64 binary: {exe}')
    if 'NEEDED' in subprocess.check_output(['readelf', '-d', ffmpeg], text=True):
        raise ValueError('A statically linked FFmpeg is required')
    deps = subprocess.check_output(['ldd', node], text=True)
    if 'not found' in deps:
        raise ValueError(deps)
    with tarfile.open(fileobj=layer, mode='w', dereference=True) as tar:
        tar.add(node, arcname='node', filter=metadata)
        tar.add(ffmpeg, arcname='ffmpeg', filter=metadata)
        for lib in re.findall(r'(/[^\s]+) \(0x', deps):
            tar.add(lib, arcname=lib.lstrip('/'), filter=metadata)
        for item in ('worker.cjs', 'credentials.cjs', 'web', 'notices'):
            tar.add(item, filter=metadata)
        tar.add('/usr/share/common-licenses/GPL-3', arcname='notices/GPL-3', filter=metadata)
        for name, uid, mode in [('data', 65534, 0o750), ('tmp', 0, 0o1777)]:
            entry = tarfile.TarInfo(name)
            entry.type = tarfile.DIRTYPE
            entry.uid = entry.gid = uid
            entry.mode = mode
            tar.addfile(entry)


def package(node, ffmpeg, output):
    with tempfile.TemporaryFile() as layer:
        make_layer(layer, node, ffmpeg)
        size = layer.tell()
        layer.seek(0)
        diff_id = 'sha256:' + hashlib.file_digest(layer, 'sha256').hexdigest()
        epoch = int(os.getenv('SOURCE_DATE_EPOCH', Path('worker.cjs').stat().st_mtime))
        created = datetime.fromtimestamp(epoch, timezone.utc).isoformat()
        config = json.dumps({
            'created': created, 'architecture': 'amd64', 'os': 'linux',
            'config': {
                'User': '65534:65534', 'Entrypoint': ['/node', '/worker.cjs'],
                'Env': ['TAKECHAIN_REQUIRE_LOGIN=1','DATA_DIR=/data', 'FFMPEG=/ffmpeg', 'HOME=/tmp'],
                'Volumes': {'/data': {}}, 'ExposedPorts': {'8080/tcp': {}, '8081/tcp': {}, '8082/tcp': {}, '8443/tcp': {}, '8787/tcp': {}},
                'Labels': {'org.opencontainers.image.version': VERSION}
            },
            'rootfs': {'type': 'layers', 'diff_ids': [diff_id]},
            'history': [{'created': created, 'created_by': 'Takechain Studio ' + VERSION}]
        }).encode()
        name = hashlib.sha256(config).hexdigest() + '.json'
        manifest = [{'Config': name, 'RepoTags': ['takechain:' + VERSION], 'Layers': ['layer.tar']}]
        layer.seek(0)
        with open(output, 'wb') as dest, gzip.GzipFile(filename='', mode='wb', fileobj=dest, compresslevel=3, mtime=0) as stream:
            with tarfile.open(fileobj=stream, mode='w|') as tar:
                add_bytes(tar, name, config)
                entry = tarfile.TarInfo('layer.tar')
                entry.size = size
                tar.addfile(entry, layer)
                add_bytes(tar, 'manifest.json', json.dumps(manifest).encode())
        print(f'Wrote {output} (takechain:{VERSION})')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('node', type=Path)
    parser.add_argument('ffmpeg', type=Path)
    parser.add_argument('-o', '--output', type=Path, default=Path(f'../Takechain-{VERSION}-docker.tar.gz'))
    args = parser.parse_args()
    package(args.node, args.ffmpeg, args.output)
