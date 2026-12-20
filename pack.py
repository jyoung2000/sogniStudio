import tarfile,io,hashlib,json,sys,os,subprocess,re
def sha(b):return hashlib.sha256(b).hexdigest()
def access(f):
 f.mode=0o755 if f.isdir() or f.name in ('node','ffmpeg') or '.so' in f.name else 0o644
 f.uid=f.gid=0
 return f
data=io.BytesIO()
with tarfile.open(fileobj=data,mode='w',dereference=True) as t:
 t.add(sys.argv[1],arcname='node',filter=access)
 t.add(sys.argv[2],arcname='ffmpeg',filter=access)
 for a in re.findall(r'(/[^\s]+) \(0x',subprocess.check_output(['ldd',sys.argv[1]],text=True)):
  t.add(a,arcname=a.lstrip('/'),filter=access)
 t.add('worker.cjs',filter=access)
 t.add('web',filter=access)
 for name,uid,mode in [('data',65534,0o750),('tmp',0,0o1777)]:
  f=tarfile.TarInfo(name);f.type=tarfile.DIRTYPE;f.uid=f.gid=uid;f.mode=mode;t.addfile(f)
raw=data.getvalue()
config=json.dumps(dict(architecture='amd64',os='linux',config=dict(User="65534:65534",Entrypoint=['/node','/worker.cjs'],Env=['DATA_DIR=/data','FFMPEG=/ffmpeg','HOME=/tmp'],Volumes={'/data':{}},ExposedPorts={'8080/tcp':{}}),rootfs=dict(type='layers',diff_ids=['sha256:'+sha(raw)]),history=[dict(created_by='Takechain')])).encode()
name=sha(config)+'.json'
with tarfile.open('../Takechain-0.4-docker.tar.gz','w:gz',compresslevel=3) as t:
 for n,b in [(name,config),('layer.tar',raw),('manifest.json',json.dumps([dict(Config=name,RepoTags=['takechain:0.4'],Layers=['layer.tar'])]).encode())]:
  f=tarfile.TarInfo(n);f.size=len(b);t.addfile(f,io.BytesIO(b))
